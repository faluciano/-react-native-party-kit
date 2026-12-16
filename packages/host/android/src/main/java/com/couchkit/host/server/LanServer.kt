package com.couchkit.host.server

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.locks.ReentrantLock

/**
 * The TV's LAN server: static files over HTTP, a WebSocket endpoint, or both
 * on one port. Plain JDK sockets and threads, with no Android dependency, so
 * it runs and is tested on any JVM.
 *
 * One thread accepts, one thread per connection reads, and each WebSocket has
 * a second thread that writes its queued frames, so a phone that stops reading
 * can never stall the caller of [send] or any other phone.
 */
class LanServer(private val config: Config, private val listener: Listener = object : Listener {}) {

  data class Config(
    /** `0` picks a free port; [start] returns the one bound. */
    val port: Int,
    val host: String = "0.0.0.0",
    /** Directory served over HTTP, or `null` for no file serving. */
    val staticRoot: File? = null,
    /** Path that accepts WebSocket upgrades (`"/ws"`), or `null` for none. */
    val webSocketPath: String? = null,
    /** Largest inbound WebSocket message, across all its fragments. */
    val maxMessageBytes: Int = 256 * 1024,
    /** Most TCP connections held at once, of any kind. One more is dropped. */
    val maxSockets: Int = 256,
    /** A WebSocket that has been silent this long is sent a ping. */
    val pingIntervalMs: Int = 30_000,
    /** A WebSocket that has sent nothing, not even a pong, for this long is dropped. */
    val idleTimeoutMs: Int = 90_000,
    /** How long an HTTP connection may sit between requests, or mid-request. */
    val httpIdleTimeoutMs: Int = 15_000,
    /** Most bytes queued for one WebSocket before it is dropped as too slow. */
    val maxQueuedBytes: Long = 8L * 1024 * 1024
  )

  /** Called from server threads, never from the caller's. */
  interface Listener {
    fun onOpen(connectionId: String, path: String, query: String, headers: Map<String, String>) {}
    fun onMessage(connectionId: String, text: String) {}
    fun onClose(connectionId: String, code: Int, reason: String, wasClean: Boolean) {}
    fun onError(connectionId: String?, message: String) {}
  }

  private val staticFiles: StaticFiles? = config.staticRoot?.let { StaticFiles(it) }
  private val sockets: MutableSet<Socket> = ConcurrentHashMap.newKeySet()
  private val connections = ConcurrentHashMap<String, WebSocketConnection>()
  private val nextConnection = AtomicLong()
  private val instanceTag = java.lang.Long.toHexString(System.nanoTime() and 0xFFFFFF)

  @Volatile private var serverSocket: ServerSocket? = null
  @Volatile private var stopped = false
  private var workers: ExecutorService? = null
  private var timer: ScheduledExecutorService? = null

  /**
   * Binds and starts accepting.
   *
   * @return the bound port.
   * @throws IOException if the port cannot be bound (in use, not permitted).
   */
  @Synchronized
  fun start(): Int {
    check(serverSocket == null && !stopped) { "A LanServer starts once" }
    val socket = ServerSocket()
    try {
      socket.reuseAddress = true
      socket.bind(InetSocketAddress(InetAddress.getByName(config.host), config.port), 64)
    } catch (error: IOException) {
      socket.close()
      throw error
    }
    val port = socket.localPort
    workers = Executors.newCachedThreadPool { task ->
      Thread(task, "couchkit-lan-$port").apply { isDaemon = true }
    }
    timer = Executors.newSingleThreadScheduledExecutor { task ->
      Thread(task, "couchkit-lan-$port-timer").apply { isDaemon = true }
    }
    serverSocket = socket
    Thread({ acceptLoop(socket) }, "couchkit-lan-$port-accept").apply { isDaemon = true }.start()
    return port
  }

  /** Stops accepting and drops every connection. No listener call is made after this returns. */
  @Synchronized
  fun stop() {
    if (stopped) return
    stopped = true
    try {
      serverSocket?.close()
    } catch (_: IOException) {
    }
    for (connection in connections.values) connection.sendCloseBestEffort(1001, "Server shutting down")
    connections.clear()
    for (socket in sockets) closeQuietly(socket)
    sockets.clear()
    workers?.shutdownNow()
    timer?.shutdownNow()
  }

  val webSocketCount: Int
    get() = connections.size

  /** Queues a text message. `false` if the connection is gone or too far behind. */
  fun send(connectionId: String, text: String): Boolean =
    connections[connectionId]?.enqueue(WebSocketFrames.encode(WebSocketFrames.TEXT, text.toByteArray(Charsets.UTF_8))) == true

