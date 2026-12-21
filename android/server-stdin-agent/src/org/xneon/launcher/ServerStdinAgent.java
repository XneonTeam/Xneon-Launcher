package org.xneon.launcher;

import java.io.BufferedInputStream;
import java.io.FileInputStream;

/** Устанавливает stdin до запуска main сервера, независимо от временной подмены fd 0 в JLI. */
public final class ServerStdinAgent {
    private ServerStdinAgent() {}

    public static void premain(String descriptor) throws Exception {
        if (descriptor == null || !descriptor.matches("[0-9]+")) {
            throw new IllegalArgumentException("Invalid server stdin descriptor");
        }
        System.setIn(new BufferedInputStream(new FileInputStream("/proc/self/fd/" + descriptor)));
    }
}
