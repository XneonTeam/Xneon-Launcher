package org.xneon.launcher

import android.os.Parcel
import android.os.ResultReceiver
import android.system.Os
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

// Оба процесса (:game и :server) отдают stdout/stderr в файлы, которые Bun
// читает по своему дескриптору даже после аварии JVM.
internal fun connectOutput(root: File, paths: JSONObject, prefix: String) {
    val base = root.canonicalFile
    for ((name, fd) in listOf("stdout" to 1, "stderr" to 2)) {
        val file = File(paths.getString(name)).canonicalFile
        require(file.name == name && file.parentFile?.parentFile == base &&
            file.parentFile!!.name.startsWith(prefix) && file.isFile) { "Invalid $name output path" }
        FileOutputStream(file, true).use { Os.dup2(it.fd, fd) }
        check(file.delete()) { "Cannot unlink $name" }
    }
}

// Между процессами передаём системный ResultReceiver без анонимного подкласса.
internal fun parcelReceiver(receiver: ResultReceiver): ResultReceiver {
    val parcel = Parcel.obtain()
    try {
        receiver.writeToParcel(parcel, 0)
        parcel.setDataPosition(0)
        return ResultReceiver.CREATOR.createFromParcel(parcel)
    } finally {
        parcel.recycle()
    }
}
