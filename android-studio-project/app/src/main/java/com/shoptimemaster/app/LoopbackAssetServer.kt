package com.shoptimemaster.app

import android.content.res.AssetManager
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.concurrent.Executors

class LoopbackAssetServer(
    private val assets: AssetManager,
    private val baseAssetDir: String = "www"
) {
    private var serverSocket: ServerSocket? = null
    private val executor = Executors.newCachedThreadPool()

    @Volatile
    private var running = false

    var port: Int = 0
        private set

    fun start(): Int {
        if (running && port > 0) return port
        val socket = try {
            ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 18432))
            }
        } catch (_: Exception) {
            ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0))
            }
        }
        serverSocket = socket
        port = socket.localPort
        running = true

        executor.execute {
            while (running) {
                try {
                    val client = socket.accept()
                    executor.execute { handleClient(client) }
                } catch (_: Exception) {
                    if (!running) break
                }
            }
        }
        return port
    }

    fun stop() {
        running = false
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
        executor.shutdownNow()
    }

    private fun handleClient(client: Socket) {
        client.use { sock ->
            sock.soTimeout = 5000
            val input = BufferedInputStream(sock.getInputStream())
            val reqLine = readLine(input) ?: return
            val parts = reqLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val rawTarget = parts[1]

            // Drain request headers
            while (true) {
                val h = readLine(input) ?: break
                if (h.isEmpty()) break
            }

            if (method != "GET" && method != "HEAD") {
                writeResponse(sock, 405, "Method Not Allowed", "text/plain; charset=utf-8", ByteArray(0))
                return
            }

            val pathOnly = rawTarget.substringBefore("?").substringBefore("#")
            val decoded = try {
                URLDecoder.decode(pathOnly, "UTF-8")
            } catch (_: Exception) {
                pathOnly
            }

            val sanitized = decoded
                .replace("\\", "/")
                .split("/")
                .filter { it.isNotEmpty() && it != "." && it != ".." }
                .joinToString("/")

            val relPath = if (sanitized.isEmpty()) "index.html" else sanitized
            var resolvedPath = "$baseAssetDir/$relPath"
            var body = openAssetBytes(resolvedPath)

            if (body == null) {
                // SPA fallback for client routes
                resolvedPath = "$baseAssetDir/index.html"
                body = openAssetBytes(resolvedPath)
            }

            if (body == null) {
                val notFound = "Asset not found".toByteArray(Charsets.UTF_8)
                writeResponse(sock, 404, "Not Found", "text/plain; charset=utf-8", notFound)
                return
            }

            val mime = guessMimeType(resolvedPath)
            val payload = if (method == "HEAD") ByteArray(0) else body
            writeResponse(sock, 200, "OK", mime, payload, body.size)
        }
    }

    private fun openAssetBytes(assetPath: String): ByteArray? {
        return try {
            assets.open(assetPath).use { stream ->
                readAllBytes(stream)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun readAllBytes(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16384)
        while (true) {
            val n = input.read(buf)
            if (n <= 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    private fun readLine(input: BufferedInputStream): String? {
        val sb = StringBuilder()
        var any = false
        while (true) {
            val b = input.read()
            if (b == -1) return if (any) sb.toString() else null
            any = true
            if (b == '\n'.code) break
            if (b != '\r'.code) sb.append(Char(b))
        }
        return sb.toString()
    }

    private fun writeResponse(
        sock: Socket,
        status: Int,
        reason: String,
        contentType: String,
        body: ByteArray,
        contentLength: Int = body.size
    ) {
        val headers = buildString {
            append("HTTP/1.1 $status $reason\r\n")
            append("Content-Type: $contentType\r\n")
            append("Content-Length: $contentLength\r\n")
            append("Cache-Control: no-cache\r\n")
            append("Connection: close\r\n")
            append("\r\n")
        }.toByteArray(Charsets.ISO_8859_1)

        val out = sock.getOutputStream()
        out.write(headers)
        if (body.isNotEmpty()) {
            out.write(body)
        }
        out.flush()
    }

    private fun guessMimeType(path: String): String {
        val lower = path.lowercase()
        return when {
            lower.endsWith(".html") -> "text/html; charset=utf-8"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript; charset=utf-8"
            lower.endsWith(".css") -> "text/css; charset=utf-8"
            lower.endsWith(".json") -> "application/json; charset=utf-8"
            lower.endsWith(".webmanifest") -> "application/manifest+json; charset=utf-8"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".ico") -> "image/x-icon"
            lower.endsWith(".woff2") -> "font/woff2"
            lower.endsWith(".woff") -> "font/woff"
            else -> "application/octet-stream"
        }
    }
}
