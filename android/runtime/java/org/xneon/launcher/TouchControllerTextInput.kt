package org.xneon.launcher

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.TextUtils
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.CompletionInfo
import android.view.inputmethod.CorrectionInfo
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedText
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputContentInfo
import android.view.inputmethod.InputMethodManager
import top.fifthlight.touchcontroller.proxy.message.FloatRect
import top.fifthlight.touchcontroller.proxy.message.input.TextInputState
import top.fifthlight.touchcontroller.proxy.message.input.TextRange
import top.fifthlight.touchcontroller.proxy.message.input.compositionText
import top.fifthlight.touchcontroller.proxy.message.input.doArrowLeft
import top.fifthlight.touchcontroller.proxy.message.input.doArrowRight
import top.fifthlight.touchcontroller.proxy.message.input.doBackspace
import top.fifthlight.touchcontroller.proxy.message.input.doDelete
import top.fifthlight.touchcontroller.proxy.message.input.doShiftLeft
import top.fifthlight.touchcontroller.proxy.message.input.doShiftRight
import top.fifthlight.touchcontroller.proxy.message.input.selectionText

/**
 * Ввод текста в собственные поля TouchController (Compose-экраны мода).
 *
 * Мод присылает TextInputState через прокси (capability TEXT_STATUS), мы
 * показываем системную клавиатуру и возвращаем изменённое состояние обратно.
 */
internal object TouchControllerTextInput {
    private val main = Handler(Looper.getMainLooper())
    private var activity: Activity? = null
    private var root: ViewGroup? = null
    private var restoreFocus: () -> Unit = {}
    private var view: TcInputView? = null
    private var connection: TouchControllerInputConnection? = null
    private var state: TextInputState? = null
    private var pendingShow: Runnable? = null

    fun attach(activity: Activity, root: ViewGroup, restoreFocus: () -> Unit) {
        this.activity = activity
        this.root = root
        this.restoreFocus = restoreFocus
    }

    fun detach() {
        main.post {
            close(restore = false)
            activity = null
            root = null
            restoreFocus = {}
        }
    }

    fun hasState(): Boolean = state != null

    fun isActive(): Boolean = state != null && view != null

    /** Вызывается из потока прокси. */
    fun onState(next: TextInputState?) {
        main.post { handleState(next) }
    }

    fun onCursor(@Suppress("UNUSED_PARAMETER") rect: FloatRect?) = Unit

    fun onArea(@Suppress("UNUSED_PARAMETER") rect: FloatRect?) = Unit

    /**
     * Обработка capability KEYBOARD_SHOW. Мод может прислать запрос клавиатуры
     * раньше TextInputState, поэтому при отсутствии состояния даём состоянию
     * шанс прийти и только потом открываем обычную клавиатуру игры.
     */
    fun onKeyboardShow(show: Boolean) {
        main.post {
            pendingShow?.let { main.removeCallbacks(it); pendingShow = null }
            if (show) {
                if (state != null) {
                    showKeyboard()
                } else {
                    val runnable = Runnable {
                        pendingShow = null
                        if (state != null) showKeyboard() else GameKeyboard.show()
                    }
                    pendingShow = runnable
                    main.postDelayed(runnable, 80L)
                }
            } else if (state != null) {
                hideKeyboard()
            } else {
                GameKeyboard.hide()
            }
        }
    }

    fun showKeyboard() {
        val host = activity ?: return
        val v = view ?: return
        if (!v.hasFocus()) v.requestFocus()
        val imm = host.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(v, InputMethodManager.SHOW_IMPLICIT)
    }

    fun hideKeyboard() {
        val host = activity ?: return
        val v = view ?: return
        if (v.windowToken != null) {
            val imm = host.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
            imm.hideSoftInputFromWindow(v.windowToken, 0)
        }
        v.clearFocus()
    }

    private fun handleState(next: TextInputState?) {
        if (next == null) {
            close(restore = true)
            return
        }
        state = next
        val host = activity ?: return
        val container = root ?: return
        val existing = view
        if (existing == null) {
            val v = TcInputView(host)
            v.initialSelection = next.selection
            container.addView(v, ViewGroup.LayoutParams(1, 1))
            val imm = host.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
            val conn = TouchControllerInputConnection(v, imm, next) { changed ->
                state = changed
                TouchControllerProxy.updateTextInputState(changed)
            }
            connection = conn
            v.connection = conn
            view = v
            v.requestFocus()
            imm.restartInput(v)
            imm.showSoftInput(v, InputMethodManager.SHOW_IMPLICIT)
        } else {
            connection?.updateState(next)
            if (!existing.hasFocus()) {
                existing.requestFocus()
                val imm = host.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                imm.showSoftInput(existing, InputMethodManager.SHOW_IMPLICIT)
            }
        }
    }

