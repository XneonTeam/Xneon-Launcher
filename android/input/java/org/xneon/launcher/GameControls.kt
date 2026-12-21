package org.xneon.launcher

import android.content.Context
import android.graphics.*
import android.hardware.*
import android.view.*
import com.movtery.layer_controller.event.*
import com.movtery.layer_controller.observable.*
import org.xneon.launcher.core.game.sdl.*
import org.xneon.launcher.core.bridge.RuntimeBridgeStates
import org.xneon.launcher.core.bridge.CursorShape
import org.json.JSONObject
import org.libsdl.app.SDLActivity
import org.lwjgl.glfw.CallbackBridge as Bridge
import kotlin.math.*

private fun JSONObject.percent(name: String) = getDouble(name).toFloat() / 100f

private class Control(val data: JSONObject) {
    val layer = data.getString("layer")
    val style = data.optJSONObject("style")
    val rect = RectF()
    val widget = ObservableWidget(data.getJSONArray("events").run {
        List(length()) { i -> getJSONObject(i).run {
            ClickEvent(ClickEvent.Type.valueOf(getString("type")), getString("key"))
        } }
    }, data.optBoolean("swipe"), data.optBoolean("toggle"), data.optBoolean("penetrable"))
    val stick = widget.clickEvents.any { it.key == "joystick" }
    fun place(width: Int, height: Int) {
        val h = min(width, height) * data.percent("size")
        val w = h * data.optDouble("aspect", 1.0).toFloat()
        val x = data.percent("x")
        val y = data.percent("y")
        val anchor = data.optBoolean("anchor")
        val left = width*x - w*(if (anchor) x else .5f)
        val top = height*y - h*(if (anchor) y else .5f)
        rect.set(left, top, left+w, top+h)
        widget.position = Offset(left, top)
        widget.internalRenderSize = Size(w, h)
    }
}

internal class GameControls(context: Context, private val config: JSONObject, private val touchProxy: Boolean = false) : View(context) {
    private val controls = config.getJSONArray("buttons").run { List(length()) { Control(getJSONObject(it)) } }
    private val widgets = controls.map { it.widget }
    private val layers = (controls.map { it.layer } + config.getJSONObject("joystick").getString("layer")).distinct().map { ObservableControlLayer(it) }
    private val stick = config.getJSONObject("joystick")
    private val palette = config.optJSONObject("palette")
    private val stickRect = RectF()
    private var activeStick: RectF? = null
    private var stickId = -1
    private var canLock = false
    private var knob = Offset(0f,0f)
    private val held = mutableMapOf<Int,Int>()
    private val sources = mutableMapOf<String,Int>()
    private val points = mutableMapOf<Int,Offset>()
    private var grabbed = false
    private val sensitivity = config.getDouble("sensitivity").toFloat()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    private val handler = EventHandler { event, down ->
        when (event.type) {
            ClickEvent.Type.Key -> key(event.key.toInt(), down)
            ClickEvent.Type.LauncherEvent -> if (down && event.key == "ime") toggleIme()
            else -> Unit
        }
    }
    private val session = ControlSession(handler, layers)
    private val pad = Gamepad(config, ::source)
    private val gyro = GameGyroscope(context, config)
    private val slide = config.getBoolean("slide")
    private val physical = config.optBoolean("physicalMouseMode", true)
    private val captureSpeed = config.optInt("mouseCaptureSensitivity", 100) / 100f
    private var systemCursor = false
    private val blocked = mutableSetOf<Int>()
    private val magnifier = if (config.optBoolean("imeMagnifierAutoShow", true)) InputPreview(this) else null
    private var shape = RuntimeBridgeStates.cursorShape.value
    init { SdlBridge.autoShowIme = config.optBoolean("sdlAutoShowIme", true) }

    private fun toggleIme() {
        GameKeyboard.toggle()
    }

