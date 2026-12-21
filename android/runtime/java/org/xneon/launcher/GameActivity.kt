package org.xneon.launcher

import org.libsdl.app.SDLActivity

import android.app.Activity
import android.graphics.SurfaceTexture
import android.os.Build
import android.os.Bundle
import android.os.Process
import android.os.ResultReceiver
import android.util.Size
import android.view.KeyEvent
import android.view.InputDevice
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.widget.FrameLayout
import android.window.OnBackInvokedDispatcher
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
import java.util.concurrent.atomic.AtomicBoolean

class GameActivity : Activity(), SurfaceHolder.Callback, TextureView.SurfaceTextureListener {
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
    private var textureSurface: Surface? = null
    private lateinit var displaySettings: JSONObject
    private lateinit var layout: FrameLayout
    private var controls: GameControls? = null
    private var touchControllerActive = false
    private lateinit var receiver: ResultReceiver
    private val commands = object : ResultReceiver(android.os.Handler(android.os.Looper.getMainLooper())) {
        override fun onReceiveResult(code: Int, data: Bundle?) {
            if (code == 143) report("stopped", code)
            if (code == 1 && !finished.get()) data?.getString("controls")?.let { json ->
                val next = GameControls(this@GameActivity, JSONObject(json), touchControllerActive)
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
                putParcelable("commands", parcelReceiver(commands))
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

    private fun fail(e: Throwable) {
        report("failed", 1, gameFailure(e))
    }

    private fun configureDisplay(view: View, settings: JSONObject) {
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
        if (view !is SurfaceView) return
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
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) {
                handleBack()
            }
        }
        report("initializing")
        try {
            val plan = JSONObject(intent.getStringExtra("plan")!!)
            val controlsConfig = plan.getJSONObject("controls")
            if (controlsConfig.optBoolean("touchController")) {
                touchControllerActive = TouchControllerProxy.start(this)
            }
            connectOutput(filesDir, plan.getJSONObject("output"), "game-output-")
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
            displaySettings = plan.getJSONObject("display")
            // Vulkan через SurfaceView на части устройств поворачивает буфер;
            // для совместимого игрового окна используется TextureView.
            val view = if (plan.getJSONObject("graphics").optBoolean("textureSurface")) {
                TextureView(this).apply { isOpaque = true; surfaceTextureListener = this@GameActivity }
            } else SurfaceView(this).apply { holder.addCallback(this@GameActivity) }
            layout.addView(view)
            controls = GameControls(this, controlsConfig, touchControllerActive)
            layout.addView(controls)
            setContentView(layout)
            GameKeyboard.attach(this, layout) { controls?.requestFocus() }
            TouchControllerTextInput.attach(this, layout) { controls?.requestFocus() }
            configureDisplay(view, displaySettings)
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
        updateSurfaceSize(width, height)
    }

    private fun updateSurfaceSize(width: Int, height: Int) {
        if (finished.get()) return
        if (width <= 0 || height <= 0) return
        CallbackBridge.sendUpdateWindowSize(width, height)
        if (started && SdlBridge.sdlEnabled) SDLActivity.getSDLSurface()?.nativeResize(width, height)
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

    private fun updateTextureSize(texture: SurfaceTexture, width: Int, height: Int) {
        val mode = displaySettings.getString("resolutionMode")
        val scale = displaySettings.getInt("scale")
        val w = when (mode) { "custom" -> displaySettings.getInt("resolutionWidth"); "percentage" -> width * scale / 100; else -> width }
        val h = when (mode) { "custom" -> displaySettings.getInt("resolutionHeight"); "percentage" -> height * scale / 100; else -> height }
        if (w <= 0 || h <= 0) return
        texture.setDefaultBufferSize(w, h)
        updateSurfaceSize(w, h)
    }

    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
        try {
            val surface = Surface(texture)
            textureSurface = surface
            SdlBridge.prepareSurface(this, surface, layout, texture)
            SdlBridge.setupJNI()
            RuntimeBridge.setupBridgeWindow(surface)
            if (hasWindowFocus()) controls?.focus(true)
            updateTextureSize(texture, width, height)
        } catch (e: Throwable) { fail(e) }
    }

    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) {
        updateTextureSize(texture, width, height)
    }

    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
        controls?.focus(false)
        val surface = textureSurface
        if (surface != null && SdlBridge.beginSurfaceDestroy(texture, surface)) {
            if (SdlBridge.sdlEnabled) SDLActivity.getSDLSurface()?.surfaceDestroyed()
            SdlBridge.unregisterSurface(surface)
            RuntimeBridge.releaseBridgeWindow()
            textureSurface = null
            surface.release()
        }
        return true
    }

    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        controls?.focus(false)
        if (SdlBridge.beginSurfaceDestroy(holder, holder.surface)) {
            SdlBridge.unregisterSurface(holder.surface)
            RuntimeBridge.releaseBridgeWindow()
        }
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        // Касания идут и в TouchController через прокси, и в
        // обычный тач-слой (виртуальная мышь и обзор), чтобы работали меню и GUI.
        if (touchControllerActive && ::layout.isInitialized && !event.isFromSource(InputDevice.SOURCE_MOUSE)) {
            val width = layout.width.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
            val height = layout.height.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels
            TouchControllerProxy.handleTouch(event, width, height)
        }
        return super.dispatchTouchEvent(event)
    }

    private fun handleBack() {
        if (finished.get()) return
        // При открытой клавиатуре «Назад» скрывает её,
        // а иначе отправляет игре Escape (закрывает меню/экран, в мире открывает паузу),
        // а не завершает GameActivity.
        if (GameKeyboard.isImeVisible()) {
            if (TouchControllerTextInput.isActive()) TouchControllerTextInput.hideKeyboard()
            else GameKeyboard.hide()
            return
        }
        Log.i("Input", "Back -> Escape")
        CallbackBridge.sendKeyPress(LwjglGlfwKeycode.GLFW_KEY_ESCAPE.toInt())
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        handleBack()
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
        if (!hasFocus) TouchControllerProxy.clearPointers()
        controls?.focus(hasFocus)
        applyNativeWindowState()
    }

    override fun onPause() {
        nativeWindowFocused = 0
        nativeWindowHovered = 0
        TouchControllerProxy.clearPointers()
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
        TouchControllerTextInput.detach()
        GameKeyboard.detach()
        TouchControllerProxy.stop()
        super.onDestroy()
        if (isFinishing && ::receiver.isInitialized) report("stopped", 143)
    }
}
