package org.xneon.launcher.runtime

import java.io.FileDescriptor
import java.io.FileOutputStream
import java.io.PrintStream

// Ограничиваем размер сообщения для ResultReceiver и скрываем параметры авторизации.
internal fun gameFailure(error: Throwable): String {
    val trace = error.stackTraceToString().replace(
        Regex("""(?i)(?:--accessToken|--session|access_token|refresh_token|authorization|session id is)\b[^\r\n]*"""),
        "[REDACTED]"
    )
    return "[Android] $trace".take(16384)
}

// В ART System.err пишет в Logcat. Используем напрямую fd 2 процесса :game.
object Log {
    private val err = PrintStream(FileOutputStream(FileDescriptor.err), true, "UTF-8")

    private fun write(level: String, tag: String, message: String?, cause: Throwable? = null) {
        val trace = cause?.let { "\n" + it.stackTraceToString().trimEnd() }.orEmpty()
        err.println("[$level/$tag] $message$trace")
    }

    @JvmStatic fun v(tag: String, message: String?) = write("V", tag, message)
    @JvmStatic fun d(tag: String, message: String?) = write("D", tag, message)
    @JvmStatic @JvmOverloads fun i(tag: String, message: String?, cause: Throwable? = null) = write("I", tag, message, cause)
    @JvmStatic @JvmOverloads fun w(tag: String, message: String?, cause: Throwable? = null) = write("W", tag, message, cause)
    @JvmStatic @JvmOverloads fun e(tag: String, message: String?, cause: Throwable? = null) = write("E", tag, message, cause)
    @JvmStatic fun getStackTraceString(cause: Throwable) = cause.stackTraceToString()
}
