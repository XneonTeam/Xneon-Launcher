package org.xneon.launcher.core.path

import org.xneon.launcher.core.context.GlobalContext
import java.io.File

object PathManager {
    val DIR_CACHE get() = GlobalContext.cacheDir
    val DIR_NATIVE_LIB get() = GlobalContext.applicationInfo.nativeLibraryDir
    val DIR_FILES_EXTERNAL get() = GlobalContext.filesDir
    lateinit var DIR_GAME: File
}

object LibPath {
    lateinit var javaHome: File
        private set
    lateinit var cacio: File
        private set
    lateinit var nativeDir: File
        private set
    lateinit var JNA: File
        private set
    lateinit var lwjglNatives: File
        private set
    lateinit var lwjglJars: List<String>
        private set

    fun configure(paths: org.json.JSONObject) {
        val root = PathManager.DIR_FILES_EXTERNAL.canonicalFile.toPath()
        fun local(value: String) = File(value).canonicalFile.also {
            require(it.toPath().startsWith(root)) { "Invalid Android component path" }
        }
        fun directory(key: String) = local(paths.getString(key)).also { check(it.isDirectory) { "Missing $key" } }
        javaHome = directory("javaHome")
        cacio = directory("cacio")
        nativeDir = directory("nativeDir")
        JNA = directory("jna")
        lwjglNatives = directory("lwjglNatives")
        val jars = paths.getJSONArray("lwjglJars")
        lwjglJars = List(jars.length()) { index ->
            local(jars.getString(index)).also { check(it.isFile && it.extension == "jar") }.absolutePath
        }
    }

    // Серверу не нужны рендерер и LWJGL: только установленная JRE из filesDir и системные native-библиотеки.
    fun configureServer(javaHome: File) {
        val root = PathManager.DIR_FILES_EXTERNAL.canonicalFile.toPath()
        val home = javaHome.canonicalFile
        require(home.toPath().startsWith(root) && home.isDirectory) { "Invalid Android server Java home" }
        this.javaHome = home
        cacio = home
        val natives = File(PathManager.DIR_NATIVE_LIB)
        nativeDir = natives
        JNA = natives
        lwjglNatives = natives
        lwjglJars = emptyList()
    }
}
