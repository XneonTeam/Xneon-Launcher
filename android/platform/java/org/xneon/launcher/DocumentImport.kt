package org.xneon.launcher

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract as Docs
import android.provider.OpenableColumns
import java.io.File
import java.nio.file.Files
import org.json.JSONArray

internal class DocumentImport(private val context: Context) {
    private val resolver = context.contentResolver
    private var remaining = 16L shl 30
    private var entries = 0

    fun copy(uris: JSONArray, directory: Boolean): JSONArray {
        val cache = context.cacheDir.resolve("launcher-imports")
        cache.mkdirs()
        val now = System.currentTimeMillis()
        cache.listFiles()?.filter { now - it.lastModified() > 86400000L }?.forEach { it.deleteRecursively() }
        val batch = Files.createTempDirectory(cache.toPath(), "batch-").toFile()
        try {
            val paths = JSONArray()
            for (i in 0 until uris.length()) {
                val uri = Uri.parse(uris.getString(i))
                require(uri.scheme == "content")
                val folder = batch.resolve(i.toString()).apply { check(mkdir()) }
                if (directory) {
                    copyTree(uri, Docs.getTreeDocumentId(uri), folder, 0)
                    paths.put(folder.absolutePath)
                } else {
                    val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                        if (it.moveToFirst()) it.getString(0) else null
                    } ?: "document.bin"
                    val file = child(folder, name)
                    copyFile(uri, file)
                    paths.put(file.absolutePath)
                }
            }
            return paths
        } catch (e: Exception) {
            batch.deleteRecursively()
            throw e
        }
    }

    private fun child(parent: File, name: String): File {
        require(name.isNotBlank() && name != "." && name != ".." && '/' !in name && '\\' !in name && '\u0000' !in name)
        require(++entries <= 100000) { "Too many files" }
        return parent.resolve(name)
    }

    private fun copyTree(tree: Uri, id: String, folder: File, depth: Int) {
        require(depth < 64) { "Folder too deep" }
        val children = Docs.buildChildDocumentsUriUsingTree(tree, id)
        val columns = arrayOf(Docs.Document.COLUMN_DOCUMENT_ID, Docs.Document.COLUMN_DISPLAY_NAME, Docs.Document.COLUMN_MIME_TYPE)
        checkNotNull(resolver.query(children, columns, null, null, null)).use { cursor ->
            while (cursor.moveToNext()) {
                val childId = cursor.getString(0)
                val target = child(folder, cursor.getString(1))
                if (cursor.getString(2) == Docs.Document.MIME_TYPE_DIR) {
                    check(target.mkdir())
                    copyTree(tree, childId, target, depth + 1)
                } else copyFile(Docs.buildDocumentUriUsingTree(tree, childId), target)
            }
        }
    }

    private fun copyFile(uri: Uri, target: File) {
        check(target.createNewFile())
        checkNotNull(resolver.openInputStream(uri)).use { input ->
            target.outputStream().use { output ->
                val buffer = ByteArray(65536)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    remaining -= count
                    check(remaining >= 0) { "Import too large" }
                    output.write(buffer, 0, count)
                }
            }
        }
    }
}
