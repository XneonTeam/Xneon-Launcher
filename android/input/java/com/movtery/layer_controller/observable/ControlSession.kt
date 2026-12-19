package com.movtery.layer_controller.observable

import com.movtery.layer_controller.event.EventHandler

typealias PointerId = Int
data class Offset(val x: Float, val y: Float) {
    operator fun minus(other: Offset) = Offset(x - other.x, y - other.y)
}
data class Size(val width: Float, val height: Float)
data class PointerInputChange(val id: PointerId, val position: Offset)
class ObservableControlLayer(val uuid: String, var hide: Boolean = false)

class ControlSession(private val handler: EventHandler, private val layers: List<ObservableControlLayer>) {
    private var bus = PointerEventBus()
    private val processor = TouchProcessor(handler) { it.position }
    private val consumed = mutableSetOf<Int>()

    fun frame(id: Int, point: Offset, visible: List<ObservableWidget>): Boolean {
        processor.processFrame(bus, PointerInputChange(id, point), visible, layers,
            { consumed.add(id) }, { bus.markPointerAsMoveOnly(it) })
        return id in consumed
    }

    fun end(id: Int) {
        consumed.remove(id)
        bus.endPointer(id).forEach {
            if (!bus.heldElsewhere(it, id)) it.onReleaseEvent(handler, layers)
        }
    }

    fun cancel(widgets: List<ObservableWidget>) {
        widgets.forEach { it.onCompositionDispose(handler) }
        bus = PointerEventBus()
        consumed.clear()
    }
}
