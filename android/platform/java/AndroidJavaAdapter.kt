/*
 * Zalith Launcher 2
 * Copyright (C) 2025-2026 MovTery <movtery228@qq.com> and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/gpl-3.0.txt>.
 */

package org.xneon.launcher

import android.system.Os
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.xz.XZCompressorInputStream
import org.apache.commons.io.FileUtils
import org.apache.commons.io.IOUtils
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.zip.ZipFile

/**
 * [Modified from PojavLauncher](https://github.com/PojavLauncherTeam/PojavLauncher/blob/v3_openjdk/app_pojavlauncher/src/main/java/net/kdt/pojavlaunch/multirt/MultiRTUtils.java)
 */
internal object AndroidJavaAdapter {
    private fun postPrepare(dest: File, nativeDir: File) {
        val base = if (dest.resolve("jre").isDirectory && dest.resolve("bin/javac").isFile) dest.resolve("jre") else dest
        val lib = base.resolve("lib/aarch64").takeIf { it.isDirectory } ?: base.resolve("lib")
        val ftIn = lib.resolve("libfreetype.so.6")
        val ftOut = lib.resolve("libfreetype.so")
        if (ftIn.exists() && (!ftOut.exists() || ftIn.length() != ftOut.length())) {
            if (!ftIn.renameTo(ftOut)) throw IOException("Failed to rename freetype")
        }

        for (name in listOf("libawt_xawt.so", "libjsound.so")) {
            FileUtils.copyFile(nativeDir.resolve(name), lib.resolve(name))
        }
    }

    @Throws(IOException::class)
    suspend fun unpack(root: File, nativeDir: File, major: Int, revision: String, stage: String) = withContext(Dispatchers.IO) {
        require(stage.matches(Regex("jre-$major\\.stage-[a-f0-9-]{36}")))
        val dest = root.resolve("runtimes/$stage")
        check(dest.mkdir()) { "Cannot create Java staging directory" }
        val archives = root.resolve("archives/jre-$major")
        for (name in listOf("universal.tar.xz", "bin-arm64.tar.xz")) {
            archives.resolve(name).inputStream().use { uncompressTarXZ(it, dest) }
        }
        unpack200(nativeDir.absolutePath,dest.absolutePath)
        postPrepare(dest,nativeDir)
        dest.resolve("version").writeText(revision)
    }

    suspend fun importArchive(input: InputStream, dest: File, nativeDir: File) {
        uncompressTarXZ(input, dest)
        unpack200(nativeDir.absolutePath, dest.absolutePath)
        postPrepare(dest, nativeDir)
    }

    /**
     * Unpacks all .pack files into .jar Serves only for java 8, as java 9 brought project jigsaw
     * @param nativeLibraryDir The native lib path, required to execute the unpack200 binary
     * @param runtimePath The path to the runtime to walk into
     */
    private suspend fun unpack200(
        nativeLibraryDir: String,
        runtimePath: String
    ) = withContext(Dispatchers.Default) {
            val basePath = File(runtimePath)
            val files: Collection<File> = FileUtils.listFiles(basePath, arrayOf("pack"), true)

            val workDir = File(nativeLibraryDir)
            val processBuilder = ProcessBuilder().directory(workDir)

            files.forEach { jarFile ->
                ensureActive()
                val output = File(jarFile.absolutePath.removeSuffix(".pack"))
                val process = processBuilder.command("./libunpack200.so", "-r", jarFile.absolutePath, output.absolutePath)
                    .redirectErrorStream(true).start()
                process.inputStream.bufferedReader().useLines { lines -> lines.forEach { _ -> } }
                val code = process.waitFor()
                check(code == 0 && output.length() > 0) { "Pack200 failed (${jarFile.name}): $code" }
                ZipFile(output).use { check(it.size() > 0) { "Empty Pack200 output: $output" } }
            }
        }

    @Throws(IOException::class)
    private suspend fun uncompressTarXZ(
        inputStream: InputStream,
        dest: File
    ) = withContext(Dispatchers.IO) {
        val root = dest.canonicalFile.toPath()
        val buffer = ByteArray(8192)

        TarArchiveInputStream(XZCompressorInputStream(inputStream)).use { tarIn ->
            var entries = 0
            var total = 0L
            generateSequence { tarIn.nextEntry }.forEach { tarEntry ->
                ensureActive()
                require(++entries <= 100000) { "Too many Java archive entries" }
                require(tarEntry.size >= 0 && tarEntry.size <= (2L shl 30)) { "Java archive entry too large" }
                total += tarEntry.size
                require(total <= (8L shl 30)) { "Java archive too large" }
                val tarEntryName = tarEntry.name

                val destPath = File(dest, tarEntryName)
                require(destPath.canonicalFile.toPath().startsWith(root))
                FileUtils.forceMkdirParent(destPath)

                when {
                    tarEntry.isSymbolicLink -> {
                        require(!File(tarEntry.linkName).isAbsolute && File(destPath.parentFile,tarEntry.linkName).canonicalFile.toPath().startsWith(root))
                        Os.symlink(tarEntry.linkName, destPath.absolutePath)
                    }
                    tarEntry.isDirectory -> FileUtils.forceMkdir(destPath)
                    tarEntry.isFile ->
                        FileOutputStream(destPath).use { os ->
                            check(IOUtils.copyLarge(tarIn, os, buffer) == tarEntry.size) { "Incomplete entry: $tarEntryName" }
                        }
                    else -> error("Unsupported tar entry: $tarEntryName")
                }
            }
        }
    }

}
