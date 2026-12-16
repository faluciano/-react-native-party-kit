package com.couchkit.host.server

import java.io.File
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse.BodyHandlers
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class StaticFilesTest {
  private lateinit var parent: File
  private lateinit var www: File

  @BeforeTest
  fun createBundle() {
    parent = Files.createTempDirectory("couchkit-static").toFile()
    www = File(parent, "www").apply { mkdirs() }
    File(www, "index.html").writeText("<!doctype html><title>Controller</title>")
    File(www, "assets").mkdirs()
    File(www, "assets/index-abc123.js").writeText("console.log('controller')")
    File(www, "assets/style.css").writeText("body{margin:0}")
    File(www, "assets/card back.png").writeBytes(byteArrayOf(1, 2, 3))
    File(www, "sounds").mkdirs()
    File(www, "sounds/buzz.mp3").writeBytes(ByteArray(1000) { it.toByte() })
    File(www, "data.unknownext").writeText("?")
    // Outside the served directory: nothing may ever return this.
    File(parent, "secret.txt").writeText("the TV's private files")
  }

  @AfterTest
  fun removeBundle() {
    parent.deleteRecursively()
  }

  private fun <T> serving(block: (RawHttp) -> T): T =
    withServer(configure = { it.copy(staticRoot = www) }) { _, port -> RawHttp(port).use(block) }

  @Test
  fun `serves index html for the root and by name`() = serving { http ->
    for (target in listOf("/", "/index.html", "/index.html?room=ABCD")) {
      val response = http.request("GET", target)
      assertEquals(200, response.status, target)
      assertEquals("text/html; charset=utf-8", response.headers["content-type"])
      assertEquals("<!doctype html><title>Controller</title>", response.text)
    }
  }

  @Test
  fun `sends the right content type for what a Vite build contains`() = serving { http ->
    assertEquals("text/javascript; charset=utf-8", http.request("GET", "/assets/index-abc123.js").headers["content-type"])
    assertEquals("text/css; charset=utf-8", http.request("GET", "/assets/style.css").headers["content-type"])
    assertEquals("audio/mpeg", http.request("GET", "/sounds/buzz.mp3").headers["content-type"])
    assertEquals("application/octet-stream", http.request("GET", "/data.unknownext").headers["content-type"])
  }

  @Test
  fun `decodes percent-encoded names`() = serving { http ->
    val response = http.request("GET", "/assets/card%20back.png")
    assertEquals(200, response.status)
    assertEquals("image/png", response.headers["content-type"])
    assertEquals(listOf<Byte>(1, 2, 3), response.body.toList())
  }

  @Test
  fun `answers 404 for a file that is not there`() = serving { http ->
    assertEquals(404, http.request("GET", "/nope.js").status)
    // A directory without an index.html is not listed.
    assertEquals(404, http.request("GET", "/assets/").status)
  }

  @Test
  fun `never serves a file outside the root`() = serving { http ->
    val attempts = listOf(
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/%2E%2E/secret.txt",
      "/assets/../../secret.txt",
      "/assets/..%2f..%2fsecret.txt",
      "/..%5csecret.txt",
      "/assets/%2e%2e/%2e%2e/secret.txt",
      "//../secret.txt",
      "/%00/../secret.txt",
      "/%zz"
    )
    for (target in attempts) {
      val response = http.request("GET", target)
      assertEquals(404, response.status, target)
      assertTrue("private" !in response.text, target)
    }
  }

  @Test
  fun `does not follow a symlink out of the root`() = serving { http ->
    Files.createSymbolicLink(File(www, "leak.txt").toPath(), File(parent, "secret.txt").toPath())
    assertEquals(404, http.request("GET", "/leak.txt").status)
  }

  @Test
  fun `HEAD sends the headers without the body`() = serving { http ->
    val response = http.request("HEAD", "/sounds/buzz.mp3")
    assertEquals(200, response.status)
    assertEquals("1000", response.headers["content-length"])
    // The connection is still in step: the next response parses cleanly.
    assertEquals(200, http.request("GET", "/index.html").status)
  }

  @Test
  fun `serves byte ranges, which iOS Safari needs for audio`() = serving { http ->
    val whole = ByteArray(1000) { it.toByte() }

    val middle = http.request("GET", "/sounds/buzz.mp3", mapOf("Range" to "bytes=2-5"))
    assertEquals(206, middle.status)
    assertEquals("bytes 2-5/1000", middle.headers["content-range"])
    assertEquals(whole.slice(2..5), middle.body.toList())

    val open = http.request("GET", "/sounds/buzz.mp3", mapOf("Range" to "bytes=990-"))
    assertEquals("bytes 990-999/1000", open.headers["content-range"])
    assertEquals(10, open.body.size)

    val suffix = http.request("GET", "/sounds/buzz.mp3", mapOf("Range" to "bytes=-3"))
    assertEquals("bytes 997-999/1000", suffix.headers["content-range"])

    val clamped = http.request("GET", "/sounds/buzz.mp3", mapOf("Range" to "bytes=0-99999"))
    assertEquals("bytes 0-999/1000", clamped.headers["content-range"])

    val beyond = http.request("GET", "/sounds/buzz.mp3", mapOf("Range" to "bytes=1000-"))
    assertEquals(416, beyond.status)
    assertEquals("bytes */1000", beyond.headers["content-range"])

    // Several ranges, or nonsense, fall back to the whole file.
    assertEquals(200, http.request("GET", "/sounds/buzz.mp3", mapOf("Range" to "bytes=0-1,5-6")).status)
    assertEquals(200, http.request("GET", "/sounds/buzz.mp3", mapOf("Range" to "lines=1-2")).status)
  }

  @Test
  fun `revalidates with an ETag`() = serving { http ->
    val first = http.request("GET", "/assets/style.css")
    val etag = first.headers.getValue("etag")
    assertEquals("no-cache", first.headers["cache-control"])

    val again = http.request("GET", "/assets/style.css", mapOf("If-None-Match" to etag))
    assertEquals(304, again.status)

    File(www, "assets/style.css").writeText("body{margin:0;padding:0}")
    val changed = http.request("GET", "/assets/style.css", mapOf("If-None-Match" to etag))
    assertEquals(200, changed.status)
    assertEquals("body{margin:0;padding:0}", changed.text)
  }

  @Test
  fun `refuses methods other than GET and HEAD`() = serving { http ->
    val response = http.request("DELETE", "/index.html")
    assertEquals(405, response.status)
    assertEquals("GET, HEAD", response.headers["allow"])
    assertTrue(File(www, "index.html").exists())
  }

  @Test
  fun `closes after a request that carries a body`() = serving { http ->
    http.send("POST /index.html HTTP/1.1\r\nHost: tv\r\nContent-Length: 5\r\n\r\nhello")
    val response = http.readResponse()
    assertEquals(405, response.status)
    assertEquals("close", response.headers["connection"])
    assertTrue(http.isClosedByPeer())
  }

  @Test
  fun `answers malformed and oversized requests and closes`() {
    withServer(configure = { it.copy(staticRoot = www) }) { _, port ->
      RawHttp(port).use { http ->
        http.send("NONSENSE\r\n\r\n")
        assertEquals(400, http.readResponse().status)
        assertTrue(http.isClosedByPeer())
      }
      RawHttp(port).use { http ->
        http.send("GET / HTTP/1.1\r\nHost : tv\r\n\r\n")
        assertEquals(400, http.readResponse().status)
      }
      RawHttp(port).use { http ->
        http.send("GET / HTTP/1.1\r\nX-Padding: ${"a".repeat(20_000)}\r\n\r\n")
        assertEquals(431, http.readResponse().status)
      }
      RawHttp(port).use { http ->
        http.send("GET / HTTP/2.0\r\n\r\n")
        assertEquals(505, http.readResponse().status)
      }
    }
  }

  @Test
  fun `drops a connection that goes quiet mid-request`() {
    withServer(configure = { it.copy(staticRoot = www, httpIdleTimeoutMs = 150) }) { _, port ->
      RawHttp(port).use { http ->
        http.send("GET /index.html HTTP/1.1\r\nHost: tv\r\n")
        assertTrue(http.isClosedByPeer())
      }
    }
  }

  @Test
  fun `works with a real HTTP client`() {
    withServer(configure = { it.copy(staticRoot = www) }) { _, port ->
      val client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build()
      val request = HttpRequest.newBuilder(URI("http://127.0.0.1:$port/assets/index-abc123.js")).build()
      repeat(3) {
        val response = client.send(request, BodyHandlers.ofString())
        assertEquals(200, response.statusCode())
        assertEquals("console.log('controller')", response.body())
      }
    }
  }

  @Test
  fun `reports a port that is already in use`() {
    withServer(configure = { it.copy(staticRoot = www) }) { _, port ->
      val second = LanServer(LanServer.Config(port = port, host = "127.0.0.1", staticRoot = www))
      assertFailsWith<IOException> { second.start() }
    }
  }

  @Test
  fun `frees its port when stopped`() {
    val port = withServer(configure = { it.copy(staticRoot = www) }) { _, port -> port }
    val again = LanServer(LanServer.Config(port = port, host = "127.0.0.1", staticRoot = www))
    assertEquals(port, again.start())
    again.stop()
  }

  @Test
  fun `drops connections beyond the socket limit`() {
    withServer(configure = { it.copy(staticRoot = www, maxSockets = 2) }) { _, port ->
      val held = listOf(RawHttp(port), RawHttp(port))
      held.forEach { assertEquals(200, it.request("GET", "/").status) }
      RawHttp(port).use { extra -> assertTrue(extra.isClosedByPeer()) }
      held.forEach { it.close() }
    }
  }

  @Test
  fun `parses ranges`() {
    fun bytes(header: String, length: Long = 100): Pair<Long, Long>? =
      (StaticFiles.parseRange(header, length) as? StaticFiles.RangeResult.Bytes)?.let { it.start to it.endInclusive }
    assertEquals(0L to 0L, bytes("bytes=0-0"))
    assertEquals(10L to 99L, bytes("bytes=10-"))
    assertEquals(0L to 99L, bytes("bytes=-500"))
    assertNull(bytes("bytes=5-2"))
    assertNull(bytes("bytes=abc-"))
    assertTrue(StaticFiles.parseRange("bytes=-0", 100) is StaticFiles.RangeResult.Unsatisfiable)
    assertTrue(StaticFiles.parseRange("bytes=0-", 0) is StaticFiles.RangeResult.Unsatisfiable)
  }
}
