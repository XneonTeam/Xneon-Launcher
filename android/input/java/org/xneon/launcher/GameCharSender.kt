package org.xneon.launcher

import android.view.KeyEvent
import com.movtery.inputmap.keycodes.LwjglGlfwKeycode
import org.lwjgl.glfw.CallbackBridge
import org.xneon.launcher.core.game.input.EfficientAndroidLWJGLKeycode

/**
 * Отправка символов и клавиш в игру через LWJGL-мост (путь GLFW).
 * Используется экранной клавиатурой, когда SDL-рендер не активен (например, MC 26.2).
 */
internal object GameCharSender {
    fun sendChar(character: Char) {
        CallbackBridge.sendChar(character, 0)
    }

    fun sendBackspace() {
        val code = LwjglGlfwKeycode.GLFW_KEY_BACKSPACE.toInt()
        CallbackBridge.sendKeycode(code, '\b', 0, 0, true)
        CallbackBridge.sendKeycode(code, '\b', 0, 0, false)
    }

    fun sendEnter() {
        CallbackBridge.sendKeyPress(LwjglGlfwKeycode.GLFW_KEY_ENTER.toInt())
    }

    fun sendTab() {
        CallbackBridge.sendKeyPress(LwjglGlfwKeycode.GLFW_KEY_TAB.toInt())
    }

    fun sendLeft() {
        CallbackBridge.sendKeyPress(LwjglGlfwKeycode.GLFW_KEY_LEFT.toInt())
    }

    fun sendRight() {
        CallbackBridge.sendKeyPress(LwjglGlfwKeycode.GLFW_KEY_RIGHT.toInt())
    }

    fun sendUp() {
        CallbackBridge.sendKeyPress(LwjglGlfwKeycode.GLFW_KEY_UP.toInt())
    }

    fun sendDown() {
        CallbackBridge.sendKeyPress(LwjglGlfwKeycode.GLFW_KEY_DOWN.toInt())
    }

    fun sendOther(event: KeyEvent) {
        val index = EfficientAndroidLWJGLKeycode.getIndexByKey(event.keyCode)
        if (index >= 0) EfficientAndroidLWJGLKeycode.execKey(event, index)
    }
}
