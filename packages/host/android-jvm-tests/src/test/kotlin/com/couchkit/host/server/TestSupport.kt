package com.couchkit.host.server

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.net.Socket
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.random.Random
import kotlin.test.fail

/** What the server told its listener, in order. */
sealed class Event {
  data class Open(val id: String, val path: String, val query: String, val headers: Map<String, String>) : Event()
  data class Message(val id: String, val text: String) : Event()
  data class Close(val id: String, val code: Int, val reason: String, val wasClean: Boolean) : Event()
  data class Error(val id: String?, val message: String) : Event()
}

class RecordingListener : LanServer.Listener {
  val events = LinkedBlockingQueue<Event>()

  override fun onOpen(connectionId: String, path: String, query: String, headers: Map<String, String>) {
    events.add(Event.Open(connectionId, path, query, headers))
  }

  override fun onMessage(connectionId: String, text: String) {
    events.add(Event.Message(connectionId, text))
  }

  override fun onClose(connectionId: String, code: Int, reason: String, wasClean: Boolean) {
    events.add(Event.Close(connectionId, code, reason, wasClean))
  }

  override fun onError(connectionId: String?, message: String) {
    events.add(Event.Error(connectionId, message))
  }

  /** The next event, which must be a `T`. */
  inline fun <reified T : Event> next(timeoutMs: Long = 5_000): T {
    val event = events.poll(timeoutMs, TimeUnit.MILLISECONDS) ?: fail("No ${T::class.simpleName} event within $timeoutMs ms")
    return event as? T ?: fail("Expected ${T::class.simpleName}, got $event")
  }

  fun expectNothing(withinMs: Long = 200) {
    val event = events.poll(withinMs, TimeUnit.MILLISECONDS)
    if (event != null) fail("Expected no event, got $event")
  }
}

class HttpResponse(val status: Int, val headers: Map<String, String>, val body: ByteArray) {
  val text: String get() = String(body, Charsets.UTF_8)
}

/** A hand-driven HTTP/1.1 client: sends exactly the bytes given, so nothing is normalized away. */
class RawHttp(port: Int) : AutoCloseable {
  val socket = Socket("127.0.0.1", port).apply { soTimeout = 5_000 }
  val input: InputStream = BufferedInputStream(socket.getInputStream())

  fun send(text: String) {
    socket.getOutputStream().write(text.toByteArray(Charsets.ISO_8859_1))
    socket.getOutputStream().flush()
  }

  fun request(method: String, target: String, headers: Map<String, String> = emptyMap()): HttpResponse {
    val head = StringBuilder("$method $target HTTP/1.1\r\nHost: tv\r\n")
    for ((name, value) in headers) head.append("$name: $value\r\n")
    send(head.append("\r\n").toString())
    return readResponse(hasBody = method != "HEAD")
  }

  fun readResponse(hasBody: Boolean = true): HttpResponse {
    val statusLine = readLine() ?: throw EOFException("No response")
    val status = statusLine.split(' ')[1].toInt()
    val headers = HashMap<String, String>()
    while (true) {
      val line = readLine() ?: throw EOFException()
      if (line.isEmpty()) break
      headers[line.substringBefore(':').lowercase()] = line.substringAfter(':').trim()
    }
    val length = headers["content-length"]?.toInt() ?: 0
    val body = ByteArray(if (hasBody && status != 304) length else 0)
    var offset = 0
    while (offset < body.size) {
      val read = input.read(body, offset, body.size - offset)
      if (read < 0) throw EOFException()
      offset += read
    }
    return HttpResponse(status, headers, body)
  }

  private fun readLine(): String? {
    val line = ByteArrayOutputStream()
    while (true) {
      val byte = input.read()
      if (byte < 0) return if (line.size() == 0) null else line.toString("ISO-8859-1")
      if (byte == '\n'.code) return line.toString("ISO-8859-1").trimEnd('\r')
      line.write(byte)
    }
  }

  /** Whether the server has closed its side. */
  fun isClosedByPeer(): Boolean = try {
    input.read() < 0
  } catch (_: java.net.SocketException) {
    true
  }

  override fun close() = socket.close()
}

