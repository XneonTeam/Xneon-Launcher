package org.xneon.launcher.core.utils.string

fun String.extractUntilCharacter(prefix: String, end: Char) = substringAfter(prefix, "").substringBefore(end).ifEmpty { null }
