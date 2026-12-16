package com.couchkit.host.server

internal object MimeTypes {
  private val byExtension = mapOf(
    "html" to "text/html; charset=utf-8",
    "htm" to "text/html; charset=utf-8",
    "js" to "text/javascript; charset=utf-8",
    "mjs" to "text/javascript; charset=utf-8",
    "css" to "text/css; charset=utf-8",
    "json" to "application/json; charset=utf-8",
    "map" to "application/json; charset=utf-8",
    "webmanifest" to "application/manifest+json; charset=utf-8",
    "txt" to "text/plain; charset=utf-8",
    "csv" to "text/csv; charset=utf-8",
    "xml" to "application/xml; charset=utf-8",
    "svg" to "image/svg+xml",
    "png" to "image/png",
    "jpg" to "image/jpeg",
    "jpeg" to "image/jpeg",
    "gif" to "image/gif",
    "webp" to "image/webp",
    "avif" to "image/avif",
    "ico" to "image/x-icon",
    "bmp" to "image/bmp",
    "woff" to "font/woff",
    "woff2" to "font/woff2",
    "ttf" to "font/ttf",
    "otf" to "font/otf",
    "mp3" to "audio/mpeg",
    "wav" to "audio/wav",
    "ogg" to "audio/ogg",
    "oga" to "audio/ogg",
    "opus" to "audio/ogg",
    "m4a" to "audio/mp4",
    "aac" to "audio/aac",
    "flac" to "audio/flac",
    "mp4" to "video/mp4",
    "m4v" to "video/mp4",
    "webm" to "video/webm",
    "mov" to "video/quicktime",
    "wasm" to "application/wasm",
    "pdf" to "application/pdf",
    "glb" to "model/gltf-binary",
    "gltf" to "model/gltf+json"
  )

  fun forFileName(name: String): String {
    val extension = name.substringAfterLast('.', "").lowercase()
    return byExtension[extension] ?: "application/octet-stream"
  }
}