class Frame(val fin: Boolean, val opcode: Int, val payload: ByteArray) {
  val text: String get() = String(payload, Charsets.UTF_8)
  val closeCode: Int get() = ((payload[0].toInt() and 0xFF) shl 8) or (payload[1].toInt() and 0xFF)
  val closeReason: String get() = String(payload, 2, payload.size - 2, Charsets.UTF_8)
}

/** A hand-driven WebSocket client, able to send frames a real one never would. */
class RawWebSocket(
  port: Int,
  target: String = "/ws",
  headers: Map<String, String> = emptyMap(),
  key: String? = "dGhlIHNhbXBsZSBub25jZQ==",
  version: String = "13"
) : AutoCloseable {
  private val http = RawHttp(port)
  val handshake: HttpResponse

  init {
    val all = LinkedHashMap<String, String>()
    all["Upgrade"] = "websocket"
    all["Connection"] = "keep-alive, Upgrade"
    if (key != null) all["Sec-WebSocket-Key"] = key
    all["Sec-WebSocket-Version"] = version
    all.putAll(headers)
    handshake = http.request("GET", target, all)
  }

  fun sendFrame(opcode: Int, payload: ByteArray, fin: Boolean = true, masked: Boolean = true, rsv: Int = 0) {
    val out = ByteArrayOutputStream()
    out.write((if (fin) 0x80 else 0) or rsv or opcode)
    val maskBit = if (masked) 0x80 else 0
    when {
      payload.size < 126 -> out.write(maskBit or payload.size)
      payload.size <= 0xFFFF -> {
        out.write(maskBit or 126)
        out.write(payload.size ushr 8)
        out.write(payload.size and 0xFF)
      }
      else -> {
        out.write(maskBit or 127)
        for (shift in 56 downTo 0 step 8) out.write(((payload.size.toLong() ushr shift) and 0xFF).toInt())
      }
    }
    if (masked) {
      val mask = Random.nextBytes(4)
      out.write(mask)
      out.write(ByteArray(payload.size) { (payload[it].toInt() xor mask[it and 3].toInt()).toByte() })
    } else {
      out.write(payload)
    }
    http.socket.getOutputStream().write(out.toByteArray())
    http.socket.getOutputStream().flush()
  }

  fun sendText(text: String) = sendFrame(WebSocketFrames.TEXT, text.toByteArray(Charsets.UTF_8))

  fun sendClose(code: Int, reason: String = "") {
    val reasonBytes = reason.toByteArray(Charsets.UTF_8)
    sendFrame(WebSocketFrames.CLOSE, byteArrayOf((code ushr 8).toByte(), code.toByte()) + reasonBytes)
  }

  /** The next frame from the server, or `null` once it has closed the connection. */
  fun readFrame(timeoutMs: Int = 5_000): Frame? {
    http.socket.soTimeout = timeoutMs
    val input = http.input
    val first = try {
      input.read()
    } catch (_: java.net.SocketException) {
      return null
    }
    if (first < 0) return null
    val second = input.read()
    check(second and 0x80 == 0) { "Server frames must not be masked" }
    var length = (second and 0x7F).toLong()
    if (length == 126L) {
      length = ((input.read() shl 8) or input.read()).toLong()
    } else if (length == 127L) {
      length = 0
      repeat(8) { length = (length shl 8) or input.read().toLong() }
    }
    val payload = ByteArray(length.toInt())
    var offset = 0
    while (offset < payload.size) {
      val read = input.read(payload, offset, payload.size - offset)
      if (read < 0) throw EOFException()
      offset += read
    }
    return Frame(first and 0x80 != 0, first and 0x0F, payload)
  }

  override fun close() = http.close()
}

/** Starts a server on a free port and stops it when the block ends. */
fun <T> withServer(
  listener: LanServer.Listener = object : LanServer.Listener {},
  configure: (LanServer.Config) -> LanServer.Config = { it },
  block: (server: LanServer, port: Int) -> T
): T {
  val server = LanServer(configure(LanServer.Config(port = 0, host = "127.0.0.1")), listener)
  val port = server.start()
  try {
    return block(server, port)
  } finally {
    server.stop()
  }
}
