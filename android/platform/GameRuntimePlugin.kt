package org.xneon.launcher

import android.app.ActivityManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.util.Base64
import android.view.InputDevice
import org.json.JSONArray
import android.content.Intent
import android.os.Process
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ResultReceiver
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import kotlinx.coroutines.*

class GameRuntimePlugin(context: ElectrobunPluginContext) : ElectrobunPlugin(context) {
    init {
        org.xneon.launcher.OomAdjWatcher.start()
        // Worker запускается Bun как файл: Android не предоставляет assets APK
        // обычным файловым путём. Обновляем его до старта основного процесса.
        val worker = File(context.activity.filesDir, "electrobun/workers/scan-worker.js")
        worker.parentFile?.mkdirs()
        context.activity.assets.open("www/bun/workers/scan-worker.js").use { input ->
            val temporary = File(worker.parentFile, "scan-worker.js.tmp")
            temporary.outputStream().use { output -> input.copyTo(output) }
            check(temporary.renameTo(worker)) { "Cannot install scan worker" }
        }
    }
    private val activity get() = context.activity
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var extracting: Job? = null
    private var reader: NewsReader? = null
    private var auth: AuthBrowser? = null
    private var pendingShortcut: String? = null
    private lateinit var launcherView: android.webkit.WebView
    override fun onWebViewChanged(webView: android.webkit.WebView) {
        auth?.dismiss()
        auth = null
        reader?.dismiss()
        reader = null
        launcherView = webView
    }
    override fun onDestroy() { scope.cancel(); auth?.dismiss(); auth = null; reader?.dismiss(); reader = null }
    override fun onCreate(savedState: Bundle?) {
        pendingShortcut = shortcutFrom(activity.intent)
        activity.intent?.removeExtra(SHORTCUT_BUILD)
    }
    override fun onNewIntent(intent: Intent) {
        val name = shortcutFrom(intent) ?: return
        intent.removeExtra(SHORTCUT_BUILD)
        pendingShortcut = name
        context.emit("shortcut", name)
    }
    private fun shortcutFrom(intent: Intent?): String? =
        intent?.getStringExtra(SHORTCUT_BUILD)?.trim()?.takeIf { it.isNotEmpty() }
    private fun shortcutIcon(base64: String): Icon? {
        if (base64.isNotBlank() && base64.length <= 8 * 1024 * 1024) {
            val bytes = runCatching { Base64.decode(base64, Base64.DEFAULT) }.getOrNull()
            val bitmap = bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
            if (bitmap != null) return Icon.createWithBitmap(bitmap)
        }
        val resource = activity.applicationInfo.icon
        return if (resource != 0) Icon.createWithResource(activity, resource) else null
    }
    private fun game() = activity.getSystemService(ActivityManager::class.java).runningAppProcesses
        ?.firstOrNull { it.uid == Process.myUid() && it.processName == activity.packageName + ":game" }
    private fun server() = activity.getSystemService(ActivityManager::class.java).runningAppProcesses
        ?.firstOrNull { it.uid == Process.myUid() && it.processName == activity.packageName + ":server" }

    private var pendingUntil = 0L
    private var gameCommands: ResultReceiver? = null
    private var state = JSONObject().put("stage", "idle")
    private fun active() = game() != null || SystemClock.elapsedRealtime() < pendingUntil
    private var serverPendingUntil = 0L
    private var serverCommands: ResultReceiver? = null
    private var serverState = JSONObject().put("stage", "idle")
    private var serverMissingAt = 0L
    private var serverLiveStage = "starting"
    private var serverMetrics = JSONObject()
    private var activeServerId: String? = null
    private var serverNotification = JSONObject()
    private fun serverActive() = server() != null || SystemClock.elapsedRealtime() < serverPendingUntil

