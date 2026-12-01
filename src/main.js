// ============================================================
//  Ittihad Browser — মূল প্রসেস (Main process)
//  Chromium ইঞ্জিন (Electron) · অ্যাড ব্লকার · VPN/প্রক্সি · সিকিউরিটি
// ============================================================
const {
  app, BrowserWindow, WebContentsView, Menu, ipcMain, session, protocol,
  net, shell, dialog, clipboard, nativeTheme
} = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Store } = require('./store');

const store = new Store();   // রেডি হওয়ার আগেই লোড — যাতে স্টার্টআপ সুইচ সেট করা যায়

// ---------- পারফরম্যান্স ও সিকিউরিটি সুইচ ----------
app.commandLine.appendSwitch('enable-features', 'BackForwardCache,ParallelDownloading,PartitionedCookies' +
  (store.get('settings').forceDarkPages ? ',WebContentsForceDark' : ''));
app.commandLine.appendSwitch('disable-features', 'InterestFeedContentSuggestions,MediaRouter,OptimizationHints');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'default_public_interface_only');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

protocol.registerSchemesAsPrivileged([
  { scheme: 'ittihad', privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const ROOT = path.join(__dirname, '..');
const PAGES = path.join(__dirname, 'pages');
const ASSETS = path.join(ROOT, 'assets');
const NEWTAB = 'ittihad://newtab/';
const TOP_DEFAULT = 112;

let blocker = null;                 // Ghostery ad blocker ইঞ্জিন
const configuredSessions = new Set();
const adblockOn = new Set();         // যেসব সেশনে অ্যাড ব্লক চালু
const windows = new Map();          // BrowserWindow.id -> Win
const allowHttpHosts = new Set();   // ব্যবহারকারী যেসব সাইটে HTTP অনুমতি দিয়েছেন
const downloads = [];
const allowUnsafeHosts = new Set(); // ব্যবহারকারী সতর্কতা উপেক্ষা করেছেন এমন সাইট
const threatHosts = new Set();      // ম্যালওয়্যার ও ফিশিং ডোমেইন তালিকা
let tabSeq = 1;
let downloadSeq = 1;
let cleanUA = '';

// ---------- সহায়ক ফাংশন ----------
const SEARCH = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q='
};

function isLocalHost(h) {
  return h === 'localhost' || h.endsWith('.localhost') || /^127\./.test(h) || h === '[::1]' ||
    /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
}

function toUrl(input) {
  const s = String(input || '').trim();
  if (!s) return NEWTAB;
  if (/^(https?|file|ittihad|about|data|view-source):/i.test(s)) return s;
  if (!/\s/.test(s) && (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s) || /^localhost(:\d+)?(\/.*)?$/i.test(s) || /^\d+\.\d+\.\d+\.\d+(:\d+)?/.test(s))) {
    const host = s.split(/[/:]/)[0];
    return (isLocalHost(host) ? 'http://' : 'https://') + s;
  }
  const engine = SEARCH[store.get('settings').searchEngine] || SEARCH.google;
  return engine + encodeURIComponent(s);
}

function siteOf(host) {
  // সহজ eTLD+1 অনুমান (example.com, example.com.bd, example.co.uk)
  const p = String(host || '').toLowerCase().split('.');
  if (p.length <= 2) return p.join('.');
  const sld = p[p.length - 2];
  if (p[p.length - 1].length === 2 && sld.length <= 3) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}

function navHist(wc) { return wc.navigationHistory || wc; }

// ---------- Chrome পরিচয় (User-Agent ও Client Hints) ----------
const CHROME_MAJOR = String(process.versions.chrome || '140').split('.')[0];
const CH_BRANDS = `"Google Chrome";v="${CHROME_MAJOR}", "Chromium";v="${CHROME_MAJOR}", "Not.A/Brand";v="99"`;
function chromeUA() {
  const os = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64'
    : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
}

// ---------- অ্যাড ব্লকার ----------
async function loadBlocker() {
  if (blocker) return blocker;
  try {
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    const fetch = require('cross-fetch');
    const cache = path.join(app.getPath('userData'), 'adblock-engine.bin');
    // Ads + Tracking + Annoyances + YouTube সহ পূর্ণ তালিকা; ক্যাশে রাখা হয় যাতে পরের বার তাৎক্ষণিক চালু হয়
    blocker = await ElectronBlocker.fromPrebuiltFull(fetch, {
      path: cache,
      read: fs.promises.readFile,
      write: fs.promises.writeFile
    });
    blocker.on('request-blocked', (req) => onRequestBlocked(req));
    return blocker;
  } catch (e) {
    console.error('Adblock load failed:', e.message);
    return null;
  }
}

let statsTimer = null;
function onRequestBlocked(req) {
  const stats = store.get('stats');
  stats.blockedTotal = (stats.blockedTotal || 0) + 1;
  for (const w of windows.values()) {
    for (const t of w.tabs.values()) {
      if (t.view && t.view.webContents.id === req.tabId) t.blocked = (t.blocked || 0) + 1;
    }
  }
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => { store.save(); for (const w of windows.values()) w.sendState(); }, 300);
}

async function applyAdblock(ses) {
  const b = await loadBlocker();
  if (!b) return;
  const on = store.get('settings').adblock;
  try {
    if (on && !adblockOn.has(ses)) { b.enableBlockingInSession(ses); adblockOn.add(ses); }
    if (!on && adblockOn.has(ses)) { b.disableBlockingInSession(ses); adblockOn.delete(ses); }
  } catch (e) { console.error('adblock toggle', e.message); }
}

// ---------- ম্যালওয়্যার ও ফিশিং সুরক্ষা (Safe Browsing) ----------
const THREAT_LISTS = [
  ['https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt', 'https://curbengh.github.io/malware-filter/urlhaus-filter-hosts.txt'],
  ['https://malware-filter.gitlab.io/malware-filter/phishing-filter-hosts.txt', 'https://curbengh.github.io/phishing-filter/phishing-filter-hosts.txt']
];
function threatFile() { return path.join(app.getPath('userData'), 'threat-hosts.txt'); }
function parseHosts(text) {
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l || l[0] === '#') continue;
    const parts = l.split(/\s+/);
    const host = (parts.length > 1 ? parts[1] : parts[0]).toLowerCase();
    if (host && host.includes('.') && host !== '0.0.0.0') threatHosts.add(host);
  }
}
async function loadThreats(force = false) {
  let fresh = false;
  try {
    const st = fs.statSync(threatFile());
    parseHosts(fs.readFileSync(threatFile(), 'utf8'));
    fresh = Date.now() - st.mtimeMs < 24 * 3600 * 1000;
  } catch (_) {}
  if (fresh && !force) return threatHosts.size;
  const texts = [];
  for (const urls of THREAT_LISTS) {
    for (const u of urls) {
      try { const r = await net.fetch(u); if (r.ok) { texts.push(await r.text()); break; } } catch (_) {}
    }
  }
  if (texts.length) {
    threatHosts.clear();
    const all = texts.join('\n');
    parseHosts(all);
    try { fs.writeFileSync(threatFile(), all); } catch (_) {}
  }
  return threatHosts.size;
}
function isThreat(url) {
  if (!store.get('settings').safeBrowsing || !threatHosts.size) return false;
  let host;
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) return false; host = u.hostname.toLowerCase(); } catch (_) { return false; }
  if (allowUnsafeHosts.has(host)) return false;
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) if (threatHosts.has(parts.slice(i).join('.'))) return true;
  return false;
}
const dangerUrl = (url) => 'ittihad://danger/?' + new URLSearchParams({ url }).toString();

