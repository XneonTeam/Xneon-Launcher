package org.xneon.launcher

import org.libsdl.app.SDLActivity

import android.app.Activity
import android.os.Bundle
import android.os.Process
import android.os.ResultReceiver
import android.util.Size
import android.view.KeyEvent
import android.view.InputDevice
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.widget.FrameLayout
import com.movtery.inputmap.keycodes.LwjglGlfwKeycode
import org.xneon.launcher.core.bridge.NativeLibraryLoader
import org.xneon.launcher.core.bridge.RuntimeBridge
import org.xneon.launcher.core.context.GlobalContext
import org.xneon.launcher.core.game.input.EfficientAndroidLWJGLKeycode
import org.xneon.launcher.core.game.sdl.SdlBridge
import org.xneon.launcher.core.path.LibPath
import kotlinx.coroutines.*
import org.json.JSONObject
import org.lwjgl.glfw.CallbackBridge
import org.xneon.launcher.runtime.Log
import org.xneon.launcher.runtime.gameFailure
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.atomic.AtomicBoolean

class GameActivity : Activity(), SurfaceHolder.Callback {
    // SDL ищет этот метод через GetMethodID на фактическом классе Activity.
    @androidx.annotation.Keep
    fun messageboxShowMessageBox(flags: Int, title: String?, message: String?, buttonFlags: IntArray?,
                                 buttonIds: IntArray?, buttonTexts: Array<String>?, colors: IntArray?): Int {
        Log.i("SDL", "MessageBox flags=$flags, buttons=${buttonIds?.size}, thread=${Thread.currentThread().name}")
        return SDLActivity.messageboxShowMessageBox(this, flags, title, message,
            buttonFlags, buttonIds, buttonTexts, colors)
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val finished = AtomicBoolean()
    private var started = false
    private lateinit var layout: FrameLayout
    private var controls: GameControls? = null
    private lateinit var receiver: ResultReceiver
    private val commands = object : ResultReceiver(android.os.Handler(android.os.Looper.getMainLooper())) {
        override fun onReceiveResult(code: Int, data: Bundle?) {
            if (code == 143) report("stopped", code)
            if (code == 1 && !finished.get()) data?.getString("controls")?.let { json ->
                val next = GameControls(this@GameActivity, JSONObject(json))
                controls?.let { old -> old.focus(false); layout.removeView(old) }
                controls = next
                layout.addView(next, 1)
                if (hasWindowFocus()) next.focus(true)
            }
        }
    }

    private fun report(stage: String, code: Int? = null, error: String? = null) {
        if (code != null && !finished.compareAndSet(false, true)) return
        receiver.send(code ?: 0, Bundle().apply {
            putString("stage", stage)
            if (stage == "initializing") {
                // Между процессами передаём системный ResultReceiver без анонимного подкласса.
                val parcel = android.os.Parcel.obtain()
                try {
                    commands.writeToParcel(parcel, 0)
                    parcel.setDataPosition(0)
                    putParcelable("commands", ResultReceiver.CREATOR.createFromParcel(parcel))
                } finally {
                    parcel.recycle()
                }
            }
            putBoolean("terminal", code != null)
            putString("error", error)
        })
        if (code != null) runOnUiThread {
            controls?.focus(false)
            finish()
            Process.killProcess(Process.myPid())
        }
    }

    private external fun connectSdlOutput(path: String)

    private fun connectOutput(paths: JSONObject) {
        val root = filesDir.canonicalFile
        for ((name, fd) in listOf("stdout" to 1, "stderr" to 2)) {
            val file = File(paths.getString(name)).canonicalFile
            require(file.name == name && file.parentFile?.parentFile == root &&
                file.parentFile!!.name.startsWith("game-output-") && file.isFile)
            FileOutputStream(file, true).use { android.system.Os.dup2(it.fd, fd) }
            // Bun дочитает файл по своему дескриптору даже после аварии JVM.
            check(file.delete()) { "Cannot unlink $name" }
        }
    }

    private fun fail(e: Throwable) {
        report("failed", 1, gameFailure(e))
    }

    private fun configureDisplay(view: SurfaceView, settings: JSONObject) {
        val mode = settings.getString("resolutionMode")
        requestedOrientation = when (if (mode == "device") "landscape" else settings.getString("orientation")) {
            "sensorLandscape" -> android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            "sensorPortrait" -> android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            "portrait" -> android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            "sensor" -> android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR
            else -> android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        if (settings.getBoolean("fullscreen")) {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                window.setDecorFitsSystemWindows(false)
                window.insetsController?.apply {
                    systemBarsBehavior = android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(android.view.WindowInsets.Type.systemBars())
                }
            } else window.decorView.systemUiVisibility = android.view.View.SYSTEM_UI_FLAG_FULLSCREEN or
                android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        }
        if (getSystemService(android.os.PowerManager::class.java).isSustainedPerformanceModeSupported) {
            window.setSustainedPerformanceMode(settings.getBoolean("sustained"))
        }
        val display = windowManager.defaultDisplay
        val hz = settings.getInt("refreshRate")
        if (hz > 0 || settings.getBoolean("requestMaxRefreshRate")) {
            val modes = display.supportedModes.filter { it.physicalWidth == display.mode.physicalWidth && it.physicalHeight == display.mode.physicalHeight }
            val best = if (hz > 0) modes.minByOrNull { kotlin.math.abs(it.refreshRate - hz) } else modes.maxByOrNull { it.refreshRate }
            if (best != null) window.attributes = window.attributes.apply { preferredDisplayModeId = best.modeId }
        }
        when (mode) {
            "custom" -> view.holder.setFixedSize(settings.getInt("resolutionWidth"), settings.getInt("resolutionHeight"))
            "percentage" -> view.addOnLayoutChangeListener { _, l, t, r, b, _, _, _, _ ->
                val scale = settings.getInt("scale")
                if (r > l && b > t) view.holder.setFixedSize((r-l)*scale/100, (b-t)*scale/100)
            }
        }
    }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        receiver = requireNotNull(intent.getParcelableExtra<ResultReceiver>("receiver"))
        GlobalContext = applicationContext
        report("initializing")
        try {
            val plan = JSONObject(intent.getStringExtra("plan")!!)
            connectOutput(plan.getJSONObject("output"))
            Log.i("Android", "Loading JNI, AWT and exit hook")
            NativeLibraryLoader.loadPojavLib()
            NativeLibraryLoader.loadPojavAWTLib()
            NativeLibraryLoader.loadExitHookLib()
            LibPath.configure(plan.getJSONObject("paths"))
            val sdl = LibPath.nativeDir.resolve("libSDL3.so").absolutePath
            Log.i("SDL", "Loading SDL3")
            System.load(sdl)
            connectSdlOutput(sdl)
            layout = FrameLayout(this)
            val view = SurfaceView(this)
            layout.addView(view)
            view.holder.addCallback(this)
            controls = GameControls(this, plan.getJSONObject("controls"))
            layout.addView(controls)
            setContentView(layout)
            configureDisplay(view, plan.getJSONObject("display"))
        } catch (e: Throwable) { fail(e) }
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        try {
            SdlBridge.prepareSurface(this, holder.surface, layout, holder)
            SdlBridge.setupJNI()
            RuntimeBridge.setupBridgeWindow(holder.surface)
            if (hasWindowFocus()) controls?.focus(true)
        } catch (e: Throwable) { fail(e) }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (finished.get()) return
        CallbackBridge.sendUpdateWindowSize(width, height)
        Log.i("Surface", "Buffer ${width}x$height, display ${windowManager.defaultDisplay.refreshRate} Hz")
        if (started) return
        started = true
        scope.launch {
            try {
                val plan = JSONObject(intent.getStringExtra("plan")!!)
                val launcher = GameSession(this@GameActivity, plan, { code, signal ->
                    report(if (signal) "signal" else "exited", code)
                }) { report("launching-jvm") }
                report("preparing-runtime")
                report("exited", launcher.launch(Size(width, height)))
            } catch (e: Throwable) {
                fail(e)
            }
        }
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        controls?.focus(false)
        if (SdlBridge.beginSurfaceDestroy(holder, holder.surface)) {
            SdlBridge.unregisterSurface(holder.surface)
            RuntimeBridge.releaseBridgeWindow()
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (controls?.imeKey(event) == true) return true
        if (event.isFromSource(InputDevice.SOURCE_GAMEPAD) || event.isFromSource(InputDevice.SOURCE_JOYSTICK))
            return controls?.padKey(event) == true || super.dispatchKeyEvent(event)
        val index = EfficientAndroidLWJGLKeycode.getIndexByKey(event.keyCode)
        if (index < 0) return super.dispatchKeyEvent(event)
        EfficientAndroidLWJGLKeycode.execKey(event, index)
        return true
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        if (event.isFromSource(InputDevice.SOURCE_JOYSTICK)) return controls?.padMotion(event) == true
        if (event.isFromSource(InputDevice.SOURCE_MOUSE)) return controls?.mouse(event) == true
        return super.dispatchGenericMotionEvent(event)
    }

    private var nativeWindowFocused = 0
    private var nativeWindowHovered = 0

    private fun applyNativeWindowState() {
        if (controls == null || finished.get()) return
        CallbackBridge.nativeSetWindowAttrib(LwjglGlfwKeycode.GLFW_FOCUSED, nativeWindowFocused)
        CallbackBridge.nativeSetWindowAttrib(LwjglGlfwKeycode.GLFW_HOVERED, nativeWindowHovered)
    }

    override fun onStart() {
        super.onStart()
        nativeWindowHovered = 1
        applyNativeWindowState()
    }

    override fun onResume() {
        super.onResume()
        nativeWindowFocused = 1
        nativeWindowHovered = 1
        if (hasWindowFocus()) controls?.focus(true)
        applyNativeWindowState()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        nativeWindowFocused = if (hasFocus) 1 else 0
        controls?.focus(hasFocus)
        applyNativeWindowState()
    }

    override fun onPause() {
        nativeWindowFocused = 0
        nativeWindowHovered = 0
        controls?.focus(false)
        applyNativeWindowState()
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        nativeWindowHovered = 0
        applyNativeWindowState()
    }

    override fun onDestroy() {
        controls?.focus(false)
        scope.cancel()
        super.onDestroy()
        if (isFinishing && ::receiver.isInitialized) report("stopped", 143)
    }
}
