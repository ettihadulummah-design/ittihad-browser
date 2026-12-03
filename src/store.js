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
    tabSleepMinutes: 30,             // নিষ্ক্রিয় ট্যাব ঘুম পাড়ানো (মেমোরি বাঁচায়)
    savePasswords: true,             // পাসওয়ার্ড সেভ করার প্রস্তাব
    autofillForms: true,             // ফর্মের আগের লেখা পরামর্শ হিসেবে দেখানো
    startup: 'continue',             // continue | newtab | home — চালুর সময় আগের ট্যাব ফিরিয়ে আনা
    spellcheck: true,                // বানান পরীক্ষা
    searchSuggest: true,             // ঠিকানা বারে সার্চ ইঞ্জিনের পরামর্শ
    showPrayer: true,                // নতুন ট্যাবে নামাজের সময়
    prayerCity: 'dhaka',
    hijriAdjust: 0,                  // হিজরি তারিখ সমন্বয় (−২ … +২ দিন)
    vaultAutoLock: 10,               // সুরক্ষিত উইন্ডো কত মিনিট অব্যবহৃত থাকলে লক হবে
    vaultRestoreTabs: true,          // সুরক্ষিত উইন্ডো খুললে আগের ট্যাব ফিরে আসবে
    vaultScreenProtect: true,        // স্ক্রিনশট/স্ক্রিন-শেয়ারে সুরক্ষিত উইন্ডো ঢাকা থাকবে
    vaultLockOnAway: true,           // Windows লক বা স্লিপ হলে সুরক্ষিত উইন্ডো লক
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
  passwords: [],                     // { id, origin, username, pass (এনক্রিপ্টেড), created, updated }
  neverSave: [],                     // যেসব সাইটে পাসওয়ার্ড সেভ করতে মানা
  formHistory: {},
  zoomLevels: {},                    // সাইটভিত্তিক জুম
  session: [],                       // শেষবার খোলা ট্যাব                   // ঘরের নাম -> [{ v, n, t }]
  tombstones: { bookmarks: {}, passwords: {} },   // মুছে ফেলার রেকর্ড (সিঙ্কের জন্য)
  sync: { enabled: false, folder: '', passEnc: '', deviceId: '', lastSync: 0, lastError: '', devices: 0, settingsTime: 0 },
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
        vpn: { ...DEFAULTS.vpn, ...(saved.vpn || {}) },
        sync: { ...DEFAULTS.sync, ...(saved.sync || {}) },
        tombstones: { ...DEFAULTS.tombstones, ...(saved.tombstones || {}) }
      };
      // v1.2: আগের ১০ মিনিটের ট্যাব-ঘুম ৩০ মিনিটে
      if (!this.data.settings._v120) {
        if (this.data.settings.tabSleepMinutes === 10) this.data.settings.tabSleepMinutes = 30;
        this.data.settings._v120 = true;
      }
    } catch (_) { /* প্রথমবার চালু */ }
    if (!this.data.sync.deviceId) this.data.sync.deviceId = require('crypto').randomBytes(8).toString('hex');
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