    private fun sendServerNotification(commands: ResultReceiver?, info: JSONObject) {
        if (commands == null || info.length() == 0) return
        val bundle = Bundle().apply {
            putString("xnConnectAddress", info.optString("xnConnectAddress").takeIf { it.isNotBlank() } ?: "")
        }
        runCatching { commands.send(RESULT_SERVER_NOTIFICATION, bundle) }
    }
    override val commands = mapOf<String, (ElectrobunPluginCall) -> Unit>(
        "create-shortcut" to { call ->
            scope.launch {
                try {
                    val name = call.args.optString("name").trim()
                    require(name.isNotEmpty()) { "Build name is required" }
                    require(name.length <= 150) { "Build name is too long" }
                    val manager = activity.getSystemService(ShortcutManager::class.java)
                        ?: throw IllegalStateException("Shortcuts are unavailable")
                    if (!manager.isRequestPinShortcutSupported) {
                        throw IllegalStateException("This launcher does not support pinned shortcuts")
                    }
                    val digest = java.security.MessageDigest.getInstance("SHA-256")
                        .digest(name.toByteArray(Charsets.UTF_8))
                        .joinToString("") { "%02x".format(it) }
                        .take(24)
                    val id = "xneon-build-$digest"
                    val launch = Intent(Intent.ACTION_MAIN)
                        .setClassName(activity.packageName, activity.javaClass.name)
                        .addCategory(Intent.CATEGORY_LAUNCHER)
                        .putExtra(SHORTCUT_BUILD, name)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                    val builder = ShortcutInfo.Builder(activity, id)
                        .setShortLabel(name.take(40))
                        .setLongLabel(name)
                        .setIntent(launch)
                    shortcutIcon(call.args.optString("iconBase64", ""))?.let { builder.setIcon(it) }
                    if (!manager.requestPinShortcut(builder.build(), null)) {
                        throw IllegalStateException("Could not request pinned shortcut")
                    }
                    call.resolve(true)
                } catch (e: Exception) {
                    call.reject(e.message ?: "Cannot create shortcut")
                }
            }
        },
        "pending-shortcut" to { call ->
            val name = pendingShortcut ?: shortcutFrom(activity.intent)
            pendingShortcut = null
            activity.intent?.removeExtra(SHORTCUT_BUILD)
            call.resolve(name)
        },
        "news-reader" to { call ->
            scope.launch {
                try {
                    val id = call.args.getString("id")
                    val current = reader?.takeIf { it.id == id }
                    when (call.args.getString("action")) {
                        "open" -> {
                            reader?.dismiss()
                            val next = NewsReader(launcherView, id, call.args) { call.resolve(it) }
                            reader = next
                            next.show()
                        }
                        "close" -> { current?.dismiss(); if (current != null) reader = null; call.resolve(true) }
                        "resize" -> { current?.resize(call.args.getJSONObject("bounds")); call.resolve(true) }
                        "theme" -> { current?.theme(call.args.getString("script")); call.resolve(true) }
                        else -> call.resolve(false)
                    }
                } catch (e: Exception) {
                    reader?.dismiss()
                    reader = null
                    call.reject(e.message ?: "Cannot open reader")
                }
            }
        },
        "auth-browser" to { call ->
            scope.launch {
                try {
                    val url = call.args.getString("url")
                    val redirectUri = call.args.getString("redirectUri")
                    auth?.dismiss()
                    var created: AuthBrowser? = null
                    val next = AuthBrowser(launcherView, url, redirectUri) { callback ->
                        if (auth === created) auth = null
                        call.resolve(callback ?: "")
                    }
                    created = next
                    auth = next
                    next.show()
                } catch (e: Exception) {
                    val pending = auth
                    auth = null
                    pending?.discard()
                    call.reject(e.message ?: "Cannot open auth browser")
                }
            }
        },
        "open-folder" to { call ->
            scope.launch {
                val id = call.args.optString("id", "root")
                val uri = android.provider.DocumentsContract.buildDocumentUri("${activity.packageName}.documents", id)
                val type = runCatching { activity.contentResolver.getType(uri) }.getOrNull()
                if (type == null) {
                    android.widget.Toast.makeText(activity, android.R.string.unknownName, android.widget.Toast.LENGTH_SHORT).show()
                    call.resolve(false)
                    return@launch
                }
                val intent = Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, type)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                val opened = try {
                    activity.startActivity(Intent.createChooser(intent, null))
                    true
                } catch (_: android.content.ActivityNotFoundException) { false }
                catch (_: SecurityException) { false }
                call.resolve(opened)
            }
        },
        "stage-documents" to { call ->
            scope.launch {
                try {
                    val paths = withContext(Dispatchers.IO) {
                        DocumentImport(activity).copy(call.args.getJSONArray("uris"), call.args.optBoolean("directory"))
                    }
                    call.resolve(paths)
                } catch (error: CancellationException) { throw error }
                catch (error: Exception) { call.reject(error.message ?: "Document import failed") }
            }
        },
        "clipboard-files" to { call ->
            scope.launch {
                try {
                    val clip = ClipboardFiles.capture(activity)
                    val files = withContext(Dispatchers.IO) { ClipboardFiles.read(activity, clip) }
                    call.resolve(files)
                } catch (e: Exception) { call.reject(e.message ?: "Clipboard unavailable") }
            }
        },
        "device" to { call ->
            val pads = InputDevice.getDeviceIds().toList().mapNotNull { InputDevice.getDevice(it) }
                .filter { it.supportsSource(InputDevice.SOURCE_GAMEPAD) || it.supportsSource(InputDevice.SOURCE_JOYSTICK) }
                .map { JSONObject().put("id", it.id).put("descriptor", it.descriptor).put("name", it.name).put("sources", it.sources.toString()) }
            val result = JSONObject().put("gamepads", JSONArray(pads))
            if (!call.args.optBoolean("controllersOnly")) {
                val display = activity.windowManager.defaultDisplay
                val modes = display.supportedModes.map { JSONObject().put("id", it.modeId).put("width", it.physicalWidth)
                    .put("height", it.physicalHeight).put("refreshRate", it.refreshRate.toDouble()) }
                val libs = activity.filesDir.resolve("xneonlauncher/minecraft/android/native").listFiles().orEmpty()
                    .filter { it.isFile && it.canRead() && it.length() > 0 && it.name.endsWith(".so") }.map { it.name }
                result.put("gpu", GraphicsDevice.renderer)
                result.put("modes", JSONArray(modes)).put("refreshRate", display.refreshRate.toDouble())
                    .put("gles", activity.getSystemService(ActivityManager::class.java).deviceConfigurationInfo.reqGlEsVersion)
                    .put("vulkan", activity.packageManager.hasSystemFeature("android.hardware.vulkan.version"))
                    .put("device", android.os.Build.MODEL).put("soc", android.os.Build.HARDWARE).put("libraries", JSONArray(libs))
            }
            call.resolve(result)
        },
        "import-java" to { call ->
            try {
                check(!active() && !serverActive() && extracting?.isActive != true) { "Runtime busy" }
                val root = File(call.args.getString("root")).canonicalFile
                require(root == activity.filesDir.canonicalFile.resolve("xneonlauncher/minecraft/android"))
                val uri = call.args.getString("uri")
                extracting = scope.launch {
                    try {
                        call.resolve(withContext(Dispatchers.IO) { JavaImport.install(activity, root, uri) })
                    } catch (e: CancellationException) { throw e }
                    catch (e: Exception) { call.reject(e.message ?: "Java import failed") }
                }
            } catch (e: Exception) { call.reject(e.message ?: "Java import failed") }
        },
        "delete-java" to { call ->
            try {
                check(!active() && !serverActive() && extracting?.isActive != true) { "Runtime busy" }
                val root = File(call.args.getString("root")).canonicalFile
                require(root == activity.filesDir.canonicalFile.resolve("xneonlauncher/minecraft/android"))
                val name = call.args.getString("name")
                require(name.matches(Regex("(custom-[a-f0-9-]{36}|jre-(8|17|21|25))"))) { "Invalid Java name" }
                val file = root.resolve("runtimes/$name")
                require(file.canonicalFile.parentFile == root.resolve("runtimes").canonicalFile)
                extracting = scope.launch {
                    try { call.resolve(withContext(Dispatchers.IO) {
                        if (name.startsWith("jre-")) root.resolve("runtimes/$name.sha256").delete()
                        file.deleteRecursively()
                    }) }
                    catch (e: Exception) { call.reject(e.message ?: "Java removal failed") }
                }
            } catch (e: Exception) { call.reject(e.message ?: "Java removal failed") }
        },
        "unpack-java" to { call ->
            check(!active() && !serverActive() && extracting?.isActive != true) { "Runtime busy" }
            val major = call.args.getInt("major")
            require(major in listOf(8, 17, 21, 25))
            val revision = call.args.getString("revision")
            require(revision.matches(Regex("[a-f0-9]{40}")))
            val stage = call.args.getString("stage")
            val root = File(call.args.getString("root")).canonicalFile
            require(root == activity.filesDir.canonicalFile.resolve("xneonlauncher/minecraft/android"))
            extracting = scope.launch {
                try {
                    AndroidJavaAdapter.unpack(root,
                        File(activity.applicationInfo.nativeLibraryDir), major, revision, stage)
                    call.resolve(true)
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { call.reject(e.message ?: "Java extraction failed") }
            }
        },
        "running" to { it.resolve(active()) },
        "status" to { call ->
            val alive = active()
            if (!alive && !state.has("code")) state.put("stage", "lost").put("error", "Game process exited unexpectedly")
            call.resolve(state.put("active", alive))
        },
        "controls" to { call ->
            val target = gameCommands
            target?.send(1, Bundle().apply { putString("controls", call.args.getJSONObject("controls").toString()) })
            call.resolve(target != null)
        },
        "stop" to { call ->
            val process = game()
            state = JSONObject().put("stage", "stopped").put("code", 143)
            pendingUntil = 0L
            gameCommands?.send(143, Bundle.EMPTY)
            gameCommands = null
            process?.let { old ->
                Handler(Looper.getMainLooper()).postDelayed({
                    if (game()?.pid == old.pid) Process.killProcess(old.pid)
                }, 1000)
            }
            call.resolve(process != null)
        },
        "launch" to { call ->
            check(!active() && extracting?.isActive != true) { "Game already running or runtime busy" }
            val plan = call.args
            plan.getJSONObject("controls")
            require(plan.getInt("schema") == 2)
            plan.getJSONObject("paths")
            require(plan.getInt("java") in setOf(8, 17, 21, 25))
            require(plan.getString("lwjgl") in setOf("3.3.3", "3.4.1"))
            require(plan.getInt("heap") in 512..65536)
            require(plan.getString("mainClass").matches(Regex("[a-zA-Z_$][a-zA-Z0-9_$.]*")))
            require(plan.getJSONArray("classpath").length() > 0)
            plan.optJSONObject("env")?.let { env ->
                require(env.length() <= 128) { "Too many environment variables" }
                for (key in env.keys()) {
                    require(key.matches(Regex("[A-Za-z_][A-Za-z0-9_]{0,127}"))) { "Invalid environment variable" }
                    val value = env.optString(key)
                    require(value.length <= 4096 && !value.contains('\u0000')) { "Invalid environment value" }
                }
            }
            val current = JSONObject().put("stage", "starting")
            val receiver = object : ResultReceiver(Handler(Looper.getMainLooper())) {
                override fun onReceiveResult(code: Int, data: Bundle) {
                    val commands = data.getParcelable<ResultReceiver>("commands")
                    if (state !== current) {
                        commands?.send(143, Bundle.EMPTY)
                        return
                    }
                    if (commands != null) gameCommands = commands
                    if (data.getBoolean("terminal")) gameCommands = null
                    pendingUntil = 0L
                    current.put("stage", data.getString("stage"))
                    if (data.getBoolean("terminal")) current.put("code", code).put("error", data.getString("error"))
                }
            }
            activity.startActivity(Intent().setClassName(activity, "org.xneon.launcher.GameActivity")
                .putExtra("receiver", receiver).putExtra("plan", plan.toString()))
            state = current
            pendingUntil = SystemClock.elapsedRealtime() + 15000
            call.resolve(true)
        },
        "server-start" to { call ->
            try {
                check(!serverActive() && extracting?.isActive != true) { "Server is already running or runtime busy" }
                val plan = call.args
                require(plan.getInt("schema") == 1) { "Unsupported server plan" }
                require(plan.getInt("java") in setOf(8, 17, 21, 25)) { "Unsupported Java version" }
                val files = activity.filesDir.canonicalFile
                fun localDirectory(value: String) = File(value).canonicalFile.also {
                    require(it.toPath().startsWith(files.toPath()) && it.isDirectory) { "Invalid Android server path" }
                }
                localDirectory(plan.getString("javaHome"))
                localDirectory(plan.getString("serverDir"))
                val args = plan.getJSONArray("args")
                require(args.length() > 0) { "Empty server args" }
                val output = plan.getJSONObject("output")
                for (name in listOf("stdout", "stderr")) {
                    val file = File(output.getString(name)).canonicalFile
                    require(file.isFile && file.name == name && file.parentFile?.parentFile == files &&
                        file.parentFile!!.name.startsWith("server-output-")) { "Invalid server output" }
                }
                val current = JSONObject().put("stage", "starting")
                val receiver = object : ResultReceiver(Handler(Looper.getMainLooper())) {
                    override fun onReceiveResult(code: Int, data: Bundle) {
                        if (code == 2) {
                            serverMetrics = JSONObject()
                                .put("cpuMilliseconds", data.getLong("cpuMilliseconds"))
                                .put("workingSetBytes", data.getLong("workingSetBytes"))
                            return
                        }
                        val commands = data.getParcelable<ResultReceiver>("commands")
                        if (serverState !== current) {
                            commands?.send(143, Bundle.EMPTY)
                            return
                        }
                        if (commands != null) {
                            serverCommands = commands
                            if (activeServerId != null) sendServerNotification(commands, serverNotification)
                        }
                        serverPendingUntil = 0L
                        serverMissingAt = 0L
                        val pid = data.getInt("pid")
                        if (pid > 0) current.put("pid", pid)
                        val stage = data.getString("stage") ?: "unknown"
                        current.put("stage", stage)
                        if (data.getBoolean("terminal")) {
                            serverCommands = null
                            serverMetrics = JSONObject()
                            current.put("code", data.getInt("code")).put("error", data.getString("error"))
                        } else if (stage != "lost") {
                            serverLiveStage = stage
                        }
                    }
                }
                serverCommands = null
                serverMetrics = JSONObject()
                serverMissingAt = 0L
                serverLiveStage = "starting"
                activeServerId = plan.optString("id").takeIf { it.isNotBlank() }
                serverNotification = JSONObject()
                serverState = current
                serverPendingUntil = SystemClock.elapsedRealtime() + 15000
                try {
                    activity.startForegroundService(Intent().setClassName(activity, "org.xneon.launcher.ServerService")
                        .putExtra("receiver", receiver).putExtra("plan", plan.toString()))
                } catch (e: Exception) {
                    serverState = JSONObject().put("stage", "failed").put("code", 1)
                        .put("error", e.message ?: "Cannot start server service")
                    serverPendingUntil = 0L
                    throw e
                }
                call.resolve(true)
            } catch (e: Exception) {
                call.reject(e.message ?: "Cannot start server")
            }
        },
        "server-status" to { call ->
            val alive = serverActive()
            if (alive) {
                serverMissingAt = 0L
                // Процесс на месте — снимаем прежнюю отметку lost, если она была
                // выставлена по кратковременному отсутствию в runningAppProcesses.
                if (!serverState.has("code") && serverState.optString("stage") == "lost") {
                    serverState.put("stage", serverLiveStage)
                }
            } else if (!serverState.has("code")) {
                val now = SystemClock.elapsedRealtime()
                if (serverMissingAt == 0L) serverMissingAt = now
                // Не объявляем сервер пропавшим с первого же опроса: список
                // процессов может быть неполным, а main-процесс — заморожен.
                if (now - serverMissingAt >= SERVER_LOST_GRACE_MS) {
                    serverState.put("stage", "lost").put("error", "Server process exited unexpectedly")
                }
            }
            call.resolve(serverState.put("active", alive))
        },
        "server-command" to { call ->
            val target = serverCommands
            target?.send(1, Bundle().apply { putString("command", call.args.getString("command")) })
            call.resolve(target != null)
        },
        "server-kill" to { call ->
            val process = server()
            serverMissingAt = 0L
            serverLiveStage = "stopped"
            serverState = JSONObject().put("stage", "stopped").put("code", 143)
            serverPendingUntil = 0L
            serverCommands?.send(143, Bundle.EMPTY)
            serverCommands = null
            serverMetrics = JSONObject()
            activeServerId = null
            serverNotification = JSONObject()
            process?.let { old ->
                Handler(Looper.getMainLooper()).postDelayed({
                    if (server()?.pid == old.pid) Process.killProcess(old.pid)
                }, 1000)
            }
            call.resolve(process != null)
        },
        "server-metrics" to { call -> call.resolve(serverMetrics) },
        "server-notify" to { call ->
            val serverId = call.args.optString("serverId")
            if (activeServerId == null || (serverId.isNotBlank() && serverId != activeServerId)) {
                call.resolve(false)
            } else {
                val xnConnectAddress = call.args.optString("xnConnectAddress").takeIf { it.isNotBlank() } ?: ""
                serverNotification = JSONObject().put("xnConnectAddress", xnConnectAddress)
                sendServerNotification(serverCommands, serverNotification)
                call.resolve(serverCommands != null)
            }
        },
        "relay-service-start" to { call ->
            try {
                activity.startForegroundService(Intent().setClassName(activity, "org.xneon.launcher.RelayService"))
                call.resolve(true)
            } catch (e: Exception) {
                call.reject(e.message ?: "Cannot start XN-Connect foreground service")
            }
        },
        "relay-service-stop" to { call ->
            try {
                activity.stopService(Intent().setClassName(activity, "org.xneon.launcher.RelayService"))
                call.resolve(true)
            } catch (e: Exception) {
                call.reject(e.message ?: "Cannot stop XN-Connect foreground service")
            }
        }
    )

    private companion object {
        const val SERVER_LOST_GRACE_MS = 2000L
        const val RESULT_SERVER_NOTIFICATION = 4
        const val SHORTCUT_BUILD = "org.xneon.launcher.SHORTCUT_BUILD"
    }
}