    fun imeKey(event: KeyEvent): Boolean {
        if (event.keyCode == 0 || event.keyCode != config.optInt("physicalKeyImeCode")) return false
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) toggleIme()
        return true
    }
    private val cursorSpeed = config.percent("cursorSensitivity")
    private val cursorSize = config.getInt("mouseSize") * resources.displayMetrics.density
    private val cursor = Path().apply {
        moveTo(0f, 0f); lineTo(0f, cursorSize); lineTo(cursorSize*.25f, cursorSize*.65f)
        lineTo(cursorSize*.72f, cursorSize*.65f); close()
    }
    private val bufferWidth get() = max(1, Bridge.windowWidth)
    private val bufferHeight get() = max(1, Bridge.windowHeight)
    private fun absolute(x: Float, y: Float) = Bridge.sendCursorPos(
        x * bufferWidth / max(1,width), y * bufferHeight / max(1,height))
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private inner class Press(val id: Int, val start: Offset, val game: Boolean) : Runnable {
        var held = false
        override fun run() {
            held = true
            source("touch$id", if (game) -1-config.getInt("gestureLongPressMouseAction") else -1)
        }
        fun end(tap: Boolean) {
            removeCallbacks(this)
            if (tap && !held) source("touch$id", if (game) -1-config.getInt("gestureTapMouseAction") else -1)
            source("touch$id", null)
        }
    }
    private val presses = mutableMapOf<Int,Press>()

    private fun key(code: Int, down: Boolean) {
        val count = held[code] ?: 0
        if (down) {
            held[code] = count + 1
            if (count > 0) return
        } else {
            if (count == 0) return
            if (count > 1) { held[code] = count - 1; return }
            held.remove(code)
        }
        if (code < 0) Bridge.putMouseEvent(-1-code, down) else {
            Bridge.setModifiers(code, down)
            Bridge.sendKeyPress(code, Bridge.getCurrentMods(), down)
        }
    }

    private fun source(name: String, code: Int?) {
        if (sources[name] == code) return
        sources.remove(name)?.let { key(it, false) }
        if (code != null) { sources[name] = code; key(code, true) }
    }

    private fun shown(layer: String) = layers.none { it.uuid == layer && it.hide }
    private fun visible(c: Control) = !touchProxy && shown(c.layer) && (grabbed || !c.data.optBoolean("inGame"))
    private fun showStick() = !touchProxy && grabbed && stick.optBoolean("visible") && shown(stick.getString("layer"))

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        controls.forEach { it.place(w,h) }
        val side = min(w,h) * stick.percent("size")
        val x = stick.percent("x")
        val y = stick.percent("y")
        val left = w*x - side*(if (stick.optBoolean("anchor")) x else .5f)
        val top = h*y - side*(if (stick.optBoolean("anchor")) y else .5f)
        stickRect.set(left,top,left+side,top+side)
    }

    private fun syncVisibility() {
        controls.filterNot(::visible).forEach { it.widget.onCompositionDispose(handler) }
        if (activeStick === stickRect && !showStick()) releaseStick()
    }

    override fun onDraw(canvas: Canvas) {
        // При активном TouchController мод рисует собственные кнопки и стик,
        // поэтому экранные элементы лаунчера скрыты. Курсор и виртуальная мышь
        // остаются: они нужны для меню, инвентаря и других экранов игры.
        if (!touchProxy) {
            for (button in controls) {
                if (!visible(button)) continue
                val r = button.rect
                if (button.stick) { drawStick(canvas, r, button.data); continue }
                val down = button.widget.isPressed
                val alpha = button.data.percent("opacity")
                paint.color = button.style?.optLong(if (down) "pressedBackgroundColor" else "backgroundColor")?.toInt()
                    ?: if (down) 0x99557799.toInt() else 0x77000000
                palette?.let {
                    val opacity = paint.alpha
                    paint.color = it.getInt(if (down) "primary" else "surface")
                    paint.alpha = opacity
                }
                paint.alpha = (paint.alpha * alpha).roundToInt()
                val radius = min(r.width(),r.height()) * (if (button.style == null) .5f else .12f)
                canvas.drawRoundRect(r,radius,radius,paint)
                val text = button.data.getString("label")
                paint.color = palette?.getInt(if (down) "onPrimary" else "foreground")
                    ?: button.style?.optLong(if (down) "pressedContentColor" else "contentColor")?.toInt() ?: Color.WHITE
                paint.alpha = (paint.alpha * alpha).roundToInt()
                paint.textSize = r.height() * .45f
                paint.textSize *= min(1f, r.width()*.9f/max(1f,paint.measureText(text)))
                canvas.drawText(text,r.centerX(),r.centerY()-(paint.ascent()+paint.descent())/2,paint)
            }
            if (showStick()) drawStick(canvas, stickRect, stick)
        }
        magnifier?.draw(canvas)
        if (!grabbed && !systemCursor && (slide || !config.getBoolean("hideMouse"))) {
            canvas.save()
            val point = config.optJSONObject("cursorHotspots")?.optJSONArray(shape.name)
            val x = point?.optInt(0) ?: 0
            val y = point?.optInt(1) ?: 0
            canvas.translate(Bridge.mouseX*width/bufferWidth - cursorSize*x/100, Bridge.mouseY*height/bufferHeight - cursorSize*y/100)
            paint.color = Color.WHITE
            if (shape == CursorShape.Arrow) canvas.drawPath(cursor,paint) else {
                val glyph = when (shape) {
                    CursorShape.Hand -> "☝︎"
                    CursorShape.IBeam -> "Ⅰ"
                    CursorShape.CrossHair -> "⊕"
                    CursorShape.ResizeNS -> "↕"
                    CursorShape.ResizeEW -> "↔"
                    CursorShape.ResizeAll -> "✥"
                    CursorShape.NotAllowed -> "⊘"
                    else -> ""
                }
                paint.textSize = cursorSize
                canvas.drawText(glyph,cursorSize/2,(cursorSize-paint.ascent()-paint.descent())/2,paint)
            }
            canvas.restore()
        }
    }

    private fun drawStick(canvas: Canvas, r: RectF, data: JSONObject) {
        val radius = r.width()/2
        paint.color = palette?.getInt("surface") ?: Color.BLACK
        paint.alpha = (100*data.percent("opacity")).toInt()
        canvas.drawCircle(r.centerX(),r.centerY(),radius,paint)
        paint.color = palette?.getInt("primary") ?: Color.WHITE
        paint.alpha = (155*data.percent("opacity")).toInt()
        val pos = if (activeStick === r) knob else Offset(r.centerX(),r.centerY())
        canvas.drawCircle(pos.x,pos.y,radius*.4f,paint)
    }

    private fun moveStick(r: RectF, p: Offset) {
        val center = Offset(r.centerX(), r.centerY())
        val v = p - center
        val radius = r.width()/2
        val factor = min(1f, radius/max(1f,hypot(v.x,v.y)))
        knob = Offset(center.x+factor*v.x,center.y+factor*v.y)
        val direction = calculateDirection(knob,center,radius*.5f).name
        source("vertical", when { direction.startsWith("North") -> 87; direction.startsWith("South") -> 83; else -> null })
        source("horizontal", when { direction.endsWith("East") -> 68; direction.endsWith("West") -> 65; else -> null })
        canLock = v.y < -1.3f*radius && direction == "North"
        source("sprint", if (canLock) 341 else null)
    }

    private fun releaseStick() {
        canLock = false
        stickId = -1
        activeStick = null
        for (name in listOf("vertical","horizontal","sprint")) source(name,null)
    }

    private fun pointer(id: Int, p: Offset, down: Boolean) {
        if (down) {
            systemCursor = false
            if (grabbed && config.optString("mouseTouchBlockMode") == (if (p.x < width/2f) "LEFT" else "RIGHT")) blocked.add(id)
        }
        if (down && stickId == -1) {
            val rect = controls.lastOrNull { it.stick && visible(it) && it.rect.contains(p.x,p.y) }?.rect
                ?: stickRect.takeIf { showStick() && it.contains(p.x,p.y) }
            if (rect != null) { releaseStick(); stickId = id; activeStick = rect }
        }
        if (id == stickId) { moveStick(activeStick!!, p); return }
        val previous = points.put(id,p)
        val consumed = session.frame(id,p,controls.asReversed().filter { !it.stick && visible(it) }.map { it.widget })
        syncVisibility()
        if (consumed || id in blocked) { presses.remove(id)?.end(false); return }
        val overButton = controls.any { it.widget.isPenetrable && it.widget.isPressed && it.rect.contains(p.x,p.y) }
        if (down && !overButton && (if (grabbed) config.getBoolean("gestureControl") else slide && config.getBoolean("enableMouseClick"))) {
            val press = Press(id,p,grabbed)
            presses[id] = press
            postDelayed(press, config.getLong(if (grabbed) "gestureLongPressDelay" else "mouseLongPressDelay"))
        }
        presses[id]?.let { if (!it.held && hypot(it.start.x-p.x,it.start.y-p.y)>slop) presses.remove(id)?.end(false) }
        if (grabbed) {
            if (previous != null) Bridge.sendCursorDelta((p.x-previous.x)*sensitivity,(p.y-previous.y)*sensitivity)
        } else if (!overButton && slide) {
            if (previous != null) Bridge.sendCursorPos(
                (Bridge.mouseX+(p.x-previous.x)*cursorSpeed*bufferWidth/max(1,width)).coerceIn(0f,bufferWidth.toFloat()),
                (Bridge.mouseY+(p.y-previous.y)*cursorSpeed*bufferHeight/max(1,height)).coerceIn(0f,bufferHeight.toFloat()))
        } else if (!overButton) {
            absolute(p.x,p.y)
            if (down) source("touch$id",-1)
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.isFromSource(InputDevice.SOURCE_MOUSE)) return mouse(event)
        if (magnifier?.touch(event) == true) return true
        val i = event.actionIndex
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> pointer(event.getPointerId(i),Offset(event.getX(i),event.getY(i)),true)
            MotionEvent.ACTION_MOVE -> for (n in 0 until event.pointerCount) {
                val id = event.getPointerId(n)
                if (id in points || id == stickId) pointer(id,Offset(event.getX(n),event.getY(n)),false)
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> {
                val id = event.getPointerId(i)
                session.end(id)
                blocked.remove(id)
                points.remove(id)
                presses.remove(id)?.end(true)
                source("touch$id",null)
                if (id == stickId) {
                    if (canLock) {
                        stickId = -1
                        canLock = false
                        val r = requireNotNull(activeStick)
                        knob = Offset(r.centerX(),r.top)
                    } else releaseStick()
                }
            }
            MotionEvent.ACTION_CANCEL -> reset()
        }
        invalidate()
        return true
    }

    fun mouse(e: MotionEvent): Boolean {
        if (!systemCursor && physical && !grabbed) { systemCursor = true; invalidate() }
        if (e.actionMasked == MotionEvent.ACTION_CANCEL) { reset(); return true }
        if (e.actionMasked == MotionEvent.ACTION_SCROLL) Bridge.sendScroll(e.getAxisValue(MotionEvent.AXIS_HSCROLL).toDouble(),e.getAxisValue(MotionEvent.AXIS_VSCROLL).toDouble())
        else if (hasPointerCapture()) {
            if (grabbed) Bridge.sendCursorDelta(e.x*captureSpeed,e.y*captureSpeed)
            else Bridge.sendCursorPos((Bridge.mouseX+e.x*cursorSpeed).coerceIn(0f,bufferWidth.toFloat()),
                (Bridge.mouseY+e.y*cursorSpeed).coerceIn(0f,bufferHeight.toFloat()))
        } else absolute(e.x,e.y)
        for (i in 0..2) source("mouse$i", if (e.buttonState and (1 shl i) != 0) -1-i else null)
        return true
    }

    override fun onCapturedPointerEvent(event: MotionEvent) = mouse(event)
    fun padKey(event: KeyEvent) = pad.key(event)
    fun padMotion(event: MotionEvent): Boolean {
        val accepted = pad.motion(this, event)
        if (accepted && systemCursor) { systemCursor = false; invalidate() }
        return accepted
    }

    private val update = object : Runnable {
        override fun run() {
            if (grabbed != Bridge.isGrabbing()) {
                grabbed = Bridge.isGrabbing()
                reset()
                GameKeyboard.onCursorGrabbed(grabbed)
                if (grabbed || !physical) requestPointerCapture() else releasePointerCapture()
            }
            gyro.active(grabbed)
            magnifier?.update(SDLActivity.editKeyboardVisible())
            pad.tick(bufferWidth,bufferHeight)
            if (!grabbed && (lastX != Bridge.mouseX || lastY != Bridge.mouseY || shape != RuntimeBridgeStates.cursorShape.value)) {
                shape = RuntimeBridgeStates.cursorShape.value
                lastX = Bridge.mouseX; lastY = Bridge.mouseY; invalidate()
            }
            postOnAnimation(this)
        }
    }

    private var lastX = Float.NaN
    private var lastY = Float.NaN
    fun focus(active: Boolean) {
        removeCallbacks(update)
        if (active) {
            isFocusableInTouchMode = true
            requestFocus()
            if (grabbed || !physical) requestPointerCapture()
            postOnAnimation(update)
        } else {
            gyro.active(false)
            magnifier?.update(false)
            releasePointerCapture()
            reset()
            Bridge.resetInputState()
        }
    }

    fun reset() {
        presses.values.forEach { it.end(false) }
        presses.clear()
        session.cancel(widgets)
        releaseStick()
        points.clear()
        blocked.clear()
        systemCursor = false
        pad.reset()
        sources.keys.toList().forEach { source(it,null) }
        invalidate()
    }
}

