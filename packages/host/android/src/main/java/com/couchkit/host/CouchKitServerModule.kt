package com.couchkit.host

import com.couchkit.host.server.LanServer
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException
import java.net.Inet4Address
import java.net.NetworkInterface

internal class ServerStartException(message: String, cause: Throwable?) :
  CodedException("ERR_COUCHKIT_SERVER_START", message, cause)

/**
 * The TV's two LAN servers, exposed to JS: static files for the controller
 * page, and the WebSocket endpoint the game runs over.
 *
 * Everything that touches the network lives in [LanServer], which has no
 * Android dependency. This class only maps it onto the Expo Modules API.
 */
class CouchKitServerModule : Module() {
  private val lock = Any()
  @Volatile private var staticServer: LanServer? = null
  @Volatile private var webSocketServer: LanServer? = null

  private val webSocketListener = object : LanServer.Listener {
    override fun onOpen(connectionId: String, path: String, query: String, headers: Map<String, String>) {
      sendEvent(
        EVENT_OPEN,
        mapOf("connectionId" to connectionId, "path" to path, "query" to query, "headers" to headers)
      )
    }

    override fun onMessage(connectionId: String, text: String) {
      sendEvent(EVENT_MESSAGE, mapOf("connectionId" to connectionId, "data" to text))
    }

    override fun onClose(connectionId: String, code: Int, reason: String, wasClean: Boolean) {
      sendEvent(
        EVENT_CLOSE,
        mapOf("connectionId" to connectionId, "code" to code, "reason" to reason, "wasClean" to wasClean)
      )
    }

    override fun onError(connectionId: String?, message: String) {
      sendEvent(EVENT_ERROR, mapOf("connectionId" to connectionId, "message" to message))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("CouchKitServer")

    Events(EVENT_OPEN, EVENT_MESSAGE, EVENT_CLOSE, EVENT_ERROR)

    AsyncFunction("startStaticServer") { port: Int, rootDir: String, host: String ->
      val root = File(rootDir)
      if (!root.isDirectory) {
        throw ServerStartException("Static directory does not exist: $rootDir", null)
      }
      synchronized(lock) {
        if (staticServer != null) {
          throw ServerStartException("The static server is already running", null)
        }
        val server = LanServer(LanServer.Config(port = port, host = host, staticRoot = root))
        val bound = startOrThrow(server, port)
        staticServer = server
        bound
      }
    }

    AsyncFunction("stopStaticServer") {
      val server = synchronized(lock) { staticServer.also { staticServer = null } }
      server?.stop()
    }

    AsyncFunction("startWebSocketServer") { port: Int, path: String, maxMessageBytes: Int, host: String ->
      synchronized(lock) {
        if (webSocketServer != null) {
          throw ServerStartException("The WebSocket server is already running", null)
        }
        val server = LanServer(
          LanServer.Config(port = port, host = host, webSocketPath = path, maxMessageBytes = maxMessageBytes),
          webSocketListener
        )
        val bound = startOrThrow(server, port)
        webSocketServer = server
        bound
      }
    }

    AsyncFunction("stopWebSocketServer") {
      val server = synchronized(lock) { webSocketServer.also { webSocketServer = null } }
      server?.stop()
    }

    AsyncFunction("send") { connectionId: String, text: String ->
      webSocketServer?.send(connectionId, text) ?: false
    }

    AsyncFunction("close") { connectionId: String, code: Int, reason: String ->
      webSocketServer?.close(connectionId, code, reason) ?: false
    }

    // The TV's IPv4 addresses, one entry per interface address, for JS to pick
    // the one phones on the LAN can reach. A VPN (Tailscale's tun0/tun1) is
    // listed too: JS ranks it last rather than this module guessing.
    AsyncFunction("getNetworkInterfaces") {
      val interfaces = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
      interfaces.flatMap { networkInterface ->
        val up = runCatching { networkInterface.isUp }.getOrDefault(false)
        if (!up || runCatching { networkInterface.isLoopback }.getOrDefault(true)) {
          return@flatMap emptyList<Map<String, Any>>()
        }
        val pointToPoint = runCatching { networkInterface.isPointToPoint }.getOrDefault(false)
        networkInterface.inetAddresses.toList()
          .filterIsInstance<Inet4Address>()
          .map { address ->
            mapOf(
              "name" to networkInterface.name,
              "address" to (address.hostAddress ?: ""),
              "pointToPoint" to pointToPoint
            )
          }
      }
    }

    OnDestroy {
      val servers = synchronized(lock) {
        listOf(staticServer, webSocketServer).also {
          staticServer = null
          webSocketServer = null
        }
      }
      servers.forEach { it?.stop() }
    }
  }

  private fun startOrThrow(server: LanServer, port: Int): Int = try {
    server.start()
  } catch (error: IOException) {
    throw ServerStartException("Could not listen on port $port: ${error.message}", error)
  }

  private companion object {
    const val EVENT_OPEN = "onWebSocketOpen"
    const val EVENT_MESSAGE = "onWebSocketMessage"
    const val EVENT_CLOSE = "onWebSocketClose"
    const val EVENT_ERROR = "onWebSocketError"
  }
}
