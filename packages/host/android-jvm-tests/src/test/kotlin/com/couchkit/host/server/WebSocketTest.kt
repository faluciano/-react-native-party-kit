package com.couchkit.host.server

import java.net.URI
import java.net.http.HttpClient
import java.net.http.WebSocket
import java.util.Base64
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CompletionStage
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WebSocketTest {
  private val events = RecordingListener()

  private fun <T> serving(
    configure: (LanServer.Config) -> LanServer.Config = { it },
    block: (server: LanServer, port: Int) -> T
  ): T = withServer(events, { configure(it.copy(webSocketPath = "/ws")) }, block)

  /** Skips pings, which the server may send at any time. */
  private fun RawWebSocket.readDataFrame(timeoutMs: Int = 5_000): Frame? {
    while (true) {
      val frame = readFrame(timeoutMs) ?: return null
      if (frame.opcode != WebSocketFrames.PING) return frame
    }
  }

  @Test
  fun `completes the handshake with the RFC 6455 accept value`() = serving { _, port ->
    RawWebSocket(port).use { ws ->
      assertEquals(101, ws.handshake.status)
      // The worked example from RFC 6455 section 1.3.
      assertEquals("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", ws.handshake.headers["sec-websocket-accept"])
      assertEquals("websocket", ws.handshake.headers["upgrade"]?.lowercase())
    }
  }

  @Test
  fun `reports the path, query and headers of a new connection`() = serving { _, port ->
    RawWebSocket(port, "/ws?room=ABCD", mapOf("Origin" to "http://192.168.1.20:8080")).use {
      val open = events.next<Event.Open>()
      assertEquals("/ws", open.path)
      assertEquals("room=ABCD", open.query)
      assertEquals("http://192.168.1.20:8080", open.headers["origin"])
    }
  }

  @Test
  fun `carries text both ways`() = serving { server, port ->
    RawWebSocket(port).use { ws ->
      val id = events.next<Event.Open>().id
      ws.sendText("""{"type":"JOIN","payload":{"name":"Zoë 🎲"}}""")
      assertEquals("""{"type":"JOIN","payload":{"name":"Zoë 🎲"}}""", events.next<Event.Message>().text)

      assertTrue(server.send(id, """{"type":"WELCOME"}"""))
      val frame = ws.readDataFrame()!!
      assertEquals(WebSocketFrames.TEXT, frame.opcode)
      assertEquals("""{"type":"WELCOME"}""", frame.text)
    }
  }

  @Test
  fun `handles every frame length encoding`() = serving({ it.copy(maxMessageBytes = 200_000) }) { server, port ->
    RawWebSocket(port).use { ws ->
      val id = events.next<Event.Open>().id
      for (size in listOf(0, 1, 125, 126, 127, 65_535, 65_536, 150_000)) {
        val text = "x".repeat(size)
        ws.sendText(text)
        assertEquals(size, events.next<Event.Message>().text.length, "inbound $size")
        assertTrue(server.send(id, text))
        assertEquals(size, ws.readDataFrame()!!.payload.size, "outbound $size")
      }
    }
  }

  @Test
  fun `reassembles a fragmented message, with a ping in the middle`() = serving { _, port ->
    RawWebSocket(port).use { ws ->
      events.next<Event.Open>()
      ws.sendFrame(WebSocketFrames.TEXT, "{\"type\":".toByteArray(), fin = false)
      ws.sendFrame(WebSocketFrames.PING, "hi".toByteArray())
      ws.sendFrame(WebSocketFrames.CONTINUATION, "\"ACT".toByteArray(), fin = false)
      ws.sendFrame(WebSocketFrames.CONTINUATION, "ION\"}".toByteArray(), fin = true)

      val pong = ws.readDataFrame()!!
      assertEquals(WebSocketFrames.PONG, pong.opcode)
      assertEquals("hi", pong.text)
      assertEquals("""{"type":"ACTION"}""", events.next<Event.Message>().text)
    }
  }

  @Test
  fun `hands a binary message over as text`() = serving { _, port ->
    RawWebSocket(port).use { ws ->
      events.next<Event.Open>()
      ws.sendFrame(WebSocketFrames.BINARY, """{"type":"PING"}""".toByteArray())
      assertEquals("""{"type":"PING"}""", events.next<Event.Message>().text)
    }
  }

  @Test
  fun `refuses a message over the size limit without reading it`() = serving({ it.copy(maxMessageBytes = 1024) }) { _, port ->
    RawWebSocket(port).use { ws ->
      val id = events.next<Event.Open>().id
      ws.sendText("x".repeat(1024))
      assertEquals(1024, events.next<Event.Message>().text.length)

      ws.sendText("x".repeat(1025))
      val close = ws.readDataFrame()!!
      assertEquals(WebSocketFrames.CLOSE, close.opcode)
      assertEquals(1009, close.closeCode)
      assertEquals(Event.Close(id, 1009, "Message too big", false), events.next<Event.Close>())
    }
  }

  @Test
  fun `counts fragments together against the size limit`() = serving({ it.copy(maxMessageBytes = 1024) }) { _, port ->
    RawWebSocket(port).use { ws ->
      events.next<Event.Open>()
      ws.sendFrame(WebSocketFrames.TEXT, ByteArray(800) { 'x'.code.toByte() }, fin = false)
      ws.sendFrame(WebSocketFrames.CONTINUATION, ByteArray(800) { 'x'.code.toByte() }, fin = true)
      assertEquals(1009, ws.readDataFrame()!!.closeCode)
      assertEquals(1009, events.next<Event.Close>().code)
    }
  }

  @Test
  fun `closes on protocol violations`() = serving { _, port ->
    val violations: List<Pair<String, (RawWebSocket) -> Unit>> = listOf(
      "unmasked frame" to { ws -> ws.sendFrame(WebSocketFrames.TEXT, "hi".toByteArray(), masked = false) },
      "reserved bit" to { ws -> ws.sendFrame(WebSocketFrames.TEXT, "hi".toByteArray(), rsv = 0x40) },
      "unknown opcode" to { ws -> ws.sendFrame(0x3, "hi".toByteArray()) },
      "fragmented ping" to { ws -> ws.sendFrame(WebSocketFrames.PING, ByteArray(0), fin = false) },
      "oversized ping" to { ws -> ws.sendFrame(WebSocketFrames.PING, ByteArray(126)) },
      "stray continuation" to { ws -> ws.sendFrame(WebSocketFrames.CONTINUATION, "hi".toByteArray()) },
      "text inside a fragmented message" to { ws ->
        ws.sendFrame(WebSocketFrames.TEXT, "a".toByteArray(), fin = false)
        ws.sendFrame(WebSocketFrames.TEXT, "b".toByteArray())
      },
      "one-byte close" to { ws -> ws.sendFrame(WebSocketFrames.CLOSE, byteArrayOf(3)) }
    )
    for ((name, violate) in violations) {
      RawWebSocket(port).use { ws ->
        events.next<Event.Open>()
        violate(ws)
        val close = ws.readDataFrame()
        assertNotNull(close, name)
        assertEquals(1002, close.closeCode, name)
        assertEquals(1002, events.next<Event.Close>().code, name)
        assertNull(ws.readDataFrame(), name)
      }
    }
  }

  @Test
  fun `closes with 1007 on text that is not UTF-8`() = serving { _, port ->
    RawWebSocket(port).use { ws ->
      events.next<Event.Open>()
      ws.sendFrame(WebSocketFrames.TEXT, byteArrayOf(0xC3.toByte(), 0x28))
      assertEquals(1007, ws.readDataFrame()!!.closeCode)
      assertEquals(1007, events.next<Event.Close>().code)
    }
  }

  @Test
  fun `answers the phone's close and reports it`() = serving { server, port ->
    RawWebSocket(port).use { ws ->
      val id = events.next<Event.Open>().id
      ws.sendClose(1001, "Page closed")
      val echo = ws.readDataFrame()!!
      assertEquals(WebSocketFrames.CLOSE, echo.opcode)
      assertEquals(1001, echo.closeCode)
      assertEquals(Event.Close(id, 1001, "Page closed", true), events.next<Event.Close>())
      assertNull(ws.readDataFrame())
      assertFalse(server.send(id, "late"))
      assertEquals(0, server.webSocketCount)
    }
  }

  @Test
  fun `reports a close frame with no code as 1005`() = serving { _, port ->
    RawWebSocket(port).use { ws ->
      events.next<Event.Open>()
      ws.sendFrame(WebSocketFrames.CLOSE, ByteArray(0))
      assertEquals(1000, ws.readDataFrame()!!.closeCode)
      assertEquals(1005, events.next<Event.Close>().code)
    }
  }

  @Test
  fun `reports a phone that just vanishes as 1006`() = serving { _, port ->
    val ws = RawWebSocket(port)
    val id = events.next<Event.Open>().id
    ws.close()
    assertEquals(Event.Close(id, 1006, "", false), events.next<Event.Close>())
  }

  @Test
  fun `closes a connection from the server side`() = serving { server, port ->
    RawWebSocket(port).use { ws ->
      val id = events.next<Event.Open>().id
      assertTrue(server.close(id, 1008, "Origin not allowed"))
      // Nothing more is accepted for a closing connection.
      assertFalse(server.send(id, "late"))

      val close = ws.readDataFrame()!!
      assertEquals(1008, close.closeCode)
      assertEquals("Origin not allowed", close.closeReason)
      ws.sendClose(1008)
      assertEquals(Event.Close(id, 1008, "Origin not allowed", true), events.next<Event.Close>())
      assertNull(ws.readDataFrame())
    }
    assertFalse(server.close("no-such-connection", 1000, ""))
  }

  @Test
  fun `cuts a connection that never answers the server's close`() = serving { server, port ->
    RawWebSocket(port).use { ws ->
      val id = events.next<Event.Open>().id
      server.close(id, 1000, "Disconnected by host")
      assertEquals(1000, ws.readDataFrame()!!.closeCode)
      // The phone says nothing back; the socket is cut after the grace period.
      assertEquals(Event.Close(id, 1000, "Disconnected by host", false), events.next<Event.Close>(5_000))
      assertNull(ws.readDataFrame())
    }
  }

  @Test
  fun `truncates a close reason that would not fit a control frame`() = serving { server, port ->
    RawWebSocket(port).use { ws ->
      val id = events.next<Event.Open>().id
      server.close(id, 1000, "é".repeat(100))
      val close = ws.readDataFrame()!!
      assertTrue(close.payload.size <= 125)
      assertEquals("é".repeat(61), close.closeReason)
    }
  }

  @Test
  fun `sends one message to many connections`() = serving { server, port ->
    val sockets = List(3) { RawWebSocket(port) }
    val ids = List(3) { events.next<Event.Open>().id }
    assertEquals(3, server.webSocketCount)

    assertEquals(2, server.sendToMany(listOf(ids[0], ids[2], "gone"), "state"))
    // Connections are opened one at a time, so ids and sockets are in the same order.
    assertEquals("state", sockets[0].readDataFrame()!!.text)
    assertEquals("state", sockets[2].readDataFrame()!!.text)
    assertTrue(server.send(ids[1], "only you"))
    assertEquals("only you", sockets[1].readDataFrame()!!.text)
    sockets.forEach { it.close() }
  }

  @Test
  fun `keeps message order under a burst`() = serving { server, port ->
    RawWebSocket(port).use { ws ->
      val id = events.next<Event.Open>().id
      repeat(2_000) { assertTrue(server.send(id, "state-$it")) }
      repeat(2_000) { assertEquals("state-$it", ws.readDataFrame()!!.text) }
    }
  }

  @Test
  fun `refuses bad handshakes`() = serving { _, port ->
    RawWebSocket(port, target = "/other").use { assertEquals(404, it.handshake.status) }
    RawWebSocket(port, key = null).use { assertEquals(400, it.handshake.status) }
    RawWebSocket(port, key = "too-short").use { assertEquals(400, it.handshake.status) }
    RawWebSocket(port, version = "8").use {
      assertEquals(426, it.handshake.status)
      assertEquals("13", it.handshake.headers["sec-websocket-version"])
    }
    events.expectNothing()
  }

  @Test
  fun `answers plain HTTP on a WebSocket-only port`() = serving { _, port ->
    RawHttp(port).use { http ->
      val response = http.request("GET", "/index.html")
      assertEquals(404, response.status)
      assertEquals("WebSocket server - use ws:// protocol", response.text)
    }
  }

  @Test
  fun `pings a quiet phone and drops one that never answers`() =
    serving({ it.copy(pingIntervalMs = 100, idleTimeoutMs = 450) }) { _, port ->
      RawWebSocket(port).use { ws ->
        val id = events.next<Event.Open>().id
        val ping = ws.readFrame()!!
        assertEquals(WebSocketFrames.PING, ping.opcode)
        // No pong is ever sent.
        assertEquals(Event.Close(id, 1006, "No response", false), events.next<Event.Close>(3_000))
      }
    }

  @Test
  fun `keeps a quiet phone that answers pings`() =
    serving({ it.copy(pingIntervalMs = 100, idleTimeoutMs = 450) }) { server, port ->
      RawWebSocket(port).use { ws ->
        val id = events.next<Event.Open>().id
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(1_200)
        var pings = 0
        while (System.nanoTime() < deadline) {
          val frame = ws.readFrame(2_000)!!
          assertEquals(WebSocketFrames.PING, frame.opcode)
          ws.sendFrame(WebSocketFrames.PONG, frame.payload)
          pings++
        }
        assertTrue(pings >= 5, "expected several pings, got $pings")
        events.expectNothing()
        assertTrue(server.send(id, "still here"))
      }
    }

  @Test
  fun `drops a phone that stops reading instead of buffering without bound`() =
    serving({ it.copy(maxQueuedBytes = 256 * 1024) }) { server, port ->
      RawWebSocket(port).use {
        val id = events.next<Event.Open>().id
        val state = "s".repeat(64 * 1024)
        var accepted = 0
        // The phone never reads. The kernel's buffers fill, then the queue.
        while (server.send(id, state)) {
          accepted++
          check(accepted < 20_000) { "send never refused" }
        }
        assertEquals(Event.Close(id, 1013, "Too far behind", false), events.next<Event.Close>())
        assertEquals(0, server.webSocketCount)
      }
    }

  @Test
  fun `a stalled phone does not delay the others`() = serving({ it.copy(maxQueuedBytes = 64L * 1024 * 1024) }) { server, port ->
    RawWebSocket(port).use { stalled ->
      RawWebSocket(port).use { healthy ->
        val stalledId = events.next<Event.Open>().id
        val healthyId = events.next<Event.Open>().id
        val state = "s".repeat(64 * 1024)
        // Far more than the kernel will buffer for a socket nobody reads.
        repeat(300) { assertTrue(server.send(stalledId, state)) }

        val started = System.nanoTime()
        assertTrue(server.send(healthyId, "your turn"))
        assertEquals("your turn", healthy.readDataFrame()!!.text)
        val elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started)
        assertTrue(elapsedMs < 1_000, "took $elapsedMs ms")
        assertNotNull(stalled)
      }
    }
  }

  @Test
  fun `stop closes every phone and goes silent`() {
    val sockets = ArrayList<RawWebSocket>()
    val port = serving { _, port ->
      repeat(3) { sockets.add(RawWebSocket(port)) }
      repeat(3) { events.next<Event.Open>() }
      port
    }
    for (ws in sockets) {
      val frame = ws.readDataFrame()
      // A close frame if it got out before the socket was cut, else just the end.
      if (frame != null) assertEquals(1001, frame.closeCode)
      ws.close()
    }
    events.expectNothing()
    // The port is free again at once.
    val again = LanServer(LanServer.Config(port = port, host = "127.0.0.1", webSocketPath = "/ws"))
    assertEquals(port, again.start())
    again.stop()
  }

  @Test
  fun `stop is not held up by a phone that is not reading`() = serving({ it.copy(maxQueuedBytes = 64L * 1024 * 1024) }) { server, port ->
    RawWebSocket(port).use {
      val id = events.next<Event.Open>().id
      val state = "s".repeat(64 * 1024)
      repeat(300) { server.send(id, state) }
      val started = System.nanoTime()
      server.stop()
      val elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started)
      assertTrue(elapsedMs < 1_000, "stop took $elapsedMs ms")
    }
  }

  @Test
  fun `a listener that throws does not break the connection`() {
    val throwing = object : LanServer.Listener {
      override fun onMessage(connectionId: String, text: String) {
        events.onMessage(connectionId, text)
        throw IllegalStateException("game code blew up")
      }
    }
    withServer(throwing, { it.copy(webSocketPath = "/ws") }) { _, port ->
      RawWebSocket(port).use { ws ->
        ws.sendText("one")
        ws.sendText("two")
        assertEquals("one", events.next<Event.Message>().text)
        assertEquals("two", events.next<Event.Message>().text)
      }
    }
  }

  @Test
  fun `serves files and WebSocket on one port when given both`() {
    val root = java.nio.file.Files.createTempDirectory("couchkit-both").toFile()
    try {
      java.io.File(root, "index.html").writeText("<html>")
      withServer(events, { it.copy(staticRoot = root, webSocketPath = "/ws") }) { _, port ->
        RawHttp(port).use { assertEquals("<html>", it.request("GET", "/").text) }
        RawWebSocket(port).use { assertEquals(101, it.handshake.status) }
      }
    } finally {
      root.deleteRecursively()
    }
  }

  /** A second, independent implementation of the protocol: the JDK's own client. */
  @Test
  fun `interoperates with the JDK WebSocket client`() = serving { server, port ->
    val received = LinkedBlockingQueue<String>()
    val closed = CompletableFuture<Int>()
    val clientListener = object : WebSocket.Listener {
      private val partial = StringBuilder()

      override fun onText(webSocket: WebSocket, data: CharSequence, last: Boolean): CompletionStage<*>? {
        partial.append(data)
        if (last) {
          received.add(partial.toString())
          partial.setLength(0)
        }
        webSocket.request(1)
        return null
      }

      override fun onClose(webSocket: WebSocket, statusCode: Int, reason: String): CompletionStage<*>? {
        closed.complete(statusCode)
        return null
      }
    }
    val client = HttpClient.newHttpClient().newWebSocketBuilder()
      .header("Origin", "http://192.168.1.20:8080")
      .buildAsync(URI("ws://127.0.0.1:$port/ws"), clientListener)
      .get(5, TimeUnit.SECONDS)

    val open = events.next<Event.Open>()
    assertEquals("http://192.168.1.20:8080", open.headers["origin"])

    val big = "{\"state\":\"" + "é".repeat(70_000) + "\"}"
    client.sendText("""{"type":"JOIN"}""", true).get(5, TimeUnit.SECONDS)
    assertEquals("""{"type":"JOIN"}""", events.next<Event.Message>().text)
    client.sendText(big, true).get(5, TimeUnit.SECONDS)
    assertEquals(big, events.next<Event.Message>().text)

    assertTrue(server.send(open.id, big))
    assertEquals(big, received.poll(5, TimeUnit.SECONDS))

    assertTrue(server.close(open.id, 1013, "Server full"))
    assertEquals(1013, closed.get(5, TimeUnit.SECONDS))
    assertEquals(Event.Close(open.id, 1013, "Server full", true), events.next<Event.Close>())
  }

  @Test
  fun `base64 matches the JDK encoder`() {
    for (size in 0..64) {
      val bytes = Random.nextBytes(size)
      assertEquals(Base64.getEncoder().encodeToString(bytes), WebSocketFrames.base64(bytes), "size $size")
    }
  }
}
