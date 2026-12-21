package org.xneon.launcher

import android.content.Context
import android.net.Uri
import java.io.File
import java.util.UUID

internal object JavaImport {
    suspend fun install(context: Context, root: File, value: String): String {
        val uri = Uri.parse(value)
        require(uri.scheme == "content") { "Expected content URI" }
        val parent = root.resolve("runtimes")
        check(parent.mkdirs() || parent.isDirectory)
        val id = UUID.randomUUID().toString()
        val stage = parent.resolve(".import-$id")
        val name = "custom-$id"
        check(stage.mkdir())
        try {
            val nativeDir = File(context.applicationInfo.nativeLibraryDir)
            checkNotNull(context.contentResolver.openInputStream(uri)).use {
                AndroidJavaAdapter.importArchive(it, stage, nativeDir)
            }
            val release = stage.resolve("release")
            require(release.isFile && release.length() <= 65536) { "Invalid Java release" }
            val text = release.readText()
            val version = Regex("""(?m)^JAVA_VERSION="(?:1\.)?(\d+)(?:\.|")""").find(text)?.groupValues?.get(1)?.toIntOrNull()
            require(version in listOf(8, 17, 21, 25)) { "Unsupported Java version" }
            require(Regex("""(?m)^OS_ARCH="aarch64"""").containsMatchIn(text)) { "Expected Android ARM64 Java" }
            val java = stage.resolve("bin/java")
            require(java.isFile && java.length() >= 20) { "Missing Java executable" }
            val header = ByteArray(20)
            java.inputStream().use { input ->
                var offset = 0
                while (offset < header.size) {
                    val count = input.read(header, offset, header.size - offset)
                    check(count > 0) { "Invalid Java executable" }
                    offset += count
                }
            }
            require(header.size == 20 && header[0] == 0x7f.toByte() && header[1] == 0x45.toByte() &&
                header[2] == 0x4c.toByte() && header[3] == 0x46.toByte() &&
                header[4] == 2.toByte() && header[5] == 1.toByte() && header[18] == 0xb7.toByte() && header[19] == 0.toByte()) {
                "Expected ARM64 ELF executable"
            }
            val base = if (stage.resolve("jre").isDirectory && stage.resolve("bin/javac").isFile) stage.resolve("jre") else stage
            val lib = base.resolve("lib/aarch64").takeIf { it.isDirectory } ?: base.resolve("lib")
            require(listOf("server/libjvm.so", "client/libjvm.so").any { lib.resolve(it).isFile }) { "Missing JVM library" }
            require(listOf("libjli.so", "jli/libjli.so").any { lib.resolve(it).isFile }) { "Missing JLI library" }
            check(stage.renameTo(parent.resolve(name))) { "Cannot install Java" }
            return name
        } finally {
            stage.deleteRecursively()
        }
    }
}