// ---------- Chrome / Edge / Brave থেকে ডেটা আমদানি ----------
function browserProfiles() {
  const home = app.getPath('home');
  const roots = process.platform === 'win32'
    ? { 'Google Chrome': path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/User Data'), 'Microsoft Edge': path.join(process.env.LOCALAPPDATA || '', 'Microsoft/Edge/User Data'), 'Brave': path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware/Brave-Browser/User Data') }
    : process.platform === 'darwin'
      ? { 'Google Chrome': path.join(home, 'Library/Application Support/Google/Chrome'), 'Microsoft Edge': path.join(home, 'Library/Application Support/Microsoft Edge'), 'Brave': path.join(home, 'Library/Application Support/BraveSoftware/Brave-Browser') }
      : { 'Google Chrome': path.join(home, '.config/google-chrome'), 'Chromium': path.join(home, '.config/chromium'), 'Microsoft Edge': path.join(home, '.config/microsoft-edge'), 'Brave': path.join(home, '.config/BraveSoftware/Brave-Browser') };
  const out = [];
  for (const [name, root] of Object.entries(roots)) {
    let dirs = [];
    try { dirs = fs.readdirSync(root).filter((d) => d === 'Default' || /^Profile \d+$/.test(d)); } catch (_) { continue; }
    for (const d of dirs) out.push({ browser: name, profile: d, dir: path.join(root, d) });
  }
  return out;
}

function addBookmarks(list) {
  const b = store.get('bookmarks');
  const have = new Set(b.map((x) => x.url));
  let n = 0;
  for (const it of list) {
    if (!it.url || !/^https?:/i.test(it.url) || have.has(it.url)) continue;
    b.push({ title: it.title || it.url, url: it.url }); have.add(it.url); n++;
  }
  store.save();
  return n;
}

async function importFromBrowsers() {
  const res = { bookmarks: 0, history: 0, sources: [], historyNote: '' };
  for (const p of browserProfiles()) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(p.dir, 'Bookmarks'), 'utf8'));
      const list = [];
      const walk = (n) => { if (!n) return; if (n.type === 'url') list.push({ title: n.name, url: n.url }); (n.children || []).forEach(walk); };
      Object.values(j.roots || {}).forEach(walk);
      const added = addBookmarks(list);
      res.bookmarks += added;
      res.sources.push(`${p.browser} (${p.profile})`);
    } catch (_) {}
    // হিস্টোরি (SQLite) — Node-এর বিল্ট-ইন sqlite থাকলে
    try {
      const { DatabaseSync } = require('node:sqlite');
      const tmp = path.join(app.getPath('temp'), 'ittihad-history-' + Date.now());
      fs.copyFileSync(path.join(p.dir, 'History'), tmp);
      const db = new DatabaseSync(tmp, { readOnly: true });
      const rows = db.prepare('SELECT url, title, last_visit_time AS t FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT 3000').all();
      db.close(); try { fs.unlinkSync(tmp); } catch (_) {}
      const h = store.get('history');
      const have = new Set(h.map((x) => x.url));
      for (const r of rows) {
        if (have.has(r.url) || !/^https?:/.test(r.url)) continue;
        h.push({ url: r.url, title: r.title || r.url, time: Math.round(Number(r.t) / 1000 - 11644473600000) });
        have.add(r.url); res.history++;
      }
      h.sort((a, b) => b.time - a.time); if (h.length > 5000) h.length = 5000;
      store.save();
    } catch (e) { if (!res.historyNote) res.historyNote = 'হিস্টোরি আনা যায়নি (Chrome বন্ধ করে আবার চেষ্টা করুন)'; }
  }
  return res;
}

function bookmarksHtml() {
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n' +
    '<DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Ittihad Browser</H3>\n<DL><p>\n' +
    store.get('bookmarks').map((b) => `<DT><A HREF="${esc(b.url)}">${esc(b.title)}</A>`).join('\n') + '\n</DL><p>\n</DL><p>\n';
}

// ---------- VPN / প্রক্সি ----------
function activeServer() {
  const v = store.get('vpn');
  return v.servers.find((s) => s.id === v.activeId) || null;
}

async function applyProxy(ses) {
  const v = store.get('vpn');
  const srv = activeServer();
  if (v.connected && srv) {
    const scheme = srv.type === 'socks5' ? 'socks5' : srv.type === 'socks4' ? 'socks4' : srv.type === 'https' ? 'https' : 'http';
    await ses.setProxy({ proxyRules: `${scheme}://${srv.host}:${srv.port}`, proxyBypassRules: '<local>' });
  } else {
    await ses.setProxy({ mode: 'direct' });
  }
  try { await ses.closeAllConnections(); } catch (_) {}
}

async function applyProxyEverywhere() {
  for (const ses of configuredSessions) await applyProxy(ses);
  const connected = store.get('vpn').connected;
  for (const w of windows.values()) {
    for (const t of w.tabs.values()) {
      if (t.view) t.view.webContents.setWebRTCIPHandlingPolicy(connected ? 'disable_non_proxied_udp' : 'default_public_interface_only');
    }
    w.sendState();
  }
}

async function checkIp(ses) {
  try {
    const r = await ses.fetch('https://ipwho.is/', { cache: 'no-store' });
    const j = await r.json();
    return { ok: true, ip: j.ip, country: j.country, city: j.city, isp: j.connection && j.connection.isp };
  } catch (e) {
    try {
      const r = await ses.fetch('https://api.ipify.org?format=json', { cache: 'no-store' });
      const j = await r.json();
      return { ok: true, ip: j.ip };
    } catch (e2) { return { ok: false, error: 'সংযোগ পাওয়া যায়নি — সার্ভার চালু আছে কিনা দেখুন' }; }
  }
}

