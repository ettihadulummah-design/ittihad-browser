package com.ittihadulummah.browser

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.app.SearchManager
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.provider.MediaStore
import android.text.TextUtils
import android.util.Base64
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.android.material.bottomsheet.BottomSheetDialog
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.net.URLEncoder

/** একটি ট্যাব — pendingUrl থাকলে ট্যাবটি এখনো লোড হয়নি (প্রথমবার দেখালে লোড হবে) */
class Tab(val web: WebView, var pendingUrl: String?) {
    var title: String = "নতুন ট্যাব"
    var desktop: Boolean = false
}

class MainActivity : AppCompatActivity() {

    companion object {
        const val NEWTAB = "file:///android_asset/newtab.html"
        private val CITY_KEYS = arrayOf("dhaka", "chattogram", "sylhet", "rajshahi", "khulna", "barishal", "rangpur", "mymensingh", "cumilla", "narayanganj", "gazipur", "coxsbazar", "bogura", "jashore", "noakhali", "feni", "brahmanbaria", "tangail", "dinajpur", "kishoreganj")
        private val CITY_NAMES = arrayOf("ঢাকা", "চট্টগ্রাম", "সিলেট", "রাজশাহী", "খুলনা", "বরিশাল", "রংপুর", "ময়মনসিংহ", "কুমিল্লা", "নারায়ণগঞ্জ", "গাজীপুর", "কক্সবাজার", "বগুড়া", "যশোর", "নোয়াখালী", "ফেনী", "ব্রাহ্মণবাড়িয়া", "টাঙ্গাইল", "দিনাজপুর", "কিশোরগঞ্জ")
    }

    private lateinit var store: Store
    private lateinit var container: FrameLayout
    private lateinit var mainLayout: View
    private lateinit var fullscreen: FrameLayout
    private lateinit var address: EditText
    private lateinit var progress: ProgressBar
    private lateinit var siteIcon: ImageView
    private lateinit var btnStar: ImageButton
    private lateinit var btnReload: ImageButton
    private lateinit var btnBack: ImageButton
    private lateinit var btnForward: ImageButton
    private lateinit var tabCount: TextView

    private val tabs = mutableListOf<Tab>()
    private var current = -1
    private val cur: Tab? get() = tabs.getOrNull(current)

    private var mobileUA = ""
    private var desktopUA = ""
    @Volatile private var adblockOn = true
    private var loading = false

    private var customView: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingDownload: (() -> Unit)? = null
    @Volatile private var blobExpectedAt = 0L

