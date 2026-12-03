package com.ittihadulummah.browser

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.ProgressBar
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.FileProvider
import org.json.JSONArray
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * GitHub রিলিজ থেকে স্বয়ংক্রিয় আপডেট।
 * রিলিজের ট্যাগ হয় "android-v1.2.3" — তাতে যুক্ত .apk নামিয়ে ইনস্টলার খোলা হয়।
 * নতুন APK একই সই-চাবিতে সই করা না হলে Android নিজেই ইনস্টল আটকে দেয় (নিরাপত্তা)।
 */
object Updater {
    private const val API = "https://api.github.com/repos/ettihadulummah-design/ittihad-browser/releases?per_page=40"

    data class Release(val version: String, val apkUrl: String, val notes: String)

    var pendingInstall: File? = null

    fun newer(a: String, b: String): Boolean {
        val pa = a.split(".").map { it.toIntOrNull() ?: 0 }
        val pb = b.split(".").map { it.toIntOrNull() ?: 0 }
        for (i in 0 until 3) {
            val x = pa.getOrElse(i) { 0 }
            val y = pb.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return false
    }

    /** সর্বোচ্চ ভার্সনের Android রিলিজ (ত্রুটি হলে exception) */
    private fun fetchLatest(): Release? {
        val conn = (URL(API).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000; readTimeout = 20000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "IttihadBrowser-Android")
        }
        val text = conn.inputStream.bufferedReader().use { it.readText() }
        val arr = JSONArray(text)
        var best: Release? = null
        for (i in 0 until arr.length()) {
            val r = arr.getJSONObject(i)
            if (r.optBoolean("draft") || r.optBoolean("prerelease")) continue
            val tag = r.optString("tag_name")
            if (!tag.startsWith("android-v")) continue
            val ver = tag.removePrefix("android-v")
            val assets = r.optJSONArray("assets") ?: continue
            var apk: String? = null
            for (j in 0 until assets.length()) {
                val a = assets.getJSONObject(j)
                if (a.optString("name").endsWith(".apk")) apk = a.optString("browser_download_url")
            }
            if (apk == null) continue
            if (best == null || newer(ver, best.version)) best = Release(ver, apk, r.optString("body"))
        }
        return best
    }

    fun check(activity: MainActivity, manual: Boolean) {
        if (manual) Toast.makeText(activity, "আপডেট খোঁজা হচ্ছে…", Toast.LENGTH_SHORT).show()
        thread(name = "update-check") {
            var error = false
            val rel = try { fetchLatest() } catch (e: Exception) { error = true; null }
            activity.runOnUiThread {
                if (activity.isFinishing) return@runOnUiThread
                if (rel != null && newer(rel.version, BuildConfig.VERSION_NAME)) offer(activity, rel)
                else if (manual) {
                    val msg = if (error) "আপডেট খোঁজা যায়নি — ইন্টারনেট সংযোগ দেখুন" else "✓ আপনি সর্বশেষ ভার্সন (${BuildConfig.VERSION_NAME}) ব্যবহার করছেন"
                    Toast.makeText(activity, msg, Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun offer(activity: MainActivity, rel: Release) {
        val notes = rel.notes.trim().take(600)
        AlertDialog.Builder(activity)
            .setTitle("নতুন ভার্সন ${rel.version} এসেছে")
            .setMessage((if (notes.isNotEmpty()) "$notes\n\n" else "") + "আপনার বুকমার্ক, হিস্টোরি ও লগইন অক্ষত থাকবে।")
            .setPositiveButton("এখন আপডেট করুন") { _, _ -> download(activity, rel) }
            .setNegativeButton("পরে", null)
            .show()
    }

    private fun download(activity: Activity, rel: Release) {
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            setPadding(60, 30, 60, 30)
        }
        val dlg = AlertDialog.Builder(activity)
            .setTitle("আপডেট ডাউনলোড হচ্ছে…")
            .setView(bar)
            .setCancelable(false)
            .show()
        thread(name = "update-download") {
            try {
                val dir = File(activity.cacheDir, "updates")
                dir.mkdirs()
                dir.listFiles()?.forEach { it.delete() }
                val file = File(dir, "ittihad-${rel.version}.apk")
                val conn = (URL(rel.apkUrl).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = true
                    connectTimeout = 15000; readTimeout = 30000
                    setRequestProperty("User-Agent", "IttihadBrowser-Android")
                }
                val total = conn.contentLength.toLong()
                conn.inputStream.use { input ->
                    file.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        var done = 0L
                        var last = -1
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            done += n
                            if (total > 0) {
                                val p = (done * 100 / total).toInt()
                                if (p != last) { last = p; activity.runOnUiThread { bar.progress = p } }
                            }
                        }
                    }
                }
                activity.runOnUiThread { dlg.dismiss(); install(activity, file) }
            } catch (e: Exception) {
                activity.runOnUiThread {
                    dlg.dismiss()
                    Toast.makeText(activity, "আপডেট ডাউনলোড ব্যর্থ হয়েছে — পরে আবার চেষ্টা করুন", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    fun install(activity: Activity, file: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
            pendingInstall = file
            AlertDialog.Builder(activity)
                .setTitle("একবার অনুমতি দিন")
                .setMessage("আপডেট ইনস্টল করতে Ittihad Browser-কে \"Install unknown apps\" অনুমতি দিতে হবে। পরের পর্দায় চালু করে পেছনে ফিরে আসুন।")
                .setPositiveButton("অনুমতি দিন") { _, _ ->
                    activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)))
                }
                .setNegativeButton("বাতিল", null)
                .show()
            return
        }
        pendingInstall = null
        val uri = FileProvider.getUriForFile(activity, activity.packageName + ".files", file)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(intent)
    }
}
