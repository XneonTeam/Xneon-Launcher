package org.xneon.launcher.core.utils.logging

import org.xneon.launcher.runtime.Log

object Logger {
    fun info(tag: String, msg: String, cause: Throwable? = null) = Log.i(tag, msg, cause)
    fun warning(tag: String, msg: String, cause: Throwable? = null) = Log.w(tag, msg, cause)
    fun error(tag: String, msg: String, cause: Throwable? = null) = Log.e(tag, msg, cause)
}
