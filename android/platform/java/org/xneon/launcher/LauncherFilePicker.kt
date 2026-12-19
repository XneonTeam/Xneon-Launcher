package org.xneon.launcher

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView

internal class LauncherFilePicker(private val activity: Activity) : WebChromeClient() {
    private val request = 28913
    private var callback: ValueCallback<Array<Uri>>? = null

    override fun onShowFileChooser(view: WebView, result: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
        if (callback != null) return false
        val types = params.acceptTypes.flatMap { it.split(',') }.map { raw ->
            val value = raw.trim().lowercase()
            if ('/' in value) value else MimeTypeMap.getSingleton().getMimeTypeFromExtension(value.removePrefix(".")) ?: "*/*"
        }.distinct()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = types.singleOrNull() ?: "*/*"
            if (types.size > 1 && "*/*" !in types) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
        }
        callback = result
        try {
            activity.startActivityForResult(intent, request)
        } catch (_: ActivityNotFoundException) { cancel() }
        return true
    }

    fun result(code: Int, status: Int, data: Intent?): Boolean {
        if (code != request) return false
        val pending = callback
        callback = null
        val uris = buildSet {
            if (status == Activity.RESULT_OK) {
                data?.data?.let { add(it) }
                data?.clipData?.let { clip ->
                    for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { add(it) }
                }
            }
        }.filter { it.scheme == "content" }
        pending?.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
        return true
    }

    fun cancel() {
        callback?.onReceiveValue(null)
        callback = null
    }
}