// ---------- সেশন কনফিগারেশন (সিকিউরিটি) ----------
function configureSession(ses, incognito) {
  if (configuredSessions.has(ses)) return;
  configuredSessions.add(ses);

  if (!cleanUA) {
    cleanUA = chromeUA();
    app.userAgentFallback = cleanUA;
  }
  ses.setUserAgent(cleanUA);
  // ওয়েবসাইটের কাছে আসল Chrome হিসেবে পরিচয় (WhatsApp Web ইত্যাদির জন্য)
  const webPreload = path.join(__dirname, 'web-preload.js');
  try {
    if (typeof ses.registerPreloadScript === 'function') ses.registerPreloadScript({ type: 'frame', id: 'ittihad-chrome-compat', filePath: webPreload });
    else ses.setPreloads([...ses.getPreloads(), webPreload]);
  } catch (e) { console.error('preload', e.message); }
  ses.setSpellCheckerEnabled(false);

  // অভ্যন্তরীণ পেজ: ittihad://newtab, ittihad://assets
  ses.protocol.handle('ittihad', (req) => {
    const u = new URL(req.url);
    if (u.host === 'newtab' && u.pathname === '/data.json') {
      return new Response(JSON.stringify({
        bookmarks: store.get('bookmarks').slice(0, 12),
        blocked: store.get('stats').blockedTotal || 0,
        engine: store.get('settings').searchEngine,
        incognito
      }), { headers: { 'content-type': 'application/json' } });
    }
    let base = u.host === 'assets' ? ASSETS : PAGES;
    let rel = decodeURIComponent(u.pathname);
    if (u.host === 'newtab' && (rel === '/' || rel === '')) rel = '/newtab.html';
    if (u.host === 'error') rel = '/error.html';
    if (u.host === 'danger') rel = '/danger.html';
    const file = path.normalize(path.join(base, rel));
    if (!file.startsWith(base)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // অনুমতি: ডিফল্টভাবে বন্ধ, প্রয়োজনে জিজ্ঞাসা
  const remembered = new Map();
  ses.setPermissionCheckHandler((wc, permission) => {
    return ['fullscreen', 'clipboard-sanitized-write', 'pointerLock'].includes(permission);
  });
  ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    const s = store.get('settings');
    if (['fullscreen', 'clipboard-sanitized-write', 'pointerLock'].includes(permission)) return callback(true);
    if (permission === 'notifications' && s.blockNotifications) return callback(false);
    if (permission === 'geolocation' && s.blockLocation) return callback(false);
    if (!['media', 'geolocation', 'notifications', 'clipboard-read', 'display-capture'].includes(permission)) return callback(false);
    let origin = '';
    try { origin = new URL(details.requestingUrl || wc.getURL()).origin; } catch (_) {}
    const key = origin + '|' + permission;
    if (remembered.has(key)) return callback(remembered.get(key));
    const names = { media: 'ক্যামেরা/মাইক্রোফোন', geolocation: 'লোকেশন', notifications: 'নোটিফিকেশন', 'clipboard-read': 'ক্লিপবোর্ড পড়া', 'display-capture': 'স্ক্রিন শেয়ার' };
    const win = BrowserWindow.fromWebContents(wc.hostWebContents || wc) || BrowserWindow.getFocusedWindow();
    const r = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['অনুমতি দিন', 'ব্লক করুন'], defaultId: 1, cancelId: 1,
      title: 'অনুমতির অনুরোধ', message: `${origin} আপনার ${names[permission] || permission} ব্যবহার করতে চায়।`
    });
    const ok = r.response === 0;
    remembered.set(key, ok);
    callback(ok);
  });

  // প্রাইভেসি হেডার + থার্ড-পার্টি কুকি ব্লক (ট্র্যাকিং প্রতিরোধ)
  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    const h = details.requestHeaders;
    for (const k of Object.keys(h)) {
      const lk = k.toLowerCase();
      if (lk === 'sec-ch-ua' || lk === 'sec-ch-ua-full-version-list') delete h[k];
    }
    h['sec-ch-ua'] = CH_BRANDS;
    h['DNT'] = '1';
    h['Sec-GPC'] = '1';
    if (store.get('settings').blockThirdPartyCookies && details.resourceType !== 'mainFrame' && details.referrer) {
      try {
        const a = siteOf(new URL(details.url).hostname);
        const b = siteOf(new URL(details.referrer).hostname);
        if (a && b && a !== b) delete h['Cookie'];
      } catch (_) {}
    }
    cb({ requestHeaders: h });
  });

  // ডাউনলোড ম্যানেজার
  ses.on('will-download', (e, item) => {
    const dir = app.getPath('downloads');
    let name = item.getFilename();
    let target = path.join(dir, name);
    const ext = path.extname(name); const stem = path.basename(name, ext);
    let i = 1;
    while (fs.existsSync(target)) target = path.join(dir, `${stem} (${i++})${ext}`);
    item.setSavePath(target);
    const d = { id: downloadSeq++, name: path.basename(target), path: target, url: item.getURL(), total: item.getTotalBytes(), received: 0, state: 'progressing', paused: false };
    downloads.unshift(d);
    d._item = item;
    const push = () => { for (const w of windows.values()) w.ui.send('downloads', publicDownloads()); };
    item.on('updated', (_, state) => { d.received = item.getReceivedBytes(); d.total = item.getTotalBytes(); d.state = state; d.paused = item.isPaused(); push(); });
    item.once('done', (_, state) => { d.state = state; d.received = item.getReceivedBytes(); delete d._item; push(); });
    push();
  });

  applyAdblock(ses);
  applyProxy(ses);
}

function publicDownloads() {
  return downloads.slice(0, 100).map(({ _item, ...d }) => d);
}

// ---------- ব্রাউজার উইন্ডো ----------
function overlayColors(incognito) {
  const dark = incognito || nativeTheme.shouldUseDarkColors;
  return { color: dark ? '#1f2023' : '#dfe3e8', symbolColor: dark ? '#e8eaed' : '#3c4043', height: 40 };
}

