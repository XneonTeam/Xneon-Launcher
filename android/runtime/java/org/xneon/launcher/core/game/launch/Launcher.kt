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

package org.xneon.launcher.core.game.launch

import android.content.Context
import android.os.Build
import android.os.LocaleList
import android.system.Os
import android.util.ArrayMap
import androidx.annotation.CallSuper
import android.util.Size
import org.xneon.launcher.core.bridge.RuntimeBridge
import org.xneon.launcher.core.bridge.RuntimeInvoker
import org.xneon.launcher.core.context.GlobalContext
import org.xneon.launcher.core.game.multirt.Runtime
import org.xneon.launcher.core.path.LibPath
import org.xneon.launcher.core.path.PathManager
import org.xneon.launcher.core.utils.logging.Logger
import org.xneon.launcher.core.utils.network.getSystemDnsServerAddresses
import com.oracle.dalvik.VMLauncher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.apache.commons.io.FileUtils
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.TimeZone

private const val TAG = "Launcher"

abstract class Launcher(
    val onExit: (code: Int, isSignal: Boolean) -> Unit,
    val openPath: (folder: File) -> Unit
) {
    lateinit var runtime: Runtime
        protected set

    protected lateinit var lwjglNativesDir: String
    protected var heap = 1024
    private val runtimeHome: String by lazy {
        LibPath.javaHome.absolutePath
    }

    private fun getJavaHome() = if (runtime.isJDK8) "$runtimeHome/jre" else runtimeHome

    abstract suspend fun launch(screenSize: Size): Int
    abstract fun chdir(): String
    abstract fun exit()

    /**
     * 游戏目录（.minecraft），默认为当前选择的游戏目录
     */
    protected open fun getMinecraftPath(): String = chdir()

    /** Каталог для resolv.conf: у сервера нет игрового каталога, пишем в cache. */
    protected open fun getDnsConfigDir(): File = PathManager.DIR_GAME

    protected suspend fun launchJvm(
        context: Context,
        jvmArgs: List<String>,
        userHome: String,
        userArgs: List<String>,
        screenSize: Size,
        useLocalLanguage: Boolean = true
    ): Int {
        RuntimeInvoker.staticLauncher = this

        RuntimeBridge.setLdLibraryPath(getRuntimeLibraryPath())

        setEnv(screenSize)

        Logger.info(TAG, "Loading Java runtime")
        dlopenJavaRuntime()

        dlopenEngine()

        return launchJavaVM(
            context = context,
            jvmArgs = jvmArgs,
            userHome = userHome,
            userArgs = userArgs,
            screenSize = screenSize,
            useLocalLanguage = useLocalLanguage
        )
    }

    //伪 suspend 函数，等待 JVM 的退出代码
    private suspend fun launchJavaVM(
        context: Context,
        jvmArgs: List<String>,
        userHome: String,
        userArgs: List<String>,
        screenSize: Size,
        useLocalLanguage: Boolean
    ): Int {
        val args = getJavaArgs(
            userHome = userHome,
            userArgumentsString = userArgs,
            screenSize = screenSize,
            useLocalLanguage = useLocalLanguage
        ).toMutableList()
        progressFinalUserArgs(args)

        args.addAll(jvmArgs)
        args.add(0, "$runtimeHome/bin/java")

        RuntimeBridge.setupExitMethod(context.applicationContext)
        RuntimeBridge.initializeGameExitHook()
        RuntimeBridge.chdir(chdir())

        val exitCode = VMLauncher.launchJVM(args.toTypedArray())
        return exitCode
    }

    /**
     * 添加 JVM 参数
     */
    protected open fun MutableMap<String, String>.putJavaArgs() {}

    private fun getJavaArgs(
        userHome: String,
        userArgumentsString: List<String>,
        screenSize: Size,
        useLocalLanguage: Boolean
    ): List<String> {
        val userArguments = userArgumentsString.toMutableList()
        val resolvFile = ensureDNSConfig()

        val overridableArguments = mutableMapOf<String, String>().apply {
            put("java.home", getJavaHome())
            put("java.io.tmpdir", PathManager.DIR_CACHE.absolutePath)
            put("jna.boot.library.path", LibPath.JNA.absolutePath)
            put("user.home", userHome)
            if (useLocalLanguage) {
                put("user.language", System.getProperty("user.language") ?: "en")
                put("user.country", Locale.getDefault().country)
            }
            put("user.timezone", TimeZone.getDefault().id)
            put("os.name", "Linux")
            put("os.version", "Android-${Build.VERSION.RELEASE}")
            put("pojav.path.minecraft", getMinecraftPath())
            put("org.lwjgl.vulkan.libname", "libvulkan.so")
            // LWJGL 3.4 的 Library.loadSystem 通过该属性定位 native 库。
            // 指向 per-version natives 目录，保证 3.4.x 游戏加载对应版本的 liblwjgl.so 等。
            put("org.lwjgl.librarypath", lwjglNativesDir)
            put("glfwstub.windowWidth", screenSize.width.toString())
            put("glfwstub.windowHeight", screenSize.height.toString())
            put("glfwstub.initEgl", "false")
            put("ext.net.resolvPath", resolvFile.absolutePath)

            put("log4j2.formatMsgNoLookups", "true")
            // Fix RCE vulnerability of log4j2
            put("java.rmi.server.useCodebaseOnly", "true")
            put("com.sun.jndi.rmi.object.trustURLCodebase", "false")
            put("com.sun.jndi.cosnaming.object.trustURLCodebase", "false")

            put("net.minecraft.clientmodname", "Xneon Launcher")

            // fml
            put("fml.earlyprogresswindow", "false")
            put("fml.ignoreInvalidMinecraftCertificates", "true")
            put("fml.ignorePatchDiscrepancies", "true")

            put("loader.disable_forked_guis", "true")
            put("jdk.lang.Process.launchMechanism", "FORK")

            put("sodium.checks.issue2561", "false")

            put("file.encoding", "UTF-8")
            put("sun.stdout.encoding", "UTF-8")
            put("sun.stderr.encoding", "UTF-8")

            put("cpu.name", getSocName())

            putJavaArgs()
        }.map { entry ->
            "-D${entry.key}=${entry.value}"
        }

        val additionalArguments = overridableArguments.filter { arg ->
            val stripped = arg.substringBefore('=')
            val overridden = userArguments.any { it.substringBefore('=') == stripped }
            if (overridden) {
                Logger.info(TAG, "Skipped incompatible JVM argument")
            }
            !overridden
        }

        userArguments += additionalArguments
        return userArguments
    }

    /**
     * 确保 DNS 配置文件存在
     */
    private fun ensureDNSConfig(): File {
        val resolvFile = File(getDnsConfigDir(), "resolv.conf")
        val servers = buildResolvConfSet()
        Logger.info(TAG, "Using DNS servers for game: $servers")
        val configText = servers.joinToString(separator = "\n") { "nameserver $it" }
        runCatching {
            // 配置文件不存在或内容不一致时覆写一次
            if (!resolvFile.exists() || resolvFile.readText().trim() != configText.trim()) {
                resolvFile.writeText(configText)
            }
        }.onFailure {
            Logger.warning(TAG, "Failed to create resolv.conf", it)
            FileUtils.deleteQuietly(resolvFile)
        }
        return resolvFile
    }

    private fun buildResolvConfSet(): Set<String> {
        return buildSet {
            getSystemDnsServerAddresses()
                // JNDI DNS 的 nameserver 解析无法处理裸 IPv6 地址，仅保留 IPv4
                ?.filterNot { it.contains(':') }
                ?.let { addAll(it) }

            // 按地区获取公共 DNS
            if (LocaleList.getDefault().get(0).displayName != Locale.CHINA.displayName) {
                add("1.1.1.1")
                add("1.0.0.1")
            } else {
                add("223.5.5.5")
                add("119.29.29.29")
            }
        }
    }

    /**
     * @param args 需要进行处理的参数
     * @param ramAllocation 指定内存空间大小
     */
    protected open fun progressFinalUserArgs(
        args: MutableList<String>,
        ramAllocation: Int = heap
    ) {
        if (args.none { it.startsWith("-Xms") }) args.add("-Xms${ramAllocation}M")
        args.purgeArg("-Xmx")
        args.purgeArg("-d32")
        args.purgeArg("-d64")
        args.purgeArg("-Dorg.lwjgl.opengl.libname")
        // Don't let the user specify a custom Freetype library (as the user is unlikely to specify a version compiled for Android)
        args.purgeArg("-Dorg.lwjgl.freetype.libname")
        // Overridden by us to specify the exact number of cores that the android system has

        //Add automatically generated args
        val ramAllocationString = ramAllocation.toString()
        args.add("-Xmx${ramAllocationString}M")

        args.add("-Dorg.lwjgl.openal.libname=${LibPath.nativeDir}/libopenal.so")

        // Force LWJGL to use the Freetype library intended for it, instead of using the one
        // that we ship with Java (since it may be older than what's needed).
        // 始终指向 LWJGL 组件 natives 目录内的库，禁止回退到应用原生 libs 目录（其中不含 LWJGL 系库）
        args.add("-Dorg.lwjgl.freetype.libname=${File(lwjglNativesDir, "libfreetype.so").absolutePath}")

        // Our spirv-cross is compiled shared, so it gets named shared.
        args.add("-Dorg.lwjgl.spvc.libname=spirv-cross-c-shared")

        // We don't have jemalloc for our LWJGL so set the allocator to system to avoid error logs
        args.add("-Dorg.lwjgl.system.allocator=system")

        // Some phones are not using the right number of cores, fix that
        if (args.none { it.startsWith("-XX:ActiveProcessorCount=") }) {
            args.add("-XX:ActiveProcessorCount=${java.lang.Runtime.getRuntime().availableProcessors()}")
        }
        Logger.info(TAG, args.filter { it.matches(Regex("-Xms[0-9]+[MG]|-Xmx[0-9]+[MG]|-XX:ActiveProcessorCount=[0-9]+|-XX:\\+UseSerialGC")) }.joinToString(" "))
    }

    protected fun MutableList<String>.purgeArg(argStart: String) {
        removeIf { arg -> arg.substringBefore('=') == argStart || (argStart == "-Xmx" && arg.startsWith(argStart)) }
    }

    protected fun getJavaLibDir(): String {
        val architecture = runtime.arch?.let { arch ->
            arch
        } ?: throw IOException("Unsupported runtime environment: ${runtime.name}, arch is null!")

        var libDir = "/lib"
        architecture.split("/").forEach { arch ->
            val file = File(runtimeHome, "lib/$arch")
            if (file.exists() && file.isDirectory()) {
                libDir = "/lib/$arch"
            }
        }
        return libDir
    }

    private fun getJvmLibDir(): String {
        val jvmLibDir: String
        val path = (if (runtime.isJDK8) "/jre" else "") + getJavaLibDir()
        val jvmFile = File("$runtimeHome$path/server/libjvm.so")
        jvmLibDir = if (jvmFile.exists()) "/server" else "/client"
        return jvmLibDir
    }

    protected open fun getRuntimeLibraryPath(): String {
        val javaLibDir = getJavaLibDir()
        val jvmLibDir = getJvmLibDir()

        val libName = "lib64"
        val paths = buildList {
            add("$runtimeHome$javaLibDir/jli")
            if (runtime.isJDK8) {
                add("$runtimeHome/jre$javaLibDir$jvmLibDir:$runtimeHome/jre$javaLibDir")
            } else {
                add("$runtimeHome$javaLibDir$jvmLibDir")
            }
            add("/system/$libName")
            add("/vendor/$libName")
            add("/vendor/$libName/hw")
            add("/system_ext/$libName")
            add(LibPath.JNA.absolutePath)
            add(lwjglNativesDir)
            add(PathManager.DIR_NATIVE_LIB)
            add(LibPath.nativeDir.absolutePath)
        }
        return paths.joinToString(":")
    }

    protected fun getLibraryPath(): String {
        val libDirName = "lib64"
        val path = listOfNotNull(
            // per-version LWJGL natives 优先，避免 APK 内旧版 native 抢占
            lwjglNativesDir,
            "/system/$libDirName",
            "/vendor/$libDirName",
            "/vendor/$libDirName/hw",
            "/system_ext/$libDirName",
            PathManager.DIR_NATIVE_LIB, LibPath.nativeDir.absolutePath
        )
        return path.joinToString(":")
    }

    protected fun findInLdLibPath(libName: String): String {
        val path = getLibraryPath()
        return path.split(":").find { libPath ->
            val file = File(libPath, libName)
            file.exists() && file.isFile
        }?.let {
            File(it, libName).absolutePath
        } ?: libName
    }

    private fun locateLibs(path: File): List<File> {
        val children = path.listFiles() ?: return emptyList()
        return children.flatMap { file ->
            when {
                file.isFile && file.name.endsWith(".so") -> listOf(file)
                file.isDirectory -> locateLibs(file)
                else -> emptyList()
            }
        }
    }

    private fun setEnv(screenSize: Size) {
        val envMap = initEnv(screenSize)
        envMap.forEach { (key, value) ->
            runCatching {
                Os.setenv(key, value, true)
            }.onFailure {
                Logger.error(TAG, "Unable to set environment variable.", it)
            }
        }
    }

    @CallSuper
    protected open fun initEnv(screenSize: Size): MutableMap<String, String> {
        val envMap: MutableMap<String, String> = ArrayMap()
        setJavaEnv(
            screenSize = screenSize,
            envMap = { envMap }
        )
        return envMap
    }

    private fun setJavaEnv(
        screenSize: Size,
        envMap: () -> MutableMap<String, String>
    ) {
        val path = listOfNotNull(
            "$runtimeHome/bin",
            Os.getenv("PATH")
        )

        envMap().let { map ->
            // Cacio загружает libpojavexec_awt.so из APK, а не из каталога рендереров XNLC.
            map["POJAV_NATIVEDIR"] = PathManager.DIR_NATIVE_LIB
            map["JAVA_HOME"] = getJavaHome()
            map["HOME"] = PathManager.DIR_FILES_EXTERNAL.absolutePath
            map["TMPDIR"] = PathManager.DIR_CACHE.absolutePath
            map["LD_LIBRARY_PATH"] = getLibraryPath()
            map["PATH"] = path.joinToString(":")
            map["AWTSTUB_WIDTH"] = screenSize.width.toString()
            map["AWTSTUB_HEIGHT"] = screenSize.height.toString()
            map["DALVIK_JAVAVM"] = RuntimeBridge.getJavaVMPointer().toString()
            map["DALVIK_APPLICATION"] = RuntimeBridge.jObjectToString(GlobalContext.applicationContext)
            map["ALSOFT_DRIVERS"] = "opensl"


        }
    }

    private fun dlopenJavaRuntime() {
        var javaLibDir = "$runtimeHome${getJavaLibDir()}"
        val jliLibDir = if (File("$javaLibDir/jli/libjli.so").exists()) "$javaLibDir/jli" else javaLibDir

        if (runtime.isJDK8) {
            javaLibDir = "$runtimeHome/jre${getJavaLibDir()}"
        }
        val jvmLibDir = "$javaLibDir${getJvmLibDir()}"
        RuntimeBridge.dlopen("$jliLibDir/libjli.so")
        RuntimeBridge.dlopen("$jvmLibDir/libjvm.so")
        RuntimeBridge.dlopen("$javaLibDir/libfreetype.so")
        RuntimeBridge.dlopen("$javaLibDir/libverify.so")
        RuntimeBridge.dlopen("$javaLibDir/libjava.so")
        RuntimeBridge.dlopen("$javaLibDir/libnet.so")
        RuntimeBridge.dlopen("$javaLibDir/libnio.so")
        RuntimeBridge.dlopen("$javaLibDir/libawt.so")
        RuntimeBridge.dlopen("$javaLibDir/libawt_headless.so")
        RuntimeBridge.dlopen("$javaLibDir/libfontmanager.so")
        // В JRE 8 libinstrument и libnpt зависят от tinyiconv; порядок обхода каталога не гарантирован.
        locateLibs(File(runtimeHome)).sortedBy { it.name != "libtinyiconv.so" }.forEach { file ->
            RuntimeBridge.dlopen(file.absolutePath)
        }
    }

    @CallSuper
    protected open fun dlopenEngine() {
        RuntimeBridge.dlopen("${LibPath.nativeDir}/libopenal.so")
    }
}

