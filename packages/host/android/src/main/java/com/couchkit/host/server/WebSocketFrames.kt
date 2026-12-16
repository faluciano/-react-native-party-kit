package com.couchkit.host.server

import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest

/** A WebSocket failure the peer is told about with a close frame carrying `code`. */
internal class WebSocketProtocolException(val code: Int, message: String) : IOException(message)

internal class WebSocketFrame(val fin: Boolean, val opcode: Int, val payload: ByteArray)

/** RFC 6455 framing, server side: reads masked client frames, writes unmasked ones. */
internal object WebSocketFrames {
  const val CONTINUATION = 0x0
  const val TEXT = 0x1
  const val BINARY = 0x2
  const val CLOSE = 0x8
  const val PING = 0x9
  const val PONG = 0xA

  private const val GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

  /** The `Sec-WebSocket-Accept` value for a client's `Sec-WebSocket-Key`. */
  fun acceptKey(key: String): String {
    val digest = MessageDigest.getInstance("SHA-1").digest((key.trim() + GUID).toByteArray(Charsets.ISO_8859_1))
    return base64(digest)
  }

  /** Whether `key` has the shape a client must send: 16 bytes in base64. */
  fun isValidKey(key: String): Boolean {
    val value = key.trim()
    return value.length == 24 && value.endsWith("==") &&
      value.substring(0, 22).all { BASE64_ALPHABET.indexOf(it) >= 0 }
  }

  private const val BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

  // java.util.Base64 needs Android API 26 and React Native still supports 24.
  internal fun base64(bytes: ByteArray): String {
    val out = StringBuilder((bytes.size + 2) / 3 * 4)
    var index = 0
    while (index < bytes.size) {
      val b0 = bytes[index].toInt() and 0xFF
      val b1 = if (index + 1 < bytes.size) bytes[index + 1].toInt() and 0xFF else -1
      val b2 = if (index + 2 < bytes.size) bytes[index + 2].toInt() and 0xFF else -1
      out.append(BASE64_ALPHABET[b0 ushr 2])
      out.append(BASE64_ALPHABET[((b0 and 0x03) shl 4) or (if (b1 < 0) 0 else b1 ushr 4)])
      out.append(if (b1 < 0) '=' else BASE64_ALPHABET[((b1 and 0x0F) shl 2) or (if (b2 < 0) 0 else b2 ushr 6)])
      out.append(if (b2 < 0) '=' else BASE64_ALPHABET[b2 and 0x3F])
      index += 3
    }
    return out.toString()
  }

  /** One complete, final, unmasked frame. */
  fun encode(opcode: Int, payload: ByteArray): ByteArray {
    val length = payload.size
    val headerSize = when {
      length < 126 -> 2
      length <= 0xFFFF -> 4
      else -> 10
    }
    val frame = ByteArray(headerSize + length)
    frame[0] = (0x80 or opcode).toByte()
    when (headerSize) {
      2 -> frame[1] = length.toByte()
      4 -> {
        frame[1] = 126
        frame[2] = (length ushr 8).toByte()
        frame[3] = length.toByte()
      }
      else -> {
        frame[1] = 127
        // The top four of the eight length bytes stay zero: an array cannot be longer.
        frame[6] = (length ushr 24).toByte()
        frame[7] = (length ushr 16).toByte()
        frame[8] = (length ushr 8).toByte()
        frame[9] = length.toByte()
      }
    }
    System.arraycopy(payload, 0, frame, headerSize, length)
    return frame
  }

  /** A close frame. The reason is cut to fit the 125-byte limit on control frames. */
  fun encodeClose(code: Int, reason: String): ByteArray {
    var text = reason
    var reasonBytes = text.toByteArray(Charsets.UTF_8)
    while (reasonBytes.size > 123) {
      text = text.dropLast(1)
      reasonBytes = text.toByteArray(Charsets.UTF_8)
    }
    val payload = ByteArray(2 + reasonBytes.size)
    payload[0] = (code ushr 8).toByte()
    payload[1] = code.toByte()
    System.arraycopy(reasonBytes, 0, payload, 2, reasonBytes.size)
    return encode(CLOSE, payload)
  }

  /**
   * Reads the rest of a frame whose first byte, `first`, has already been read.
   *
   * @param maxPayload the most payload bytes this frame may carry; a longer one
   *   is refused with 1009 before any of it is read into memory.
   */
  fun read(first: Int, input: InputStream, maxPayload: Int): WebSocketFrame {
    val fin = first and 0x80 != 0
    if (first and 0x70 != 0) throw WebSocketProtocolException(1002, "Reserved bits set")
    val opcode = first and 0x0F
    val second = readByte(input)
    if (second and 0x80 == 0) throw WebSocketProtocolException(1002, "Client frames must be masked")
    var length = (second and 0x7F).toLong()
    val isControl = opcode >= 0x8
    if (isControl) {
      if (!fin || length > 125) throw WebSocketProtocolException(1002, "Invalid control frame")
    } else if (length == 126L) {
      length = ((readByte(input) shl 8) or readByte(input)).toLong()
    } else if (length == 127L) {
      length = 0
      repeat(8) { length = (length shl 8) or readByte(input).toLong() }
      if (length < 0) throw WebSocketProtocolException(1002, "Invalid frame length")
    }
    when (opcode) {
      CONTINUATION, TEXT, BINARY, CLOSE, PING, PONG -> Unit
      else -> throw WebSocketProtocolException(1002, "Unknown opcode")
    }
    if (length > maxPayload) throw WebSocketProtocolException(1009, "Message too big")

    val mask = ByteArray(4)
    readFully(input, mask)
    val payload = ByteArray(length.toInt())
    readFully(input, payload)
    for (index in payload.indices) {
      payload[index] = (payload[index].toInt() xor mask[index and 3].toInt()).toByte()
    }
    return WebSocketFrame(fin, opcode, payload)
  }

  private fun readByte(input: InputStream): Int {
    val value = input.read()
    if (value < 0) throw EOFException()
    return value
  }

  private fun readFully(input: InputStream, target: ByteArray) {
    var offset = 0
    while (offset < target.size) {
      val read = input.read(target, offset, target.size - offset)
      if (read < 0) throw EOFException()
      offset += read
    }
  }
}
