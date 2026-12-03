package com.ittihadulummah.browser

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

data class Bookmark(val title: String, val url: String)
data class HistoryItem(val title: String, val url: String, val time: Long)

/** সেটিংস, বুকমার্ক, হিস্টোরি ও খোলা ট্যাব সংরক্ষণ (শুধু এই ফোনে, অ্যাপের নিজস্ব জায়গায়) */
class Store(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("ittihad", Context.MODE_PRIVATE)

    var adblock: Boolean
        get() = prefs.getBoolean("adblock", true)
        set(v) { prefs.edit().putBoolean("adblock", v).apply() }

    /** system | light | dark */
    var theme: String
        get() = prefs.getString("theme", "system") ?: "system"
        set(v) { prefs.edit().putString("theme", v).apply() }

    /** google | duckduckgo | bing | brave */
    var engine: String
        get() = prefs.getString("engine", "google") ?: "google"
        set(v) { prefs.edit().putString("engine", v).apply() }

    var prayerCity: String
        get() = prefs.getString("prayerCity", "dhaka") ?: "dhaka"
        set(v) { prefs.edit().putString("prayerCity", v).apply() }

    var blockedTotal: Long
        get() = prefs.getLong("blockedTotal", 0L)
        set(v) { prefs.edit().putLong("blockedTotal", v).apply() }

    var lastUpdateCheck: Long
        get() = prefs.getLong("lastUpdateCheck", 0L)
        set(v) { prefs.edit().putLong("lastUpdateCheck", v).apply() }

    // ---------- বুকমার্ক ----------
    fun bookmarks(): MutableList<Bookmark> {
        val out = mutableListOf<Bookmark>()
        val raw = prefs.getString("bookmarks", null)
        val arr = try { JSONArray(raw ?: DEFAULT_BOOKMARKS) } catch (e: Exception) { JSONArray(DEFAULT_BOOKMARKS) }
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(Bookmark(o.optString("title"), o.optString("url")))
        }
        return out
    }

    private fun saveBookmarks(list: List<Bookmark>) {
        val arr = JSONArray()
        for (b in list) arr.put(JSONObject().put("title", b.title).put("url", b.url))
        prefs.edit().putString("bookmarks", arr.toString()).apply()
    }

    fun isBookmarked(url: String?): Boolean = url != null && bookmarks().any { it.url == url }

    /** @return true হলে যোগ হয়েছে, false হলে সরানো হয়েছে */
    fun toggleBookmark(url: String, title: String): Boolean {
        val list = bookmarks()
        val i = list.indexOfFirst { it.url == url }
        return if (i >= 0) { list.removeAt(i); saveBookmarks(list); false }
        else { list.add(Bookmark(title.ifBlank { url }, url)); saveBookmarks(list); true }
    }

    fun removeBookmark(url: String) { saveBookmarks(bookmarks().filter { it.url != url }) }

    // ---------- হিস্টোরি ----------
    fun history(): MutableList<HistoryItem> {
        val out = mutableListOf<HistoryItem>()
        val arr = try { JSONArray(prefs.getString("history", "[]")) } catch (e: Exception) { JSONArray() }
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(HistoryItem(o.optString("title"), o.optString("url"), o.optLong("time")))
        }
        return out
    }

    fun addHistory(url: String, title: String) {
        val list = history()
        if (list.isNotEmpty() && list[0].url == url) list[0] = HistoryItem(title, url, list[0].time)
        else list.add(0, HistoryItem(title, url, System.currentTimeMillis()))
        while (list.size > 1000) list.removeAt(list.size - 1)
        val arr = JSONArray()
        for (h in list) arr.put(JSONObject().put("title", h.title).put("url", h.url).put("time", h.time))
        prefs.edit().putString("history", arr.toString()).apply()
    }

    fun clearHistory() { prefs.edit().putString("history", "[]").apply() }

    // ---------- খোলা ট্যাব ----------
    fun saveTabs(urls: List<String>, index: Int) {
        val arr = JSONArray()
        for (u in urls) arr.put(u)
        prefs.edit().putString("tabs", arr.toString()).putInt("tabIndex", index).apply()
    }

    fun loadTabs(): Pair<List<String>, Int> {
        val arr = try { JSONArray(prefs.getString("tabs", "[]")) } catch (e: Exception) { JSONArray() }
        val list = mutableListOf<String>()
        for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotBlank() }?.let { list.add(it) }
        return Pair(list, prefs.getInt("tabIndex", 0))
    }

    companion object {
        const val DEFAULT_BOOKMARKS = """[{"title":"Ittihadul Ummah","url":"https://ittihadulummah.com"},{"title":"YouTube","url":"https://m.youtube.com"},{"title":"Gmail","url":"https://mail.google.com"}]"""
    }
}
