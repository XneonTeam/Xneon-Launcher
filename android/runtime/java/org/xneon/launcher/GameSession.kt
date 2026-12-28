package org.xneon.launcher

import android.app.Activity
import android.util.Size
import org.xneon.launcher.runtime.Log
import org.xneon.launcher.core.bridge.RuntimeBridge
import org.xneon.launcher.core.game.launch.Launcher
import org.xneon.launcher.core.game.launch.getCacioJavaArgs
import org.xneon.launcher.core.game.multirt.RuntimesManager
import org.xneon.launcher.core.path.LibPath
import org.xneon.launcher.core.path.PathManager
import org.xneon.launcher.core.utils.device.VulkanChecker
import org.json.JSONObject
import org.lwjgl.glfw.CallbackBridge
import java.io.File

internal class GameSession(private val activity: Activity, private val plan: JSONObject,
    onExit: (Int, Boolean) -> Unit, private val starting: () -> Unit) : Launcher(
    onExit = onExit, openPath = {}
) {
    private val renderer = plan.optString("renderer", "opengles2")
    private val graphics = plan.getJSONObject("graphics")
    private val mobile = graphics.getJSONObject("mobileGlues")
    private val sfpew = renderer == "opengles3_mobileglues" && mobile.optBoolean("sfpewLayer") && !graphics.optBoolean("fpeMod")
    private val socket get() = PathManager.DIR_CACHE.resolve(".virgl_test")
    private val wrapper get() = LibPath.nativeDir.resolve("libSimpleFPEWrapper.so").absolutePath
    private val library = when (renderer) {
        "opengles2" -> "libgl4es_114.so"
        "opengles3" -> "libng_gl4es.so"
        "opengles3_mobileglues" -> "libmobileglues.so"
        "gallium_freedreno" -> "libOSMesa_8.so"
        "gallium_panfrost" -> "libOSMesa_2300d.so"
        "gallium_virgl" -> "libOSMesa_2121.so"
        "opengles3_desktopgl_zink_kopper" -> "libglxshim.so"
        else -> error("Unknown renderer")
    }

    private fun strings(key: String) = plan.getJSONArray(key).let { array -> List(array.length()) { array.getString(it) } }

    override suspend fun launch(screenSize: Size): Int {
        PathManager.DIR_GAME = File(plan.getString("gameDir")).canonicalFile
        check(PathManager.DIR_GAME.isDirectory)
        heap = plan.getInt("heap")
        Log.i("Renderer", "$library, $screenSize")
        runtime = RuntimesManager.loadRuntime(LibPath.javaHome)
        check(runtime.javaVersion == plan.getInt("java"))
        lwjglNativesDir = LibPath.lwjglNatives.absolutePath
        val jars = LibPath.lwjglJars
        check(jars.isNotEmpty() && File(lwjglNativesDir, "liblwjgl.so").isFile)
        val cp = strings("classpath")
        CallbackBridge.nativeSetUseInputStackQueue(plan.optBoolean("inputQueue", true))
        val game = strings("gameArgs").toMutableList()
        if (plan.optString("mainClass") == "org.xnlc.legacy.XnlcLegacyLauncher" && game.size >= 5) {
            game[3] = screenSize.width.toString()
            game[4] = screenSize.height.toString()
        } else {
            for ((key, value) in listOf("--width" to screenSize.width, "--height" to screenSize.height)) {
                val inline = game.indexOfFirst { it.startsWith("$key=") }
                if (inline >= 0) {
                    game[inline] = "$key=$value"
                    continue
                }
                val index = game.indexOf(key)
                if (index >= 0 && index + 1 < game.size) game[index + 1] = value.toString()
                else {
                    game.add(key)
                    game.add(value.toString())
                }
            }
        }
        val args = getCacioJavaArgs(screenSize, runtime.javaVersion == 8) + listOf(
            "-Dorg.lwjgl.opengl.libname=${if (sfpew) wrapper else library}", "-cp", (jars + cp).joinToString(":"), plan.getString("mainClass")
        ) + game
        starting()
        return try { launchJvm(activity, args, chdir(), strings("jvmArgs"), screenSize) }
        finally { if (renderer == "gallium_virgl") clearSocket() }
    }

    private fun clearSocket() {
        val stat = try { android.system.Os.lstat(socket.path) } catch (e: android.system.ErrnoException) {
            if (e.errno == android.system.OsConstants.ENOENT) return else throw e
        }
        check(android.system.OsConstants.S_ISSOCK(stat.st_mode) && socket.delete()) { "Cannot clear VirGL socket: $socket" }
    }

    private fun configureVulkan(env: MutableMap<String,String>) {
        val system = graphics.getBoolean("zinkPreferSystemDriver")
        val requested = graphics.getString("vulkanDriver")
        var driver = LibPath.nativeDir.resolve("libvulkan_freedreno.so").takeIf {
            !system && requested == "default turnip" && android.os.Build.VERSION.SDK_INT >= 28 && it.isFile && it.canRead()
        }
        if (graphics.optBoolean("probeVulkan")) {
            val direct = graphics.optBoolean("directVulkan")
            val version = graphics.getString("version")
            var caps = VulkanChecker.probe(driver, PathManager.DIR_CACHE)
            if (driver != null && (caps == null || !caps.usedCustomDriver || direct && caps.missing(version).isNotEmpty())) {
                Log.w("Vulkan", "$requested unavailable or incompatible; fallback to Android system driver")
                driver = null
                caps = VulkanChecker.probe(null, PathManager.DIR_CACHE)
            }
            if (direct || renderer == "opengles3_desktopgl_zink_kopper") checkNotNull(caps) { "Vulkan device unavailable" }
            if (direct) {
                val missing = checkNotNull(caps).missing(version)
                check(missing.isEmpty()) { "Minecraft $version Vulkan: missing ${missing.joinToString()}" }
            }
        }
        if (!system && driver == null) Log.w("Vulkan", "Requested $requested; using Android system driver")
        env["POJAV_ZINK_PREFER_SYSTEM_DRIVER"] = if (driver == null) "1" else "0"
        if (driver != null) {
            env["DRIVER_PATH"] = LibPath.nativeDir.absolutePath
            env["DRIVER_LIB"] = driver.name
            env["DRIVER_GPU"] = "adreno"
        }
    }

    override fun MutableMap<String, String>.putJavaArgs() {
        put("jna.boot.library.path", LibPath.JNA.absolutePath)
    }

    override fun initEnv(screenSize: Size) = super.initEnv(screenSize).apply {
        if (TouchControllerProxy.active) put("TOUCH_CONTROLLER_PROXY_SOCKET", TouchControllerProxy.socketName)
        put("POJAV_RENDERER", renderer)
        put("SDL_OPENGL_LIBRARY", library)
        put("LIBGL_ES", if (renderer == "opengles2") "2" else "3")
        if (renderer == "opengles2") {
            put("LIBGL_MIPMAP", "3")
            put("LIBGL_NOERROR", "1")
            put("LIBGL_NOINTOVLHACK", "1")
            put("LIBGL_NORMALIZE", "1")
        }
        if (renderer == "opengles3") {
            put("LIBGL_USE_MC_COLOR", "1"); put("LIBGL_GL", "31"); put("LIBGL_NORMALIZE", "1"); put("LIBGL_NOERROR", "1")
        }
        if (graphics.getBoolean("shaders") && renderer in setOf("opengles2", "opengles3")) put("LIBGL_VGPU_DUMP", "1")
        configureVulkan(this)
        if (renderer.startsWith("gallium_") || renderer == "opengles3_desktopgl_zink_kopper") {
            put("POJAV_NATIVEDIR", LibPath.nativeDir.absolutePath)
            put("LIB_MESA_NAME", library)
            put("MESA_GLSL_CACHE_DIR", PathManager.DIR_CACHE.absolutePath)
        }
        if (renderer == "gallium_virgl") {
            check(PathManager.DIR_CACHE.canWrite() && socket.path.toByteArray().size < 108) { "Invalid VirGL socket: $socket" }
            clearSocket()
            put("VTEST_SOCKET_NAME", socket.absolutePath)
        }
        val egl = when (library) {
            "libglxshim.so" -> {
                if (graphics.getBoolean("vsyncInZink")) put("POJAV_VSYNC_IN_ZINK", "1")
                put("MESA_LOADER_DRIVER_OVERRIDE", "zink")
                put("MESA_GL_VERSION_OVERRIDE", "4.6")
                put("MESA_GLSL_VERSION_OVERRIDE", "460")
                "libEGL_mesa.so"
            }
            "libmobileglues.so" -> library
            else -> null
        }
        if (egl != null) {
            val eglPath = LibPath.nativeDir.resolve(egl).absolutePath
            // Mesa установлена Core вне APK: по имени JNI может открыть системный EGL вместо неё.
            put("POJAVEXEC_EGL", if (library == "libglxshim.so") eglPath else egl)
            put("SDL_EGL_LIBRARY", eglPath)
        }
        if (renderer == "opengles3_mobileglues") {
            put("LIBGL_EGL", library)
            val dir = activity.filesDir.resolve("mobileglues")
            check(dir.isDirectory || dir.mkdirs())
            val file = android.util.AtomicFile(dir.resolve("config.json"))
            val json = if (file.baseFile.exists()) JSONObject(String(file.readFully(), Charsets.UTF_8)) else JSONObject()
            val managed = android.util.AtomicFile(dir.resolve("launcher-keys"))
            val keys = mobile.keys().asSequence().filterNot { it == "sfpewLayer" || it == "MG_COUNT_LAUNCH" || it.endsWith("Enabled") }.toSortedSet()
            if (managed.baseFile.exists()) String(managed.readFully()).lines().filterNot { it in keys }.forEach { json.remove(it) }
            for (key in keys) json.put(key, mobile.get(key))
            val stream = file.startWrite()
            try {
                stream.write(json.toString().toByteArray())
                file.finishWrite(stream)
            } catch (error: Throwable) { file.failWrite(stream); throw error }
            val index = managed.startWrite()
            try {
                index.write(keys.joinToString("\n").toByteArray())
                managed.finishWrite(index)
            } catch (error: Throwable) { managed.failWrite(index); throw error }
            Log.i("MobileGlues", "enableANGLE=${mobile.optInt("enableANGLE")} sfpew=$sfpew fpeMod=${graphics.optBoolean("fpeMod")}")
            put("MG_DIR_PATH", dir.absolutePath)
            put("MG_COUNT_LAUNCH", if (mobile.getBoolean("MG_COUNT_LAUNCH")) "1" else "0")
            if (sfpew) {
                put("SFPEW_LAYER", "1")
                put("SFPEW_EGL", getValue("SDL_EGL_LIBRARY"))
                if (graphics.getBoolean("sfpewRelaxedContext")) put("SFPEW_RELAXED_CONTEXT", "1")
                put("SDL_OPENGL_LIBRARY", wrapper); put("SDL_EGL_LIBRARY", wrapper)
            }
        }
        plan.optJSONObject("env")?.let { custom ->
            val reserved = setOf("PATH", "LD_LIBRARY_PATH", "LD_PRELOAD", "JAVA_HOME", "TMPDIR", "HOME")
            val prefixes = listOf("DALVIK_", "POJAV", "LIBGL_", "MESA_", "SDL_", "SFPEW_", "DRIVER_", "MG_", "TOUCH_CONTROLLER", "ANDROID_", "JNA_")
            for (key in custom.keys()) {
                if (key in reserved || prefixes.any { key.startsWith(it) }) continue
                put(key, custom.optString(key))
            }
        }
        Log.i("Renderer", filterKeys { it.startsWith("LIBGL_") || it.startsWith("MESA_") || it.startsWith("DRIVER_") || it.startsWith("POJAV") || it.startsWith("SDL_") || it.startsWith("SFPEW_") || it == "VTEST_SOCKET_NAME" || it == "LIB_MESA_NAME" || it == "TOUCH_CONTROLLER_PROXY_SOCKET" }.toString())
    }

    override fun dlopenEngine() {
        super.dlopenEngine()
        if (library == "libglxshim.so") {
            // Android не добавляет каталог загруженной .so в поиск её зависимостей.
            for (name in listOf("libglapi.so", "libEGL_mesa.so", "libzink_dri.so")) {
                check(RuntimeBridge.dlopen(LibPath.nativeDir.resolve(name).absolutePath)) { "Kopper: dlopen $name" }
            }
        }
        check(RuntimeBridge.dlopen(library) || RuntimeBridge.dlopen(findInLdLibPath(library)))
        if (sfpew) check(RuntimeBridge.dlopen(wrapper))
    }

    override fun chdir() = PathManager.DIR_GAME.absolutePath
    override fun exit() = Unit
}
