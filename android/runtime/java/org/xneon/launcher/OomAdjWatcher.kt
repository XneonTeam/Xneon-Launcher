package org.xneon.launcher

import android.os.Process
import android.util.Log
import java.io.File
import java.io.FileOutputStream

/**
 * Держит oom_score_adj дочернего процесса Bun в соответствии с основным процессом приложения.
 *
 * Electrobun запускает Bun через ProcessBuilder, но ActivityManager не знает об этом
 * процессе и не обновляет его adj вместе с приложением. На некоторых прошивках (LDPlayer)
 * дочерний Bun остаётся с oom_score_adj=1000 и LMKD убивает его при нехватке памяти,
 * даже когда приложение на переднем плане или держит foreground-сервис.
 */
object OomAdjWatcher {
    private const val TAG = "XneonOomAdj"
    private const val INTERVAL_MS = 500L

    @Volatile private var started = false

    fun start() {
        if (started) return
        synchronized(this) {
            if (started) return
            started = true
        }
        Thread({ loop() }, "xneon-oom-adj").apply {
            isDaemon = true
            start()
        }
    }

    private fun loop() {
        val myPid = Process.myPid()
        val logged = HashMap<Int, Int>()
        while (true) {
            try {
                val parentAdj = readAdj(myPid)
                if (parentAdj != null) {
                    for (pid in childPids(myPid)) {
                        val current = readAdj(pid) ?: continue
                        if (current == parentAdj) {
                            logged.remove(pid)
                            continue
                        }
                        if (writeAdj(pid, parentAdj)) {
                            if (logged.put(pid, parentAdj) != parentAdj) {
                                Log.i(TAG, "Synced child $pid oom_score_adj $current -> $parentAdj")
                            }
                        } else if (logged.put(pid, Int.MIN_VALUE) == null) {
                            Log.w(TAG, "Cannot update oom_score_adj for child $pid (parent $parentAdj)")
                        }
                    }
                }
            } catch (_: Throwable) {
                // Процесс мог завершиться между чтением /proc и записью — просто пробуем снова.
            }
            try {
                Thread.sleep(INTERVAL_MS)
            } catch (_: InterruptedException) {
                return
            }
        }
    }

    private fun childPids(myPid: Int): List<Int> {
        val names = File("/proc").list() ?: return emptyList()
        val result = ArrayList<Int>()
        for (name in names) {
            val pid = name.toIntOrNull() ?: continue
            if (pid == myPid) continue
            val stat = runCatching { File("/proc/$pid/stat").readText() }.getOrNull() ?: continue
            // Имя процесса в скобках может содержать пробелы и скобки — ищем последнюю ')'.
            val close = stat.lastIndexOf(')')
            if (close < 0 || close + 2 > stat.length) continue
            val fields = stat.substring(close + 2).split(' ')
            val ppid = fields.getOrNull(1)?.toIntOrNull() ?: continue
            if (ppid == myPid) result.add(pid)
        }
        return result
    }

    private fun readAdj(pid: Int): Int? =
        runCatching { File("/proc/$pid/oom_score_adj").readText().trim().toInt() }.getOrNull()

    private fun writeAdj(pid: Int, value: Int): Boolean {
        return runCatching {
            FileOutputStream("/proc/$pid/oom_score_adj").use { stream ->
                stream.write("$value\n".toByteArray(Charsets.US_ASCII))
            }
            true
        }.getOrDefault(false)
    }
}
