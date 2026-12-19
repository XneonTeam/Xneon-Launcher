/*
 * Zalith Launcher 2
 * Copyright (C) 2025-2026 MovTery <movtery228@qq.com> and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/gpl-3.0.txt>.
 */

package org.xneon.launcher.core.bridge

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context.CLIPBOARD_SERVICE
import androidx.annotation.Keep
import org.xneon.launcher.core.context.GlobalContext
import org.xneon.launcher.core.game.launch.Launcher
import org.xneon.launcher.core.utils.logging.Logger
import java.io.File

private const val TAG = "RuntimeInvoker"

@Keep
object RuntimeInvoker {
    @JvmStatic
    var staticLauncher: Launcher? = null

    @Keep
    @JvmStatic
    fun openLink(link: String) {
        val uri = android.net.Uri.parse(link)
        if (uri.scheme == "https") runCatching {
            GlobalContext.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, uri))
        }
    }

    @Keep @JvmStatic
    fun querySystemClipboard() {
        (GlobalContext as? Activity)?.let { activity ->
            activity.runOnUiThread {
                val clipData = (activity.getSystemService(CLIPBOARD_SERVICE) as? ClipboardManager)?.primaryClip ?: run {
                    RuntimeBridge.clipboardReceived(null, null)
                    return@runOnUiThread
                }
                val clipItemText = clipData.getItemAt(0).text ?: run {
                    RuntimeBridge.clipboardReceived(null, null)
                    return@runOnUiThread
                }
                RuntimeBridge.clipboardReceived(clipItemText.toString(), "plain")
            }
        }
    }

    @Keep
    @JvmStatic
    fun putClipboardData(data: String, mimeType: String) {
        (GlobalContext as? Activity)?.let { activity ->
            activity.runOnUiThread {
                val clipData = when (mimeType) {
                    "text/plain" -> ClipData.newPlainText("Xneon Launcher", data)
                    "text/html" -> ClipData.newHtmlText("Xneon Launcher", data, data)
                    else -> null
                }
                clipData?.let {
                    (activity.getSystemService(CLIPBOARD_SERVICE) as? ClipboardManager)?.setPrimaryClip(it)
                }
            }
        }
    }

    @Keep
    @JvmStatic
    fun jvmExit(exitCode: Int, isSignal: Boolean) {
        staticLauncher?.exit()
        staticLauncher?.onExit?.invoke(exitCode, isSignal)
        staticLauncher = null
        android.os.Process.killProcess(android.os.Process.myPid())
    }
}
