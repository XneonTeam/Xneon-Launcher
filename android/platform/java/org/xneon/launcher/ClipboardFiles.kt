package org.xneon.launcher

import android.content.ClipboardManager
import android.content.Context
import android.provider.OpenableColumns
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/** Читает только URI файлов из буфера по явному действию вставки. */
internal object ClipboardFiles {
    fun capture(context: Context): android.content.ClipData? {
        val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return null
        return clipboard.primaryClip
    }

    fun read(context: Context, clip: android.content.ClipData?): JSONArray {
        if (clip == null) return JSONArray()
        val result = JSONArray()
        val resolver = context.contentResolver
        for (index in 0 until minOf(clip.itemCount, 8)) {
            val uri = clip.getItemAt(index).uri ?: continue
            if (uri.scheme != "content") continue
            try {
                val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                }?.substringAfterLast('/')?.substringAfterLast('\\')?.take(160)?.takeIf { it.isNotBlank() } ?: "clipboard"
                val reportedType = resolver.getType(uri)?.lowercase() ?: ""
                val mime = if (reportedType in setOf("image/png", "image/jpeg", "image/webp", "image/gif")) reportedType else "application/octet-stream"
                val bytes = resolver.openInputStream(uri)?.use { input ->
                    val output = ByteArrayOutputStream()
                    val buffer = ByteArray(65536)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        check(output.size() + count <= 2_000_000) { "Clipboard file is too large" }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray()
                } ?: continue
                result.put(JSONObject().put("name", name)
                    .put("dataUrl", "data:$mime;base64,${Base64.encodeToString(bytes, Base64.NO_WRAP)}"))
            } catch (_: Exception) {
                // Провайдер не выдал разрешение или файл больше допустимого размера.
            }
        }
        return result
    }
}
