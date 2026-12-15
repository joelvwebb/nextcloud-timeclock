package org.timeclock.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.*
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.content.ContextCompat

/**
 * Thin native shell around the Nextcloud Time Clock web app: the PIN station (kiosk) or the full
 * manager UI. All time-clock logic, pay rules, reports and leave tracking run on the Nextcloud server
 * and are therefore identical to the desktop app, the web app and the public station.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var prefs: Prefs
    private lateinit var web: WebView
    private lateinit var root: FrameLayout
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var showingOffline = false
    private var netCallback: ConnectivityManager.NetworkCallback? = null

    private val pickFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data))
        fileCallback = null
    }
    private val settingsLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { applyConfig() }
    private var pendingPermission: PermissionRequest? = null
    private val askPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        pendingPermission?.let { req ->
            val ok = it[Manifest.permission.CAMERA] == true || hasPerm(Manifest.permission.CAMERA)
            if (ok) req.grant(req.resources) else req.deny()
        }
        pendingPermission = null
    }

    private fun hasPerm(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        WebView.setWebContentsDebuggingEnabled(false)

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            addJavascriptInterface(Bridge(), "TimeClockAndroid")
            webViewClient = Client()
            webChromeClient = Chrome()
        }
        root = FrameLayout(this).apply { addView(web) }
        // small gear in the corner; the settings screen can be PIN protected
        root.addView(TextView(this).apply {
            text = "⚙"; textSize = 20f; setPadding(28, 12, 28, 12); alpha = 0.45f
            setOnClickListener { settingsLauncher.launch(Intent(this@MainActivity, SettingsActivity::class.java)) }
        }, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END))
        setContentView(root)
        applyConfig()

        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        netCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { runOnUiThread { if (showingOffline) load() } }
        }.also { cm.registerDefaultNetworkCallback(it) }
    }

    private fun applyConfig() {
        if (!prefs.configured) { settingsLauncher.launch(Intent(this, SettingsActivity::class.java)); return }
        if (prefs.keepAwake) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val kiosk = prefs.mode == "station"
        WindowCompat.setDecorFitsSystemWindows(window, !kiosk)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            if (kiosk) { hide(WindowInsetsCompat.Type.systemBars()); systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE }
            else show(WindowInsetsCompat.Type.systemBars())
        }
        try { if (prefs.lockKiosk) startLockTask() else stopLockTask() } catch (_: Exception) { /* not permitted on this device */ }
        load()
    }

    private fun load() {
        showingOffline = false
        web.loadUrl(prefs.startUrl())
    }

    private fun showOffline() {
        showingOffline = true
        web.loadUrl("file:///android_asset/offline.html")
    }

    override fun onDestroy() {
        netCallback?.let { (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(it) }
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (prefs.mode == "admin" && web.canGoBack()) web.goBack() // the kiosk ignores Back
    }

    /* ------------------------------------------------------------------ */

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val u = request.url
            val home = Uri.parse(prefs.stationUrl)
            if (u.scheme == "file") return false
            // stay inside the Nextcloud server; anything else opens in the system browser
            if (u.host == home.host) return false
            startActivity(Intent(Intent.ACTION_VIEW, u)); return true
        }
        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) { injectHooks(view) }
        override fun onPageFinished(view: WebView, url: String) { injectHooks(view) }
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame && !showingOffline) showOffline()
        }
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
            if (request.isForMainFrame && errorResponse.statusCode >= 500 && !showingOffline) showOffline()
        }
    }

    /** Make the web UI's CSV/PDF export and print buttons work inside a WebView. */
    private fun injectHooks(v: WebView) {
        v.evaluateJavascript("""
            (function(){ if (window.__tcHook) return; window.__tcHook = 1;
              var orig = HTMLAnchorElement.prototype.click;
              HTMLAnchorElement.prototype.click = function(){
                var a = this;
                if (a.download && a.href.indexOf('blob:') === 0) {
                  fetch(a.href).then(function(r){ return r.blob(); }).then(function(b){
                    var fr = new FileReader();
                    fr.onload = function(){ TimeClockAndroid.saveFile(a.download, String(fr.result).split(',')[1] || '', b.type || 'application/octet-stream'); };
                    fr.readAsDataURL(b);
                  });
                  return;
                }
                return orig.call(a);
              };
              window.print = function(){ TimeClockAndroid.print(); };
            })();""".trimIndent(), null)
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(w: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = cb
            return try { pickFile.launch(params.createIntent()); true } catch (e: Exception) { fileCallback = null; false }
        }
        override fun onPermissionRequest(request: PermissionRequest) {
            // camera for the optional punch photo
            runOnUiThread {
                if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) && !hasPerm(Manifest.permission.CAMERA)) {
                    pendingPermission = request; askPermissions.launch(arrayOf(Manifest.permission.CAMERA))
                } else request.grant(request.resources)
            }
        }
        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            if (hasPerm(Manifest.permission.ACCESS_FINE_LOCATION)) { callback.invoke(origin, true, false); return }
            askPermissions.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            callback.invoke(origin, true, false)
        }
    }

    inner class Bridge {
        @JavascriptInterface fun retry() { runOnUiThread { load() } }

        @JavascriptInterface fun print() {
            runOnUiThread {
                val pm = getSystemService(Context.PRINT_SERVICE) as PrintManager
                pm.print("Time Clock report", web.createPrintDocumentAdapter("timeclock-report"), PrintAttributes.Builder().build())
            }
        }

        /** Saves an export (CSV / JSON backup) into the Downloads folder. */
        @JavascriptInterface fun saveFile(name: String, base64: String, mime: String) {
            val safe = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").ifEmpty { "timeclock-export" }
            try {
                val bytes = Base64.decode(base64, Base64.DEFAULT)
                val values = android.content.ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safe); put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("no uri")
                contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
                runOnUiThread { Toast.makeText(this@MainActivity, "Saved to Downloads: $safe", Toast.LENGTH_LONG).show() }
            } catch (e: Exception) {
                runOnUiThread { Toast.makeText(this@MainActivity, "Could not save the file: ${e.message}", Toast.LENGTH_LONG).show() }
            }
        }
    }
}