    private fun close(restore: Boolean) {
        pendingShow?.let { main.removeCallbacks(it); pendingShow = null }
        val host = activity
        val v = view
        if (v != null) {
            if (host != null && v.windowToken != null) {
                val imm = host.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                imm.hideSoftInputFromWindow(v.windowToken, 0)
            }
            v.clearFocus()
            root?.removeView(v)
        }
        view = null
        connection = null
        state = null
        if (restore) restoreFocus()
    }
}

private class TcInputView(context: Context) : View(context) {
    var connection: InputConnection? = null
    var initialSelection: TextRange = TextRange.EMPTY

    init {
        isFocusable = true
        isFocusableInTouchMode = true
    }

    override fun onCheckIsTextEditor(): Boolean = true

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        outAttrs.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_NORMAL
        outAttrs.imeOptions = EditorInfo.IME_FLAG_NO_FULLSCREEN or
            EditorInfo.IME_FLAG_NO_EXTRACT_UI
        outAttrs.initialSelStart = initialSelection.start
        outAttrs.initialSelEnd = initialSelection.end
        return connection
    }
}

/**
 * Порт TouchControllerInputConnection из Zalith Launcher 2 (GPL-3.0).
 */
private class TouchControllerInputConnection(
    private val view: View,
    private val inputMethodManager: InputMethodManager,
    initialState: TextInputState,
    private val onStateChanged: (TextInputState) -> Unit,
) : InputConnection {
    private var state: TextInputState = initialState
    private val clipboardManager: ClipboardManager? by lazy {
        view.context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    }
    private var inBatchEdit: Int = 0
    private var delayedNewStateByBatchEdit: TextInputState? = null
    private var extractTextToken: Int? = null
    private var hasZeroExtractToken = false

    private fun TextRange.isEmpty() = length == 0
    private fun String.removeRange(range: TextRange) =
        substring(0, range.start) + substring(range.end)

    private fun String.substring(range: TextRange) = substring(range.start, range.end)
    private fun String.replaceRange(range: TextRange, newText: CharSequence) =
        substring(0, range.start) + newText + substring(range.end)

    private fun String.insertAt(index: Int, text: CharSequence) =
        substring(0, index) + text + substring(index)

    private operator fun TextRange.minus(other: TextRange): TextRange {
        val e1 = this.end
        val s2 = other.start
        val e2 = other.end

        val newStart = if (this.start < s2) {
            this.start
        } else {
            maxOf(this.start, e2) - other.length
        }

        val part1 = minOf(e1, s2) - this.start
        val part2 = e1 - maxOf(this.start, e2)

        val newLength = maxOf(0, part1) + maxOf(0, part2)
        return TextRange(newStart, newLength)
    }

    init {
        refreshState()
    }

    private fun refreshState() {
        inputMethodManager.updateSelection(
            view,
            state.selection.start,
            state.selection.end,
            state.composition.start,
            state.composition.end
        )
        val extractedText = getExtractedText()
        if (hasZeroExtractToken) {
            inputMethodManager.updateExtractedText(view, 0, extractedText)
        }
        extractTextToken?.let { token ->
            inputMethodManager.updateExtractedText(view, token, extractedText)
        }
    }

    fun updateState(newState: TextInputState) {
        if (inBatchEdit > 0) {
            delayedNewStateByBatchEdit = newState
            return
        }
        if (state == newState) {
            return
        }
        if (state.text != newState.text) {
            inputMethodManager.restartInput(view)
        }
        state = newState
        refreshState()
    }

    private fun updateState(updater: (TextInputState) -> TextInputState) =
        updateState(refresh = true, updater = updater)

    private fun updateState(
        refresh: Boolean = true,
        updater: (TextInputState) -> TextInputState
    ): TextInputState {
        val newState = updater(state)
        state = newState
        if (inBatchEdit == 0) {
            if (refresh) {
                refreshState()
            }
            onStateChanged(newState)
        }
        return newState
    }

    override fun beginBatchEdit(): Boolean {
        inBatchEdit++
        return true
    }

    override fun clearMetaKeyStates(states: Int): Boolean {
        return true
    }

    override fun closeConnection() {
    }

    override fun commitCompletion(text: CompletionInfo?): Boolean {
        return true
    }

    override fun commitContent(
        inputContentInfo: InputContentInfo,
        flags: Int,
        opts: Bundle?
    ): Boolean {
        return false
    }

    override fun commitCorrection(correctionInfo: CorrectionInfo?): Boolean {
        return false
    }

    private fun TextInputState.commitTextAsNewState(text: CharSequence, newCursorPosition: Int) =
        if (composition.isEmpty()) {
            val newText = this.text.replaceRange(selection, text)
            val finalCursorPosition = when {
                newCursorPosition > 0 -> selection.start + text.length + newCursorPosition - 1
                else -> selection.start - newCursorPosition
            }.coerceIn(0..newText.length)
            TextInputState(
                text = newText,
                selection = TextRange(finalCursorPosition),
                composition = TextRange.EMPTY,
            )
        } else {
            val newText = this.text.replaceRange(composition, text)
            val finalCursorPosition = when {
                newCursorPosition > 0 -> composition.start + text.length + newCursorPosition - 1
                else -> composition.start - newCursorPosition
            }.coerceIn(0..newText.length)
            TextInputState(
                text = newText,
                selection = TextRange(finalCursorPosition),
                composition = TextRange.EMPTY,
            )
        }

    override fun commitText(text: CharSequence, newCursorPosition: Int): Boolean {
        var enterCount = 0
        val filteredText = text.filter {
            val isNewLine = it == '\n'
            if (isNewLine) {
                enterCount++
            }
            !isNewLine
        }
        if (filteredText.isNotEmpty()) {
            updateState { currentState ->
                currentState.commitTextAsNewState(filteredText, newCursorPosition)
            }
        }
        repeat(enterCount) {
            GameCharSender.sendEnter()
        }
        return true
    }

    override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
        updateState { currentState ->
            val limitedBeforeLength = minOf(beforeLength, currentState.selection.start)
            val limitedAfterLength =
                minOf(afterLength, currentState.text.length - currentState.selection.end)
            val beforeText =
                currentState.text.substring(0, currentState.selection.start - limitedBeforeLength)
            val selectedText = currentState.text.substring(currentState.selection)
            val afterText =
                currentState.text.substring(currentState.selection.end + limitedAfterLength)
            val removedLeftRange =
                TextRange(currentState.selection.start - limitedBeforeLength, limitedBeforeLength)
            val removedRightRange = TextRange(currentState.selection.end, limitedAfterLength)
            TextInputState(
                text = beforeText + selectedText + afterText,
                selection = TextRange(
                    start = beforeText.length,
                    length = selectedText.length,
                ),
                composition = currentState.composition - removedRightRange - removedLeftRange,
            )
        }
        return true
    }

    override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean {
        val currentState = state
        val text = currentState.text
        val selectionStart = currentState.selection.start

        var remainingBefore = beforeLength
        var charCountBefore = 0
        var index = selectionStart - 1

        while (remainingBefore > 0 && index >= 0) {
            val codePoint = Character.codePointBefore(text, index + 1)
            val charCount = Character.charCount(codePoint)
            charCountBefore += charCount
            index -= charCount
            remainingBefore--
        }

        var remainingAfter = afterLength
        var charCountAfter = 0
        index = selectionStart

        while (remainingAfter > 0 && index < text.length) {
            val codePoint = Character.codePointAt(text, index)
            val charCount = Character.charCount(codePoint)
            charCountAfter += charCount
            index += charCount
            remainingAfter--
        }

        return deleteSurroundingText(charCountBefore, charCountAfter)
    }

    override fun endBatchEdit(): Boolean {
        inBatchEdit--
        if (inBatchEdit == 0) {
            delayedNewStateByBatchEdit?.let { delayed ->
                updateState(delayed)
                delayedNewStateByBatchEdit = null
            } ?: run {
                refreshState()
                onStateChanged(state)
            }
        }
        return inBatchEdit > 0
    }

    override fun finishComposingText(): Boolean {
        updateState { currentState ->
            currentState.copy(composition = TextRange.EMPTY)
        }
        return true
    }

    override fun getCursorCapsMode(reqModes: Int): Int {
        return state.let { state ->
            TextUtils.getCapsMode(
                state.text, if (state.selectionLeft) {
                    state.selection.start
                } else {
                    state.selection.end
                }, reqModes
            )
        }
    }

    private fun getExtractedText() = ExtractedText().apply {
        state.let {
            text = it.text
            selectionStart = it.selection.start
            selectionEnd = it.selection.end
            startOffset = 0
            partialStartOffset = -1
            partialEndOffset = 0
        }
    }

    override fun getExtractedText(request: ExtractedTextRequest, flags: Int): ExtractedText {
        if (request.token == 0) {
            hasZeroExtractToken = true
        } else {
            this.extractTextToken = request.token
        }
        return getExtractedText()
    }

    override fun getHandler() = null

    override fun getSelectedText(flags: Int): CharSequence? {
        return if (!state.selection.isEmpty()) {
            state.text.substring(state.selection)
        } else {
            null
        }
    }

    override fun getTextAfterCursor(n: Int, flags: Int): CharSequence {
        val start = state.selection.end
        val end = (start + n).coerceAtMost(state.text.length)
        return state.text.substring(start, end)
    }

    override fun getTextBeforeCursor(n: Int, flags: Int): CharSequence {
        val end = state.selection.start
        val start = (end - n).coerceAtLeast(0)
        return state.text.substring(start, end)
    }

    override fun performContextMenuAction(id: Int): Boolean {
        when (id) {
            android.R.id.selectAll -> {
                updateState { state ->
                    TextInputState(
                        text = state.text,
                        selection = TextRange(0, state.text.length),
                        composition = TextRange.EMPTY,
                    )
                }
            }

            android.R.id.cut -> {
                val cutText = state.selectionText
                updateState(state.let { state ->
                    TextInputState(
                        text = state.text.removeRange(state.selection),
                        selection = TextRange(state.selection.start),
                        composition = state.composition - state.selection,
                    )
                })
                clipboardManager?.setPrimaryClip(ClipData.newPlainText(null, cutText))
            }

            android.R.id.copy -> {
                clipboardManager?.setPrimaryClip(ClipData.newPlainText(null, state.selectionText))
            }

            android.R.id.paste -> {
                clipboardManager?.primaryClip?.takeIf { it.itemCount > 0 }
                    ?.getItemAt(0)?.text?.toString()?.let { text ->
                        updateState(state.commitTextAsNewState(text, 1))
                    }
            }

            else -> return false
        }
        return true
    }

    override fun performEditorAction(editorAction: Int): Boolean {
        return false
    }

    override fun performPrivateCommand(action: String?, data: Bundle?): Boolean {
        return false
    }

    override fun reportFullscreenMode(enabled: Boolean): Boolean {
        if (!inputMethodManager.isFullscreenMode) {
            extractTextToken = null
            hasZeroExtractToken = false
        }
        return true
    }

    override fun requestCursorUpdates(cursorUpdateMode: Int): Boolean {
        return false
    }

    override fun sendKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_ENTER) {
            if (event.action == KeyEvent.ACTION_UP) {
                return true
            }
            GameCharSender.sendEnter()
        } else if (event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT) {
            if (event.action == KeyEvent.ACTION_UP) {
                return true
            }
            if (event.isShiftPressed) {
                updateState { it.doShiftLeft() }
            } else {
                updateState { it.doArrowLeft() }
            }
        } else if (event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) {
            if (event.action == KeyEvent.ACTION_UP) {
                return true
            }
            if (event.isShiftPressed) {
                updateState { it.doShiftRight() }
            } else {
                updateState { it.doArrowRight() }
            }
        } else if (event.keyCode == KeyEvent.KEYCODE_DEL) {
            if (event.action == KeyEvent.ACTION_UP) {
                return true
            }
            updateState { it.doBackspace() }
        } else if (event.keyCode == KeyEvent.KEYCODE_FORWARD_DEL) {
            if (event.action == KeyEvent.ACTION_UP) {
                return true
            }
            updateState { it.doDelete() }
        } else {
            val char = event.unicodeChar
            if (char == 0) {
                GameCharSender.sendOther(event)
            } else if (event.action == KeyEvent.ACTION_DOWN) {
                updateState { currentState ->
                    currentState.commitTextAsNewState(char.toChar().toString(), 1)
                }
            }
        }
        return true
    }

    override fun setComposingRegion(start: Int, end: Int): Boolean {
        updateState(refresh = false) { currentState ->
            currentState.copy(
                composition = TextRange(start, end - start)
            )
        }
        return true
    }

    override fun setComposingText(text: CharSequence, newCursorPosition: Int): Boolean {
        updateState { currentState ->
            if (!currentState.composition.isEmpty()) {
                val newText = currentState.text.replaceRange(currentState.composition, text)
                val finalCursorPosition = when {
                    newCursorPosition > 0 -> currentState.composition.start + text.length + newCursorPosition - 1
                    else -> currentState.composition.start - newCursorPosition
                }.coerceIn(0..newText.length)
                TextInputState(
                    text = newText,
                    selection = TextRange(finalCursorPosition),
                    composition = TextRange(currentState.composition.start, text.length),
                )
            } else {
                val newText = currentState.text.replaceRange(currentState.selection, text)
                val finalCursorPosition = when {
                    newCursorPosition > 0 -> currentState.selection.start + text.length + newCursorPosition - 1
                    else -> currentState.selection.start - newCursorPosition
                }.coerceIn(0..newText.length)
                TextInputState(
                    text = newText,
                    selection = TextRange(finalCursorPosition),
                    composition = TextRange(currentState.selection.start, text.length),
                )
            }
        }
        return true
    }

    override fun setSelection(start: Int, end: Int): Boolean {
        updateState { currentState ->
            currentState.copy(
                selection = TextRange(start, end - start)
            )
        }
        return true
    }
}
