package org.xneon.launcher

import android.app.ActivityManager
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
    private val activity get() = context.activity
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var extracting: Job? = null
    private var reader: NewsReader? = null
    private lateinit var launcherView: android.webkit.WebView
    override fun onWebViewChanged(webView: android.webkit.WebView) {
        reader?.dismiss()
        reader = null
        launcherView = webView
    }
    override fun onDestroy() { scope.cancel(); reader?.dismiss(); reader = null }
    private fun game() = activity.getSystemService(ActivityManager::class.java).runningAppProcesses
        ?.firstOrNull { it.uid == Process.myUid() && it.processName == activity.packageName + ":game" }

    private var pendingUntil = 0L
    private var gameCommands: ResultReceiver? = null
    private var state = JSONObject().put("stage", "idle")
    private fun active() = game() != null || SystemClock.elapsedRealtime() < pendingUntil
    override val commands = mapOf<String, (ElectrobunPluginCall) -> Unit>(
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
        "unpack-java" to { call ->
            check(!active() && extracting?.isActive != true) { "Runtime busy" }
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
        }
    )
}
