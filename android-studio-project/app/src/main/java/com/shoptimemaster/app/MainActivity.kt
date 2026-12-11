package com.shoptimemaster.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.GeolocationPermissions
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private var assetServer: LoopbackAssetServer? = null
    private var pendingGoogleTokensJson: String = ""
    private var pageFinished = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        ShopLocationService.ensureChannels(this)
        handleAuthDeepLink(intent)
        addOnNewIntentListener { newIntent ->
            setIntent(newIntent)
            handleAuthDeepLink(newIntent)
        }
        requestStartupPermissions()

        val server = LoopbackAssetServer(assets, "www")
        val port = server.start()
        assetServer = server

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.setGeolocationEnabled(true)
            settings.allowFileAccess = true
            settings.allowContentAccess = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.mediaPlaybackRequiresUserGesture = false

            addJavascriptInterface(
                AndroidBridge(
                    activity = this@MainActivity,
                    pendingGoogleTokensProvider = { pendingGoogleTokensJson },
                    pendingGoogleTokensConsumer = { pendingGoogleTokensJson = "" }
                ),
                "AndroidBridge"
            )

            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String?,
                    callback: GeolocationPermissions.Callback?
                ) {
                    val hasLoc = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.ACCESS_FINE_LOCATION
                    ) == PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    ) == PackageManager.PERMISSION_GRANTED

                    if (!hasLoc) {
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            ),
                            1001
                        )
                    }
                    callback?.invoke(origin ?: "", true, false)
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    if (uri.scheme == "shoptimemaster") {
                        handleAuthUri(uri)
                        return true
                    }
                    val host = uri.host ?: ""
                    if (host == "127.0.0.1" || host == "localhost") {
                        return false
                    }
                    return try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                        true
                    } catch (_: Exception) {
                        false
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    pageFinished = true
                    flushPendingTokensToJs()
                }
            }

            setDownloadListener { url, _, _, _, _ ->
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {
                }
            }
        }

        setContentView(webView)
        webView.loadUrl("http://127.0.0.1:$port/")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAuthDeepLink(intent)
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            webView.destroy()
        }
        assetServer?.stop()
        assetServer = null
        super.onDestroy()
    }

    private fun requestStartupPermissions() {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
            needed.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), 1001)
        }
    }

    private fun handleAuthDeepLink(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme == "shoptimemaster" && uri.host == "auth") {
            handleAuthUri(uri)
        }
    }

    private fun handleAuthUri(uri: Uri) {
        val params = linkedMapOf<String, String>()
        val fragment = uri.encodedFragment ?: ""
        val query = uri.encodedQuery ?: ""
        for (rawPart in listOf(query, fragment)) {
            if (rawPart.isEmpty()) continue
            for (pair in rawPart.split("&")) {
                val eq = pair.indexOf("=")
                if (eq > 0) {
                    val k = Uri.decode(pair.substring(0, eq))
                    val v = Uri.decode(pair.substring(eq + 1))
                    params[k] = v
                }
            }
        }
        val idToken = params["id_token"] ?: ""
        val accessToken = params["access_token"] ?: ""
        if (idToken.isEmpty() && accessToken.isEmpty()) return

        pendingGoogleTokensJson = JSONObject().apply {
            put("idToken", idToken)
            put("accessToken", accessToken)
        }.toString()

        if (pageFinished) {
            flushPendingTokensToJs()
        }
    }

    private fun flushPendingTokensToJs() {
        if (pendingGoogleTokensJson.isEmpty() || !::webView.isInitialized) return
        val obj = try {
            JSONObject(pendingGoogleTokensJson)
        } catch (_: Exception) {
            return
        }
        val idQuoted = JSONObject.quote(obj.optString("idToken", ""))
        val accessQuoted = JSONObject.quote(obj.optString("accessToken", ""))
        webView.post {
            webView.evaluateJavascript(
                "if (window.__stmReceiveNativeGoogleTokens) { window.__stmReceiveNativeGoogleTokens($idQuoted, $accessQuoted); }",
                null
            )
        }
    }
}
