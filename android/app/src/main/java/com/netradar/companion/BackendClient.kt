package com.netradar.companion

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object BackendClient {
    data class UploadResult(
        val ok: Boolean,
        val statusCode: Int,
        val message: String
    )

    fun postScan(baseUrl: String, payload: JSONObject): UploadResult {
        val cleanBase = baseUrl.trim().trimEnd('/')
        if (cleanBase.isEmpty()) {
            return UploadResult(false, 0, "Backend URL is empty.")
        }

        val endpoint = "$cleanBase/api/scans/ingest"
        var conn: HttpURLConnection? = null
        return try {
            val url = URL(endpoint)
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 10000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { r -> r.readText() }
            } ?: ""

            if (code in 200..299) {
                UploadResult(true, code, body)
            } else {
                UploadResult(false, code, "HTTP $code: $body")
            }
        } catch (e: Exception) {
            UploadResult(false, 0, e.message ?: "Connection failed")
        } finally {
            conn?.disconnect()
        }
    }
}