class Win {
  constructor({ incognito = false, url } = {}) {
    this.incognito = incognito;
    this.ses = incognito ? session.fromPartition('ittihad-incognito') : session.defaultSession;
    configureSession(this.ses, incognito);
    this.tabs = new Map();
    this.order = [];
    this.activeId = null;
    this.closed = [];
    this.layout = { top: TOP_DEFAULT, right: 0 };
    this.fullscreen = false;

    this.win = new BrowserWindow({
      width: 1280, height: 820, minWidth: 480, minHeight: 360,
      title: incognito ? 'Ittihad Browser — ইনকগনিটো' : 'Ittihad Browser',
      icon: path.join(ASSETS, 'icon.png'),
      backgroundColor: incognito ? '#202124' : (nativeTheme.shouldUseDarkColors ? '#202124' : '#ffffff'),
      frame: process.platform === 'darwin',
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
      titleBarOverlay: process.platform === 'darwin' ? false : overlayColors(incognito),
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'ui', 'preload.js'),
        contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false
      }
    });
    this.win.setMenuBarVisibility(false);
    this.ui = this.win.webContents;
    this.ui.loadFile(path.join(__dirname, 'ui', 'index.html'), { query: { incognito: incognito ? '1' : '0', platform: process.platform } });
    this.win.once('ready-to-show', () => this.win.show());
    this.ui.once('did-finish-load', () => {
      this.newTab(url || store.get('settings').homePage || NEWTAB, true);
      this.ui.send('downloads', publicDownloads());
    });
    this.win.on('resize', () => this.relayout());
    this.win.on('enter-full-screen', () => this.relayout());
    this.win.on('leave-full-screen', () => { this.fullscreen = false; this.ui.send('fullscreen', false); this.relayout(); });
    this.win.on('closed', () => this.onClosed());
    this.id = this.win.id;
    windows.set(this.id, this);
  }

  onClosed() {
    for (const t of this.tabs.values()) this.destroyView(t);
    windows.delete(this.id);
    if (this.incognito && ![...windows.values()].some((w) => w.incognito)) {
      this.ses.clearStorageData(); this.ses.clearCache(); this.ses.clearAuthCache();
    }
  }

  get active() { return this.tabs.get(this.activeId); }

  createView(tab, popupOptions = null) {
    const prefs = {
      session: this.ses, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, allowRunningInsecureContent: false, spellcheck: false,
      backgroundThrottling: true, safeDialogs: true, navigateOnDragDrop: true,
      plugins: true                       // বিল্ট-ইন PDF ভিউয়ার
    };
    // পপআপ/নতুন ট্যাব: সাইটের তৈরি করা webContents ব্যবহার — blob: PDF, OAuth লগইন ইত্যাদি কাজ করে
    const view = popupOptions
      ? new WebContentsView({ webContents: popupOptions.webContents, webPreferences: { ...popupOptions.webPreferences, ...prefs } })
      : new WebContentsView({ webPreferences: prefs });
    view.setBackgroundColor('#ffffffff');
    tab.view = view;
    tab.sleeping = false;
    const wc = view.webContents;
    wc.setWebRTCIPHandlingPolicy(store.get('vpn').connected ? 'disable_non_proxied_udp' : 'default_public_interface_only');
    if (tab.zoom) wc.setZoomLevel(tab.zoom);

    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (/^(mailto|tel|sms|whatsapp|tg|zoommtg|msteams):/i.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
      if (!/^(https?|ittihad|blob|data|about):/i.test(url)) return { action: 'deny' };
      if (isThreat(url)) { this.newTab(url, true, tab.id); return { action: 'deny' }; }
      return {
        action: 'allow',
        createWindow: (options) => this.newTab(url, disposition !== 'background-tab', tab.id, options).view.webContents
      };
    });
    const upd = () => this.sendState();
    wc.on('page-title-updated', (e, title) => { tab.title = title; upd(); });
    wc.on('page-favicon-updated', (e, favs) => { tab.favicon = favs[0] || ''; upd(); });
    wc.on('did-start-loading', () => { tab.loading = true; upd(); });
    wc.on('did-stop-loading', () => { tab.loading = false; upd(); });
    wc.on('did-navigate', (e, url) => { tab.url = url; tab.blocked = 0; tab.favicon = tab.favicon || ''; this.record(tab); upd(); });
    wc.on('did-navigate-in-page', (e, url, isMain) => { if (isMain) { tab.url = url; this.record(tab); upd(); } });
    wc.on('audio-state-changed', (e) => { tab.audible = e.audible; upd(); });
    wc.on('will-navigate', (e, url) => this.guardNav(tab, e, url));
    wc.on('will-redirect', (e, url, inPlace, isMain) => { if (isMain) this.guardNav(tab, e, url); });
    wc.on('did-fail-load', (e, code, desc, url, isMain) => {
      if (!isMain || code === -3) return;
      const q = new URLSearchParams({ code: String(code), desc, url, https: tab.upgradedFrom === url ? '1' : '0' });
      wc.loadURL('ittihad://error/?' + q.toString());
    });
    wc.on('found-in-page', (e, r) => { if (tab.id === this.activeId) this.ui.send('find-result', { active: r.activeMatchOrdinal, total: r.matches }); });
    wc.on('enter-html-full-screen', () => { this.fullscreen = true; this.ui.send('fullscreen', true); this.win.setFullScreen(true); this.relayout(); });
    wc.on('leave-html-full-screen', () => { this.fullscreen = false; this.ui.send('fullscreen', false); this.win.setFullScreen(false); this.relayout(); });
    wc.on('context-menu', (e, p) => this.contextMenu(tab, p));
    wc.on('zoom-changed', (e, dir) => { this.zoom(dir === 'in' ? 'in' : 'out'); });
    wc.on('render-process-gone', () => { tab.crashed = true; tab.title = '⚠ পেজ ক্র্যাশ করেছে — রিলোড করুন'; upd(); });
    return view;
  }

  // HTTPS-Only মোড: http লিংক স্বয়ংক্রিয়ভাবে https-এ আপগ্রেড
  guardNav(tab, e, url) {
    if (url.startsWith('ittihad://go-http/')) {
      e.preventDefault();
      const target = new URL(url).searchParams.get('url');
      try { allowHttpHosts.add(new URL(target).host); } catch (_) {}
      this.load(tab, target);
      return;
    }
    if (url.startsWith('ittihad://go-unsafe/')) {
      e.preventDefault();
      const target = new URL(url).searchParams.get('url');
      try { allowUnsafeHosts.add(new URL(target).hostname.toLowerCase()); } catch (_) {}
      this.load(tab, target);
      return;
    }
    if (isThreat(url)) { e.preventDefault(); tab.view.webContents.loadURL(dangerUrl(url)); return; }
    if (url.startsWith('ittihad://go/')) {
      e.preventDefault();
      this.load(tab, toUrl(new URL(url).searchParams.get('q')));
      return;
    }
    const up = this.upgrade(url);
    if (up !== url) { e.preventDefault(); tab.upgradedFrom = up; tab.view.webContents.loadURL(up); }
  }

  upgrade(url) {
    if (!store.get('settings').httpsOnly) return url;
    try {
      const u = new URL(url);
      if (u.protocol === 'http:' && !isLocalHost(u.hostname) && !allowHttpHosts.has(u.host)) {
        u.protocol = 'https:'; return u.toString();
      }
    } catch (_) {}
    return url;
  }

  load(tab, url) {
    if (!tab.view) this.createView(tab);
    if (isThreat(url)) { tab.url = url; tab.view.webContents.loadURL(dangerUrl(url)); return; }
    const up = this.upgrade(url);
    if (up !== url) tab.upgradedFrom = up;
    tab.url = up;
    tab.view.webContents.loadURL(up).catch(() => {});
  }

  record(tab) {
    if (this.incognito || !/^https?:/.test(tab.url || '')) return;
    store.addHistory({ url: tab.url, title: tab.title || tab.url });
  }

  newTab(url = NEWTAB, activate = true, openerId = null, popupOptions = null) {
    const tab = { id: tabSeq++, url: popupOptions ? url : toUrl(url), title: popupOptions && /^blob:|^data:application\/pdf/i.test(url) ? 'PDF' : 'নতুন ট্যাব', favicon: '', loading: true, blocked: 0, lastActive: Date.now(), view: null };
    this.tabs.set(tab.id, tab);
    const idx = openerId ? this.order.indexOf(openerId) + 1 : this.order.length;
    this.order.splice(idx || this.order.length, 0, tab.id);
    this.createView(tab, popupOptions);
    if (!popupOptions) this.load(tab, tab.url);   // পপআপ হলে সাইট নিজেই লোড করবে
    if (activate || !this.activeId) this.activate(tab.id); else this.sendState();
    return tab;
  }

  activate(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const prev = this.active;
    if (prev && prev.view && prev.id !== id) this.win.contentView.removeChildView(prev.view);
    this.activeId = id;
    tab.lastActive = Date.now();
    if (!tab.view) { this.createView(tab); this.load(tab, tab.url); }
    this.win.contentView.addChildView(tab.view);
    this.relayout();
    if (!tab.url || tab.url.startsWith(NEWTAB)) this.ui.send('focus-address');
    else tab.view.webContents.focus();
    this.sendState();
  }

  destroyView(tab) {
    if (!tab.view) return;
    try { this.win.contentView.removeChildView(tab.view); } catch (_) {}
    try { tab.view.webContents.close(); } catch (_) {}
    tab.view = null;
  }

  closeTab(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    if (!this.incognito && tab.url) this.closed.push({ url: tab.url, title: tab.title });
    const i = this.order.indexOf(id);
    this.destroyView(tab);
    this.tabs.delete(id);
    this.order.splice(i, 1);
    if (!this.order.length) { this.win.close(); return; }
    if (this.activeId === id) this.activate(this.order[Math.min(i, this.order.length - 1)]);
    else this.sendState();
  }

  // মেমোরি সেভার: অনেকক্ষণ ব্যবহার না হওয়া ট্যাব ঘুমিয়ে পড়ে
  sleepIdleTabs(minutes) {
    const limit = Date.now() - minutes * 60000;
    for (const t of this.tabs.values()) {
      if (t.id === this.activeId || !t.view || t.lastActive > limit) continue;
      const wc = t.view.webContents;
      if (wc.isCurrentlyAudible() || wc.isDevToolsOpened() || /^(blob|data|about):/.test(wc.getURL())) continue;
      t.url = wc.getURL() || t.url;
      t.zoom = wc.getZoomLevel();
      this.destroyView(t);
      t.sleeping = true;
    }
    this.sendState();
  }

  relayout() {
    const t = this.active;
    if (!t || !t.view) return;
    const [w, h] = this.win.getContentSize();
    const top = this.fullscreen ? 0 : this.layout.top;
    const right = this.fullscreen ? 0 : this.layout.right;
    t.view.setBounds({ x: 0, y: top, width: Math.max(0, w - right), height: Math.max(0, h - top) });
  }

  zoom(dir) {
    const t = this.active; if (!t || !t.view) return;
    const wc = t.view.webContents;
    let z = wc.getZoomLevel();
    z = dir === 'in' ? Math.min(z + 0.5, 5) : dir === 'out' ? Math.max(z - 0.5, -4) : 0;
    wc.setZoomLevel(z); t.zoom = z;
    this.sendState();
  }

  contextMenu(tab, p) {
    const wc = tab.view.webContents;
    const h = navHist(wc);
    const items = [];
    if (p.linkURL) {
      items.push(
        { label: 'নতুন ট্যাবে লিংক খুলুন', click: () => this.newTab(p.linkURL, false, tab.id) },
        { label: 'ইনকগনিটো উইন্ডোতে লিংক খুলুন', click: () => new Win({ incognito: true, url: p.linkURL }) },
        { label: 'লিংক কপি করুন', click: () => clipboard.writeText(p.linkURL) },
        { type: 'separator' }
      );
    }
    if (p.hasImageContents || p.mediaType === 'image') {
      items.push(
        { label: 'নতুন ট্যাবে ছবি খুলুন', click: () => this.newTab(p.srcURL, false, tab.id) },
        { label: 'ছবি সেভ করুন', click: () => wc.downloadURL(p.srcURL) },
        { label: 'ছবি কপি করুন', click: () => wc.copyImageAt(p.x, p.y) },
        { type: 'separator' }
      );
    }
    if (p.selectionText) {
      const s = p.selectionText.trim().slice(0, 60);
      items.push(
        { label: 'কপি', role: 'copy' },
        { label: `“${s.length > 25 ? s.slice(0, 25) + '…' : s}” সার্চ করুন`, click: () => this.newTab(toUrl(p.selectionText), true, tab.id) },
        { type: 'separator' }
      );
    }
    if (p.isEditable) {
      items.push({ label: 'কাট', role: 'cut' }, { label: 'কপি', role: 'copy' }, { label: 'পেস্ট', role: 'paste' }, { label: 'সব সিলেক্ট', role: 'selectAll' }, { type: 'separator' });
    }
    items.push(
      { label: 'পেছনে', enabled: h.canGoBack(), click: () => h.goBack() },
      { label: 'সামনে', enabled: h.canGoForward(), click: () => h.goForward() },
      { label: 'রিলোড', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'পেজ সেভ করুন…', click: () => wc.downloadURL(wc.getURL()) },
      { label: 'প্রিন্ট…', click: () => wc.print() },
      { label: 'পেজ সোর্স দেখুন', click: () => this.newTab('view-source:' + wc.getURL(), true, tab.id) },
      { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) }
    );
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  state() {
    const t = this.active;
    const wc = t && t.view ? t.view.webContents : null;
    const h = wc ? navHist(wc) : null;
    const s = store.get('settings');
    let url = t ? t.url : '';
    if (url.startsWith('ittihad://error/') || url.startsWith('ittihad://danger/')) { try { url = new URL(url).searchParams.get('url') || ''; } catch (_) {} }
    return {
      incognito: this.incognito,
      activeId: this.activeId,
      tabs: this.order.map((id) => {
        const x = this.tabs.get(id);
        return { id: x.id, title: x.title, url: x.url, favicon: x.favicon, loading: x.loading, sleeping: !!x.sleeping, audible: !!x.audible, muted: x.view ? x.view.webContents.isAudioMuted() : false };
      }),
      url: url && url.startsWith(NEWTAB) ? '' : url,
      secure: /^https:|^ittihad:/.test(url || ''),
      canBack: h ? h.canGoBack() : false,
      canForward: h ? h.canGoForward() : false,
      loading: t ? t.loading : false,
      zoom: t && t.zoom ? Math.round(Math.pow(1.2, t.zoom) * 100) : 100,
      bookmarked: !!store.get('bookmarks').find((b) => b.url === url),
      blockedHere: t ? t.blocked || 0 : 0,
      blockedTotal: store.get('stats').blockedTotal || 0,
      adblock: s.adblock,
      adblockReady: !!blocker,
      vpn: { connected: store.get('vpn').connected, server: (activeServer() || {}).name || '' },
      bookmarks: store.get('bookmarks'),
      showBookmarksBar: s.showBookmarksBar,
      theme: s.theme,
      dark: this.incognito || nativeTheme.shouldUseDarkColors,
      dangerous: t ? /^ittihad:\/\/danger\//.test(t.url || '') : false
    };
  }

  sendState() { if (!this.ui.isDestroyed()) this.ui.send('state', this.state()); }

  mainMenu() {
    const items = [
      { label: 'নতুন ট্যাব', accelerator: 'CmdOrCtrl+T', click: () => this.newTab() },
      { label: 'নতুন উইন্ডো', accelerator: 'CmdOrCtrl+N', click: () => new Win() },
      { label: 'নতুন ইনকগনিটো উইন্ডো', accelerator: 'CmdOrCtrl+Shift+N', click: () => new Win({ incognito: true }) },
      { type: 'separator' },
      { label: 'হিস্টোরি', accelerator: 'CmdOrCtrl+H', click: () => this.ui.send('panel', 'history') },
      { label: 'ডাউনলোড', accelerator: 'CmdOrCtrl+J', click: () => this.ui.send('panel', 'downloads') },
      { label: 'বুকমার্ক', click: () => this.ui.send('panel', 'bookmarks') },
      { label: 'VPN', click: () => this.ui.send('panel', 'vpn') },
      { label: 'অ্যাড ব্লকার ও সিকিউরিটি', click: () => this.ui.send('panel', 'shield') },
      { type: 'separator' },
      { label: 'জুম ইন', accelerator: 'CmdOrCtrl+=', click: () => this.zoom('in') },
      { label: 'জুম আউট', accelerator: 'CmdOrCtrl+-', click: () => this.zoom('out') },
      { label: 'জুম রিসেট', accelerator: 'CmdOrCtrl+0', click: () => this.zoom('reset') },
      { type: 'separator' },
      { label: 'পেজে খুঁজুন…', accelerator: 'CmdOrCtrl+F', click: () => this.ui.send('find-open') },
      { label: 'প্রিন্ট…', accelerator: 'CmdOrCtrl+P', click: () => this.active && this.active.view && this.active.view.webContents.print() },
      { label: 'ডেভেলপার টুলস', accelerator: 'F12', click: () => this.active && this.active.view && this.active.view.webContents.toggleDevTools() },
      { type: 'separator' },
      { label: nativeTheme.shouldUseDarkColors ? 'লাইট মোড' : 'ডার্ক মোড', click: () => { const s = store.get('settings'); s.theme = nativeTheme.shouldUseDarkColors ? 'light' : 'dark'; nativeTheme.themeSource = s.theme; store.save(); broadcast(); } },
      { label: 'Chrome থেকে বুকমার্ক ও হিস্টোরি আনুন', click: () => this.ui.send('panel', 'settings') },
      { label: 'সেটিংস', click: () => this.ui.send('panel', 'settings') },
      { label: 'ব্রাউজিং ডেটা মুছুন…', click: () => this.ui.send('panel', 'settings') },
      { label: 'Ittihad Browser সম্পর্কে', click: () => dialog.showMessageBox(this.win, { title: 'Ittihad Browser', message: `Ittihad Browser ${app.getVersion()}`, detail: `Chromium ${process.versions.chrome}\nইত্তিহাদুল উম্মাহ` }) },
      { type: 'separator' },
      { label: 'বন্ধ করুন', click: () => app.quit() }
    ];
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }
}

