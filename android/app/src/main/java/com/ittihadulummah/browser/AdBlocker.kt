package com.ittihadulummah.browser

import android.content.Context
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * বিজ্ঞাপন ও ট্র্যাকার ব্লকার — ডোমেইন তালিকাভিত্তিক (হালকা ও দ্রুত)।
 * তালিকা সপ্তাহে একবার ইন্টারনেট থেকে হালনাগাদ হয়, ফোনে ক্যাশ থাকে।
 */
object AdBlocker {
    private const val LIST_URL = "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts"
    private const val WEEK = 7L * 24 * 3600 * 1000

    private val BUILTIN = setOf(
        "doubleclick.net", "googlesyndication.com", "googleadservices.com", "adservice.google.com",
        "pagead2.googlesyndication.com", "googletagservices.com", "adnxs.com", "taboola.com", "outbrain.com",
        "criteo.com", "criteo.net", "pubmatic.com", "rubiconproject.com", "openx.net", "amazon-adsystem.com",
        "adsrvr.org", "scorecardresearch.com", "popads.net", "popcash.net", "propellerads.com", "mgid.com",
        "revcontent.com", "exoclick.com", "juicyads.com", "adcash.com", "onclickads.net", "yllix.com",
        "adsterra.com", "hilltopads.net", "admaven.com", "clickadu.com", "trafficjunky.net", "zedo.com",
        "moatads.com", "adform.net", "smartadserver.com", "media.net", "yieldmo.com", "inmobi.com",
        "unityads.unity3d.com", "applovin.com", "app-measurement.com", "facebook-analytics.com"
    )

    @Volatile private var hosts: Set<String> = BUILTIN
    @Volatile var blockedSession: Long = 0
        private set

    fun init(context: Context) {
        thread(name = "adblock-init") {
            val file = File(context.filesDir, "hosts.txt")
            if (file.exists()) parse(file.readText())
            if (!file.exists() || System.currentTimeMillis() - file.lastModified() > WEEK) {
                try {
                    val conn = (URL(LIST_URL).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15000; readTimeout = 30000
                        setRequestProperty("User-Agent", "IttihadBrowser-Android")
                    }
                    val text = conn.inputStream.bufferedReader().use { it.readText() }
                    if (text.length > 10000) {
                        file.writeText(text)
                        parse(text)
                    }
                } catch (e: Exception) { /* পরে আবার চেষ্টা হবে */ }
            }
        }
    }

    private fun parse(text: String) {
        val set = HashSet<String>(BUILTIN)
        text.lineSequence().forEach { line ->
            val l = line.trim()
            if (l.isEmpty() || l.startsWith("#")) return@forEach
            val parts = l.split(Regex("\\s+"))
            if (parts.size < 2) return@forEach
            val h = parts[1].lowercase()
            if (h == "localhost" || h == "0.0.0.0" || h.endsWith(".local") || !h.contains('.')) return@forEach
            set.add(h)
        }
        hosts = set
    }

    /** ডোমেইন বা তার কোনো মূল ডোমেইন তালিকায় থাকলে true */
    fun isBlocked(host: String?): Boolean {
        var h = host?.lowercase() ?: return false
        val set = hosts
        while (true) {
            if (set.contains(h)) { blockedSession++; return true }
            val i = h.indexOf('.')
            if (i < 0) return false
            h = h.substring(i + 1)
            if (!h.contains('.')) return false
        }
    }

    fun takeBlocked(): Long { val n = blockedSession; blockedSession = 0; return n }

    fun size(): Int = hosts.size
}