fun getCacioJavaArgs(
    screenSize: Size,
    isJava8: Boolean
): List<String> {
    val argsList: MutableList<String> = ArrayList()

    // Caciocavallo config AWT-enabled version
    argsList.add("-Djava.awt.headless=false")
    argsList.add("-Dcacio.managed.screensize=${screenSize.width}x${screenSize.height}")
    argsList.add("-Dcacio.font.fontmanager=sun.awt.X11FontManager")
    argsList.add("-Dcacio.font.fontscaler=sun.font.FreetypeFontScaler")
    argsList.add("-Dswing.defaultlaf=javax.swing.plaf.nimbus.NimbusLookAndFeel")
    if (isJava8) {
        argsList.add("-Dawt.toolkit=net.java.openjdk.cacio.ctc.CTCToolkit")
        argsList.add("-Djava.awt.graphicsenv=net.java.openjdk.cacio.ctc.CTCGraphicsEnvironment")
    } else {
        argsList.add("-Dawt.toolkit=com.github.caciocavallosilano.cacio.ctc.CTCToolkit")
        argsList.add("-Djava.awt.graphicsenv=com.github.caciocavallosilano.cacio.ctc.CTCGraphicsEnvironment")
        argsList.add("-javaagent:${LibPath.cacio.resolve("cacio-agent.jar").absolutePath}")

        argsList.add("--add-exports=java.desktop/java.awt=ALL-UNNAMED")
        argsList.add("--add-exports=java.desktop/java.awt.peer=ALL-UNNAMED")
        argsList.add("--add-exports=java.desktop/sun.awt.image=ALL-UNNAMED")
        argsList.add("--add-exports=java.desktop/sun.java2d=ALL-UNNAMED")
        argsList.add("--add-exports=java.desktop/java.awt.dnd.peer=ALL-UNNAMED")
        argsList.add("--add-exports=java.desktop/sun.awt=ALL-UNNAMED")
        argsList.add("--add-exports=java.desktop/sun.awt.event=ALL-UNNAMED")
        argsList.add("--add-exports=java.desktop/sun.awt.datatransfer=ALL-UNNAMED")
        argsList.add("--add-exports=java.desktop/sun.font=ALL-UNNAMED")
        argsList.add("--add-exports=java.base/sun.security.action=ALL-UNNAMED")
        argsList.add("--add-opens=java.base/java.util=ALL-UNNAMED")
        argsList.add("--add-opens=java.desktop/java.awt=ALL-UNNAMED")
        argsList.add("--add-opens=java.desktop/sun.font=ALL-UNNAMED")
        argsList.add("--add-opens=java.desktop/sun.java2d=ALL-UNNAMED")
        argsList.add("--add-opens=java.base/java.lang.reflect=ALL-UNNAMED")

        // Opens the java.net package to Arc DNS injector on Java 9+
        argsList.add("--add-opens=java.base/java.net=ALL-UNNAMED")
    }

    val cacioClassPath = StringBuilder()
    cacioClassPath.append("-Xbootclasspath/").append(if (isJava8) "p" else "a")
    val cacioFiles = LibPath.cacio
    cacioFiles.listFiles()?.onEach {
        if (it.name.endsWith(".jar")) cacioClassPath.append(":").append(it.absolutePath)
    }

    argsList.add(cacioClassPath.toString())

    return argsList
}

/**
 * 获取设备 SoC 名称，在 API 31+ 读取系统属性 ro.soc.model，若失败则返回 Build.HARDWARE
 */
fun getSocName(): String {
    return runCatching {
        ProcessBuilder("getprop", "ro.soc.model")
            .start()
            .inputStream
            .bufferedReader()
            .use { reader ->
                reader.readLine()
            }
    }.getOrNull()?.takeIf { it.isNotBlank() } ?: Build.HARDWARE
}
