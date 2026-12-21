package org.xneon.launcher

import android.content.Context
import android.util.Size
import org.json.JSONObject
import org.xneon.launcher.core.game.launch.Launcher
import org.xneon.launcher.core.game.multirt.RuntimesManager
import org.xneon.launcher.core.path.LibPath
import org.xneon.launcher.core.path.PathManager
import org.xneon.launcher.core.utils.logging.Logger
import java.io.File

/**
 * Запуск Minecraft-сервера в отдельном процессе :server.
 * В отличие от GameSession не тянет SDL/рендерер и не подключает OpenAL:
 * серверу нужны только установленная JRE и системные native-библиотеки.
 */
internal class ServerSession(private val context: Context, private val plan: JSONObject, private val stdinFd: Int,
    onExit: (Int, Boolean) -> Unit, private val starting: () -> Unit) : Launcher(
    onExit = onExit, openPath = {}
) {
    override suspend fun launch(screenSize: Size): Int {
        PathManager.DIR_GAME = File(plan.getString("serverDir")).canonicalFile
        check(PathManager.DIR_GAME.isDirectory) { "Server directory is missing" }
        runtime = RuntimesManager.loadRuntime(LibPath.javaHome)
        check(runtime.javaVersion == plan.getInt("java")) {
            "Java ${plan.getInt("java")} required, runtime is ${runtime.javaVersion}"
        }
        lwjglNativesDir = LibPath.nativeDir.absolutePath
        val array = plan.getJSONArray("args")
        val args = List(array.length()) { array.getString(it) }
        check(args.isNotEmpty()) { "Empty server launch arguments" }
        starting()
        return launchJvm(context, args, chdir(), emptyList(), Size(0, 0), useLocalLanguage = false)
    }

    // Параметры со стороны ServerManager уже содержат -Xms/-Xmx и -jar; добавляем только число ядер.
    // Launcher добавляет plan.args в конец уже после progressFinalUserArgs, поэтому
    // проверяем и логируем их вместе.
    override fun progressFinalUserArgs(args: MutableList<String>, ramAllocation: Int) {
        check(stdinFd >= 0) { "Server stdin descriptor is missing" }
        val agent = File(context.cacheDir, "server-stdin-agent.jar")
        context.assets.open("game-runtime/server-stdin-agent.jar").use { input ->
            agent.outputStream().use { output -> input.copyTo(output) }
        }
        args.add("-javaagent:${agent.absolutePath}=$stdinFd")
        val array = plan.optJSONArray("args")
        val serverArgs = if (array == null) emptyList() else List(array.length()) { array.getString(it) }
        val hasProcessorCount = (args.asSequence() + serverArgs.asSequence())
            .any { it.startsWith("-XX:ActiveProcessorCount=") }
        if (!hasProcessorCount) {
            args.add("-XX:ActiveProcessorCount=${java.lang.Runtime.getRuntime().availableProcessors()}")
        }
        Logger.info(TAG, (args.asSequence() + serverArgs.asSequence())
            .filter { it.matches(Regex("-Xms[0-9]+[mMgG]|-Xmx[0-9]+[mMgG]|-XX:ActiveProcessorCount=[0-9]+")) }
            .joinToString(" "))
    }

    override fun dlopenEngine() = Unit

    override fun chdir(): String = PathManager.DIR_GAME.absolutePath

    override fun exit() = Unit

    override fun getMinecraftPath(): String = chdir()

    override fun getDnsConfigDir(): File = PathManager.DIR_CACHE

    private companion object {
        const val TAG = "ServerSession"
    }
}
