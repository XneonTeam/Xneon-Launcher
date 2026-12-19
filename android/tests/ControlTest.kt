import com.movtery.layer_controller.observable.*
import com.movtery.layer_controller.event.*

fun main() {
    val failure = org.xneon.launcher.runtime.gameFailure(IllegalStateException("SDL init failed",
        UnsatisfiedLinkError("libSDL3.so --accessToken secretValue")))
    check("SDL init failed" in failure && "libSDL3.so" in failure && "secretValue" !in failure)
    check(org.xneon.launcher.runtime.gameFailure(Exception("x".repeat(50000))).length <= 16384)
    val log = mutableListOf<String>()
    val handler = EventHandler { event, down -> log.add("${event.key}:$down") }
    fun button(x: Float, key: String, toggle: Boolean = false) = ObservableWidget(
        listOf(ClickEvent(ClickEvent.Type.Key, key)), false, toggle, false
    ).apply { position = Offset(x, 0f); internalRenderSize = Size(10f,10f) }
    val buttons = listOf(button(0f,"W"), button(20f,"Space"), button(40f,"Shift",true))
    val input = ControlSession(handler, emptyList())
    input.frame(5, Offset(4f, 4f), buttons)
    input.frame(9, Offset(24f, 4f), buttons)
    input.frame(5, Offset(80f, 4f), buttons)
    input.end(9)
    input.frame(7, Offset(44f, 4f), buttons)
    input.end(7)
    check(log == listOf("W:true","Space:true","Space:false","Shift:true"))
    input.cancel(buttons)
    input.cancel(buttons)
    check(log.takeLast(2).toSet() == setOf("W:false","Shift:false") && log.size == 6)
    log.clear()
    input.frame(1, Offset(5f, 5f), buttons)
    input.frame(2, Offset(5f, 5f), buttons)
    input.end(1)
    check(log == listOf("W:true")) { "Первый палец отпустил общий ввод: $log" }
    input.end(2)
    check(log == listOf("W:true","W:false"))
    val layer = ObservableControlLayer("move")
    val gui = ObservableWidget(listOf(ClickEvent(ClickEvent.Type.SwitchLayer,"move")),false,false,false)
    gui.internalRenderSize = Size(50f,50f)
    val toggle = ControlSession(handler,listOf(layer))
    repeat(2) { n ->
        toggle.frame(4,Offset(2f,2f),listOf(gui))
        toggle.frame(4,Offset(3f,3f),listOf(gui))
        toggle.end(4)
        check(layer.hide == (n == 0))
    }
}
