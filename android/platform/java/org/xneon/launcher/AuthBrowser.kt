package org.xneon.launcher

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.roundToInt

/**
 * Нативное окно OAuth поверх WebView лаунчера (по образцу NewsReader).
 *
 * Загружает страницу провайдера внутри приложения и перехватывает переход на
 * redirect_uri (включая https://login.live.com/oauth20_desktop.srf, который
 * системный браузер вернуть приложению не может).
 */
internal class AuthBrowser(
    private val host: WebView,
    private val startUrl: String,
    private val redirectUri: String,
    private val result: (String?) -> Unit,
) {
    private val context = host.context
    private val parent = host.parent as FrameLayout
    private val previousAccessibility = host.importantForAccessibility
    private val backdrop = FrameLayout(context)
    private val container = LinearLayout(context)
    private val page = WebView(context)
    private val timeout = Runnable { dismiss() }
    private val redirect = Uri.parse(redirectUri)
    private var done = false
    private var cleaned = false

    private fun matchesRedirect(url: String): Boolean {
        val uri = Uri.parse(url)
        if (!partEquals(uri.scheme, redirect.scheme)) return false
        if (!partEquals(uri.host, redirect.host)) return false
        if (effectivePort(uri) != effectivePort(redirect)) return false
        return uri.userInfo == null && redirectPath(uri) == redirectPath(redirect)
    }

    // Пустой путь и корень `/` для redirect_uri равнозначны (OneDrive).
    private fun redirectPath(uri: Uri) = uri.encodedPath?.ifEmpty { "/" } ?: "/"

    private fun partEquals(a: String?, b: String?) =
        a != null && b != null && a.equals(b, ignoreCase = true)

    private fun effectivePort(uri: Uri): Int {
        if (uri.port != -1) return uri.port
        return when (uri.scheme?.lowercase()) {
            "https" -> 443
            "http" -> 80
            else -> -1
        }
    }

    private fun handleUrl(url: String): Boolean {
        if (matchesRedirect(url)) {
            page.post { finish(url) }
            return true
        }
        val uri = Uri.parse(url)
        return !partEquals(uri.scheme, "https") || uri.host.isNullOrBlank() ||
            uri.userInfo != null || partEquals(uri.host, "appassets.local")
    }

    fun show() {
        val start = Uri.parse(startUrl)
        require(partEquals(start.scheme, "https") && !start.host.isNullOrBlank() &&
            start.userInfo == null && !partEquals(start.host, "appassets.local")) {
            "OAuth URL must use HTTPS"
        }
        val redirectScheme = redirect.scheme?.lowercase()
        val redirectHost = redirect.host
        require((redirectScheme == "https" || redirectScheme == "http") && !redirectHost.isNullOrBlank()) {
            "Invalid OAuth redirect URI"
        }
        if (redirectScheme == "http") {
            require(redirectHost.equals("localhost", ignoreCase = true) || redirectHost == "127.0.0.1") {
                "Insecure OAuth redirect URI"
            }
        }

        fun dp(value: Int) = (value * context.resources.displayMetrics.density).roundToInt()
        val barHeight = dp(48)
        val panelColor = Color.parseColor("#141420")
        val bar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(panelColor)
            setPadding(dp(8), 0, dp(4), 0)
        }
        val title = TextView(context).apply {
            text = start.host
            textSize = 16f
            setTextColor(Color.WHITE)
            maxLines = 1
            setPadding(dp(8), 0, 0, 0)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val close = TextView(context).apply {
            text = "✕"
            textSize = 20f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            contentDescription = context.getString(android.R.string.cancel)
            setOnClickListener { dismiss() }
            layoutParams = LinearLayout.LayoutParams(barHeight, barHeight)
        }
        bar.addView(title)
        bar.addView(close)

        container.orientation = LinearLayout.VERTICAL
        container.background = GradientDrawable().apply {
            setColor(panelColor)
            cornerRadius = dp(16).toFloat()
        }
        container.clipToOutline = true
        container.elevation = dp(8).toFloat()
        container.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, barHeight))
        container.addView(page, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        page.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(page, true)
        }
        page.webChromeClient = WebChromeClient()
        page.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: android.webkit.WebResourceRequest): Boolean =
                if (request.isForMainFrame) handleUrl(request.url.toString())
                else !partEquals(request.url.scheme, "https")

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (handleUrl(url)) {
                    view.stopLoading()
                } else {
                    title.text = Uri.parse(url).host
                }
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (matchesRedirect(url)) page.post { finish(url) }
            }
        }

        backdrop.setBackgroundColor(0xA6000000.toInt())
        backdrop.isClickable = true
        backdrop.addView(container, FrameLayout.LayoutParams(0, 0, Gravity.CENTER))
        backdrop.addOnLayoutChangeListener { _, left, top, right, bottom, _, _, _, _ ->
            val width = (right - left - dp(32)).coerceIn(0, dp(680))
            val height = (bottom - top - dp(32)).coerceIn(0, dp(800))
            val params = container.layoutParams as FrameLayout.LayoutParams
            if (params.width != width || params.height != height) {
                params.width = width
                params.height = height
                container.layoutParams = params
            }
        }
        parent.addView(backdrop, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
        ))
        host.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        page.postDelayed(timeout, AUTH_TIMEOUT_MS)
        page.loadUrl(startUrl)
    }

    fun dismiss() {
        if (done) {
            cleanupView()
            return
        }
        done = true
        page.removeCallbacks(timeout)
        cleanupView()
        result(null)
    }

    /** Закрывает окно без вызова [result] (например, при ошибке открытия). */
    fun discard() {
        done = true
        page.removeCallbacks(timeout)
        cleanupView()
    }

    private fun finish(url: String?) {
        if (done) return
        done = true
        page.removeCallbacks(timeout)
        cleanupView()
        result(url)
    }

    private fun cleanupView() {
        if (cleaned) return
        cleaned = true
        runCatching { page.stopLoading() }
        parent.removeView(backdrop)
        host.importantForAccessibility = previousAccessibility
        runCatching { page.destroy() }
    }

    private companion object {
        // Закрываем окно до того, как истечёт таймаут вызова Android-плагина.
        const val AUTH_TIMEOUT_MS = 290_000L
    }
}