  /** Queues the same text for several connections, encoding it once. Returns how many took it. */
  fun sendToMany(connectionIds: Collection<String>, text: String): Int {
    val frame = WebSocketFrames.encode(WebSocketFrames.TEXT, text.toByteArray(Charsets.UTF_8))
    var delivered = 0
    for (id in connectionIds) if (connections[id]?.enqueue(frame) == true) delivered++
    return delivered
  }

  /** Starts a closing handshake. `false` if there is no such connection. */
  fun close(connectionId: String, code: Int, reason: String): Boolean {
    val connection = connections[connectionId] ?: return false
    connection.close(code, reason)
    return true
  }

  private fun acceptLoop(socket: ServerSocket) {
    while (!stopped) {
      val client = try {
        socket.accept()
      } catch (error: IOException) {
        if (stopped || socket.isClosed) return
        emit { listener.onError(null, "Accept failed: ${error.message}") }
        continue
      }
      if (sockets.size >= config.maxSockets) {
        closeQuietly(client)
        continue
      }
      sockets.add(client)
      try {
        workers?.execute { handle(client) }
      } catch (_: RejectedExecutionException) {
        sockets.remove(client)
        closeQuietly(client)
      }
    }
  }

  private fun handle(client: Socket) {
    try {
      client.tcpNoDelay = true
      client.soTimeout = config.httpIdleTimeoutMs
      val input = BufferedInputStream(client.getInputStream(), 8 * 1024)
      val output = BufferedOutputStream(client.getOutputStream(), 32 * 1024)
      var served = 0
      while (!stopped) {
        val head = try {
          Http.readHead(input)
        } catch (error: HttpException) {
          Http.writeText(output, error.status, error.message ?: "Bad request", keepAlive = false)
          lingerBeforeClose(client, input)
          return
        } ?: return

        if (head.headerHasToken("upgrade", "websocket")) {
          upgrade(client, head, input, output)
          return
        }
        // A body on a request this server has no use for: answer and close
        // rather than guess where the next request starts.
        val hasBody = head.header("transfer-encoding") != null ||
          (head.header("content-length")?.trim()?.toLongOrNull() ?: 0L) != 0L
        val wantsKeepAlive = !hasBody && ++served < MAX_REQUESTS_PER_CONNECTION &&
          !head.headerHasToken("connection", "close") &&
          (head.version != "HTTP/1.0" || head.headerHasToken("connection", "keep-alive"))

        // A write has no timeout of its own, so a phone that requests a file
        // and never reads it would hold this thread and socket for good.
        val guard = timer?.schedule({ closeQuietly(client) }, RESPONSE_DEADLINE_MS, TimeUnit.MILLISECONDS)
        val keepAlive = try {
          if (staticFiles != null) {
            staticFiles.serve(head, output, wantsKeepAlive)
          } else {
            Http.writeText(
              output,
              404,
              "WebSocket server - use ws:// protocol",
              wantsKeepAlive,
              includeBody = head.method != "HEAD"
            )
            wantsKeepAlive
          }
        } finally {
          guard?.cancel(false)
        }
        if (!keepAlive) {
          if (hasBody) lingerBeforeClose(client, input)
          return
        }
      }
    } catch (_: SocketTimeoutException) {
      // Idle keep-alive connection, or a peer that stopped mid-request.
    } catch (_: IOException) {
      // The peer went away.
    } catch (_: RejectedExecutionException) {
      // stop() shut the timer down under this request.
    } catch (error: RuntimeException) {
      emit { listener.onError(null, "Request failed: $error") }
    } finally {
      sockets.remove(client)
      closeQuietly(client)
    }
  }

  private fun upgrade(client: Socket, head: HttpRequestHead, input: InputStream, output: OutputStream) {
    val path = config.webSocketPath
    if (path == null || Http.percentDecode(head.rawPath) != path) {
      Http.writeText(output, 404, "Not found", keepAlive = false)
      return
    }
    val key = head.header("sec-websocket-key")
    if (head.method != "GET" || !head.headerHasToken("connection", "upgrade") ||
      key == null || !WebSocketFrames.isValidKey(key)
    ) {
      Http.writeText(output, 400, "Bad WebSocket handshake", keepAlive = false)
      return
    }
    if (head.header("sec-websocket-version")?.trim() != "13") {
      Http.writeText(
        output,
        426,
        "Unsupported WebSocket version",
        keepAlive = false,
        extraHeaders = listOf("Sec-WebSocket-Version" to "13")
      )
      return
    }
    Http.writeHead(
      output,
      101,
      listOf(
        "Upgrade" to "websocket",
        "Connection" to "Upgrade",
        "Sec-WebSocket-Accept" to WebSocketFrames.acceptKey(key)
      )
    )
    output.flush()

    val id = "$instanceTag-${nextConnection.incrementAndGet()}"
    val connection = WebSocketConnection(id, client, input, output)
    connections[id] = connection
    // After stop() has cleared the map this connection would never be dropped.
    if (stopped) {
      connections.remove(id)
      return
    }
    emit { listener.onOpen(id, path, head.query, head.headers) }
    connection.run()
  }

