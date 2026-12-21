package org.xneon.launcher

import android.app.Activity
import android.content.Context
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import org.libsdl.app.SDLActivity
import org.xneon.launcher.core.game.sdl.SdlBridge

/**
 * Экранная клавиатура для игры.
 *
 * На SDL-пути (MC 26.3+) используется штатный SDL IME (SdlImeController), а на
 * GLFW-пути (MC 26.2 и ниже) IME подключается через скрытый EditText, который
 * пересылает символы в игру как GLFW-ввод.
 */
internal object GameKeyboard {
    private const val FILLER = "                              "

    private var activity: Activity? = null
    private var root: ViewGroup? = null
    private var restoreFocus: () -> Unit = {}
    private var legacy: LegacyInput? = null

    fun attach(activity: Activity, root: ViewGroup, restoreFocus: () -> Unit) {
        this.activity = activity
        this.root = root
        this.restoreFocus = restoreFocus
    }

    fun detach() {
        hideLegacy(restore = false)
        legacy = null
        activity = null
        root = null
        restoreFocus = {}
    }

    private fun sdlPath(): Boolean = SdlBridge.sdlEnabled && SdlBridge.isSdlRenderActive()

    fun isImeVisible(): Boolean {
        val host = activity ?: return false
        if (Build.VERSION.SDK_INT >= 30) {
            val insetsVisible =
                host.window.decorView.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == true
            return insetsVisible || SDLActivity.editKeyboardVisible()
        }
        return SDLActivity.editKeyboardVisible() || legacy?.hasFocus() == true
    }

    fun show() {
        if (sdlPath()) {
            SDLActivity.enableSDLEditKeyboard()
        } else {
            showLegacy()
        }
    }

    fun hide() {
        if (sdlPath()) {
            SDLActivity.disableSDLEditKeyboard()
        } else {
            hideLegacy(restore = true)
        }
    }

    fun toggle() {
        if (sdlPath()) {
            if (SDLActivity.editKeyboardVisible() || isImeVisible()) SDLActivity.disableSDLEditKeyboard()
            else SDLActivity.enableSDLEditKeyboard()
        } else if (isImeVisible() && legacy?.hasFocus() == true) {
            hideLegacy(restore = true)
        } else {
            showLegacy()
        }
    }

    /** При захвате курсора (возврат в игровой мир) клавиатура больше не нужна. */
    fun onCursorGrabbed(grabbed: Boolean) {
        if (!grabbed) return
        if (sdlPath()) {
            if (SDLActivity.editKeyboardVisible()) SDLActivity.disableSDLEditKeyboard()
        } else if (legacy?.hasFocus() == true) {
            hideLegacy(restore = false)
        }
    }

    private fun showLegacy() {
        val host = activity ?: return
        val container = root ?: return
        val view = legacy ?: LegacyInput(host).also {
            legacy = it
            container.addView(it, ViewGroup.LayoutParams(1, 1))
        }
        view.visibility = View.VISIBLE
        view.isEnabled = true
        view.clear()
        view.requestFocus()
        val imm = host.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        view.post { imm.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT) }
    }

    private fun hideLegacy(restore: Boolean) {
        val view = legacy ?: return
        val host = activity
        if (host != null && view.windowToken != null) {
            val imm = host.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
            imm.hideSoftInputFromWindow(view.windowToken, 0)
        }
        view.clearFocus()
        view.visibility = View.GONE
        if (restore) restoreFocus()
    }

    private class LegacyInput(context: Context) : EditText(context) {
        private var internalChange = false

        init {
            alpha = 0f
            isFocusable = true
            isFocusableInTouchMode = true
            isCursorVisible = false
            setSingleLine(false)
            inputType = InputType.TYPE_CLASS_TEXT or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
                InputType.TYPE_TEXT_VARIATION_NORMAL
            imeOptions = EditorInfo.IME_ACTION_DONE or
                EditorInfo.IME_FLAG_NO_FULLSCREEN or
                EditorInfo.IME_FLAG_NO_EXTRACT_UI
            setOnEditorActionListener { _, actionId, event ->
                val enter = actionId == EditorInfo.IME_ACTION_DONE ||
                    actionId == EditorInfo.IME_ACTION_SEND ||
                    actionId == EditorInfo.IME_ACTION_GO ||
                    (event != null && event.action == KeyEvent.ACTION_DOWN &&
                        event.keyCode == KeyEvent.KEYCODE_ENTER)
                if (enter) {
                    GameCharSender.sendEnter()
                    GameKeyboard.hide()
                    true
                } else {
                    false
                }
            }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun afterTextChanged(s: Editable?) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    if (internalChange || s == null) return
                    repeat(before) { GameCharSender.sendBackspace() }
                    for (i in 0 until count) GameCharSender.sendChar(s[start + i])
                    if (s.isEmpty()) clear()
                }
            })
            clear()
        }

        fun clear() {
            internalChange = true
            setText(FILLER)
            setSelection(FILLER.length)
            internalChange = false
        }
    }
}
