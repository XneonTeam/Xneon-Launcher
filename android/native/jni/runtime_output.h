#pragma once
#include <android/log.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>

// Только исходники игрового runtime, без чтения системного Logcat.
static inline __attribute__((format(printf, 3, 4)))
int runtime_output(int priority, const char *tag, const char *format, ...) {
    va_list args;
    va_start(args, format);
    char *message = NULL;
    int length = vasprintf(&message, format, args);
    va_end(args);
    if (length < 0) return length;
    const char level = priority >= ANDROID_LOG_ERROR ? 'E' : priority == ANDROID_LOG_WARN ? 'W' : 'I';
    fprintf(stderr, "[%c/%s] %s%s", level, tag, message, length && message[length - 1] == '\n' ? "" : "\n");
    free(message);
    return length;
}

#define __android_log_print runtime_output