// ---------- UI থেকে আসা কমান্ড ----------
function winOf(e) { return windows.get(BrowserWindow.fromWebContents(e.sender)?.id); }

ipcMain.on('cmd', (e, action, arg) => {
  const w = winOf(e); if (!w) return;
  const t = w.active;
  const wc = t && t.view ? t.view.webContents : null;
  switch (action) {
    case 'new-tab': w.newTab(arg || NEWTAB); break;
    case 'close-tab': w.closeTab(arg ?? w.activeId); break;
    case 'activate': w.activate(arg); break;
    case 'move-tab': {
      const { id, to } = arg; const i = w.order.indexOf(id);
      if (i >= 0) { w.order.splice(i, 1); w.order.splice(Math.max(0, Math.min(to, w.order.length)), 0, id); w.sendState(); }
      break;
    }
    case 'go': if (t) { w.load(t, toUrl(arg)); t.view.webContents.focus(); } break;
    case 'back': if (wc && navHist(wc).canGoBack()) navHist(wc).goBack(); break;
    case 'forward': if (wc && navHist(wc).canGoForward()) navHist(wc).goForward(); break;
    case 'reload': if (wc) (arg ? wc.reloadIgnoringCache() : wc.reload()); else if (t) w.load(t, t.url); break;
    case 'stop': if (wc) wc.stop(); break;
    case 'home': if (t) w.load(t, store.get('settings').homePage || NEWTAB); break;
    case 'mute': { const x = w.tabs.get(arg); if (x && x.view) { x.view.webContents.setAudioMuted(!x.view.webContents.isAudioMuted()); w.sendState(); } break; }
    case 'layout': w.layout = { ...w.layout, ...arg }; w.relayout(); break;
    case 'find': if (wc && arg && arg.text) wc.findInPage(arg.text, { forward: arg.forward !== false, findNext: !!arg.next }); break;
    case 'find-stop': if (wc) wc.stopFindInPage('clearSelection'); break;
    case 'zoom': w.zoom(arg); break;
    case 'menu': w.mainMenu(); break;
    case 'focus-page': if (wc) wc.focus(); break;
    case 'toggle-bookmark': {
      if (!t || !t.url || t.url.startsWith('ittihad:')) break;
      const b = store.get('bookmarks'); const i = b.findIndex((x) => x.url === t.url);
      if (i >= 0) b.splice(i, 1); else b.push({ title: t.title || t.url, url: t.url });
      store.save(); broadcast(); break;
    }
    case 'toggle-theme': {
      const s = store.get('settings');
      s.theme = nativeTheme.shouldUseDarkColors ? 'light' : 'dark';
      nativeTheme.themeSource = s.theme; store.save(); broadcast(); break;
    }
    case 'win-min': w.win.minimize(); break;
    case 'win-max': w.win.isMaximized() ? w.win.unmaximize() : w.win.maximize(); break;
    case 'win-close': w.win.close(); break;
  }
});

