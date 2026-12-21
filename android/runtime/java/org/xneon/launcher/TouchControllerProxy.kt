package org.xneon.launcher

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.system.Os
import android.util.SparseIntArray
import android.view.MotionEvent
import org.xneon.launcher.runtime.Log
import top.fifthlight.touchcontroller.proxy.client.LauncherProxyClient
import top.fifthlight.touchcontroller.proxy.client.MessageTransport
import top.fifthlight.touchcontroller.proxy.client.PlatformCapability
import top.fifthlight.touchcontroller.proxy.client.android.transport.UnixSocketTransport
import top.fifthlight.touchcontroller.proxy.message.FloatRect
import top.fifthlight.touchcontroller.proxy.message.VibrateMessage
import top.fifthlight.touchcontroller.proxy.message.input.TextInputState

/**
 * Мост к моду TouchController (https://modrinth.com/mod/touchcontroller).
 *
 * Лаунчер создаёт локальный Unix-сокет, сообщает его имя моду через
 * TOUCH_CONTROLLER_PROXY_SOCKET и передаёт касания в нормализованных
 * координатах [0, 1]. Мод сам рисует экранные кнопки и превращает их в ввод игры.
 */
internal object TouchControllerProxy {
    private const val TAG = "TouchController"
    private const val ENV_SOCKET = "TOUCH_CONTROLLER_PROXY_SOCKET"
    private const val SOCKET_NAME = "org.xneon.launcher.touch"
    private const val VIBRATE_DURATION_MS = 100L

    @Volatile
    private var client: LauncherProxyClient? = null
    @Volatile
    private var transport: MessageTransport? = null
    private val pointerIds = SparseIntArray()
    private var nextPointerId = 1

    val socketName: String get() = SOCKET_NAME
    val active: Boolean get() = client != null

    /** Отправляет моду обновлённое состояние текстового поля (Android IME -> TouchController). */
    fun updateTextInputState(state: TextInputState) {
        val proxy = client ?: return
        runCatching { proxy.updateTextInputState(state) }
            .onFailure { Log.w(TAG, "Unable to send text input state", it) }
    }

    private class VibrationHandler(private val vibrator: Vibrator?) : LauncherProxyClient.VibrationHandler {
        override fun vibrate(kind: VibrateMessage.Kind) {
            val device = vibrator ?: return
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    device.vibrate(VibrationEffect.createOneShot(VIBRATE_DURATION_MS, VibrationEffect.DEFAULT_AMPLITUDE))
                } else {
                    @Suppress("DEPRECATION")
                    device.vibrate(VIBRATE_DURATION_MS)
                }
            }.onFailure { Log.w(TAG, "Vibration failed", it) }
        }
    }

    private object TextInputBridge : LauncherProxyClient.InputHandler {
        override fun updateState(textInputState: TextInputState?) {
            TouchControllerTextInput.onState(textInputState)
        }

        override fun updateCursor(cursorRect: FloatRect?) {
            TouchControllerTextInput.onCursor(cursorRect)
        }

        override fun updateArea(inputAreaRect: FloatRect?) {
            TouchControllerTextInput.onArea(inputAreaRect)
        }
    }

    fun start(context: Context): Boolean {
        if (client != null) return true
        synchronized(this) {
            if (client != null) return true
            var opened: MessageTransport? = null
            try {
                val socket = UnixSocketTransport(SOCKET_NAME)
                opened = socket
                Os.setenv(ENV_SOCKET, SOCKET_NAME, true)
                val proxy = LauncherProxyClient(
                    transport = socket,
                    // TEXT_STATUS — ввод текста в поля TouchController через Android IME,
                    // KEYBOARD_SHOW — запрос показать/скрыть системную клавиатуру.
                    capabilities = setOf(PlatformCapability.TEXT_STATUS, PlatformCapability.KEYBOARD_SHOW),
                )
                val vibrator = context.applicationContext.getSystemService(Vibrator::class.java)
                proxy.vibrationHandler = VibrationHandler(vibrator)
                proxy.inputHandler = TextInputBridge
                proxy.keyboardShowHandler = object : LauncherProxyClient.KeyboardShowHandler {
                    override fun showKeyboard() = TouchControllerTextInput.onKeyboardShow(true)
                    override fun hideKeyboard() = TouchControllerTextInput.onKeyboardShow(false)
                }
                proxy.run()
                nextPointerId = 1
                transport = socket
                client = proxy
                Log.i(TAG, "TouchController proxy started on $SOCKET_NAME")
                return true
            } catch (error: Throwable) {
                runCatching { opened?.close() }
                runCatching { Os.unsetenv(ENV_SOCKET) }
                Log.w(TAG, "Unable to start TouchController proxy", error)
                return false
            }
        }
    }

    fun stop() {
        synchronized(this) {
            runCatching { client?.close() }
            // LauncherProxyClient.close() не закрывает транспорт: без этого
            // LocalServerSocket останется занятым до конца процесса.
            runCatching { transport?.close() }
            client = null
            transport = null
            pointerIds.clear()
        }
        runCatching { Os.unsetenv(ENV_SOCKET) }
    }

    fun clearPointers() {
        val proxy = client ?: return
        runCatching { proxy.clearPointer() }
        pointerIds.clear()
    }

    fun handleTouch(event: MotionEvent, width: Int, height: Int) {
        val proxy = client ?: return
        val w = if (width > 0) width.toFloat() else 1f
        val h = if (height > 0) height.toFloat() else 1f
        fun add(index: Int, rawId: Int) {
            if (pointerIds.get(rawId, 0) != 0) return
            val mapped = nextPointerId++
            pointerIds.put(rawId, mapped)
            proxy.addPointer(
                mapped,
                (event.getX(index) / w).coerceIn(0f, 1f),
                (event.getY(index) / h).coerceIn(0f, 1f),
            )
        }
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (pointerIds.size() > 0) {
                    runCatching { proxy.clearPointer() }
                    pointerIds.clear()
                }
                add(0, event.getPointerId(0))
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                val index = event.actionIndex
                add(index, event.getPointerId(index))
            }
            MotionEvent.ACTION_MOVE -> {
                for (index in 0 until event.pointerCount) {
                    val rawId = event.getPointerId(index)
                    val mapped = pointerIds.get(rawId, 0)
                    if (mapped != 0) {
                        proxy.addPointer(
                            mapped,
                            (event.getX(index) / w).coerceIn(0f, 1f),
                            (event.getY(index) / h).coerceIn(0f, 1f),
                        )
                    }
                }
            }
            MotionEvent.ACTION_POINTER_UP -> {
                val index = event.actionIndex
                val rawId = event.getPointerId(index)
                val mapped = pointerIds.get(rawId, 0)
                if (mapped != 0) {
                    pointerIds.delete(rawId)
                    proxy.removePointer(mapped)
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                runCatching { proxy.clearPointer() }
                pointerIds.clear()
            }
        }
    }
}