    private val storagePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) pendingDownload?.invoke() else toast("ফাইল সেভের অনুমতি ছাড়া ডাউনলোড করা যাবে না")
        pendingDownload = null
    }

    private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
        fileCallback = null
    }

    // ================= জীবনচক্র =================

    override fun onCreate(savedInstanceState: Bundle?) {
        store = Store(this)
        applyTheme()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        container = findViewById(R.id.container)
        mainLayout = findViewById(R.id.mainLayout)
        fullscreen = findViewById(R.id.fullscreen)
        address = findViewById(R.id.address)
        progress = findViewById(R.id.progress)
        siteIcon = findViewById(R.id.siteIcon)
        btnStar = findViewById(R.id.btnStar)
        btnReload = findViewById(R.id.btnReload)
        btnBack = findViewById(R.id.btnBack)
        btnForward = findViewById(R.id.btnForward)
        tabCount = findViewById(R.id.tabCount)

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        // WebView-এর "wv" চিহ্ন বাদ — সাইটগুলো যেন একে পূর্ণ Chrome হিসেবে চেনে (WhatsApp Web ইত্যাদি)
        val def = WebSettings.getDefaultUserAgent(this)
        mobileUA = def.replace("; wv)", ")").replace(Regex("Version/[\\d.]+ "), "")
        val chromeVer = Regex("Chrome/([\\d.]+)").find(def)?.groupValues?.get(1) ?: "131.0.0.0"
        desktopUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$chromeVer Safari/537.36"
        adblockOn = store.adblock
        AdBlocker.init(this)

        setupBars()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { goBackOrExit() }
        })

        // আগের ট্যাব ফিরিয়ে আনা — শুধু সামনেরটা এখনই লোড হয়
        val (saved, idx) = store.loadTabs()
        for (u in saved) newTab(u, activate = false, lazy = true)
        if (tabs.isNotEmpty()) switchTo(idx.coerceIn(0, tabs.size - 1))
        val intentUrl = urlFromIntent(intent)
        if (intentUrl != null) newTab(intentUrl, activate = true)
        else if (tabs.isEmpty()) newTab(NEWTAB, activate = true)

        // দিনে দুবার নতুন ভার্সন খোঁজা
        container.postDelayed({
            if (System.currentTimeMillis() - store.lastUpdateCheck > 12L * 3600 * 1000) {
                store.lastUpdateCheck = System.currentTimeMillis()
                Updater.check(this, manual = false)
            }
        }, 6000)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        urlFromIntent(intent)?.let { newTab(it, activate = true) }
    }

    override fun onResume() {
        super.onResume()
        // "Install unknown apps" অনুমতি দিয়ে ফিরে এলে আপডেট ইনস্টল চালিয়ে যাওয়া
        val f = Updater.pendingInstall
        if (f != null && f.exists() && (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls())) {
            Updater.install(this, f)
        }
        for (t in tabs) t.web.onResume()
    }

    override fun onPause() {
        super.onPause()
        saveTabs()
        val n = AdBlocker.takeBlocked()
        if (n > 0) store.blockedTotal = store.blockedTotal + n
        CookieManager.getInstance().flush()
        for (t in tabs) if (t !== cur) t.web.onPause()
    }

    override fun onDestroy() {
        for (t in tabs) { (t.web.parent as? ViewGroup)?.removeView(t.web); t.web.destroy() }
        tabs.clear()
        super.onDestroy()
    }

    private fun applyTheme() {
        AppCompatDelegate.setDefaultNightMode(
            when (store.theme) {
                "light" -> AppCompatDelegate.MODE_NIGHT_NO
                "dark" -> AppCompatDelegate.MODE_NIGHT_YES
                else -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
            }
        )
    }

    private fun urlFromIntent(intent: Intent?): String? {
        if (intent == null) return null
        return when (intent.action) {
            Intent.ACTION_VIEW -> intent.dataString
            Intent.ACTION_WEB_SEARCH -> intent.getStringExtra(SearchManager.QUERY)?.let { toUrl(it) }
            else -> null
        }
    }

    // ================= ট্যাব =================

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val web = WebView(this)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportZoom(true)
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            userAgentString = mobileUA
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) safeBrowsingEnabled = true
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        web.webViewClient = client
        web.webChromeClient = chrome
        web.addJavascriptInterface(BlobSaver(), "IttihadBlob")
        web.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            startDownload(web, url, userAgent, contentDisposition, mimeType)
        }
        return web
    }

    private fun newTab(url: String?, activate: Boolean, lazy: Boolean = false): Tab {
        val tab = Tab(createWebView(), if (lazy) url else null)
        if (lazy && url != null) tab.title = url
        tabs.add(tab)
        if (!lazy && url != null) tab.web.loadUrl(url)
        if (activate) switchTo(tabs.size - 1) else updateTabCount()
        return tab
    }

    private fun switchTo(i: Int) {
        if (i !in tabs.indices) return
        cur?.web?.onPause()
        container.removeAllViews()
        current = i
        val t = tabs[i]
        (t.web.parent as? ViewGroup)?.removeView(t.web)
        container.addView(t.web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        t.web.onResume()
        t.pendingUrl?.let { t.web.loadUrl(it); t.pendingUrl = null }
        setAddress(t.web.url ?: NEWTAB)
        updateBars()
        updateTabCount()
        saveTabs()
    }

    private fun closeTab(i: Int) {
        if (i !in tabs.indices) return
        val t = tabs.removeAt(i)
        container.removeView(t.web)
        t.web.destroy()
        if (tabs.isEmpty()) { current = -1; newTab(NEWTAB, activate = true); return }
        current = -1
        switchTo(minOf(i, tabs.size - 1))
    }

    private fun tabOf(view: WebView?): Tab? = tabs.firstOrNull { it.web === view }

    private fun saveTabs() {
        val urls = tabs.map { t -> t.pendingUrl ?: t.web.url ?: NEWTAB }
            .filter { it.startsWith("http") || it.startsWith(NEWTAB) }
        store.saveTabs(urls, current.coerceAtLeast(0).coerceAtMost((urls.size - 1).coerceAtLeast(0)))
    }

    private fun showTabSwitcher() {
        val dlg = BottomSheetDialog(this)
        val pad = dp(16)
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad) }
        val head = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        head.addView(TextView(this).apply {
            text = "খোলা ট্যাব (${tabs.size})"; textSize = 17f; setTypeface(typeface, Typeface.BOLD)
            setTextColor(ContextCompat.getColor(this@MainActivity, R.color.text_main))
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        head.addView(TextView(this).apply {
            text = "+ নতুন ট্যাব"; textSize = 15f; setPadding(pad, pad / 2, 0, pad / 2)
            setTextColor(ContextCompat.getColor(this@MainActivity, R.color.ittihad_green))
            setOnClickListener { dlg.dismiss(); newTab(NEWTAB, activate = true) }
        })
        list.addView(head)
        tabs.forEachIndexed { i, t ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(10), 0, dp(10))
                setOnClickListener { dlg.dismiss(); switchTo(i) }
            }
            row.addView(TextView(this).apply {
                text = if (t.title.isBlank() || (t.web.url ?: "").startsWith(NEWTAB)) "নতুন ট্যাব" else t.title
                maxLines = 1; ellipsize = TextUtils.TruncateAt.END; textSize = 15f
                setTextColor(ContextCompat.getColor(this@MainActivity, if (i == current) R.color.ittihad_green else R.color.text_main))
                if (i == current) setTypeface(typeface, Typeface.BOLD)
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(ImageButton(this).apply {
                setImageResource(R.drawable.ic_close)
                background = null
                contentDescription = "বন্ধ"
                setOnClickListener { dlg.dismiss(); closeTab(i); showTabSwitcherIfMany() }
            }, LinearLayout.LayoutParams(dp(40), dp(40)))
            list.addView(row)
        }
        dlg.setContentView(ScrollView(this).apply { addView(list) })
        dlg.show()
    }

    private fun showTabSwitcherIfMany() { if (tabs.size > 1) showTabSwitcher() }

    // ================= বার ও বোতাম =================

    private fun setupBars() {
        address.setOnEditorActionListener { _, actionId, event ->
            if (actionId == EditorInfo.IME_ACTION_GO || event?.keyCode == KeyEvent.KEYCODE_ENTER) {
                go(address.text.toString()); true
            } else false
        }
        btnReload.setOnClickListener { val w = cur?.web ?: return@setOnClickListener; if (loading) w.stopLoading() else w.reload() }
        btnBack.setOnClickListener { cur?.web?.let { if (it.canGoBack()) it.goBack() } }
        btnForward.setOnClickListener { cur?.web?.let { if (it.canGoForward()) it.goForward() } }
        findViewById<ImageButton>(R.id.btnHome).setOnClickListener { cur?.web?.loadUrl(NEWTAB) }
        findViewById<View>(R.id.btnTabs).setOnClickListener { showTabSwitcher() }
        findViewById<ImageButton>(R.id.btnMenu).setOnClickListener { showMenu(it) }
        btnStar.setOnClickListener {
            val w = cur?.web ?: return@setOnClickListener
            val u = w.url ?: return@setOnClickListener
            if (!u.startsWith("http")) return@setOnClickListener
            val added = store.toggleBookmark(u, w.title ?: u)
            toast(if (added) "বুকমার্ক যোগ হয়েছে ★" else "বুকমার্ক সরানো হয়েছে")
            updateBars()
        }
        siteIcon.setOnClickListener {
            val u = cur?.web?.url ?: ""
            toast(when {
                u.startsWith("https://") -> "🔒 সংযোগ নিরাপদ (HTTPS)"
                u.startsWith("http://") -> "⚠ সংযোগ নিরাপদ নয় — এখানে পাসওয়ার্ড দেবেন না"
                else -> "Ittihad Browser"
            })
        }
    }

    private fun go(text: String) {
        val w = cur?.web ?: return
        w.loadUrl(toUrl(text))
        hideKeyboard()
        address.clearFocus()
        w.requestFocus()
    }

    private fun setAddress(url: String) {
        if (address.hasFocus()) return
        address.setText(if (url.startsWith(NEWTAB)) "" else url)
        siteIcon.setImageResource(if (url.startsWith("http://")) R.drawable.ic_warn else R.drawable.ic_lock)
    }

    private fun updateBars() {
        val w = cur?.web
        btnBack.alpha = if (w?.canGoBack() == true) 1f else 0.35f
        btnForward.alpha = if (w?.canGoForward() == true) 1f else 0.35f
        btnStar.setImageResource(if (store.isBookmarked(w?.url)) R.drawable.ic_star_filled else R.drawable.ic_star)
        btnStar.visibility = if (w?.url?.startsWith("http") == true) View.VISIBLE else View.GONE
        btnReload.setImageResource(if (loading) R.drawable.ic_close else R.drawable.ic_refresh)
    }

    private fun updateTabCount() { tabCount.text = if (tabs.size > 99) ":D" else tabs.size.toString() }

    private fun showMenu(anchor: View) {
        val pm = PopupMenu(this, anchor)
        val m = pm.menu
        m.add(0, 1, 1, "নতুন ট্যাব")
        m.add(0, 2, 2, "বুকমার্ক")
        m.add(0, 3, 3, "হিস্টোরি")
        m.add(0, 4, 4, "ডাউনলোড")
        m.add(0, 5, 5, "পেজ শেয়ার করুন")
        m.add(0, 6, 6, "ডেস্কটপ সাইট").apply { isCheckable = true; isChecked = cur?.desktop == true }
        m.add(0, 7, 7, "অ্যাড ব্লকার (${store.blockedTotal + AdBlocker.blockedSession} ব্লক)").apply { isCheckable = true; isChecked = adblockOn }
        m.add(0, 8, 8, "থিম: লাইট / ডার্ক")
        m.add(0, 9, 9, "সার্চ ইঞ্জিন")
        m.add(0, 10, 10, "নামাজের সময়ের জেলা")
        m.add(0, 11, 11, "ব্রাউজিং ডেটা মুছুন")
        m.add(0, 12, 12, "আপডেট খুঁজুন")
        m.add(0, 13, 13, "Ittihad Browser সম্পর্কে")
        pm.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                1 -> newTab(NEWTAB, activate = true)
                2 -> showBookmarks()
                3 -> showHistory()
                4 -> try { startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)) } catch (e: Exception) { toast("ডাউনলোড ফোল্ডার খোলা যায়নি") }
                5 -> sharePage()
                6 -> toggleDesktop()
                7 -> { adblockOn = !adblockOn; store.adblock = adblockOn; toast(if (adblockOn) "অ্যাড ব্লকার চালু" else "অ্যাড ব্লকার বন্ধ"); cur?.web?.reload() }
                8 -> chooseTheme()
                9 -> chooseEngine()
                10 -> chooseCity()
                11 -> clearData()
                12 -> Updater.check(this, manual = true)
                13 -> AlertDialog.Builder(this).setTitle("Ittihad Browser")
                    .setMessage("ভার্সন ${BuildConfig.VERSION_NAME}\nইত্তেহাদুল উম্মাহ ফাউন্ডেশন\n\nবিজ্ঞাপনমুক্ত, নিরাপদ ও হালকা ব্রাউজার।\nব্লক তালিকায় ${AdBlocker.size()}টি বিজ্ঞাপন/ট্র্যাকার ডোমেইন।")
                    .setPositiveButton("ঠিক আছে", null).show()
            }
            true
        }
        pm.show()
    }

    private fun showBookmarks() {
        val list = store.bookmarks()
        if (list.isEmpty()) { toast("কোনো বুকমার্ক নেই — ☆ চাপে যোগ করুন"); return }
        AlertDialog.Builder(this).setTitle("বুকমার্ক")
            .setItems(list.map { it.title }.toTypedArray()) { _, i -> cur?.web?.loadUrl(list[i].url) }
            .setNeutralButton("সম্পাদনা") { _, _ -> deleteBookmarks() }
            .setNegativeButton("বন্ধ", null).show()
    }

    private fun deleteBookmarks() {
        val list = store.bookmarks()
        val checked = BooleanArray(list.size)
        AlertDialog.Builder(this).setTitle("যেগুলো মুছবেন বাছাই করুন")
            .setMultiChoiceItems(list.map { it.title }.toTypedArray(), checked) { _, i, c -> checked[i] = c }
            .setPositiveButton("মুছুন") { _, _ -> list.forEachIndexed { i, b -> if (checked[i]) store.removeBookmark(b.url) }; updateBars() }
            .setNegativeButton("বাতিল", null).show()
    }

    private fun showHistory() {
        val list = store.history().take(300)
        if (list.isEmpty()) { toast("হিস্টোরি খালি"); return }
        AlertDialog.Builder(this).setTitle("হিস্টোরি")
            .setItems(list.map { it.title.ifBlank { it.url } }.toTypedArray()) { _, i -> cur?.web?.loadUrl(list[i].url) }
            .setNeutralButton("সব মুছুন") { _, _ -> store.clearHistory(); toast("হিস্টোরি মুছে ফেলা হয়েছে") }
            .setNegativeButton("বন্ধ", null).show()
    }

    private fun sharePage() {
        val w = cur?.web ?: return
        val u = w.url ?: return
        if (!u.startsWith("http")) return
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, u).putExtra(Intent.EXTRA_SUBJECT, w.title), "শেয়ার করুন"))
    }

    private fun toggleDesktop() {
        val t = cur ?: return
        t.desktop = !t.desktop
        t.web.settings.userAgentString = if (t.desktop) desktopUA else mobileUA
        t.web.settings.loadWithOverviewMode = true
        t.web.reload()
    }

    private fun chooseTheme() {
        val keys = arrayOf("system", "light", "dark")
        val names = arrayOf("ফোনের সেটিং অনুযায়ী", "লাইট", "ডার্ক")
        AlertDialog.Builder(this).setTitle("থিম")
            .setSingleChoiceItems(names, keys.indexOf(store.theme).coerceAtLeast(0)) { d, i ->
                d.dismiss(); store.theme = keys[i]; saveTabs(); applyTheme()
            }.show()
    }

    private fun chooseEngine() {
        val keys = arrayOf("google", "duckduckgo", "brave", "bing")
        val names = arrayOf("Google", "DuckDuckGo (প্রাইভেট)", "Brave Search (প্রাইভেট)", "Bing")
        AlertDialog.Builder(this).setTitle("সার্চ ইঞ্জিন")
            .setSingleChoiceItems(names, keys.indexOf(store.engine).coerceAtLeast(0)) { d, i -> d.dismiss(); store.engine = keys[i] }
            .show()
    }

    private fun chooseCity() {
        AlertDialog.Builder(this).setTitle("নামাজের সময়ের জেলা")
            .setSingleChoiceItems(CITY_NAMES, CITY_KEYS.indexOf(store.prayerCity).coerceAtLeast(0)) { d, i ->
                d.dismiss(); store.prayerCity = CITY_KEYS[i]
                if ((cur?.web?.url ?: "").startsWith(NEWTAB)) cur?.web?.reload()
            }.show()
    }

    private fun clearData() {
        AlertDialog.Builder(this).setTitle("ব্রাউজিং ডেটা মুছুন")
            .setMessage("হিস্টোরি, কুকি, ক্যাশ ও সাইটের সংরক্ষিত ডেটা মুছে যাবে। সব সাইট থেকে লগআউট হয়ে যাবেন। বুকমার্ক থাকবে।")
            .setPositiveButton("মুছুন") { _, _ ->
                store.clearHistory()
                CookieManager.getInstance().removeAllCookies(null)
                CookieManager.getInstance().flush()
                WebStorage.getInstance().deleteAllData()
                for (t in tabs) { t.web.clearCache(true); t.web.clearHistory() }
                toast("ব্রাউজিং ডেটা মুছে ফেলা হয়েছে")
            }
            .setNegativeButton("বাতিল", null).show()
    }

    // ================= নেভিগেশন =================

    private fun isLocalHost(h: String): Boolean =
        h == "localhost" || h.startsWith("127.") || h.startsWith("10.") || h.startsWith("192.168.") ||
            Regex("^172\\.(1[6-9]|2\\d|3[01])\\.").containsMatchIn(h)

    private fun toUrl(input: String): String {
        val s = input.trim()
        if (s.isEmpty()) return NEWTAB
        if (Regex("^(https?|file|about|data|javascript):", RegexOption.IGNORE_CASE).containsMatchIn(s)) return s
        val looksLikeHost = !s.contains(' ') && (
            Regex("^[\\w-]+(\\.[\\w-]+)+(:\\d+)?(/.*)?$").matches(s) ||
                Regex("^localhost(:\\d+)?(/.*)?$", RegexOption.IGNORE_CASE).matches(s) ||
                Regex("^\\d+\\.\\d+\\.\\d+\\.\\d+(:\\d+)?(/.*)?$").matches(s))
        if (looksLikeHost) {
            val host = s.split('/', ':')[0]
            return (if (isLocalHost(host)) "http://" else "https://") + s
        }
        val q = URLEncoder.encode(s, "UTF-8")
        return when (store.engine) {
            "duckduckgo" -> "https://duckduckgo.com/?q=$q"
            "bing" -> "https://www.bing.com/search?q=$q"
            "brave" -> "https://search.brave.com/search?q=$q"
            else -> "https://www.google.com/search?q=$q"
        }
    }

    /** http/https ছাড়া অন্য লিংক (ফোন, ইমেইল, অ্যাপ) — সংশ্লিষ্ট অ্যাপে খোলা */
    private fun handleSpecialUrl(view: WebView, url: String): Boolean {
        if (url.startsWith("ittihad://go/")) {
            val q = Uri.parse(url).getQueryParameter("q") ?: ""
            view.loadUrl(toUrl(q))
            return true
        }
        val scheme = Uri.parse(url).scheme?.lowercase() ?: return false
        if (scheme in setOf("http", "https", "file", "about", "data", "blob", "javascript")) return false
        if (scheme == "intent") {
            try {
                val intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
                intent.addCategory(Intent.CATEGORY_BROWSABLE)
                intent.component = null
                intent.selector = null
                try { startActivity(intent) } catch (e: Exception) {
                    val fallback = intent.getStringExtra("browser_fallback_url")
                    if (fallback != null && fallback.startsWith("http")) view.loadUrl(fallback) else toast("এই লিংক খোলার অ্যাপ পাওয়া যায়নি")
                }
            } catch (e: Exception) { toast("লিংকটি খোলা যায়নি") }
            return true
        }
        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (e: Exception) { toast("এই লিংক খোলার অ্যাপ পাওয়া যায়নি") }
        return true
    }

    private fun goBackOrExit() {
        if (customView != null) { exitFullscreen(); return }
        if (address.hasFocus()) { address.clearFocus(); hideKeyboard(); setAddress(cur?.web?.url ?: NEWTAB); return }
        val w = cur?.web
        if (w != null && w.canGoBack()) { w.goBack(); return }
        if (tabs.size > 1) { closeTab(current); return }
        finish()
    }

    private fun injectNewtabData(view: WebView) {
        val bms = JSONArray()
        for (b in store.bookmarks().take(12)) bms.put(JSONObject().put("title", b.title).put("url", b.url))
        val d = JSONObject()
            .put("bookmarks", bms)
            .put("blocked", store.blockedTotal + AdBlocker.blockedSession)
            .put("showPrayer", true)
            .put("prayerCity", store.prayerCity)
            .put("hijriAdjust", 0)
        view.evaluateJavascript("window.__setData && window.__setData($d);", null)
    }

    // ================= WebView ক্লায়েন্ট =================

    private val client = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val v = view ?: return false
            val url = request?.url?.toString() ?: return false
            return handleSpecialUrl(v, url)
        }

        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
            if (view != null && view === cur?.web) {
                loading = true
                setAddress(url ?: "")
                updateBars()
            }
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            val v = view ?: return
            val u = url ?: ""
            if (u.startsWith(NEWTAB)) injectNewtabData(v)
            else if (u.startsWith("http")) store.addHistory(u, v.title ?: u)
            if (v === cur?.web) {
                loading = false
                progress.visibility = View.GONE
                setAddress(u)
                updateBars()
            }
            saveTabs()
        }

        override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
            if (view != null && view === cur?.web && url != null) { setAddress(url); updateBars() }
        }

        override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
            if (!adblockOn || request == null || request.isForMainFrame) return null
            if (AdBlocker.isBlocked(request.url?.host)) {
                return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
            }
            return null
        }
    }

    private val chrome = object : WebChromeClient() {
        override fun onProgressChanged(view: WebView?, newProgress: Int) {
            if (view != null && view === cur?.web) {
                progress.progress = newProgress
                progress.visibility = if (newProgress < 100) View.VISIBLE else View.GONE
            }
        }

        override fun onReceivedTitle(view: WebView?, title: String?) {
            tabOf(view)?.title = title ?: ""
        }

        // পপআপ: শুধু ব্যবহারকারীর ক্লিকে খোলা (পপআপ বিজ্ঞাপন ব্লক) — নতুন ট্যাবে
        override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean {
            if (!isUserGesture || resultMsg == null) { toast("পপআপ ব্লক করা হয়েছে"); return false }
            val tab = newTab(null, activate = true)
            val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
            transport.webView = tab.web
            resultMsg.sendToTarget()
            return true
        }

        override fun onCloseWindow(window: WebView?) {
            val i = tabs.indexOfFirst { it.web === window }
            if (i >= 0) closeTab(i)
        }

        override fun onShowCustomView(view: View?, callback: WebChromeClient.CustomViewCallback?) {
            if (view == null) return
            if (customView != null) { callback?.onCustomViewHidden(); return }
            customView = view
            customCallback = callback
            fullscreen.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            fullscreen.visibility = View.VISIBLE
            mainLayout.visibility = View.GONE
            setSystemBars(false)
        }

        override fun onHideCustomView() { exitFullscreen() }

        override fun onShowFileChooser(webView: WebView?, filePathCallback: ValueCallback<Array<Uri>>?, fileChooserParams: WebChromeClient.FileChooserParams?): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = filePathCallback
            val intent = fileChooserParams?.createIntent()
            if (intent == null) { fileCallback = null; return false }
            return try { fileChooser.launch(intent); true } catch (e: Exception) { fileCallback = null; toast("ফাইল বাছাই করা যাচ্ছে না"); false }
        }

        override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
            callback?.invoke(origin, false, false)
        }

        override fun onPermissionRequest(request: PermissionRequest?) {
            request?.deny()
        }
    }

    private fun exitFullscreen() {
        val v = customView ?: return
        fullscreen.removeView(v)
        fullscreen.visibility = View.GONE
        mainLayout.visibility = View.VISIBLE
        customView = null
        customCallback?.onCustomViewHidden()
        customCallback = null
        setSystemBars(true)
    }

    private fun setSystemBars(show: Boolean) {
        val c = WindowInsetsControllerCompat(window, window.decorView)
        if (show) c.show(WindowInsetsCompat.Type.systemBars())
        else {
            c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            c.hide(WindowInsetsCompat.Type.systemBars())
        }
        WindowCompat.setDecorFitsSystemWindows(window, true)
    }

    // ================= ডাউনলোড =================

    private fun startDownload(view: WebView, url: String, ua: String?, cd: String?, mime: String?) {
        if (url.startsWith("blob:") || url.startsWith("data:")) { saveBlob(view, url, cd, mime); return }
        if (!url.startsWith("http")) { toast("এই ফাইলটি ডাউনলোড করা যাচ্ছে না"); return }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            pendingDownload = { startDownload(view, url, ua, cd, mime) }
            storagePermission.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            return
        }
        try {
            val name = URLUtil.guessFileName(url, cd, mime)
            val req = DownloadManager.Request(Uri.parse(url)).apply {
                if (mime != null) setMimeType(mime)
                addRequestHeader("User-Agent", ua ?: mobileUA)
                CookieManager.getInstance().getCookie(url)?.let { addRequestHeader("Cookie", it) }
                setTitle(name)
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            }
            (getSystemService(DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
            toast("ডাউনলোড শুরু: $name")
        } catch (e: Exception) {
            toast("ডাউনলোড শুরু করা যায়নি")
        }
    }

    /** blob:/data: লিংকের ফাইল (যেমন পোর্টালের "PDF দেখুন") — পেজ থেকে পড়ে Downloads-এ সেভ ও খোলা */
    private fun saveBlob(view: WebView, url: String, cd: String?, mime: String?) {
        var name = URLUtil.guessFileName(url, cd, mime)
        val ext = mime?.let { MimeTypeMap.getSingleton().getExtensionFromMimeType(it) }
        if (ext != null && (name.endsWith(".bin") || !name.contains('.'))) name = name.substringBeforeLast('.') + "." + ext
        val js = """
            (function(){
              fetch(${JSONObject.quote(url)}).then(function(r){ return r.blob(); }).then(function(b){
                var fr = new FileReader();
                fr.onloadend = function(){ IttihadBlob.save(fr.result, b.type || ${JSONObject.quote(mime ?: "")}, ${JSONObject.quote(name)}); };
                fr.readAsDataURL(b);
              }).catch(function(e){ IttihadBlob.fail(String(e)); });
            })();
        """.trimIndent()
        blobExpectedAt = System.currentTimeMillis()
        view.evaluateJavascript(js, null)
        toast("ফাইল সেভ হচ্ছে…")
    }

    inner class BlobSaver {
        @JavascriptInterface
        fun save(dataUrl: String?, mime: String?, name: String?) {
            // শুধু ব্রাউজারের নিজের শুরু করা ডাউনলোড — কোনো সাইট নিজে থেকে ফাইল লিখতে পারবে না
            if (System.currentTimeMillis() - blobExpectedAt > 60_000) return
            blobExpectedAt = 0L
            try {
                val d = dataUrl ?: return
                val comma = d.indexOf(',')
                if (comma < 0) return
                val bytes = Base64.decode(d.substring(comma + 1), Base64.DEFAULT)
                if (bytes.size > 200 * 1024 * 1024) { runOnUiThread { toast("ফাইলটি খুব বড়") }; return }
                val type = if (mime.isNullOrBlank()) "application/octet-stream" else mime
                val safeName = (name ?: "file").replace(Regex("[\\\\/:*?\"<>|]"), "_")
                val uri = writeToDownloads(safeName, type, bytes)
                runOnUiThread {
                    toast("Downloads-এ সেভ হয়েছে: $safeName")
                    if (uri != null) {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
                        } catch (e: Exception) { /* খোলার অ্যাপ নেই — শুধু সেভ */ }
                    }
                }
            } catch (e: Exception) {
                runOnUiThread { toast("ফাইল সেভ করা যায়নি") }
            }
        }

        @JavascriptInterface
        fun fail(msg: String?) { runOnUiThread { toast("ফাইলটি আনা যায়নি") } }
    }

    private fun writeToDownloads(name: String, mime: String, bytes: ByteArray): Uri? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return null
            contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
            uri
        } else {
            @Suppress("DEPRECATION")
            val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            dir.mkdirs()
            val f = File(dir, name)
            f.writeBytes(bytes)
            null
        }
    }

    // ================= সহায়ক =================

    private fun hideKeyboard() {
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(address.windowToken, 0)
    }

    private fun toast(msg: String) { Toast.makeText(this, msg, Toast.LENGTH_SHORT).show() }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
