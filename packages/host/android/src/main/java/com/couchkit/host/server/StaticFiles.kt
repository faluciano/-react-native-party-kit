package com.couchkit.host.server

import java.io.File
import java.io.OutputStream
import java.io.RandomAccessFile
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Serves the files under one directory: the web controller the phones load.
 *
 * `GET` and `HEAD` only. A request can never reach a file outside the root:
 * `..` segments are refused before the file system is touched, and the
 * resolved path is checked again after symlinks are followed.
 */
internal class StaticFiles(root: File) {
  private val root: File = root.canonicalFile
  private val rootPrefix: String = this.root.path.trimEnd(File.separatorChar) + File.separator

  /** The file a request path names, or `null` if there is none it may have. */
  fun resolve(rawPath: String): File? {
    val decoded = Http.percentDecode(rawPath) ?: return null
    if (!decoded.startsWith("/")) return null
    val segments = ArrayList<String>()
    for (segment in decoded.split('/')) {
      when {
        segment.isEmpty() || segment == "." -> Unit
        segment == ".." || segment.indexOf('\\') >= 0 -> return null
        else -> segments.add(segment)
      }
    }
    var file = if (segments.isEmpty()) root else File(root, segments.joinToString(File.separator))
    if (file.isDirectory) file = File(file, "index.html")
    val canonical = try {
      file.canonicalFile
    } catch (_: Exception) {
      return null
    }
    if (!canonical.path.startsWith(rootPrefix)) return null
    return if (canonical.isFile && canonical.canRead()) canonical else null
  }

  /**
   * Answers one request.
   *
   * @return whether the connection can be kept for another request.
   */
  fun serve(request: HttpRequestHead, output: OutputStream, keepAlive: Boolean): Boolean {
    val isHead = request.method == "HEAD"
    if (request.method != "GET" && !isHead) {
      Http.writeText(output, 405, "Method not allowed", keepAlive, extraHeaders = listOf("Allow" to "GET, HEAD"))
      return keepAlive
    }
    val file = resolve(request.rawPath)
    if (file == null) {
      Http.writeText(output, 404, "Not found", keepAlive, includeBody = !isHead)
      return keepAlive
    }

    val length = file.length()
    val lastModified = file.lastModified()
    val etag = "W/\"${java.lang.Long.toHexString(length)}-${java.lang.Long.toHexString(lastModified)}\""
    val common = listOf(
      "Content-Type" to MimeTypes.forFileName(file.name),
      "ETag" to etag,
      "Last-Modified" to httpDate(lastModified),
      // The controller is replaced on every app update under the same URLs, so
      // a phone must always ask. An unchanged file costs one 304.
      "Cache-Control" to "no-cache",
      "Accept-Ranges" to "bytes",
      "X-Content-Type-Options" to "nosniff",
      "Connection" to if (keepAlive) "keep-alive" else "close"
    )

    if (request.header("if-none-match")?.split(',')?.any { it.trim() == etag || it.trim() == "*" } == true) {
      Http.writeHead(output, 304, common)
      output.flush()
      return keepAlive
    }

    val ifRange = request.header("if-range")
    val rangeHeader = request.header("range").takeIf { ifRange == null || ifRange == etag }
    val range = when (rangeHeader) {
      null -> null
      else -> when (val parsed = parseRange(rangeHeader, length)) {
        RangeResult.Ignore -> null
        RangeResult.Unsatisfiable -> {
          Http.writeHead(
            output,
            416,
            listOf(
              "Content-Range" to "bytes */$length",
              "Content-Length" to "0",
              "Connection" to if (keepAlive) "keep-alive" else "close"
            )
          )
          output.flush()
          return keepAlive
        }
        is RangeResult.Bytes -> parsed
      }
    }

    val start = range?.start ?: 0L
    val count = range?.let { it.endInclusive - it.start + 1 } ?: length
    val headers = common + listOfNotNull(
      "Content-Length" to count.toString(),
      range?.let { "Content-Range" to "bytes ${it.start}-${it.endInclusive}/$length" }
    )
    Http.writeHead(output, if (range == null) 200 else 206, headers)
    if (!isHead) copy(file, start, count, output)
    output.flush()
    return keepAlive
  }

  private fun copy(file: File, start: Long, count: Long, output: OutputStream) {
    RandomAccessFile(file, "r").use { source ->
      source.seek(start)
      val buffer = ByteArray(64 * 1024)
      var remaining = count
      while (remaining > 0) {
        val read = source.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
        // The file shrank after its length was sent; the only honest thing left
        // is to break the connection so the phone does not take a short body.
        if (read < 0) throw java.io.IOException("File changed while being served")
        output.write(buffer, 0, read)
        remaining -= read
      }
    }
  }

  internal sealed class RangeResult {
    /** No usable `Range`: send the whole file. */
    object Ignore : RangeResult()
    object Unsatisfiable : RangeResult()
    class Bytes(val start: Long, val endInclusive: Long) : RangeResult()
  }

  companion object {
    /** One `bytes=` range. Several ranges, or anything unparseable, means the whole file. */
    internal fun parseRange(header: String, length: Long): RangeResult {
      val value = header.trim()
      if (!value.startsWith("bytes=")) return RangeResult.Ignore
      val spec = value.substring(6).trim()
      if (spec.indexOf(',') >= 0) return RangeResult.Ignore
      val dash = spec.indexOf('-')
      if (dash < 0) return RangeResult.Ignore
      val first = spec.substring(0, dash).trim()
      val last = spec.substring(dash + 1).trim()
      if (first.isEmpty()) {
        // "-500": the final 500 bytes.
        val suffix = last.toLongOrNull() ?: return RangeResult.Ignore
        if (suffix <= 0L || length == 0L) return RangeResult.Unsatisfiable
        return RangeResult.Bytes(maxOf(0L, length - suffix), length - 1)
      }
      val start = first.toLongOrNull() ?: return RangeResult.Ignore
      if (start < 0) return RangeResult.Ignore
      if (start >= length) return RangeResult.Unsatisfiable
      val end = if (last.isEmpty()) length - 1 else last.toLongOrNull() ?: return RangeResult.Ignore
      if (end < start) return RangeResult.Ignore
      return RangeResult.Bytes(start, minOf(end, length - 1))
    }

    internal fun httpDate(millis: Long): String {
      val format = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss 'GMT'", Locale.US)
      format.timeZone = TimeZone.getTimeZone("GMT")
      return format.format(Date(millis))
    }
  }
}
