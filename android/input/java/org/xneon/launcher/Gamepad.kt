package org.xneon.launcher

import android.view.*
import org.xneon.launcher.core.game.sdl.SdlBridge
import org.libsdl.app.SDLActivity
import org.xneon.launcher.core.game.sdl.handleGamepadKeyEvent
import org.xneon.launcher.core.game.sdl.handleGamepadMotionEvent
import org.json.JSONObject
import org.lwjgl.glfw.CallbackBridge as Bridge
import kotlin.math.abs

internal class Gamepad(private val config: JSONObject, private val source: (String, Int?) -> Unit) {
    private val pressed = mutableMapOf<String, List<String>>()
    private val direct get() = config.optBoolean("direct") && (SdlBridge.sdlEnabled || Bridge.sGamepadDirectInput)
    private var dx = 0f
    private var dy = 0f
    private var last = 0L
    private val device = config.optString("gamepadDevice")
    private fun accepts(event: InputEvent) = config.optBoolean("gamepad") &&
        (device.isEmpty() || event.device?.descriptor == device)

    private fun button(name: String, down: Boolean) {
        if (!down) {
            pressed.remove(name)?.asReversed()?.forEach { source("$name:$it", null) }
            return
        }
        if (name in pressed) return
        val physical = name.removePrefix("key:")
        val token = config.optJSONObject("hardware")?.optString(physical, physical) ?: physical
        val actions = config.getJSONObject(if (Bridge.isGrabbing()) "mapping" else "menu").optString(token).split('+').distinct()
        pressed[name] = actions
        for (action in actions) when (action) {
            "scrollUp", "scrollDown" -> Bridge.sendScroll(0.0, if (action == "scrollUp") 1.0 else -1.0)
            else -> config.getJSONObject("codes").let { if (it.has(action)) source("$name:$action",it.getInt(action)) }
        }
    }

    fun key(e: KeyEvent): Boolean {
        if (!accepts(e)) return false
        if (direct) {
            handleGamepadKeyEvent(e)
            if (SdlBridge.sdlEnabled) try {
                SDLActivity.handleKeyEvent(null, e.keyCode, e, null)
            } catch (_: UnsatisfiedLinkError) { return Bridge.sGamepadDirectInput }
        } else {
            val token = KeyEvent.keyCodeToString(e.keyCode).removePrefix("KEYCODE_").removePrefix("BUTTON_")
            val name = when(token) { "L1" -> "LB"; "L2" -> "LT"; "R1" -> "RB"; "R2" -> "RT"; else -> token }
            button("key:$name",e.action == KeyEvent.ACTION_DOWN)
        }
        return true
    }

    fun motion(view: View, e: MotionEvent): Boolean {
        if (!accepts(e)) return false
        if (direct) {
            handleGamepadMotionEvent(e)
            if (SdlBridge.sdlEnabled) try {
                SDLActivity.forwardGenericMotionToSDL(view, e)
            } catch (_: UnsatisfiedLinkError) { return Bridge.sGamepadDirectInput }
            return true
        }
        fun axis(id: Int): Float {
            val flat = e.device?.getMotionRange(id, e.source)?.flat ?: 0f
            val threshold = maxOf(flat, .1f) * config.optInt("deadzoneScale", 100) / 100f
            return e.getAxisValue(id).takeIf { abs(it) > threshold } ?: 0f
        }
        val swap = config.optBoolean("swap")
        val x = axis(if (swap) MotionEvent.AXIS_Z else MotionEvent.AXIS_X)
        val y = axis(if (swap) MotionEvent.AXIS_RZ else MotionEvent.AXIS_Y)
        val game = Bridge.isGrabbing()
        source("padX", when { !game || x == 0f -> null; x < 0 -> 65; else -> 68 })
        source("padY", when { !game || y == 0f -> null; y < 0 -> 87; else -> 83 })
        dx = (if (game) axis(if (swap) MotionEvent.AXIS_X else MotionEvent.AXIS_Z) else x) * if (config.optBoolean("invertX")) -1 else 1
        dy = (if (game) axis(if (swap) MotionEvent.AXIS_Y else MotionEvent.AXIS_RZ) else y) * if (config.optBoolean("invertY")) -1 else 1
        button("LT",maxOf(e.getAxisValue(MotionEvent.AXIS_LTRIGGER),e.getAxisValue(MotionEvent.AXIS_BRAKE)) > .5f)
        button("RT",maxOf(e.getAxisValue(MotionEvent.AXIS_RTRIGGER),e.getAxisValue(MotionEvent.AXIS_GAS)) > .5f)
        button("DPAD_LEFT",axis(MotionEvent.AXIS_HAT_X) < 0)
        button("DPAD_RIGHT",axis(MotionEvent.AXIS_HAT_X) > 0)
        button("DPAD_UP",axis(MotionEvent.AXIS_HAT_Y) < 0)
        button("DPAD_DOWN",axis(MotionEvent.AXIS_HAT_Y) > 0)
        return true
    }

    fun tick(width: Int, height: Int) {
        val now = android.os.SystemClock.uptimeMillis()
        val elapsed = (now-last).coerceAtMost(50)
        last = now
        if (dx == 0f && dy == 0f) return
        val game = Bridge.isGrabbing()
        val speed = elapsed * config.getInt(if (game) "speed" else "cursor") / 100f
        if (game) Bridge.sendCursorDelta(dx*speed,dy*speed)
        else Bridge.sendCursorPos((Bridge.mouseX+dx*speed).coerceIn(0f,width.toFloat()),(Bridge.mouseY+dy*speed).coerceIn(0f,height.toFloat()))
    }

    fun reset() {
        pressed.clear()
        dx = 0f
        dy = 0f
        if (Bridge.sGamepadDirectInput) {
            for (i in 0 until Bridge.sGamepadButtonBuffer.capacity()) Bridge.sGamepadButtonBuffer.put(i, 0.toByte())
            for (i in 0 until Bridge.sGamepadAxisBuffer.capacity()) Bridge.sGamepadAxisBuffer.put(i,0f)
        }
    }
}