private class GameGyroscope(context: Context, config: JSONObject) : SensorEventListener {
    private val manager = context.getSystemService(SensorManager::class.java)
    private val sensor = if (config.getBoolean("gyroscopeControl")) manager.getDefaultSensor(Sensor.TYPE_GYROSCOPE) else null
    private val display = context.getSystemService(WindowManager::class.java).defaultDisplay
    private val interval = config.getInt("gyroscopeSampleRate") * 1000
    private val size = if (config.getBoolean("gyroscopeSmoothing")) config.getInt("gyroscopeSmoothingWindow") else 1
    private val xs = FloatArray(size)
    private val ys = FloatArray(size)
    private val sx = config.percent("gyroscopeSensitivity") * if (config.getBoolean("gyroscopeInvertX")) 400f else -400f
    private val sy = config.percent("gyroscopeSensitivity") * if (config.getBoolean("gyroscopeInvertY")) 400f else -400f
    private var index = 0
    private var count = 0
    private var last = 0L
    private var listening = false
    fun active(enabled: Boolean) {
        if (sensor == null || enabled == listening) return
        listening = enabled
        last = 0L; index = 0; count = 0
        if (enabled) manager.registerListener(this,sensor,interval) else manager.unregisterListener(this)
    }
    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
    override fun onSensorChanged(event: SensorEvent) {
        if (!listening || !Bridge.isGrabbing()) return
        val dt = (event.timestamp-last) * 1e-9f
        last = event.timestamp
        if (dt <= 0f || dt > .2f) return
        val x = event.values[0]; val y = event.values[1]
        when (display.rotation) {
            Surface.ROTATION_90 -> { xs[index] = -x; ys[index] = y }
            Surface.ROTATION_180 -> { xs[index] = -y; ys[index] = -x }
            Surface.ROTATION_270 -> { xs[index] = x; ys[index] = -y }
            else -> { xs[index] = y; ys[index] = x }
        }
        index = (index+1)%size
        count = min(size,count+1)
        Bridge.sendCursorDelta(xs.take(count).sum()*sx*dt/count, ys.take(count).sum()*sy*dt/count)
    }
}
