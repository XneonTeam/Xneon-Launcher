package org.xneon.launcher

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.os.SystemClock
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import kotlin.math.roundToInt

/** Лупа над игровой поверхностью: перемещение пальцем, масштаб касанием, закрытие справа. */
internal class InputPreview(private val view: View) {
    private val area = Rect()
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    private var image: Bitmap? = null
    private var spare: Bitmap? = null
    private var pending = false
    private var dismissed = false
    private var nextFrame = 0L
    private var zoom = 2
    private var cx = .5f
    private var cy = 1f
    private var dragging = false
    private var x = 0f
    private var y = 0f
    private var moved = false

    fun update(visible: Boolean) {
        if (!visible || dismissed) {
            if (!visible) dismissed = false
            if (!area.isEmpty) { area.setEmpty(); image = null; spare = null; view.invalidate() }
            return
        }
        val now = SystemClock.uptimeMillis()
        if (pending || now < nextFrame || view.width < 10 || view.height < 10) return
        val surface = (view.parent as? ViewGroup)?.getChildAt(0) as? SurfaceView ?: return
        if (!surface.holder.surface.isValid) return
        val frame = surface.holder.surfaceFrame
        if (frame.isEmpty) return
        nextFrame = now + 66
        area.set(view.width/10, view.height/30, view.width*9/10, view.height/5)
        val w = (frame.width()*4/5/zoom).coerceAtLeast(1)
        val h = (frame.height()/6/zoom).coerceAtLeast(1)
        val left = (cx*frame.width()-w/2).roundToInt().coerceIn(0, frame.width()-w)
        val top = (cy*frame.height()-h/2).roundToInt().coerceIn(0, frame.height()-h)
        val target = spare?.takeIf { it.width == area.width() && it.height == area.height() }
            ?: Bitmap.createBitmap(area.width(), area.height(), Bitmap.Config.ARGB_8888)
        pending = true
        try {
            PixelCopy.request(surface, Rect(left,top,left+w,top+h), target, { status ->
                pending = false
                if (status == PixelCopy.SUCCESS && !area.isEmpty) {
                    spare = image; image = target; view.invalidate()
                }
            }, view.handler)
        } catch (_: IllegalArgumentException) { pending = false }
    }

    fun draw(canvas: Canvas) {
        val bitmap = image ?: return
        canvas.drawBitmap(bitmap, null, area, paint)
        paint.color = 0xcc000000.toInt()
        canvas.drawRect((area.right-area.height()).toFloat(),area.top.toFloat(),area.right.toFloat(),area.bottom.toFloat(),paint)
        paint.color = -1
        paint.textSize = area.height()*.5f
        canvas.drawText("×",area.right-area.height()*.65f,area.centerY()+paint.textSize*.35f,paint)
    }

    fun touch(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            dragging = image != null && area.contains(event.x.toInt(),event.y.toInt())
            x = event.x; y = event.y; moved = false
        }
        if (!dragging) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_MOVE -> {
                if (!moved && kotlin.math.hypot(x-event.x,y-event.y) < 8f) return true
                moved = true
                cx = (cx+(x-event.x)/view.width/zoom).coerceIn(0f,1f)
                cy = (cy+(y-event.y)/view.height/zoom).coerceIn(0f,1f)
                x = event.x; y = event.y
            }
            MotionEvent.ACTION_UP -> {
                dragging = false
                if (!moved) {
                    if (x > area.right-area.height()) dismissed = true else zoom = zoom%4+1
                }
            }
            MotionEvent.ACTION_CANCEL -> dragging = false
        }
        return true
    }
}