  /** Listener calls are contained: an exception in one must not take a server thread with it. */
  private inline fun emit(call: () -> Unit) {
    if (stopped) return
    try {
      call()
    } catch (_: RuntimeException) {
    }
  }

  private inner class WebSocketConnection(
    private val id: String,
    private val socket: Socket,
    private val input: InputStream,
    private val output: OutputStream
  ) {
    private val queue = LinkedBlockingQueue<ByteArray>()
    private val queuedBytes = AtomicLong()
    private val finished = AtomicBoolean()
    private val writeLock = ReentrantLock()

    /** Set once a close frame has been queued; nothing else is queued after it. */
    @Volatile private var closeSent = false

    /** The code this side closed with, reported if the peer never answers. */
    @Volatile private var localCloseCode = 0
    @Volatile private var localCloseReason = ""

    private val writer = Thread({ writeLoop() }, "couchkit-lan-ws-$id").apply { isDaemon = true }

    fun enqueue(frame: ByteArray): Boolean {
      if (closeSent || finished.get()) return false
      return offer(frame)
    }

    private fun offer(frame: ByteArray): Boolean {
      if (queuedBytes.addAndGet(frame.size.toLong()) > config.maxQueuedBytes) {
        // The phone is not reading. Buffering without bound would exhaust the
        // TV's memory; dropping the connection lets the phone reconnect and
        // take one fresh state instead of a backlog.
        finish(1013, "Too far behind", wasClean = false)
        return false
      }
      queue.add(frame)
      return true
    }

    /** Sends a close frame and gives the peer a moment to answer before the socket is cut. */
    fun close(code: Int, reason: String) {
      synchronized(this) {
        if (closeSent || finished.get()) return
        localCloseCode = code
        localCloseReason = reason
        closeSent = true
      }
      offer(WebSocketFrames.encodeClose(code, reason))
      try {
        timer?.schedule({ finish(code, reason, wasClean = false) }, CLOSE_GRACE_MS, TimeUnit.MILLISECONDS)
      } catch (_: RejectedExecutionException) {
        finish(code, reason, wasClean = false)
      }
    }

    /** Used by stop(): one write attempt on the caller's thread, no listener call. */
    fun sendCloseBestEffort(code: Int, reason: String) {
      if (!finished.compareAndSet(false, true)) return
      queue.clear()
      queue.add(POISON)
      // If the writer holds the lock it is stuck on a phone that is not
      // reading; that phone must not hold up stop(), so it gets no close frame.
      if (!writeLock.tryLock()) return
      try {
        output.write(WebSocketFrames.encodeClose(code, reason))
        output.flush()
      } catch (_: IOException) {
      } finally {
        writeLock.unlock()
      }
    }

    /** The read loop; returns when the connection is over. */
    fun run() {
      writer.start()
      var lastHeard = System.nanoTime()
      var message: java.io.ByteArrayOutputStream? = null
      var messageIsText = true
      try {
        socket.soTimeout = config.pingIntervalMs
        while (!finished.get()) {
          // Only the wait for a frame's first byte may time out. A timeout
          // later would leave the stream mid-frame, so it ends the connection.
          val first = try {
            input.read()
          } catch (_: SocketTimeoutException) {
            val silentMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - lastHeard)
            if (silentMs >= config.idleTimeoutMs) {
              finish(1006, "No response", wasClean = false)
              return
            }
            if (!closeSent) offer(WebSocketFrames.encode(WebSocketFrames.PING, ByteArray(0)))
            continue
          }
          if (first < 0) {
            finish(1006, "", wasClean = false)
            return
          }
          val buffered = message?.size() ?: 0
          val frame = WebSocketFrames.read(first, input, config.maxMessageBytes - buffered)
          lastHeard = System.nanoTime()

          when (frame.opcode) {
            WebSocketFrames.PING -> if (!closeSent) offer(WebSocketFrames.encode(WebSocketFrames.PONG, frame.payload))
            WebSocketFrames.PONG -> Unit
            WebSocketFrames.CLOSE -> {
              handleClose(frame.payload)
              return
            }
            WebSocketFrames.CONTINUATION -> {
              val pending = message ?: throw WebSocketProtocolException(1002, "Unexpected continuation")
              pending.write(frame.payload)
              if (frame.fin) {
                deliver(pending.toByteArray(), messageIsText)
                message = null
              }
            }
            else -> {
              if (message != null) throw WebSocketProtocolException(1002, "Expected continuation")
              if (frame.fin) {
                deliver(frame.payload, frame.opcode == WebSocketFrames.TEXT)
              } else {
                messageIsText = frame.opcode == WebSocketFrames.TEXT
                message = java.io.ByteArrayOutputStream().also { it.write(frame.payload) }
              }
            }
          }
        }
      } catch (error: WebSocketProtocolException) {
        if (!closeSent) {
          closeSent = true
          offer(WebSocketFrames.encodeClose(error.code, error.message ?: ""))
        }
        // Give the writer a moment to put the close frame on the wire.
        drainBriefly()
        finish(error.code, error.message ?: "", wasClean = false)
      } catch (_: IOException) {
        if (closeSent) finish(localCloseCode, localCloseReason, wasClean = false) else finish(1006, "", wasClean = false)
      } finally {
        finish(1006, "", wasClean = false)
      }
    }

