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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/gpl-3.0.txt>.
 */
package org.xneon.launcher.core.game.multirt

import org.xneon.launcher.core.utils.string.extractUntilCharacter
import java.io.File

object RuntimesManager {
    fun loadRuntime(runtimeDir: File): Runtime {
        val content = runtimeDir.resolve("release").readText()
        val javaVersion = requireNotNull(content.extractUntilCharacter("JAVA_VERSION=\"", '"'))
        val osArch = requireNotNull(content.extractUntilCharacter("OS_ARCH=\"", '"'))
        val majorVersion = javaVersion.removePrefix("1.").substringBefore('.').toInt()
        return Runtime(runtimeDir.name, javaVersion, osArch, majorVersion, false,
            runtimeDir.resolve("jre").exists() && runtimeDir.resolve("bin/javac").exists())
    }
}
