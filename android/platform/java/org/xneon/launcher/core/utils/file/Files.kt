package org.xneon.launcher.core.utils.file

import java.io.File

fun File.child(vararg names: String) = names.fold(this) { dir, name -> File(dir, name) }
fun File.ensureDirectory() = apply { check(isDirectory || mkdirs()) }
fun File.ensureParentDirectory() = apply { parentFile?.ensureDirectory() }
