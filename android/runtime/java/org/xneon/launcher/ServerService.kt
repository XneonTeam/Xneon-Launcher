package org.xneon.launcher

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.os.ParcelFileDescriptor
import android.os.ResultReceiver
import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.util.Size
import android.widget.Toast
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.xneon.launcher.core.bridge.NativeLibraryLoader
import org.xneon.launcher.core.context.GlobalContext
import org.xneon.launcher.core.path.LibPath
import org.xneon.launcher.runtime.Log
import org.xneon.launcher.runtime.gameFailure
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileDescriptor
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.net.URL
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Foreground-сервис в процессе :server. HotSpot инициализируется один раз на процесс,
 * а RuntimeInvoker.jvmExit убивает процесс, поэтому сервер нельзя запускать в процессе
 * приложения. Команды идут через stdin-пайп (ResultReceiver code 1), остановка — code 143.
 *
 * Уведомление живое: CPU/RAM/uptime обновляются из этого же процесса, онлайн и лимит
 * игроков берутся из локального Minecraft status ping, локальный IP — из сетевых
 * интерфейсов, публичный IP — с api.ipify.org, а адрес XN Connect приходит из main
 * (code 4) только пока relay действительно запущен.
 */
class ServerService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val finished = AtomicBoolean()
    private val stopping = AtomicBoolean()
    @Volatile private var started = false
    @Volatile private var foreground = false
    @Volatile private var destroyed = false
    @Volatile private var receiver: ResultReceiver? = null
    @Volatile private var commands: ResultReceiver? = null
    @Volatile private var commandOutput: FileOutputStream? = null
    private var stdinAgentFd = -1
    private val stdioKeepAlive = ArrayList<FileDescriptor>()
    private var metricsJob: Job? = null
    private var statusJob: Job? = null
    private var addressJob: Job? = null
    private var stopTimeoutJob: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null

    @Volatile private var startedAtElapsed = SystemClock.elapsedRealtime()
    @Volatile private var port = 25565
    @Volatile private var maxPlayers = 20
    @Volatile private var onlinePlayers = 0
    @Volatile private var serverRunning = false
    @Volatile private var cpuPercent = 0
    @Volatile private var memoryBytes = 0L
    @Volatile private var memoryLimitBytes = 2L * 1024L * 1024L * 1024L
    @Volatile private var localIp: String? = null
    @Volatile private var publicIp: String? = null
    @Volatile private var xnConnectAddress: String? = null
    @Volatile private var statusPingMode = MODE_UNKNOWN

    override fun onCreate() {
        super.onCreate()
        GlobalContext = applicationContext
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(CHANNEL, "Minecraft Server", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Состояние локального сервера Minecraft"
            setShowBadge(false)
            setSound(null, null)
            enableVibration(false)
        }
        manager.createNotificationChannel(channel)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_COPY_XN -> {
                if (started) copyXnAddress() else stopSelf()
                return START_NOT_STICKY
            }
            ACTION_COPY_IP -> {
                if (started) copyIpAddress() else stopSelf()
                return START_NOT_STICKY
            }
            ACTION_STOP -> {
                if (started) requestStop() else stopSelf()
                return START_NOT_STICKY
            }
        }
        if (started) return START_NOT_STICKY
        val receiver = intent?.getParcelableExtra<ResultReceiver>("receiver")
        val plan = intent?.getStringExtra("plan")?.let { runCatching { JSONObject(it) }.getOrNull() }
        if (receiver == null || plan == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        started = true
        this.receiver = receiver
        GlobalContext = applicationContext
        startedAtElapsed = SystemClock.elapsedRealtime()
        val properties = loadServerProperties(plan)
        port = plan.optInt("port", 0).takeIf { it in 1..65535 }
            ?: properties["server-port"]?.toIntOrNull()?.takeIf { it in 1..65535 }
            ?: 25565
        maxPlayers = plan.optInt("maxPlayers", 0).takeIf { it > 0 }
            ?: properties["max-players"]?.toIntOrNull()?.takeIf { it > 0 }
            ?: 20
        memoryLimitBytes = parseMemoryLimit(plan)
        localIp = detectLocalIpv4() ?: "127.0.0.1"
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        foreground = true
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "xneon:server")
            .apply {
                setReferenceCounted(false)
                acquire()
            }
        startMonitors()
        scope.launch { run(plan) }
        return START_NOT_STICKY
    }

    private fun startMonitors() {
        metricsJob = scope.launch {
            var lastCpu = Process.getElapsedCpuTime()
            var lastWall = SystemClock.elapsedRealtime()
            while (currentCoroutineContext().isActive) {
                val nowWall = SystemClock.elapsedRealtime()
                val nowCpu = Process.getElapsedCpuTime()
                val cpuDelta = (nowCpu - lastCpu).coerceAtLeast(0L)
                val wallDelta = (nowWall - lastWall).coerceAtLeast(1L)
                cpuPercent = ((cpuDelta * 100L) / wallDelta).toInt().coerceIn(0, 100)
                lastCpu = nowCpu
                lastWall = nowWall
                val info = Debug.MemoryInfo()
                Debug.getMemoryInfo(info)
                memoryBytes = info.totalPss.toLong() * 1024L
                receiver?.send(2, Bundle().apply {
                    putLong("cpuMilliseconds", nowCpu)
                    putLong("workingSetBytes", memoryBytes)
                })
                refreshNotification()
                delay(METRICS_INTERVAL_MS)
            }
        }
        statusJob = scope.launch {
            while (currentCoroutineContext().isActive) {
                val status = pingServerStatus()
                if (status != null) {
                    val changed = !serverRunning || status.first != onlinePlayers || status.second != maxPlayers
                    serverRunning = true
                    onlinePlayers = status.first
                    if (status.second > 0) maxPlayers = status.second
                    if (changed) refreshNotification()
                }
                delay(STATUS_INTERVAL_MS)
            }
        }
        addressJob = scope.launch {
            var nextPublicRefresh = 0L
            while (currentCoroutineContext().isActive) {
                val detected = detectLocalIpv4()
                if (detected != null && detected != localIp) {
                    localIp = detected
                    refreshNotification()
                }
                val now = SystemClock.elapsedRealtime()
                if (now >= nextPublicRefresh) {
                    val fetched = fetchPublicIp()
                    if (fetched != null) {
                        if (fetched != publicIp) {
                            publicIp = fetched
                            refreshNotification()
                        }
                        nextPublicRefresh = now + PUBLIC_REFRESH_MS
                    } else {
                        nextPublicRefresh = now + PUBLIC_RETRY_MS
                    }
                }
                delay(ADDRESS_POLL_MS)
            }
        }
    }

    private fun report(stage: String, code: Int? = null, error: String? = null) {
        if (code != null && !finished.compareAndSet(false, true)) return
        if (code == null && finished.get()) return
        val data = Bundle().apply {
            putString("stage", stage)
            putInt("pid", Process.myPid())
            // Код выхода едет в Bundle: resultCode 2 занят метриками, а JVM
            // может завершиться с кодом 2.
            if (code != null) putInt("code", code)
            if (stage == "initializing") {
                commands?.let { putParcelable("commands", parcelReceiver(it)) }
            }
            putBoolean("terminal", code != null)
            if (error != null) putString("error", error)
        }
        receiver?.send(0, data)
        if (code != null) {
            foreground = false
            stopMonitors()
            wakeLock?.let { lock -> if (lock.isHeld) runCatching { lock.release() } }
            wakeLock = null
            // Снимаем уведомление и останавливаем сервис синхронно: при выходе JVM
            // RuntimeInvoker.jvmExit сразу убивает процесс, отложенный Handler не успеет.
            runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
            runCatching { stopSelf() }
            Handler(Looper.getMainLooper()).postDelayed({
                Process.killProcess(Process.myPid())
            }, 100)
        }
    }

    private fun createStdin() {
        // В процессе :server fd 0 может прийти закрытым. Тогда Os.pipe() вернёт его
        // первым элементом, а dup2(pipe[0], 0) + close(pipe[0]) закроет читающий конец,
        // и любой write в commandOutput будет падать с EPIPE. Занимаем 0/1/2 заранее.
        ensureStdio()
        val pipe = Os.pipe()
        Os.dup2(pipe[0], 0)
        // JLI может временно подменить fd 0. Агент JVM до запуска main открывает
        // отдельную копию читающего конца, не зависящую от дальнейшего состояния fd 0.
        stdinAgentFd = ParcelFileDescriptor.dup(pipe[0]).detachFd()
        Os.close(pipe[0])
        commandOutput = FileOutputStream(pipe[1])
        commands = object : ResultReceiver(Handler(Looper.getMainLooper())) {
            override fun onReceiveResult(code: Int, data: Bundle?) {
                when (code) {
                    RESULT_STOP -> {
                        report("stopped", 143)
                        return
                    }
                    RESULT_COMMAND -> {
                        val command = data?.getString("command") ?: return
                        try {
                            commandOutput?.write("$command\n".toByteArray(Charsets.UTF_8))
                            commandOutput?.flush()
                        } catch (e: Throwable) {
                            // Сервер уже закрыл stdin — команда не дойдёт, отчёт о выходе придёт отдельно.
                            android.util.Log.w("XneonServer", "Command write failed: ${e.message}")
                        }
                    }
                    RESULT_NOTIFICATION -> {
                        xnConnectAddress = data?.getString("xnConnectAddress")?.takeIf { it.isNotBlank() }
                        refreshNotification()
                    }
                }
            }
        }
    }

    private fun ensureStdio() {
        val descriptors = listOf(
            Triple(FileDescriptor.`in`, OsConstants.O_RDONLY, 0),
            Triple(FileDescriptor.out, OsConstants.O_WRONLY, 0),
            Triple(FileDescriptor.err, OsConstants.O_WRONLY, 0),
        )
        for ((descriptor, flags, mode) in descriptors) {
            val open = try {
                Os.fcntlInt(descriptor, OsConstants.F_GETFD, 0)
                true
            } catch (_: ErrnoException) {
                false
            }
            if (!open) {
                stdioKeepAlive += Os.open("/dev/null", flags, mode)
            }
        }
    }

    private suspend fun run(plan: JSONObject) {
        try {
            createStdin()
            report("initializing")
            connectOutput(filesDir, plan.getJSONObject("output"), "server-output-")
            Log.i("Android", "Loading JNI and exit hook")
            NativeLibraryLoader.loadPojavLib()
            NativeLibraryLoader.loadPojavAWTLib()
            NativeLibraryLoader.loadExitHookLib()
            LibPath.configureServer(File(plan.getString("javaHome")))
            val session = ServerSession(this, plan, stdinAgentFd, { code, signal ->
                report(if (signal) "signal" else "exited", code)
            }) { report("launching") }
            report("preparing-runtime")
            val code = session.launch(Size(0, 0))
            report("exited", code)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            report("failed", 31, gameFailure(e))
        }
    }

    private fun requestStop() {
        if (finished.get()) return
        if (!stopping.compareAndSet(false, true)) return
        refreshNotification()
        val output = commandOutput
        val writeError = if (output == null) {
            "no stdin channel"
        } else {
            runCatching {
                output.write("stop\n".toByteArray(Charsets.UTF_8))
                output.flush()
            }.exceptionOrNull()?.let { "${it.javaClass.simpleName}: ${it.message}" }
        }
        if (output == null || writeError != null) {
            android.util.Log.w("XneonServer", "Stop via stdin failed ($writeError), finishing immediately")
            report("stopped", 143)
            return
        }
        // Даём серверу штатно сохранить мир; если он завис — принудительно завершаем.
        stopTimeoutJob = scope.launch {
            delay(STOP_TIMEOUT_MS)
            if (!finished.get()) report("stopped", 143)
        }
    }

    private fun copyXnAddress() {
        val address = xnConnectAddress?.takeIf { it.isNotBlank() } ?: return
        copyToClipboard("XN Connect", address)
    }

    private fun copyIpAddress() {
        val address = publicIp?.let { formatHostPort(it, port) }
            ?: localIp?.let { formatHostPort(it, port) }
            ?: return
        copyToClipboard("IP сервера", address)
    }

    private fun copyToClipboard(label: String, value: String) {
        val manager = getSystemService(ClipboardManager::class.java) ?: return
        manager.setPrimaryClip(ClipData.newPlainText(label, value))
        runCatching { Toast.makeText(this, "Скопировано: $value", Toast.LENGTH_SHORT).show() }
    }

    private fun buildNotification() = NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(android.R.drawable.stat_sys_download)
        .setContentTitle(buildTitle())
        .setContentText(buildSummary())
        .setStyle(NotificationCompat.BigTextStyle().bigText(buildExpandedText()))
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setAutoCancel(false)
        .setSilent(true)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setContentIntent(mainActivityIntent())
        .apply {
            if (!xnConnectAddress.isNullOrBlank()) {
                addAction(android.R.drawable.ic_menu_save, "Коп. XN", actionIntent(ACTION_COPY_XN, REQUEST_COPY_XN))
            }
            addAction(android.R.drawable.ic_menu_save, "Коп. IP", actionIntent(ACTION_COPY_IP, REQUEST_COPY_IP))
            addAction(android.R.drawable.ic_menu_close_clear_cancel, "Стоп", actionIntent(ACTION_STOP, REQUEST_STOP))
        }
        .build()

    private fun refreshNotification() {
        if (!foreground || finished.get() || destroyed) return
        runCatching {
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification())
        }
    }

    private fun buildTitle(): String {
        val status = when {
            stopping.get() -> "Сервер останавливается"
            serverRunning -> "Сервер запущен"
            else -> "Сервер запускается"
        }
        return "$status • $onlinePlayers/$maxPlayers игроков"
    }

    private fun buildSummary(): String {
        val stats = buildStatsLine(compact = true)
        return stats
    }

    private fun buildExpandedText(): String {
        val lines = mutableListOf<String>()
        lines += buildStatsLine(compact = false)
        val local = localIp ?: "127.0.0.1"
        lines += "Локальный: ${formatHostPort(local, port)}"
        publicIp?.let { lines += "Публичный: ${formatHostPort(it, port)}" }
        xnConnectAddress?.takeIf { it.isNotBlank() }?.let { lines += "XN Connect: $it" }
        return lines.joinToString("\n")
    }

    private fun buildStatsLine(compact: Boolean): String {
        val usedGb = memoryBytes.toDouble() / GB
        val limitGb = memoryLimitBytes.toDouble() / GB
        val uptime = formatUptime((SystemClock.elapsedRealtime() - startedAtElapsed).coerceAtLeast(0L))
        return if (compact) {
            String.format(Locale.US, "CPU: %d%% • RAM: %.1f/%.1f GB • Uptime: %s", cpuPercent, usedGb, limitGb, uptime)
        } else {
            String.format(Locale.US, "CPU: %d%% | RAM: %.1f / %.1f GB | Uptime: %s", cpuPercent, usedGb, limitGb, uptime)
        }
    }

    private fun mainActivityIntent(): PendingIntent {
        val launch = packageManager.getLaunchIntentForPackage(packageName)
            ?: Intent().setClassName(packageName, "org.xneon.launcher.ElectrobunActivity")
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(
            this,
            REQUEST_OPEN,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun actionIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, ServerService::class.java).setAction(action)
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun loadServerProperties(plan: JSONObject): Map<String, String> {
        val dir = plan.optString("serverDir").takeIf { it.isNotBlank() } ?: return emptyMap()
        val file = File(dir, "server.properties")
        if (!file.isFile) return emptyMap()
        return runCatching {
            file.readLines(Charsets.UTF_8).mapNotNull { line ->
                val trimmed = line.trim()
                if (trimmed.isEmpty() || trimmed.startsWith("#") || trimmed.startsWith("!")) return@mapNotNull null
                val index = trimmed.indexOf('=')
                if (index <= 0) null else trimmed.substring(0, index).trim() to trimmed.substring(index + 1).trim()
            }.toMap()
        }.getOrDefault(emptyMap())
    }

    private fun parseMemoryLimit(plan: JSONObject): Long {
        val args = plan.optJSONArray("args")
        if (args != null) {
            for (i in args.length() - 1 downTo 0) {
                val arg = args.optString(i)
                val match = XMX_PATTERN.find(arg) ?: continue
                val amount = match.groupValues[1].toLongOrNull() ?: continue
                val multiplier = when (match.groupValues[2].lowercase(Locale.US)) {
                    "k" -> 1024L
                    "m" -> 1024L * 1024L
                    "g" -> 1024L * 1024L * 1024L
                    "t" -> 1024L * 1024L * 1024L * 1024L
                    else -> 1L
                }
                val bytes = runCatching { Math.multiplyExact(amount, multiplier) }.getOrNull()
                if (bytes != null && bytes > 0) return bytes
            }
        }
        return 2L * 1024L * 1024L * 1024L
    }

    private fun formatUptime(uptimeMs: Long): String {
        val totalSeconds = uptimeMs / 1000
        val hours = totalSeconds / 3600
        val minutes = (totalSeconds % 3600) / 60
        val seconds = totalSeconds % 60
        return String.format(Locale.US, "%02d:%02d:%02d", hours, minutes, seconds)
    }

    private fun formatHostPort(host: String, port: Int): String =
        if (host.contains(':') && !host.startsWith("[")) "[$host]:$port" else "$host:$port"

    private fun detectLocalIpv4(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            var fallback: String? = null
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val addresses = iface.inetAddresses
                while (addresses.hasMoreElements()) {
                    val address = addresses.nextElement()
                    if (address !is Inet4Address || address.isLoopbackAddress || address.isLinkLocalAddress) continue
                    val host = address.hostAddress ?: continue
                    if (address.isSiteLocalAddress) return host
                    if (fallback == null) fallback = host
                }
            }
            fallback
        } catch (_: Throwable) {
            null
        }
    }

    private fun fetchPublicIp(): String? {
        var connection: HttpURLConnection? = null
        return try {
            val urlConnection = URL(PUBLIC_IP_URL).openConnection() as HttpURLConnection
            connection = urlConnection
            urlConnection.connectTimeout = NETWORK_TIMEOUT_MS
            urlConnection.readTimeout = NETWORK_TIMEOUT_MS
            urlConnection.requestMethod = "GET"
            urlConnection.setRequestProperty("User-Agent", "XneonLauncher/Android")
            if (urlConnection.responseCode !in 200..299) return null
            val text = urlConnection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText().trim() }
            text.takeIf { it.length in 7..45 && IP_PATTERN.matches(it) }
        } catch (_: Throwable) {
            null
        } finally {
            runCatching { connection?.disconnect() }
        }
    }

    /** Minecraft Server List Ping (status) к локальному порту: online/max игроков. */
    private fun pingServerStatus(): Pair<Int, Int>? {
        if (port !in 1..65535) return null
        return when (statusPingMode) {
            MODE_MODERN -> pingModernStatus()?.let { return it }
                ?: pingLegacyStatus()?.also { statusPingMode = MODE_LEGACY }
            MODE_LEGACY -> pingLegacyStatus()?.let { return it }
                ?: pingModernStatus()?.also { statusPingMode = MODE_MODERN }
            else -> pingModernStatus()?.also { statusPingMode = MODE_MODERN }
                ?: pingLegacyStatus()?.also { statusPingMode = MODE_LEGACY }
        }
    }

    /** Status ping для 1.7+: handshake 0x00 → status 0x00 → ping 0x01 → pong. */
    private fun pingModernStatus(): Pair<Int, Int>? {
        val targetPort = port
        if (targetPort !in 1..65535) return null
        return try {
            Socket().use { socket ->
                socket.tcpNoDelay = true
                socket.connect(InetSocketAddress("127.0.0.1", targetPort), PING_TIMEOUT_MS)
                socket.soTimeout = PING_TIMEOUT_MS
                val out = DataOutputStream(BufferedOutputStream(socket.getOutputStream()))
                val handshake = ByteArrayOutputStream()
                writeVarInt(handshake, 0x00)
                writeVarInt(handshake, 47)
                writeString(handshake, "127.0.0.1")
                handshake.write((targetPort ushr 8) and 0xFF)
                handshake.write(targetPort and 0xFF)
                writeVarInt(handshake, 1)
                writeVarIntFrame(out, handshake.toByteArray())
                writeVarIntFrame(out, byteArrayOf(0x00))
                out.flush()
                val input = DataInputStream(BufferedInputStream(socket.getInputStream()))
                val length = readVarInt(input)
                if (length <= 0 || length > MAX_PING_PACKET) return null
                val packetId = readVarInt(input)
                if (packetId != 0) return null
                val jsonLength = readVarInt(input)
                if (jsonLength <= 0 || jsonLength > length) return null
                val bytes = ByteArray(jsonLength)
                input.readFully(bytes)
                // Штатный Ping после Status: без него сервер пишет SEVERE «Reached end of stream»
                // на каждый опрос, а при остановке закрывает соединение с ошибкой.
                val pingOut = ByteArrayOutputStream()
                val pingData = DataOutputStream(pingOut)
                writeVarInt(pingData, 0x01)
                pingData.writeLong(System.nanoTime())
                writeVarIntFrame(out, pingOut.toByteArray())
                out.flush()
                val pongLength = readVarInt(input)
                if (pongLength in 9..64) {
                    val pongId = readVarInt(input)
                    if (pongId == 0x01) input.readLong()
                }
                val players = JSONObject(String(bytes, Charsets.UTF_8)).optJSONObject("players") ?: return null
                val online = players.optInt("online", 0).coerceAtLeast(0)
                val max = players.optInt("max", maxPlayers).coerceAtLeast(0)
                online to max
            }
        } catch (_: Throwable) {
            null
        }
    }

    /** Legacy Server List Ping (0xFE 0x01) для 1.4–1.6, включая 1.5.2. */
    private fun pingLegacyStatus(): Pair<Int, Int>? {
        val targetPort = port
        if (targetPort !in 1..65535) return null
        return try {
            Socket().use { socket ->
                socket.tcpNoDelay = true
                socket.connect(InetSocketAddress("127.0.0.1", targetPort), PING_TIMEOUT_MS)
                socket.soTimeout = PING_TIMEOUT_MS
                socket.getOutputStream().apply {
                    write(byteArrayOf(0xFE.toByte(), 0x01))
                    flush()
                }
                val input = DataInputStream(BufferedInputStream(socket.getInputStream()))
                if (input.readUnsignedByte() != 0xFF) return null
                val length = input.readUnsignedShort()
                if (length !in 1..MAX_PING_PACKET) return null
                val chars = CharArray(length)
                for (i in 0 until length) chars[i] = input.readChar()
                parseLegacyStatus(String(chars))
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun parseLegacyStatus(text: String): Pair<Int, Int>? {
        // Формат 1.4–1.6: "§1\0<protocol>\0<version>\0<motd>\0<online>\0<max>".
        // Старый формат: "<motd>§<online>§<max>".
        if (text.startsWith("\u00a71\u0000")) {
            val parts = text.split('\u0000')
            if (parts.size < 6) return null
            val online = parts[4].trim().toIntOrNull() ?: return null
            val max = parts[5].trim().toIntOrNull() ?: return null
            return online.coerceAtLeast(0) to max.coerceAtLeast(0)
        }
        val parts = text.split('\u00a7')
        if (parts.size < 3) return null
        val online = parts[parts.size - 2].trim().toIntOrNull() ?: return null
        val max = parts[parts.size - 1].trim().toIntOrNull() ?: return null
        return online.coerceAtLeast(0) to max.coerceAtLeast(0)
    }

    private fun writeVarIntFrame(out: DataOutputStream, payload: ByteArray) {
        writeVarInt(out, payload.size)
        out.write(payload)
    }

    private fun writeVarInt(out: java.io.OutputStream, value: Int) {
        var current = value
        while (true) {
            if (current and 0x7F.inv() == 0) {
                out.write(current)
                return
            }
            out.write((current and 0x7F) or 0x80)
            current = current ushr 7
        }
    }

    private fun writeString(out: java.io.OutputStream, value: String) {
        val bytes = value.toByteArray(Charsets.UTF_8)
        writeVarInt(out, bytes.size)
        out.write(bytes)
    }

    private fun readVarInt(input: DataInputStream): Int {
        var result = 0
        var shift = 0
        var count = 0
        while (true) {
            val byte = input.readUnsignedByte()
            result = result or ((byte and 0x7F) shl shift)
            if (byte and 0x80 == 0) return result
            shift += 7
            if (++count > 5) throw IllegalStateException("VarInt too big")
        }
    }

    private fun stopMonitors() {
        metricsJob?.cancel()
        statusJob?.cancel()
        addressJob?.cancel()
        stopTimeoutJob?.cancel()
        metricsJob = null
        statusJob = null
        addressJob = null
        stopTimeoutJob = null
    }

    override fun onDestroy() {
        destroyed = true
        foreground = false
        stopMonitors()
        scope.cancel()
        wakeLock?.let { lock -> if (lock.isHeld) runCatching { lock.release() } }
        wakeLock = null
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        if (started && !finished.get()) report("stopped", 143)
        runCatching { commandOutput?.close() }
        commandOutput = null
        if (stdinAgentFd >= 0) {
            runCatching { ParcelFileDescriptor.adoptFd(stdinAgentFd).close() }
            stdinAgentFd = -1
        }
        super.onDestroy()
    }

    private companion object {
        const val CHANNEL = "xneon_server"
        const val NOTIFICATION_ID = 1430
        const val RESULT_COMMAND = 1
        const val RESULT_STOP = 143
        const val RESULT_NOTIFICATION = 4
        const val ACTION_COPY_XN = "org.xneon.launcher.action.SERVER_COPY_XN"
        const val ACTION_COPY_IP = "org.xneon.launcher.action.SERVER_COPY_IP"
        const val ACTION_STOP = "org.xneon.launcher.action.SERVER_STOP"
        const val REQUEST_OPEN = 1430
        const val REQUEST_COPY_XN = 1431
        const val REQUEST_COPY_IP = 1432
        const val REQUEST_STOP = 1433
        const val METRICS_INTERVAL_MS = 1000L
        const val STATUS_INTERVAL_MS = 3000L
        const val ADDRESS_POLL_MS = 5000L
        const val PUBLIC_REFRESH_MS = 5 * 60 * 1000L
        const val PUBLIC_RETRY_MS = 30 * 1000L
        const val NETWORK_TIMEOUT_MS = 4000
        const val PING_TIMEOUT_MS = 1200
        const val MODE_UNKNOWN = 0
        const val MODE_MODERN = 1
        const val MODE_LEGACY = 2
        const val MAX_PING_PACKET = 1024 * 1024
        const val STOP_TIMEOUT_MS = 30_000L
        const val GB = 1024.0 * 1024.0 * 1024.0
        const val PUBLIC_IP_URL = "https://api.ipify.org"
        val XMX_PATTERN = Regex("^-Xmx(\\d+)([kKmMgGtT]?)$")
        val IP_PATTERN = Regex("^[0-9a-fA-F:.]+$")
    }
}
