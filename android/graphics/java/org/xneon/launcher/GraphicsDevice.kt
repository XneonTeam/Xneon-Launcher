package org.xneon.launcher

import android.opengl.EGL14.*
import android.opengl.GLES20

// Как в checkDriverGpu: проверяем GPU, а не торговое имя телефона или SoC.
internal object GraphicsDevice {
    val renderer by lazy { runCatching { query() }.getOrNull() }

    private fun query(): String? {
        val old = eglGetCurrentContext()
        if (old != EGL_NO_CONTEXT) return GLES20.glGetString(GLES20.GL_RENDERER)
        val display = eglGetDisplay(EGL_DEFAULT_DISPLAY)
        if (!eglInitialize(display, null, 0, null, 0)) return null
        var ctx = EGL_NO_CONTEXT
        var surface = EGL_NO_SURFACE
        try {
            val configs = arrayOfNulls<android.opengl.EGLConfig>(1)
            val attrs = intArrayOf(EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT, EGL_NONE)
            if (!eglChooseConfig(display, attrs, 0, configs, 0, 1, IntArray(1), 0)) return null
            val config = configs[0] ?: return null
            ctx = eglCreateContext(display, config, old, intArrayOf(EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE), 0)
            surface = eglCreatePbufferSurface(display, config, intArrayOf(EGL_WIDTH, 1, EGL_HEIGHT, 1, EGL_NONE), 0)
            if (ctx == EGL_NO_CONTEXT || surface == EGL_NO_SURFACE || !eglMakeCurrent(display, surface, surface, ctx)) return null
            return GLES20.glGetString(GLES20.GL_RENDERER)
        } finally {
            eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT)
            if (surface != EGL_NO_SURFACE) eglDestroySurface(display, surface)
            if (ctx != EGL_NO_CONTEXT) eglDestroyContext(display, ctx)
            eglTerminate(display)
        }
    }
}
