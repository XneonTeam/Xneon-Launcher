#include <jni.h>
#include <dlfcn.h>
#include <signal.h>
#include <stdio.h>
#include <unistd.h>
#include "stdio_is.h"

//
// Created by maks on 17.02.21.
//

static volatile jobject exitTrap_ctx;
static volatile jclass exitTrap_exitClass;
static volatile jmethodID exitTrap_exitMethod;
static JavaVM *exitTrap_jvm;

// Дескрипторы уже подключены в GameActivity. SIGKILL не вызывает fflush.
__attribute__((constructor)) static void configure_output(void) {
    setvbuf(stdout, NULL, _IONBF, 0);
    setvbuf(stderr, NULL, _IONBF, 0);
}

static void sdl_output(void *data, int category, int priority, const char *message) {
    fprintf(stderr, "[SDL/%d:%d] %s\n", category, priority, message);
}

JNIEXPORT void JNICALL
Java_org_xneon_launcher_GameActivity_connectSdlOutput(JNIEnv *env, jobject activity, jstring path) {
    const char *name = (*env)->GetStringUTFChars(env, path, NULL);
    if (!name) return;
    void *sdl = dlopen(name, RTLD_NOW | RTLD_NOLOAD);
    (*env)->ReleaseStringUTFChars(env, path, name);
    typedef void (*SetOutput)(void (*)(void *, int, int, const char *), void *);
    SetOutput setOutput = sdl ? (SetOutput)dlsym(sdl, "SDL_SetLogOutputFunction") : NULL;
    if (setOutput) setOutput(sdl_output, NULL);
    else fprintf(stderr, "[SDL] Log callback unavailable\n");
    if (sdl) dlclose(sdl);
}

_Noreturn void nominal_exit(int code, bool is_signal) {
    JNIEnv *env;
    jint errorCode = (*exitTrap_jvm)->GetEnv(exitTrap_jvm, (void**)&env, JNI_VERSION_1_6);

    if (errorCode == JNI_EDETACHED)
        errorCode = (*exitTrap_jvm)->AttachCurrentThread(exitTrap_jvm, &env, NULL);

    if (errorCode != JNI_OK)
        killpg(getpgrp(), SIGTERM);

    (*env)->CallStaticVoidMethod(env, exitTrap_exitClass, exitTrap_exitMethod, code, is_signal);

    // Delete the reference, not gonna need 'em later anyway
    (*env)->DeleteGlobalRef(env, exitTrap_ctx);
    (*env)->DeleteGlobalRef(env, exitTrap_exitClass);

    // A hat trick, if you will
    // Call the Android System.exit() to perform Android's shutdown hooks and do a
    // fully clean exit.
    // After doing this, either of these will happen:
    // 1. Runtime calls exit() for real and it will be handled by ByteHook's recurse handler
    // and redirected back to the OS
    // 2. Zygote sends SIGTERM (no handling necessary, the process perishes)
    // 3. A different thread calls exit() and the hook will go through the exit_tripped path
    jclass systemClass = (*env)->FindClass(env,"java/lang/System");
    jmethodID exitMethod = (*env)->GetStaticMethodID(env, systemClass, "exit", "(I)V");
    (*env)->CallStaticVoidMethod(env, systemClass, exitMethod, 0);
    // System.exit() should not ever return, but the compiler doesn't know about that
    // so put a while loop here
    while(1) {}
}

JNIEXPORT void JNICALL
Java_org_xneon_launcher_core_bridge_RuntimeBridge_setupExitMethod(JNIEnv *env, jclass clazz,
                                                        jobject context) {
    exitTrap_ctx = (*env)->NewGlobalRef(env,context);
    (*env)->GetJavaVM(env,&exitTrap_jvm);
    exitTrap_exitClass = (*env)->NewGlobalRef(env,(*env)->FindClass(env,"org/xneon/launcher/core/bridge/RuntimeInvoker"));
    exitTrap_exitMethod = (*env)->GetStaticMethodID(env, exitTrap_exitClass, "jvmExit", "(IZ)V");
}
