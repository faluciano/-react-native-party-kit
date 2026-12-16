package com.couchkit.host

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Inet4Address
import java.net.NetworkInterface

/**
 * The TV's network interfaces, for JS to pick the address phones on the LAN
 * can reach (`getBestIpAddress`). `expo-network` reports only the first
 * interface Android lists, which is a VPN's tunnel when one is connected.
 *
 * Lists every IPv4 address of every interface that is up, loopback excluded.
 * A VPN (the Tailscale app's tun0/tun1) is listed too: JS ranks it last
 * rather than this module guessing.
 */
class CouchKitNetworkModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CouchKitNetwork")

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
  }
}