function broadcast() { for (const w of windows.values()) w.sendState(); }

ipcMain.handle('get', (e, what) => {
  switch (what) {
    case 'settings': return store.get('settings');
    case 'vpn': return store.get('vpn');
    case 'history': return store.get('history').slice(0, 1000);
    case 'bookmarks': return store.get('bookmarks');
    case 'downloads': return publicDownloads();
    case 'stats': return store.get('stats');
    case 'versions': return { app: app.getVersion(), chrome: process.versions.chrome };
  }
  return null;
});

ipcMain.handle('do', async (e, action, arg) => {
  const w = winOf(e);
  switch (action) {
    case 'set-setting': {
      const s = store.get('settings');
      s[arg.key] = arg.value; store.save();
      if (arg.key === 'adblock') for (const ses of configuredSessions) await applyAdblock(ses);
      if (arg.key === 'secureDns') configureDns();
      if (arg.key === 'theme') nativeTheme.themeSource = arg.value;
      broadcast();
      return s;
    }
    case 'vpn-connect': {
      const v = store.get('vpn'); v.activeId = arg; v.connected = true; store.save();
      await applyProxyEverywhere();
      return checkIp(w ? w.ses : session.defaultSession);
    }
    case 'vpn-disconnect': {
      const v = store.get('vpn'); v.connected = false; store.save();
      await applyProxyEverywhere();
      return { ok: true };
    }
    case 'vpn-check': return checkIp(w ? w.ses : session.defaultSession);
    case 'vpn-save-server': {
      const v = store.get('vpn');
      const srv = { ...arg, port: Number(arg.port) };
      if (!srv.id) { srv.id = 's' + Date.now(); v.servers.push(srv); }
      else { const i = v.servers.findIndex((x) => x.id === srv.id); if (i >= 0) v.servers[i] = srv; else v.servers.push(srv); }
      store.save();
      if (v.connected && v.activeId === srv.id) await applyProxyEverywhere();
      return v;
    }
    case 'vpn-delete-server': {
      const v = store.get('vpn');
      v.servers = v.servers.filter((x) => x.id !== arg);
      if (v.activeId === arg) { v.activeId = null; v.connected = false; await applyProxyEverywhere(); }
      store.save(); return v;
    }
    case 'open': if (w) w.newTab(arg); return true;
    case 'delete-bookmark': { store.set('bookmarks', store.get('bookmarks').filter((b) => b.url !== arg)); broadcast(); return true; }
    case 'delete-history-item': { store.set('history', store.get('history').filter((h) => h.time !== arg)); return true; }
    case 'clear-data': {
      store.set('history', []);
      const ses = session.defaultSession;
      if (arg && arg.cookies) await ses.clearStorageData();
      await ses.clearCache();
      return true;
    }
    case 'download-action': {
      const d = downloads.find((x) => x.id === arg.id); if (!d) return false;
      if (arg.op === 'open') shell.openPath(d.path);
      if (arg.op === 'folder') shell.showItemInFolder(d.path);
      if (d._item) {
        if (arg.op === 'pause') d._item.pause();
        if (arg.op === 'resume') d._item.resume();
        if (arg.op === 'cancel') d._item.cancel();
      }
      return true;
    }
    case 'update-adblock-lists': {
      try { fs.unlinkSync(path.join(app.getPath('userData'), 'adblock-engine.bin')); } catch (_) {}
      if (blocker) for (const ses of adblockOn) { try { blocker.disableBlockingInSession(ses); } catch (_) {} }
      adblockOn.clear();
      blocker = null;
      for (const ses of configuredSessions) await applyAdblock(ses);
      broadcast();
      return !!blocker;
    }
    case 'import-browsers': { const r = await importFromBrowsers(); broadcast(); return r; }
    case 'import-html': {
      const r = await dialog.showOpenDialog(w.win, { title: 'বুকমার্ক HTML ফাইল নির্বাচন করুন', filters: [{ name: 'Bookmarks', extensions: ['html', 'htm'] }], properties: ['openFile'] });
      if (r.canceled || !r.filePaths[0]) return null;
      const html = fs.readFileSync(r.filePaths[0], 'utf8');
      const dec = (t) => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      const list = [...html.matchAll(/<A[^>]*HREF="([^"]+)"[^>]*>([^<]*)<\/A>/gi)].map((m) => ({ url: dec(m[1]), title: dec(m[2]) }));
      const n = addBookmarks(list); broadcast(); return { bookmarks: n };
    }
    case 'export-html': {
      const r = await dialog.showSaveDialog(w.win, { title: 'বুকমার্ক এক্সপোর্ট', defaultPath: path.join(app.getPath('documents'), 'ittihad-bookmarks.html'), filters: [{ name: 'HTML', extensions: ['html'] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, bookmarksHtml()); return { path: r.filePath };
    }
    case 'export-backup': {
      const r = await dialog.showSaveDialog(w.win, { title: 'ব্যাকআপ সেভ করুন', defaultPath: path.join(app.getPath('documents'), 'ittihad-backup.json'), filters: [{ name: 'Ittihad Backup', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return null;
      const v = store.get('vpn');
      fs.writeFileSync(r.filePath, JSON.stringify({ app: 'ittihad-browser', version: 1, bookmarks: store.get('bookmarks'), history: store.get('history'), settings: store.get('settings'), vpnServers: v.servers.map(({ pass, ...x }) => x) }, null, 1));
      return { path: r.filePath };
    }
    case 'import-backup': {
      const r = await dialog.showOpenDialog(w.win, { title: 'ব্যাকআপ ফাইল নির্বাচন করুন', filters: [{ name: 'Ittihad Backup', extensions: ['json'] }], properties: ['openFile'] });
      if (r.canceled || !r.filePaths[0]) return null;
      const j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      if (j.app !== 'ittihad-browser') return { error: 'এটি Ittihad Browser-এর ব্যাকআপ ফাইল নয়' };
      const n = addBookmarks(j.bookmarks || []);
      if (Array.isArray(j.history)) { const h = store.get('history'); const have = new Set(h.map((x) => x.time + x.url)); for (const x of j.history) if (!have.has(x.time + x.url)) h.push(x); h.sort((a, b) => b.time - a.time); if (h.length > 5000) h.length = 5000; }
      if (j.settings) Object.assign(store.get('settings'), j.settings);
      if (Array.isArray(j.vpnServers)) { const v = store.get('vpn'); const ids = new Set(v.servers.map((x) => x.id)); for (const x of j.vpnServers) if (!ids.has(x.id)) v.servers.push({ ...x, pass: '' }); }
      store.save(); nativeTheme.themeSource = store.get('settings').theme; broadcast();
      return { bookmarks: n };
    }
    case 'update-threats': { const n = await loadThreats(true); return n; }
    case 'threat-count': return threatHosts.size;
    case 'relaunch': store.flush(); app.relaunch(); app.exit(0); return true;
    case 'set-default-browser': {
      app.setAsDefaultProtocolClient('http'); app.setAsDefaultProtocolClient('https');
      return true;
    }
  }
  return null;
});

// প্রক্সি ইউজারনেম/পাসওয়ার্ড (HTTP/HTTPS প্রক্সির জন্য)
app.on('login', (event, wc, details, authInfo, callback) => {
  if (!authInfo.isProxy) return;
  const srv = activeServer();
  if (srv && srv.user) { event.preventDefault(); callback(srv.user, srv.pass || ''); }
});

// সার্টিফিকেট ত্রুটি হলে কখনো বাইপাস নয়
app.on('certificate-error', (event, wc, url, error, cert, callback) => { callback(false); });

// সব ওয়েব কন্টেন্টে অতিরিক্ত সুরক্ষা
app.on('web-contents-created', (e, contents) => {
  contents.on('will-attach-webview', (ev) => ev.preventDefault());
});

function configureDns() {
  const on = store.get('settings').secureDns;
  try {
    app.configureHostResolver(on
      ? { secureDnsMode: 'secure', secureDnsServers: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/dns-query'] }
      : { secureDnsMode: 'automatic' });
  } catch (e) { console.error('DNS config', e.message); }
}

function shortcuts() {
  const W = () => windows.get(BrowserWindow.getFocusedWindow()?.id);
  const A = (fn) => () => { const w = W(); if (w) fn(w); };
  const tabRel = (w, d) => { const i = w.order.indexOf(w.activeId); w.activate(w.order[(i + d + w.order.length) % w.order.length]); };
  const tpl = [{
    label: 'Ittihad',
    submenu: [
      { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: A((w) => w.newTab()) },
      { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => new Win() },
      { label: 'Incognito', accelerator: 'CmdOrCtrl+Shift+N', click: () => new Win({ incognito: true }) },
      { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: A((w) => w.closeTab(w.activeId)) },
      { label: 'Reopen Tab', accelerator: 'CmdOrCtrl+Shift+T', click: A((w) => { const c = w.closed.pop(); if (c) w.newTab(c.url); }) },
      { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: A((w) => tabRel(w, 1)) },
      { label: 'Prev Tab', accelerator: 'Ctrl+Shift+Tab', click: A((w) => tabRel(w, -1)) },
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ label: 'Tab ' + n, accelerator: 'CmdOrCtrl+' + n, click: A((w) => w.order[n - 1] && w.activate(w.order[n - 1])) })),
      { label: 'Last Tab', accelerator: 'CmdOrCtrl+9', click: A((w) => w.activate(w.order[w.order.length - 1])) },
      { label: 'Address', accelerator: 'CmdOrCtrl+L', click: A((w) => w.ui.send('focus-address')) },
      { label: 'Address2', accelerator: 'F6', click: A((w) => w.ui.send('focus-address')) },
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: A((w) => w.active?.view?.webContents.reload()) },
      { label: 'Reload2', accelerator: 'F5', click: A((w) => w.active?.view?.webContents.reload()) },
      { label: 'Hard Reload', accelerator: 'CmdOrCtrl+Shift+R', click: A((w) => w.active?.view?.webContents.reloadIgnoringCache()) },
      { label: 'Back', accelerator: 'Alt+Left', click: A((w) => { const wc = w.active?.view?.webContents; if (wc && navHist(wc).canGoBack()) navHist(wc).goBack(); }) },
      { label: 'Forward', accelerator: 'Alt+Right', click: A((w) => { const wc = w.active?.view?.webContents; if (wc && navHist(wc).canGoForward()) navHist(wc).goForward(); }) },
      { label: 'Find', accelerator: 'CmdOrCtrl+F', click: A((w) => w.ui.send('find-open')) },
      { label: 'Bookmark', accelerator: 'CmdOrCtrl+D', click: A((w) => w.ui.send('cmd-bookmark')) },
      { label: 'History', accelerator: 'CmdOrCtrl+H', click: A((w) => w.ui.send('panel', 'history')) },
      { label: 'Downloads', accelerator: 'CmdOrCtrl+J', click: A((w) => w.ui.send('panel', 'downloads')) },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: A((w) => w.zoom('in')) },
      { label: 'Zoom In2', accelerator: 'CmdOrCtrl+Plus', click: A((w) => w.zoom('in')) },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: A((w) => w.zoom('out')) },
      { label: 'Zoom Reset', accelerator: 'CmdOrCtrl+0', click: A((w) => w.zoom('reset')) },
      { label: 'Print', accelerator: 'CmdOrCtrl+P', click: A((w) => w.active?.view?.webContents.print()) },
      { label: 'DevTools', accelerator: 'F12', click: A((w) => w.active?.view?.webContents.toggleDevTools()) },
      { label: 'Fullscreen', accelerator: 'F11', click: A((w) => { w.fullscreen = !w.win.isFullScreen(); w.win.setFullScreen(w.fullscreen); w.ui.send('fullscreen', w.fullscreen); }) },
      { role: 'quit', accelerator: 'CmdOrCtrl+Q' }
    ]
  }, { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

function urlFromArgv(argv) {
  return argv.slice(1).find((a) => /^https?:\/\//i.test(a));
}

app.on('second-instance', (e, argv) => {
  const url = urlFromArgv(argv);
  const w = [...windows.values()].find((x) => !x.incognito);
  if (w) { if (url) w.newTab(url); if (w.win.isMinimized()) w.win.restore(); w.win.focus(); }
  else new Win({ url });
});

app.on('open-url', (e, url) => {
  e.preventDefault();
  const w = [...windows.values()].find((x) => !x.incognito);
  if (w) w.newTab(url); else if (app.isReady()) new Win({ url });
});

nativeTheme.on('updated', () => {
  if (process.platform === 'darwin') return;
  for (const w of windows.values()) { try { w.win.setTitleBarOverlay(overlayColors(w.incognito)); } catch (_) {} }
});

app.whenReady().then(() => {
  nativeTheme.themeSource = store.get('settings').theme || 'system';
  configureDns();
  shortcuts();
  new Win({ url: urlFromArgv(process.argv) });
  loadBlocker().then(() => broadcast());
  loadThreats().catch(() => {});
  setInterval(() => loadThreats().catch(() => {}), 6 * 3600 * 1000);
  setInterval(() => {
    const m = store.get('settings').tabSleepMinutes;
    if (m > 0) for (const w of windows.values()) w.sleepIdleTabs(m);
  }, 60000);
});

app.on('window-all-closed', () => { store && store.flush(); if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!windows.size) new Win(); });
app.on('before-quit', () => store && store.flush());
