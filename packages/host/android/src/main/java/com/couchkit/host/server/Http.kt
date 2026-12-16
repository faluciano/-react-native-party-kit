package com.couchkit.host.server

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction

/** The request line and headers of one HTTP/1.x request. Header names are lower-case. */
internal class HttpRequestHead(
  val method: String,
  val target: String,
  val version: String,
  val headers: Map<String, String>
) {
  /** The path as sent, still percent-encoded, without the query string. */
  val rawPath: String
    get() = target.substringBefore('#').substringBefore('?')

  val query: String
    get() = target.substringBefore('#').substringAfter('?', "")

  fun header(name: String): String? = headers[name]

  /** Whether a comma-separated header (`Connection: keep-alive, Upgrade`) lists `token`. */
  fun headerHasToken(name: String, token: String): Boolean =
    headers[name]?.split(',')?.any { it.trim().equals(token, ignoreCase = true) } == true
}

/** A request this server cannot make sense of; answered with `status` and the connection closed. */
internal class HttpException(val status: Int, message: String) : IOException(message)

internal object Http {
  /** Longest request line plus headers accepted. Browsers send well under 4 KiB here. */
  const val MAX_HEAD_BYTES = 16 * 1024

  /**
   * Reads one request head. Returns `null` when the peer closed the connection
   * before sending anything, which is how an idle keep-alive connection ends.
   */
  fun readHead(input: InputStream): HttpRequestHead? {
    val buffer = ByteArrayOutputStream(512)
    var lineFeeds = 0
    while (true) {
      val byte = input.read()
      if (byte < 0) {
        if (buffer.size() == 0) return null
        throw HttpException(400, "Incomplete request")
      }
      // Blank lines before the request line are allowed and ignored (RFC 9112 2.2).
      if (buffer.size() == 0 && (byte == '\r'.code || byte == '\n'.code)) continue
      buffer.write(byte)
      if (buffer.size() > MAX_HEAD_BYTES) throw HttpException(431, "Request headers too large")
      when (byte) {
        '\n'.code -> if (++lineFeeds == 2) break
        '\r'.code -> Unit
        else -> lineFeeds = 0
      }
    }

    val lines = buffer.toString(Charsets.ISO_8859_1.name()).split('\n').map { it.trimEnd('\r') }
    val requestLine = lines.first().split(' ')
    if (requestLine.size != 3) throw HttpException(400, "Malformed request line")
    val (method, target, version) = requestLine
    if (!version.startsWith("HTTP/1.")) throw HttpException(505, "HTTP version not supported")
    if (method.isEmpty() || !target.startsWith("/")) throw HttpException(400, "Malformed request line")

    val headers = HashMap<String, String>()
    for (line in lines.drop(1)) {
      if (line.isEmpty()) continue
      val colon = line.indexOf(':')
      // A header name followed by whitespace, or a folded line, is a known
      // request-smuggling vector; nothing legitimate sends either.
      if (colon <= 0 || line[0] == ' ' || line[0] == '\t' || line[colon - 1] == ' ') {
        throw HttpException(400, "Malformed header")
      }
      val name = line.substring(0, colon).lowercase()
      val value = line.substring(colon + 1).trim()
      headers[name] = headers[name]?.let { "$it, $value" } ?: value
    }
    return HttpRequestHead(method, target, version, headers)
  }

  /**
   * Decodes `%XX` escapes as UTF-8. Returns `null` for a malformed escape,
   * bytes that are not UTF-8, or an encoded NUL.
   */
  fun percentDecode(value: String): String? {
    val bytes = ByteArrayOutputStream(value.length)
    var index = 0
    while (index < value.length) {
      val char = value[index]
      if (char == '%') {
        if (index + 2 >= value.length) return null
        val high = Character.digit(value[index + 1], 16)
        val low = Character.digit(value[index + 2], 16)
        if (high < 0 || low < 0) return null
        bytes.write(high * 16 + low)
        index += 3
      } else {
        if (char.code > 0x7f) return null
        bytes.write(char.code)
        index += 1
      }
    }
    val decoded = decodeUtf8Strict(bytes.toByteArray()) ?: return null
    return if (decoded.indexOf('\u0000') >= 0) null else decoded
  }

  /** `null` when `bytes` are not well-formed UTF-8. */
  fun decodeUtf8Strict(bytes: ByteArray): String? = try {
    Charsets.UTF_8.newDecoder()
      .onMalformedInput(CodingErrorAction.REPORT)
      .onUnmappableCharacter(CodingErrorAction.REPORT)
      .decode(ByteBuffer.wrap(bytes))
      .toString()
  } catch (_: CharacterCodingException) {
    null
  }

  fun reason(status: Int): String = when (status) {
    101 -> "Switching Protocols"
    200 -> "OK"
    206 -> "Partial Content"
    304 -> "Not Modified"
    400 -> "Bad Request"
    403 -> "Forbidden"
    404 -> "Not Found"
    405 -> "Method Not Allowed"
    416 -> "Range Not Satisfiable"
    426 -> "Upgrade Required"
    431 -> "Request Header Fields Too Large"
    503 -> "Service Unavailable"
    505 -> "HTTP Version Not Supported"
    else -> "Error"
  }

  /** Writes a status line and headers. The caller writes any body and flushes. */
  fun writeHead(output: OutputStream, status: Int, headers: List<Pair<String, String>>) {
    val head = StringBuilder("HTTP/1.1 ").append(status).append(' ').append(reason(status)).append("\r\n")
    for ((name, value) in headers) head.append(name).append(": ").append(value).append("\r\n")
    head.append("\r\n")
    output.write(head.toString().toByteArray(Charsets.ISO_8859_1))
  }

  /** A complete plain-text response. */
  fun writeText(
    output: OutputStream,
    status: Int,
    body: String,
    keepAlive: Boolean,
    includeBody: Boolean = true,
    extraHeaders: List<Pair<String, String>> = emptyList()
  ) {
    val bytes = body.toByteArray(Charsets.UTF_8)
    writeHead(
      output,
      status,
      listOf(
        "Content-Type" to "text/plain; charset=utf-8",
        "Content-Length" to bytes.size.toString(),
        "Connection" to if (keepAlive) "keep-alive" else "close"
      ) + extraHeaders
    )
    if (includeBody) output.write(bytes)
    output.flush()
  }
}
