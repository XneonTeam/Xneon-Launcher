package org.xneon.launcher

import android.database.MatrixCursor
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import android.webkit.MimeTypeMap
import java.io.File
import java.io.FileNotFoundException

class LauncherDocuments : DocumentsProvider() {
    private val base by lazy { requireNotNull(context).filesDir.resolve("xneonlauncher").canonicalFile }
    private val visible = setOf("minecraft", "intents", "skins", "themes", "mc-servers", "theme-media")
    private val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
        Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED)

    override fun onCreate() = true

    override fun queryRoots(projection: Array<out String>?): MatrixCursor {
        val cursor = MatrixCursor(projection ?: arrayOf(Root.COLUMN_ROOT_ID, Root.COLUMN_DOCUMENT_ID,
            Root.COLUMN_TITLE, Root.COLUMN_FLAGS, Root.COLUMN_ICON))
        cursor.newRow().add(Root.COLUMN_ROOT_ID, "root").add(Root.COLUMN_DOCUMENT_ID, "root")
            .add(Root.COLUMN_TITLE, "Xneon Launcher").add(Root.COLUMN_FLAGS, Root.FLAG_LOCAL_ONLY)
            .add(Root.COLUMN_ICON, requireNotNull(context).applicationInfo.icon)
        return cursor
    }

    private fun resolve(id: String): File {
        if (id == "root") return base
        val path = id.removePrefix("root/")
        if (!id.startsWith("root/") || path.substringBefore('/') !in visible ||
            path.split('/').any { it.isEmpty() || it == "." || it == ".." }) throw FileNotFoundException()
        val file = base.resolve(path)
        if (file.canonicalFile != file || (!file.isDirectory && !file.isFile)) throw FileNotFoundException()
        return file
    }

    private fun MatrixCursor.include(id: String, file: File) {
        val type = if (file.isDirectory) Document.MIME_TYPE_DIR else
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream"
        newRow().add(Document.COLUMN_DOCUMENT_ID, id).add(Document.COLUMN_FLAGS, 0)
            .add(Document.COLUMN_DISPLAY_NAME, if (id == "root") "Xneon Launcher" else file.name)
            .add(Document.COLUMN_MIME_TYPE, type).add(Document.COLUMN_SIZE, if (file.isFile) file.length() else null)
            .add(Document.COLUMN_LAST_MODIFIED, file.lastModified())
    }

    override fun queryDocument(id: String, projection: Array<out String>?) =
        MatrixCursor(projection ?: columns).apply { include(id, resolve(id)) }

    override fun queryChildDocuments(parent: String, projection: Array<out String>?, sortOrder: String?): MatrixCursor {
        val cursor = MatrixCursor(projection ?: columns)
        for (file in resolve(parent).listFiles().orEmpty()) {
            if (parent == "root" && file.name !in visible) continue
            if (file.canonicalFile == file && (file.isDirectory || file.isFile)) cursor.include("$parent/${file.name}", file)
        }
        return cursor
    }

    override fun isChildDocument(parent: String, child: String) = child.startsWith("$parent/") &&
        resolve(child).toPath().startsWith(resolve(parent).toPath())

    override fun findDocumentPath(parent: String?, child: String): DocumentsContract.Path {
        resolve(child)
        val start = parent ?: "root"
        if (start != child && !isChildDocument(start, child)) throw FileNotFoundException()
        val ids = generateSequence(child) { if (it == start) null else it.substringBeforeLast('/') }.toList().reversed()
        return DocumentsContract.Path(if (parent == null) "root" else null, ids)
    }

    override fun openDocument(id: String, mode: String, signal: CancellationSignal?): ParcelFileDescriptor {
        val file = resolve(id)
        if (mode != "r" || !file.isFile) throw FileNotFoundException()
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }
}
