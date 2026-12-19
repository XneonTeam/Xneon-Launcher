package org.xneon.launcher

import android.graphics.Outline
import android.net.Uri
import android.view.View
import android.view.ViewOutlineProvider
import android.webkit.*
import android.widget.FrameLayout
import org.json.JSONObject
import kotlin.math.roundToInt

/** Только полотно статьи. Шапка, загрузка и ошибки остаются в общем React-модале. */
internal class NewsReader(
    private val host: WebView,
    val id: String,
    private val args: JSONObject,
    private val result: (Boolean) -> Unit,
) {
    private val parent = host.parent as FrameLayout
    private val page = WebView(host.context)
    private var script = args.getString("script")
    private var radius = 0f
    private var pending = true
    private var closed = false
    private val timeout = Runnable { finish(false) }

    private fun allowed(uri: Uri) = uri.scheme == "https" && !uri.host.isNullOrBlank() &&
        uri.userInfo == null && !uri.host.equals("appassets.local", ignoreCase = true)

    fun show() {
        val url = args.getString("url")
        require(allowed(Uri.parse(url)))
        page.settings.apply {
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            javaScriptEnabled = true
            domStorageEnabled = true
            useWideViewPort = true
            loadWithOverviewMode = true
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(page, false)
        page.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setRoundRect(0, 0, view.width, view.height, radius)
            }
        }
        page.clipToOutline = true
        page.visibility = View.INVISIBLE
        page.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !allowed(request.url)
            override fun onPageCommitVisible(view: WebView, url: String) = applyPage(url)
            override fun onPageFinished(view: WebView, url: String) = applyPage(url)
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) finish(false)
            }
            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (request.isForMainFrame) finish(false)
            }
        }
        resize(args.getJSONObject("bounds"))
        parent.addView(page)
        page.postDelayed(timeout, 25000)
        page.loadUrl(url)
    }

    private fun applyPage(url: String) {
        if (closed || !allowed(Uri.parse(url))) return
        page.evaluateJavascript(script) { finish(true) }
    }

    fun theme(next: String) {
        script = next
        if (!closed && !pending) page.evaluateJavascript(script, null)
    }

    fun resize(bounds: JSONObject) {
        fun px(key: String, extent: Int) = (bounds.getDouble(key).coerceIn(0.0, 1.0) * extent).roundToInt()
        radius = px("radius", host.width).toFloat()
        page.layoutParams = FrameLayout.LayoutParams(px("width", host.width), px("height", host.height)).apply {
            leftMargin = host.left + px("x", host.width)
            topMargin = host.top + px("y", host.height)
        }
        page.invalidateOutline()
    }

    private fun finish(ok: Boolean) {
        if (!pending) return
        pending = false
        page.removeCallbacks(timeout)
        if (ok) page.visibility = View.VISIBLE
        result(ok)
    }

    fun dismiss() {
        if (closed) return
        closed = true
        finish(false)
        parent.removeView(page)
        page.stopLoading()
        page.destroy()
    }
}