    private fun deliver(payload: ByteArray, isText: Boolean) {
      if (closeSent) return
      // Text must be valid UTF-8 (RFC 6455 8.1). A binary message is handed
      // over as text too, decoded leniently: the protocol is JSON either way.
      val text = if (isText) {
        Http.decodeUtf8Strict(payload) ?: throw WebSocketProtocolException(1007, "Invalid UTF-8")
      } else {
        String(payload, Charsets.UTF_8)
      }
      emit { listener.onMessage(id, text) }
    }

    private fun handleClose(payload: ByteArray) {
      if (payload.size == 1) throw WebSocketProtocolException(1002, "Invalid close frame")
      val code = if (payload.size >= 2) ((payload[0].toInt() and 0xFF) shl 8) or (payload[1].toInt() and 0xFF) else 1005
      val reason = if (payload.size > 2) String(payload, 2, payload.size - 2, Charsets.UTF_8) else ""
      if (closeSent) {
        // The answer to our close: report the code we closed with.
        finish(localCloseCode, localCloseReason, wasClean = true)
        return
      }
      closeSent = true
      offer(WebSocketFrames.encodeClose(if (code == 1005) 1000 else code, ""))
      drainBriefly()
      finish(code, reason, wasClean = true)
    }

    private fun drainBriefly() {
      val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(CLOSE_FLUSH_MS)
      while (queuedBytes.get() > 0 && System.nanoTime() < deadline && !finished.get()) {
        try {
          Thread.sleep(5)
        } catch (_: InterruptedException) {
          Thread.currentThread().interrupt()
          return
        }
      }
    }

    private fun writeLoop() {
      try {
        while (true) {
          val frame = queue.take()
          if (frame === POISON) return
          writeLock.lock()
          try {
            output.write(frame)
            // Flush only when nothing else is waiting, so a burst goes out together.
            if (queue.isEmpty()) output.flush()
          } finally {
            writeLock.unlock()
          }
          queuedBytes.addAndGet(-frame.size.toLong())
        }
      } catch (_: IOException) {
        finish(1006, "", wasClean = false)
      } catch (_: InterruptedException) {
      }
    }

    /** Ends the connection once: frees it, closes the socket, tells the listener. */
    private fun finish(code: Int, reason: String, wasClean: Boolean) {
      if (!finished.compareAndSet(false, true)) return
      connections.remove(id)
      queue.clear()
      queue.add(POISON)
      sockets.remove(socket)
      closeQuietly(socket)
      emit { listener.onClose(id, code, reason, wasClean) }
    }
  }

  /**
   * Closing a socket that still holds unread input makes the kernel send a
   * reset, which can destroy the response before the peer has read it. So
   * after answering a request whose remainder was not read: finish sending,
   * then discard what the peer sends for a moment before closing.
   */
  private fun lingerBeforeClose(client: Socket, input: InputStream) {
    try {
      client.shutdownOutput()
      client.soTimeout = LINGER_MS
      val scratch = ByteArray(4096)
      var discarded = 0
      while (discarded < LINGER_MAX_BYTES) {
        val read = input.read(scratch)
        if (read < 0) return
        discarded += read
      }
    } catch (_: IOException) {
    }
  }

  private fun closeQuietly(socket: Socket) {
    try {
      socket.close()
    } catch (_: IOException) {
    }
  }

  private companion object {
    const val MAX_REQUESTS_PER_CONNECTION = 200

    /** Longest one HTTP response may take to send before its connection is cut. */
    const val RESPONSE_DEADLINE_MS = 120_000L

    /** How long the peer has to answer a close frame before the socket is cut. */
    const val CLOSE_GRACE_MS = 2_000L

    /** How long to wait for a queued close frame to be written. */
    const val CLOSE_FLUSH_MS = 500L

    const val LINGER_MS = 250
    const val LINGER_MAX_BYTES = 256 * 1024

    val POISON = ByteArray(0)
  }
}
