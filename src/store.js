// সহজ JSON স্টোর — সেটিংস, বুকমার্ক, হিস্টোরি, VPN সার্ভার সংরক্ষণ করে
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULTS = {
  settings: {
    searchEngine: 'google',          // google | duckduckgo | bing | brave
    homePage: 'ittihad://newtab',
    adblock: true,
    httpsOnly: true,
    secureDns: true,                 // DNS-over-HTTPS
    blockThirdPartyCookies: true,
    tabSleepMinutes: 10,             // নিষ্ক্রিয় ট্যাব ঘুম পাড়ানো (মেমোরি বাঁচায়)
    showBookmarksBar: true,
    theme: 'system',                 // system | light | dark
    blockNotifications: true,
    blockLocation: true,
    safeBrowsing: true,              // ম্যালওয়্যার ও ফিশিং সাইট সতর্কতা
    forceDarkPages: false            // সব ওয়েবসাইট ডার্ক করে দেখানো
  },
  vpn: {
    connected: false,
    activeId: null,
    servers: [
      { id: 'tor', name: 'Tor নেটওয়ার্ক (Tor চালু থাকতে হবে)', type: 'socks5', host: '127.0.0.1', port: 9050, user: '', pass: '' },
      { id: 'warp', name: 'Cloudflare WARP (প্রক্সি মোড)', type: 'socks5', host: '127.0.0.1', port: 40000, user: '', pass: '' }
    ]
  },
  bookmarks: [
    { title: 'Ittihadul Ummah', url: 'https://ittihadulummah.com' },
    { title: 'YouTube', url: 'https://www.youtube.com' },
    { title: 'Gmail', url: 'https://mail.google.com' }
  ],
  history: [],
  stats: { blockedTotal: 0 }
};

class Store {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'ittihad-data.json');
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = {
        ...this.data,
        ...saved,
        settings: { ...DEFAULTS.settings, ...(saved.settings || {}) },
        vpn: { ...DEFAULTS.vpn, ...(saved.vpn || {}) }
      };
    } catch (_) { /* প্রথমবার চালু */ }
    this._timer = null;
  }
  get(key) { return this.data[key]; }
  set(key, value) { this.data[key] = value; this.save(); }
  save() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 400);
  }
  flush() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data));
    } catch (e) { console.error('store save failed', e); }
  }
  addHistory(entry) {
    const h = this.data.history;
    if (h.length && h[0].url === entry.url) { h[0].title = entry.title; }
    else h.unshift({ ...entry, time: Date.now() });
    if (h.length > 5000) h.length = 5000;
    this.save();
  }
}

module.exports = { Store };
