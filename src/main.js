// ============================================================
//  Ittihad Browser — মূল প্রসেস (Main process)
//  Chromium ইঞ্জিন (Electron) · অ্যাড ব্লকার · VPN/প্রক্সি · সিকিউরিটি
// ============================================================
const {
  app, BrowserWindow, WebContentsView, Menu, ipcMain, session, protocol,
  net, shell, dialog, clipboard, nativeTheme, safeStorage, screen
} = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Store } = require('./store');
const { Sync } = require('./sync');
const { Guard } = require('./guard');
const { Backup, slimCookies, importCookies } = require('./backup');
const crypto = require('crypto');

const store = new Store();   // রেডি হওয়ার আগেই লোড — যাতে স্টার্টআপ সুইচ সেট করা যায়
const guard = new Guard(store, app.getPath('userData'));   // মাস্টার পাসওয়ার্ড ও সুরক্ষিত ভল্ট
const VAULT_PARTITION = 'persist:ittihad-vault';

// ---------- পারফরম্যান্স ও সিকিউরিটি সুইচ ----------
app.commandLine.appendSwitch('enable-features', 'BackForwardCache,ParallelDownloading,PartitionedCookies' +
  (store.get('settings').forceDarkPages ? ',WebContentsForceDark' : ''));
app.commandLine.appendSwitch('disable-features', 'InterestFeedContentSuggestions,MediaRouter,OptimizationHints');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'default_public_interface_only');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

// অপ্রত্যাশিত ছোট ত্রুটিতে ব্রাউজার যেন ভয়ের ডায়ালগ না দেখায় — লগ ফাইলে লেখা হয়
function logError(kind, e) {
  try {
    const line = `[${new Date().toISOString()}] ${kind}: ${(e && e.stack) || e}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), line);
  } catch (_) {}
}
process.on('uncaughtException', (e) => logError('uncaught', e));
process.on('unhandledRejection', (e) => logError('rejection', e));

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
    b.push({ title: it.title || it.url, url: it.url, added: Date.now() }); have.add(it.url); n++;
    delete store.get('tombstones').bookmarks[it.url];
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

// ---------- পাসওয়ার্ড ভল্ট (Windows DPAPI / macOS Keychain দিয়ে এনক্রিপ্টেড) ----------
const vault = {
  enc(str) {
    if (safeStorage.isEncryptionAvailable()) return 'ss:' + safeStorage.encryptString(String(str)).toString('base64');
    return 'b64:' + Buffer.from(String(str), 'utf8').toString('base64');
  },
  dec(v) {
    try {
      if (!v) return '';
      if (v.startsWith('ss:')) return safeStorage.decryptString(Buffer.from(v.slice(3), 'base64'));
      if (v.startsWith('b64:')) return Buffer.from(v.slice(4), 'base64').toString('utf8');
    } catch (e) { console.error('vault', e.message); }
    return '';
  }
};

function originOf(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch (_) { return ''; }
}
function isIncognitoSender(wc) { return !!wc && wc.session !== session.defaultSession; }
function isVaultSender(wc) { try { return !!wc && wc.session === session.fromPartition(VAULT_PARTITION); } catch (_) { return false; } }

function findTabByWc(wc) {
  for (const w of windows.values()) for (const t of w.tabs.values()) if (t.view && t.view.webContents === wc) return { w, t };
  return null;
}

function savePassword(origin, username, password) {
  const list = store.get('passwords');
  const now = Date.now();
  const ex = list.find((p) => p.origin === origin && p.username === username);
  if (ex) { ex.pass = vault.enc(password); ex.updated = now; }
  else list.push({ id: crypto.randomBytes(6).toString('hex'), origin, username, pass: vault.enc(password), created: now, updated: now });
  delete store.get('tombstones').passwords[origin + '|' + username];
  store.save(); scheduleSync();
}

function findPw(w, id) { return (w && w.vault ? (guard.vault ? guard.vault.passwords : []) : store.get('passwords')).find((x) => x.id === id); }
function pwText(w, p) { return w && w.vault ? p.password : vault.dec(p.pass); }

function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { f += '"'; i++; }
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ''));
}
const csvCell = (v) => /[",\n\r]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);

// ওয়েবপেজ থেকে আসা অনুরোধ (web-preload.js)। পেজের দাবি নয় — ফ্রেমের আসল ঠিকানা দিয়েই সাইট নির্ধারণ।
ipcMain.handle('web:form-save', (e, { key, value }) => {
  if (!store.get('settings').autofillForms || isIncognitoSender(e.sender)) return;
  if (typeof key !== 'string' || typeof value !== 'string' || !key || !value || value.length > 200) return;
  const fh = store.get('formHistory');
  const k = key.slice(0, 80);
  const arr = fh[k] || (fh[k] = []);
  const ex = arr.find((x) => x.v === value);
  if (ex) { ex.n++; ex.t = Date.now(); } else arr.push({ v: value, n: 1, t: Date.now() });
  arr.sort((a, b) => b.n - a.n || b.t - a.t);
  if (arr.length > 30) arr.length = 30;
  if (Object.keys(fh).length > 2000) delete fh[Object.keys(fh)[0]];
  store.save(); scheduleSync();
});
ipcMain.handle('web:form-suggest', (e, key) => {
  if (!store.get('settings').autofillForms || typeof key !== 'string') return [];
  // সর্বশেষ ব্যবহৃত ৫টি
  return [...(store.get('formHistory')[key.slice(0, 80)] || [])].sort((a, b) => b.t - a.t).slice(0, 5).map((x) => x.v);
});
ipcMain.handle('web:cred-get', (e) => {
  const origin = originOf(e.senderFrame && e.senderFrame.url);
  if (!origin) return [];
  if (isVaultSender(e.sender)) {
    return guard.vault ? guard.vault.passwords.filter((p) => p.origin === origin).sort((a, b) => b.updated - a.updated).map((p) => ({ username: p.username, password: p.password })) : [];
  }
  return store.get('passwords').filter((p) => p.origin === origin)
    .sort((a, b) => b.updated - a.updated)
    .map((p) => ({ username: p.username, password: vault.dec(p.pass) }))
    .filter((p) => p.password);
});
const pendingAsk = new Set();
ipcMain.handle('web:cred-submit', async (e, { username, password }) => {
  const s = store.get('settings');
  const origin = originOf(e.senderFrame && e.senderFrame.url);
  const inVault = isVaultSender(e.sender);
  if (!s.savePasswords || !origin || (isIncognitoSender(e.sender) && !inVault)) return;
  if (inVault && !guard.vault) return;
  if (typeof password !== 'string' || !password || password.length > 500) return;
  username = String(username || '').slice(0, 200);
  if (store.get('neverSave').includes(origin)) return;
  const ex = inVault ? guard.vault.passwords.find((p) => p.origin === origin && p.username === username)
    : store.get('passwords').find((p) => p.origin === origin && p.username === username);
  if (ex && (inVault ? ex.password : vault.dec(ex.pass)) === password) return;
  const key = origin + '|' + username;
  if (pendingAsk.has(key)) return;
  pendingAsk.add(key);
  try {
    const found = findTabByWc(e.sender);
    const win = found ? found.w.win : BrowserWindow.getFocusedWindow();
    const host = new URL(origin).host;
    const r = await dialog.showMessageBox(win, {
      type: 'question', title: 'পাসওয়ার্ড সেভ',
      message: ex ? `${host}-এর পাসওয়ার্ড আপডেট করবেন?` : `${host}-এর পাসওয়ার্ড সেভ করবেন?`,
      detail: `ইউজারনেম: ${username || '(নেই)'}\n` + (inVault ? 'পাসওয়ার্ডটি শুধু সুরক্ষিত উইন্ডোর ভল্টে (মাস্টার পাসওয়ার্ড দিয়ে এনক্রিপ্টেড) থাকবে।' : 'পাসওয়ার্ড এনক্রিপ্ট করে এই কম্পিউটারে রাখা হবে। পরের বার নিজে থেকেই পূরণ হবে।'),
      buttons: [ex ? 'আপডেট করুন' : 'সেভ করুন', 'এখন নয়', 'এই সাইটে কখনো না'], defaultId: 0, cancelId: 1, noLink: true
    });
    if (r.response === 0) {
      if (inVault) {
        if (!guard.vault) return;
        const now = Date.now();
        if (ex) { ex.password = password; ex.updated = now; }
        else guard.vault.passwords.push({ id: crypto.randomBytes(6).toString('hex'), origin, username, password, created: now, updated: now });
        saveVaultSoon();
      } else savePassword(origin, username, password);
    }
    if (r.response === 2) { store.get('neverSave').push(origin); store.save(); }
  } finally { pendingAsk.delete(key); }
});
ipcMain.on('web:dirty', (e, v) => { const f = findTabByWc(e.sender); if (f) f.t.dirty = !!v; });

// ---------- ঠিকানা বারের পরামর্শ ----------
const SUGGEST_API = {
  google: 'https://suggestqueries.google.com/complete/search?client=chrome&hl=bn&q=',
  duckduckgo: 'https://duckduckgo.com/ac/?type=list&q=',
  brave: 'https://search.brave.com/api/suggest?q=',
  bing: 'https://api.bing.com/osjson.aspx?query='
};
const ENGINE_NAME = { google: 'Google', duckduckgo: 'DuckDuckGo', brave: 'Brave', bing: 'Bing' };
function looksLikeUrl(s) {
  return /^(https?|file|ittihad|about|view-source):/i.test(s) ||
    (!/\s/.test(s) && (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s) || /^localhost(:\d+)?/i.test(s)));
}
function prettyUrl(u) { try { const x = new URL(u); return decodeURI(x.host + (x.pathname === '/' ? '' : x.pathname) + x.search); } catch (_) { return u; } }
function favFor(u) { try { return new URL(u).origin + '/favicon.ico'; } catch (_) { return ''; } }

function localSuggestions(text, w) {
  const q = text.trim().toLowerCase();
  const engine = store.get('settings').searchEngine;
  const items = [];
  const seen = new Set();
  const push = (it) => { if (it.url && seen.has(it.url)) return; if (it.url) seen.add(it.url); items.push(it); };
  if (looksLikeUrl(text.trim())) push({ type: 'url', title: text.trim(), sub: 'খুলুন', url: toUrl(text) });
  else push({ type: 'search', title: text.trim(), sub: `— ${ENGINE_NAME[engine] || 'Google'}-এ সার্চ`, url: toUrl(text) });
  const match = (s) => s && s.toLowerCase().includes(q);
  // খোলা ট্যাব
  for (const ww of windows.values()) for (const t of ww.tabs.values()) {
    if (ww.mode !== w.mode) continue;              // অন্য ধরনের উইন্ডোর ট্যাব কখনো দেখাবে না
    if (items.filter((i) => i.type === 'tab').length >= 2) break;
    if (t.id === ww.activeId || !/^https?:/.test(t.url || '')) continue;
    if (match(t.title) || match(t.url)) push({ type: 'tab', title: t.title || prettyUrl(t.url), sub: prettyUrl(t.url), url: t.url, tabId: t.id, winId: ww.id, favicon: t.favicon || favFor(t.url) });
  }
  // বুকমার্ক
  let nb = 0;
  for (const b of bmList(w)) {
    if (nb >= 3) break;
    if (match(b.title) || match(b.url)) { push({ type: 'bookmark', title: b.title, sub: prettyUrl(b.url), url: b.url, favicon: favFor(b.url) }); nb++; }
  }
  // হিস্টোরি — বেশি দেখা ও ঠিকানার শুরুতে মিল থাকলে আগে
  if (!w.incognito) {
    const agg = new Map();
    for (const h of historyList(w)) {
      if (!match(h.title) && !match(h.url)) continue;
      const a = agg.get(h.url) || { url: h.url, title: h.title, n: 0, t: 0 };
      a.n++; a.t = Math.max(a.t, h.time); agg.set(h.url, a);
      if (agg.size > 200) break;
    }
    const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch (_) { return ''; } };
    const ranked = [...agg.values()].map((a) => ({ ...a, score: a.n * 2 + (host(a.url).startsWith(q) ? 20 : 0) + (a.t > Date.now() - 86400000 ? 5 : 0) }))
      .sort((x, y) => y.score - x.score);
    for (const a of ranked) {
      if (items.length >= 7) break;
      push({ type: 'history', title: a.title || prettyUrl(a.url), sub: prettyUrl(a.url), url: a.url, favicon: favFor(a.url) });
    }
  }
  return items;
}

async function remoteSuggestions(text, ses) {
  const s = store.get('settings');
  const api = SUGGEST_API[s.searchEngine];
  if (!s.searchSuggest || !api || looksLikeUrl(text.trim())) return [];
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 1500);
    const r = await ses.fetch(api + encodeURIComponent(text), { signal: ctl.signal, credentials: 'omit' });
    clearTimeout(timer);
    const j = JSON.parse(await r.text());
    return (Array.isArray(j) && Array.isArray(j[1]) ? j[1] : []).filter((x) => typeof x === 'string').slice(0, 5);
  } catch (_) { return []; }
}

// ---------- সেশন (আগের ট্যাবগুলো ফিরিয়ে আনা) ----------
let quitting = false;
let sessionTimer = null;
function realUrl(u) {
  if (/^ittihad:\/\/(error|danger)\//.test(u || '')) { try { return new URL(u).searchParams.get('url') || u; } catch (_) {} }
  return u;
}
function saveSession() {
  if (quitting || !windows.size) return;
  const out = [];
  for (const w of windows.values()) {
    if (w.private) continue;
    const tabs = []; let active = 0;
    for (const id of w.order) {
      const t = w.tabs.get(id); const u = realUrl(t.url);
      if (!/^(https?|ittihad):/.test(u || '')) continue;
      if (id === w.activeId) active = tabs.length;
      tabs.push({ url: u, title: t.title, pinned: !!t.pinned });
    }
    if (tabs.length) out.push({ tabs, active });
  }
  store.data.session = out; store.save();
}
function scheduleSessionSave() { clearTimeout(sessionTimer); sessionTimer = setTimeout(saveSession, 1500); }

// সাইটভিত্তিক অনুমতির স্মৃতি (সাইট-তথ্য প্যানেল থেকে রিসেট করা যায়)
const permMemory = new WeakMap();

// ---------- আপডেট (স্বয়ংক্রিয় ও ফাইল থেকে) ----------
// ব্যবহারকারীর ডেটা (পাসওয়ার্ড, বুকমার্ক, হিস্টোরি, সেটিংস) থাকে AppData\Roaming\Ittihad Browser-এ —
// .exe বদলালে বা নতুন ভার্সন ইনস্টল করলে এগুলো অক্ষত থাকে।
let updater = null;
const updateState = { status: 'idle', version: '', progress: 0, error: '', checkedAt: 0 };
function pushUpdateState() { broadcast(); }

function prepareForUpdate() {
  try { clearTimeout(sessionTimer); saveSession(); } catch (_) {}
  try { if (guard.key) guard.saveVault(); } catch (_) {}
  store.flush();
  quitSynced = true;          // আপডেটের সময় সিঙ্কের জন্য অপেক্ষা নয়
}

function setupUpdater() {
  if (!app.isPackaged) return;
  try { updater = require('electron-updater').autoUpdater; } catch (e) { console.error('updater', e.message); return; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;        // ব্রাউজার বন্ধ করলে নিজে থেকেই ইনস্টল
  updater.allowDowngrade = false;
  updater.on('checking-for-update', () => { updateState.status = 'checking'; updateState.error = ''; pushUpdateState(); });
  updater.on('update-not-available', () => { updateState.status = 'latest'; updateState.checkedAt = Date.now(); pushUpdateState(); });
  updater.on('update-available', (info) => {
    updateState.status = 'downloading'; updateState.version = info.version; updateState.progress = 0; pushUpdateState();
    const w = focusedWin(); if (w) w.toast(`নতুন ভার্সন ${info.version} পাওয়া গেছে — ব্যাকগ্রাউন্ডে ডাউনলোড হচ্ছে`, null, '⬆');
  });
  updater.on('download-progress', (p) => { updateState.progress = Math.round(p.percent || 0); pushUpdateState(); });
  updater.on('update-downloaded', (info) => {
    updateState.status = 'ready'; updateState.version = info.version; updateState.checkedAt = Date.now(); pushUpdateState();
    const w = focusedWin(); if (w) w.toast(`ভার্সন ${info.version} প্রস্তুত — রিস্টার্টে আপডেট হবে`, { label: 'এখনই রিস্টার্ট', run: () => installUpdateNow() }, '⬆');
  });
  updater.on('error', (e) => { updateState.status = 'error'; updateState.error = String((e && e.message) || e).slice(0, 200); pushUpdateState(); });
  setTimeout(() => updater.checkForUpdates().catch(() => {}), 30000);
  setInterval(() => updater.checkForUpdates().catch(() => {}), 4 * 3600 * 1000);
}

function installUpdateNow() {
  if (!updater || updateState.status !== 'ready') return;
  prepareForUpdate();
  quitting = true;
  setImmediate(() => updater.quitAndInstall(true, true));   // নীরবে ইনস্টল করে আবার চালু
}

function versionNewer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return true; if ((pa[i] || 0) < (pb[i] || 0)) return false; }
  return false;
}

// নতুন Setup .exe ফাইল দিয়ে আপডেট (ইন্টারনেট ছাড়াও)
async function updateFromFile(w) {
  const r = await dialog.showOpenDialog(w.win, {
    title: 'নতুন ভার্সনের Ittihad-Browser-Setup ফাইল নির্বাচন করুন',
    defaultPath: app.getPath('downloads'),
    filters: [{ name: 'Ittihad Browser Setup', extensions: ['exe'] }], properties: ['openFile']
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  const m = /Ittihad[-_ ]?Browser[-_ ]?Setup[-_ ]?(\d+\.\d+\.\d+)\.exe$/i.exec(path.basename(file));
  if (!m) { await dialog.showMessageBox(w.win, { type: 'error', message: 'এটি Ittihad Browser-এর আপডেট ফাইল নয়', detail: 'ফাইলের নাম হওয়া উচিত যেমন: Ittihad-Browser-Setup-1.5.0.exe' }); return null; }
  const ver = m[1];
  if (!versionNewer(ver, app.getVersion())) {
    const c = await dialog.showMessageBox(w.win, { type: 'warning', buttons: ['তবুও ইনস্টল করুন', 'বাতিল'], defaultId: 1, cancelId: 1, message: `এই ফাইলটি ভার্সন ${ver}`, detail: `আপনার ব্রাউজার এখন ভার্সন ${app.getVersion()} — ফাইলটি নতুন নয়।` });
    if (c.response !== 0) return null;
  }
  const c = await dialog.showMessageBox(w.win, {
    type: 'question', buttons: ['আপডেট করুন', 'বাতিল'], defaultId: 0, cancelId: 1, noLink: true,
    message: `Ittihad Browser ${ver}-এ আপডেট করবেন?`,
    detail: 'ব্রাউজার কিছুক্ষণের জন্য বন্ধ হয়ে নতুন ভার্সন ইনস্টল হবে, তারপর নিজে থেকে আবার খুলবে।\nআপনার পাসওয়ার্ড, বুকমার্ক, হিস্টোরি, সেটিংস ও খোলা ট্যাব অক্ষত থাকবে।'
  });
  if (c.response !== 0) return null;
  prepareForUpdate();
  const { spawn } = require('child_process');
  try {
    const child = spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
  } catch (e) {
    await dialog.showMessageBox(w.win, { type: 'error', message: 'আপডেট চালু করা যায়নি', detail: e.message });
    return null;
  }
  quitting = true;
  setTimeout(() => app.exit(0), 400);
  return true;
}

// ---------- মাস্টার পাসওয়ার্ড ডায়ালগ ----------
const lockDialogs = new Map();
function askMaster(parent, opts) {
  return new Promise((resolve) => {
    const heights = { verify: 340, create: 500, change: 560 };
    const dlg = new BrowserWindow({
      parent: parent || undefined, modal: !!parent, width: 460, height: heights[opts.mode] || 360,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false, frame: false, show: false,
      skipTaskbar: !!parent, title: opts.title, backgroundColor: nativeTheme.shouldUseDarkColors || opts.vault ? '#2b2c30' : '#ffffff',
      webPreferences: { preload: path.join(__dirname, 'ui', 'lock-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: false }
    });
    dlg.setMenu(null);
    const id = dlg.webContents.id;
    let done = false;
    const finish = (v) => { if (done) return; done = true; lockDialogs.delete(id); if (!dlg.isDestroyed()) dlg.close(); resolve(v); };
    lockDialogs.set(id, {
      submit: ({ old, pass }) => {
        const r = opts.mode === 'create' ? guard.create(pass) : opts.mode === 'change' ? guard.change(old, pass) : guard.verify(pass);
        if (r.ok) finish(true); else if (!dlg.isDestroyed()) dlg.webContents.send('lock:error', r.error);
      },
      cancel: () => finish(false),
      forgot: async () => {
        const c = await dialog.showMessageBox(dlg, {
          type: 'warning', buttons: ['সব মুছে নতুন করে শুরু করুন', 'বাতিল'], defaultId: 1, cancelId: 1, noLink: true,
          title: 'মাস্টার পাসওয়ার্ড রিসেট', message: 'মাস্টার পাসওয়ার্ড উদ্ধার করা সম্ভব নয়।',
          detail: 'রিসেট করলে স্থায়ীভাবে মুছে যাবে:\n• সুরক্ষিত উইন্ডোর সব লগইন, হিস্টোরি, বুকমার্ক ও পাসওয়ার্ড\n• এই কম্পিউটারে সেভ করা সব পাসওয়ার্ড\n\nতারপর নতুন মাস্টার পাসওয়ার্ড তৈরি করতে পারবেন।'
        });
        if (c.response !== 0) return;
        await resetVaultAll();
        finish(false);
        dialog.showMessageBox(parent || undefined, { type: 'info', message: 'রিসেট সম্পন্ন', detail: 'এখন নতুন মাস্টার পাসওয়ার্ড তৈরি করতে পারবেন।' });
      }
    });
    dlg.on('closed', () => finish(false));
    dlg.loadFile(path.join(__dirname, 'ui', 'lock.html'));
    dlg.webContents.once('did-finish-load', () => { dlg.webContents.send('lock:init', { ...opts, dark: nativeTheme.shouldUseDarkColors || !!opts.vault }); dlg.show(); });
  });
}
ipcMain.on('lock:submit', (e, d) => { const h = lockDialogs.get(e.sender.id); if (h) h.submit(d || {}); });
ipcMain.on('lock:cancel', (e) => { const h = lockDialogs.get(e.sender.id); if (h) h.cancel(); });
ipcMain.on('lock:forgot', (e) => { const h = lockDialogs.get(e.sender.id); if (h) h.forgot(); });

// মাস্টার পাসওয়ার্ড না থাকলে তৈরি করায়, থাকলে যাচাই করে
function ensureMaster(parent, { title, message, vault: forVault } = {}) {
  if (!guard.isSet()) {
    return askMaster(parent, { mode: 'create', vault: forVault, title: 'মাস্টার পাসওয়ার্ড তৈরি করুন',
      message: 'সেভ করা পাসওয়ার্ড দেখা এবং সুরক্ষিত উইন্ডো খোলার জন্য একটি মাস্টার পাসওয়ার্ড লাগবে। এটি এই কম্পিউটারের Windows পাসওয়ার্ড থেকে আলাদা রাখুন।' });
  }
  return askMaster(parent, { mode: 'verify', vault: forVault, title, message });
}

// ---------- সুরক্ষিত উইন্ডো (ভল্ট) ----------
let lastVaultActivity = 0;
let vaultSaveTimer = null;
function saveVaultSoon() { clearTimeout(vaultSaveTimer); vaultSaveTimer = setTimeout(() => { try { guard.saveVault(); } catch (e) { console.error('vault save', e.message); } }, 800); }
function vaultWindows() { return [...windows.values()].filter((w) => w.vault); }

// সুরক্ষিত উইন্ডোর সব কুকি (সেশন কুকিসহ) — কন্ট্রোল প্যানেলের লগইন যেন সবসময় থাকে
function vaultCookieList(list) {
  return (list || []).filter((c) => !c.expirationDate || c.expirationDate * 1000 > Date.now())
    .map((c) => ({ domain: c.domain, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, expirationDate: c.expirationDate, sameSite: c.sameSite, hostOnly: c.hostOnly }));
}
async function captureVaultCookies() {
  if (!guard.vault) return;
  try { const c = await session.fromPartition(VAULT_PARTITION).cookies.get({}); if (guard.vault) guard.vault.cookies = vaultCookieList(c); } catch (_) {}
}

// সুরক্ষিত উইন্ডোর খোলা ট্যাবগুলো (এনক্রিপ্টেড ভল্টে)
let vaultClosingAll = false;
let vaultSessionTimer = null;
function saveVaultSession() {
  if (!guard.vault || vaultClosingAll || quitting) return;
  const vw = vaultWindows(); if (!vw.length) return;          // খালি দিয়ে আগেরটা মুছে না
  guard.vault.session = vw.map((w) => {
    const tabs = []; let active = 0;
    for (const id of w.order) {
      const t = w.tabs.get(id); const u = realUrl(t.url);
      if (!/^(https?|ittihad):/.test(u || '')) continue;
      if (id === w.activeId) active = tabs.length;
      tabs.push({ url: u, title: t.title, pinned: !!t.pinned, keepAlive: !!t.keepAlive });
    }
    return { tabs, active };
  }).filter((x) => x.tabs.length);
  saveVaultSoon();
}
function scheduleVaultSessionSave() { clearTimeout(vaultSessionTimer); vaultSessionTimer = setTimeout(saveVaultSession, 1500); }

async function openVaultWindow(parent, url) {
  if (guard.isVaultOpen() && vaultWindows().length) {
    const lockedW = vaultWindows().find((w) => w.locked);
    if (lockedW && !url) { lockedW.win.show(); lockedW.win.focus(); return lockedW; }
    lastVaultActivity = Date.now(); return new Win({ vault: true, url });
  }
  const ok = await ensureMaster(parent, { vault: true, title: '🔒 সুরক্ষিত উইন্ডো খুলুন', message: 'এই উইন্ডোর লগইন, হিস্টোরি, বুকমার্ক ও পাসওয়ার্ড মাস্টার পাসওয়ার্ড দিয়ে সুরক্ষিত। পাসওয়ার্ড ছাড়া কেউ দেখতে পারবে না।' });
  if (!ok) return null;
  lastVaultActivity = Date.now();
  // আগের লগইন ফিরিয়ে আনা (ব্রাউজার বন্ধ হলে মুছে যাওয়া সেশন কুকিসহ)
  try {
    if (guard.vault && guard.vault.cookies && guard.vault.cookies.length) {
      await importCookies(session.fromPartition(VAULT_PARTITION), guard.vault.cookies, { allowSession: true, skipExisting: true });
    }
  } catch (_) {}
  // আগের খোলা ট্যাবগুলো ফিরিয়ে আনা
  const saved = (guard.vault && guard.vault.session) || [];
  let first = null;
  if (saved.length && store.get('settings').vaultRestoreTabs !== false) {
    saved.forEach((r, i) => { const w = new Win({ vault: true, restore: r }); if (!first) first = w; });
    if (url && first) first.newTab(url);
  } else first = new Win({ vault: true, url });
  showUnlockSummary(first);
  return first;
}

function showUnlockSummary(w) {
  const sum = guard.lastSummary; if (!w || !sum) return;
  setTimeout(() => {
    if (sum.failsSince > 0) w.toast(`সতর্কতা: শেষবার খোলার পর ${sum.failsSince} বার ভুল মাস্টার পাসওয়ার্ড দেওয়া হয়েছে`, null, '⚠');
    else if (sum.prevOk) w.toast(`শেষবার খোলা হয়েছিল: ${new Date(sum.prevOk).toLocaleString('bn-BD')}`, null, '🔒');
  }, 1500);
}

// স্ক্রিন-লক: উইন্ডো ও ট্যাব চালু থাকে (লগইন সচল), শুধু বিষয়বস্তু ঢাকা পড়ে
function softLockVault() {
  for (const w of vaultWindows()) w.setLocked(true);
}
function unlockVaultWindows(pass) {
  const r = guard.verify(pass);
  if (!r.ok) return r;
  lastVaultActivity = Date.now();
  for (const w of vaultWindows()) w.setLocked(false);
  showUnlockSummary(vaultWindows()[0]);
  return { ok: true };
}

// সম্পূর্ণ বন্ধ: সব সুরক্ষিত উইন্ডো বন্ধ, ভল্টের চাবি মেমোরি থেকে মুছে যায়
function lockVault() {
  clearTimeout(vaultSaveTimer); clearTimeout(vaultSessionTimer);
  saveVaultSession();
  vaultClosingAll = true;
  const vs = session.fromPartition(VAULT_PARTITION);
  for (const w of vaultWindows()) { try { w.win.close(); } catch (_) {} }
  const finish = () => {
    try { vs.flushStorageData(); } catch (_) {}
    for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].mode === 'vault' && downloads[i].state !== 'progressing') downloads.splice(i, 1);
    guard.lockVault();
    vaultClosingAll = false;
    broadcast();
  };
  if (guard.vault) captureVaultCookies().finally(finish); else finish();
}
setInterval(() => { if (guard.vault && vaultWindows().length) captureVaultCookies().then(() => saveVaultSoon()); }, 3 * 60 * 1000);

// "সেশন সচল রাখুন" — চিহ্নিত ট্যাবের সার্ভার-সেশন যেন সময় শেষে লগআউট না করে
setInterval(() => {
  for (const w of windows.values()) for (const t of w.tabs.values()) {
    if (!t.keepAlive || !/^https?:/.test(t.url || '')) continue;
    try { w.ses.fetch(realUrl(t.url), { cache: 'no-store', credentials: 'include' }).then((r) => r.arrayBuffer()).catch(() => {}); } catch (_) {}
  }
}, 4 * 60 * 1000);

async function resetVaultAll() {
  for (const w of vaultWindows()) { try { w.win.destroy(); } catch (_) {} }
  guard.reset();
  try { const vs = session.fromPartition(VAULT_PARTITION); await vs.clearStorageData(); await vs.clearCache(); } catch (_) {}
  broadcast();
}

// কিছুক্ষণ ব্যবহার না হলে সুরক্ষিত উইন্ডো নিজে থেকে লক
setInterval(() => {
  const mins = Number(store.get('settings').vaultAutoLock || 10);
  if (!mins || !vaultWindows().length) return;
  if (vaultWindows().some((w) => w.win.isFocused())) { lastVaultActivity = Date.now(); return; }
  if (vaultWindows().every((w) => w.locked)) return;
  if (Date.now() - lastVaultActivity > mins * 60000) softLockVault();
}, 30000);

// ---------- সিঙ্ক ----------
const sync = new Sync(store, vault, () => broadcast());
const backup = new Backup({ store, vault, guard, sync, defaultSession: null, appVersion: app.getVersion() });

async function restoreBackup(w, file) {
  const list = backup.list(); const meta = list.find((x) => x.file === file);
  if (!meta) return { ok: false, error: 'ব্যাকআপ পাওয়া যায়নি' };
  const when = new Date(meta.time).toLocaleString('bn-BD');
  const c = await dialog.showMessageBox(w.win, {
    type: 'question', buttons: ['ফেরত আনুন', 'বাতিল'], defaultId: 0, cancelId: 1, noLink: true,
    title: 'ব্যাকআপ থেকে ফেরত আনা',
    message: `${meta.deviceName}-এর ${when}-এর ব্যাকআপ থেকে ডেটা আনবেন?`,
    detail: `পাসওয়ার্ড ${meta.counts.passwords}টি · বুকমার্ক ${meta.counts.bookmarks}টি · হিস্টোরি ${meta.counts.history}টি · সাইটের লগইন ${meta.counts.cookies}টি\n\nএই কম্পিউটারের বর্তমান ডেটা মুছবে না — দুটো মিলিয়ে নেওয়া হবে। শেষে ব্রাউজার একবার রিস্টার্ট হবে।`
  });
  if (c.response !== 0) return null;
  const r = await backup.restore(file, { vaultLocked: !vaultWindows().length });
  if (!r.ok) { await dialog.showMessageBox(w.win, { type: 'error', message: 'ফেরত আনা যায়নি', detail: r.error }); return r; }
  await dialog.showMessageBox(w.win, {
    type: 'info', message: 'ফেরত আনা সম্পন্ন ✓',
    detail: `নতুন/হালনাগাদ পাসওয়ার্ড ${r.passwords}টি · বুকমার্ক ${r.bookmarks}টি · হিস্টোরি ${r.history}টি · অটোফিল ${r.form}টি · সাইটের লগইন ${r.cookies}টি` + (r.vault ? `\n${r.vault}` : '') + '\n\nএখন ব্রাউজার রিস্টার্ট হবে।'
  });
  try { clearTimeout(sessionTimer); } catch (_) {}
  quitting = true; store.flush();
  app.relaunch(); app.exit(0);
  return r;
}
let syncTimer = null;
function scheduleSync(delay = 20000) {
  if (!store.get('sync').enabled) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => sync.run().then(() => broadcast()).catch(() => {}), delay);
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
function configureSession(ses, mode = 'normal') {
  const incognito = mode !== 'normal';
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
  try {
    ses.setSpellCheckerEnabled(store.get('settings').spellcheck !== false);
    if (process.platform !== 'darwin') ses.setSpellCheckerLanguages(['en-US']);
  } catch (_) {}

  // অভ্যন্তরীণ পেজ: ittihad://newtab, ittihad://assets
  ses.protocol.handle('ittihad', (req) => {
    const u = new URL(req.url);
    if (u.host === 'newtab' && u.pathname === '/data.json') {
      return new Response(JSON.stringify({
        bookmarks: (mode === 'vault' ? (guard.vault ? guard.vault.bookmarks : []) : store.get('bookmarks')).slice(0, 12),
        blocked: store.get('stats').blockedTotal || 0,
        engine: store.get('settings').searchEngine,
        showPrayer: store.get('settings').showPrayer !== false,
        prayerCity: store.get('settings').prayerCity || 'dhaka',
        hijriAdjust: Number(store.get('settings').hijriAdjust) || 0,
        incognito: mode === 'incognito',
        vault: mode === 'vault'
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
  permMemory.set(ses, remembered);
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
    const d = { id: downloadSeq++, name: path.basename(target), path: target, url: item.getURL(), total: item.getTotalBytes(), received: 0, state: 'progressing', paused: false, mode };
    downloads.unshift(d);
    d._item = item;
    const push = () => { for (const w of windows.values()) if (!w.ui.isDestroyed()) w.ui.send('downloads', publicDownloads(w)); };
    item.on('updated', (_, state) => { d.received = item.getReceivedBytes(); d.total = item.getTotalBytes(); d.state = state; d.paused = item.isPaused(); push(); });
    item.once('done', (_, state) => {
      d.state = state; d.received = item.getReceivedBytes(); delete d._item; push();
      const w = focusedWin();
      if (w && state === 'completed') w.toast(`ডাউনলোড সম্পন্ন: ${d.name}`, { label: 'খুলুন', run: () => shell.openPath(target) }, '✓');
      if (w && state === 'interrupted') w.toast(`ডাউনলোড ব্যর্থ: ${d.name}`, null, '⚠');
    });
    push();
    const fw = focusedWin();
    if (fw) fw.toast(`ডাউনলোড শুরু: ${d.name}`, { label: 'দেখুন', run: () => fw.ui.send('panel', 'downloads') }, '⬇');
  });

  applyAdblock(ses);
  applyProxy(ses);
}

function focusedWin() {
  const f = BrowserWindow.getFocusedWindow();
  return (f && windows.get(f.id)) || [...windows.values()].pop() || null;
}

function publicDownloads(w) {
  const mode = w ? w.mode : 'normal';
  return downloads.filter((d) => (d.mode || 'normal') === mode).slice(0, 100).map(({ _item, ...d }) => d);
}

// ---------- ব্রাউজার উইন্ডো ----------
function overlayColors(priv, vault) {
  const dark = priv || nativeTheme.shouldUseDarkColors;
  if (vault) return { color: '#1b1912', symbolColor: '#f1e3b8', height: 40 };
  return { color: dark ? '#1f2023' : '#dfe3e8', symbolColor: dark ? '#e8eaed' : '#3c4043', height: 40 };
}

class Win {
  constructor({ incognito = false, vault = false, url, restore } = {}) {
    this.incognito = incognito && !vault;
    this.vault = !!vault;
    this.private = this.incognito || this.vault;
    this.mode = this.vault ? 'vault' : this.incognito ? 'incognito' : 'normal';
    this.ses = this.vault ? session.fromPartition(VAULT_PARTITION) : this.incognito ? session.fromPartition('ittihad-incognito') : session.defaultSession;
    configureSession(this.ses, this.mode);
    this.tabs = new Map();
    this.order = [];
    this.activeId = null;
    this.closed = [];
    this.layout = { top: TOP_DEFAULT, right: 0 };
    this.fullscreen = false;

    this.win = new BrowserWindow({
      width: 1280, height: 820, minWidth: 480, minHeight: 360,
      title: this.vault ? 'Ittihad Browser — সুরক্ষিত উইন্ডো' : incognito ? 'Ittihad Browser — ইনকগনিটো' : 'Ittihad Browser',
      icon: path.join(ASSETS, 'icon.png'),
      backgroundColor: this.private ? '#202124' : (nativeTheme.shouldUseDarkColors ? '#202124' : '#ffffff'),
      frame: process.platform === 'darwin',
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
      titleBarOverlay: process.platform === 'darwin' ? false : overlayColors(this.private, this.vault),
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'ui', 'preload.js'),
        contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false
      }
    });
    this.win.setMenuBarVisibility(false);
    this.ui = this.win.webContents;
    this.ui.loadFile(path.join(__dirname, 'ui', 'index.html'), { query: { incognito: this.incognito ? '1' : '0', vault: this.vault ? '1' : '0', platform: process.platform } });
    this.win.once('ready-to-show', () => this.win.show());
    this.ui.once('did-finish-load', () => {
      if (restore && restore.tabs && restore.tabs.length) this.restoreTabs(restore);
      else this.newTab(url || store.get('settings').homePage || NEWTAB, true);
      this.ui.send('downloads', publicDownloads(this));
    });
    this.createOverlay();
    this.win.on('resize', () => { this.hideOverlay(); this.relayout(); });
    this.win.on('blur', () => this.hideOverlay('suggest'));
    if (this.vault) {
      this.win.on('focus', () => { if (!this.locked) lastVaultActivity = Date.now(); });
      lastVaultActivity = Date.now();
      // স্ক্রিনশট/স্ক্রিন-শেয়ারে সুরক্ষিত উইন্ডো কালো দেখাবে
      if (store.get('settings').vaultScreenProtect !== false) { try { this.win.setContentProtection(true); } catch (_) {} }
    }
    // মাউসের সাইড বোতাম (পেছনে/সামনে)
    this.win.on('app-command', (e, cmd) => {
      const wc = this.active && this.active.view && this.active.view.webContents; if (!wc) return;
      if (cmd === 'browser-backward' && navHist(wc).canGoBack()) navHist(wc).goBack();
      if (cmd === 'browser-forward' && navHist(wc).canGoForward()) navHist(wc).goForward();
    });
    this.win.on('enter-full-screen', () => this.relayout());
    this.win.on('leave-full-screen', () => { this.fullscreen = false; this.ui.send('fullscreen', false); this.relayout(); });
    this.win.on('closed', () => this.onClosed());
    this.id = this.win.id;
    windows.set(this.id, this);
  }

  onClosed() {
    for (const t of this.tabs.values()) this.destroyView(t);
    windows.delete(this.id);
    if (windows.size) scheduleSessionSave();
    if (this.vault) {
      if ([...windows.values()].some((w) => w.vault)) scheduleVaultSessionSave();
      else if (!vaultClosingAll) lockVault();
    }
    if (this.incognito && ![...windows.values()].some((w) => w.incognito)) {
      this.ses.clearStorageData(); this.ses.clearCache(); this.ses.clearAuthCache();
    }
  }

  get active() { return this.tabs.get(this.activeId); }

  createView(tab, popupOptions = null) {
    const prefs = {
      session: this.ses, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, allowRunningInsecureContent: false, spellcheck: store.get('settings').spellcheck !== false,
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
    wc.on('did-navigate', (e, url) => {
      tab.dirty = false; tab.url = url; tab.blocked = 0; tab.favicon = tab.favicon || '';
      // সাইটভিত্তিক জুম মনে রাখা (Chrome-এর মতো)
      try { const z = store.get('zoomLevels')[new URL(url).host]; const zz = typeof z === 'number' ? z : 0; if (wc.getZoomLevel() !== zz) wc.setZoomLevel(zz); tab.zoom = zz; } catch (_) {}
      if (tab.id === this.activeId) this.hideOverlay('status');
      this.record(tab); upd();
    });
    wc.on('update-target-url', (e, url) => { if (!this.dead && tab.id === this.activeId) this.status(url); });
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
    wc.on('before-input-event', (e, input) => {
      if (this.vault) lastVaultActivity = Date.now();
      if (input.type === 'keyDown' && input.key === 'Escape' && wc.isLoading()) wc.stop();
    });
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
    if (this.vault) {
      if (!guard.vault) return;
      const h = guard.vault.history;
      if (h.length && h[0].url === tab.url) h[0].title = tab.title || h[0].title;
      else h.unshift({ url: tab.url, title: tab.title || tab.url, time: Date.now() });
      if (h.length > 3000) h.length = 3000;
      saveVaultSoon(); return;
    }
    store.addHistory({ url: tab.url, title: tab.title || tab.url });
  }

  newTab(url = NEWTAB, activate = true, openerId = null, popupOptions = null) {
    const tab = { id: tabSeq++, url: popupOptions ? url : toUrl(url), title: popupOptions && /^blob:|^data:application\/pdf/i.test(url) ? 'PDF' : 'নতুন ট্যাব', favicon: '', loading: true, blocked: 0, lastActive: Date.now(), view: null };
    this.tabs.set(tab.id, tab);
    let idx = openerId ? this.order.indexOf(openerId) + 1 : this.order.length;
    if (idx <= 0) idx = this.order.length;
    idx = Math.max(idx, this.pinnedCount());           // পিন করা ট্যাবের পরে
    this.order.splice(idx, 0, tab.id);
    this.createView(tab, popupOptions);
    if (!popupOptions) this.load(tab, tab.url);   // পপআপ হলে সাইট নিজেই লোড করবে
    if (activate || !this.activeId) this.activate(tab.id); else this.sendState();
    return tab;
  }

  activate(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const prev = this.active;
    if (prev && prev.id !== id) prev.lastActive = Date.now();   // ট্যাব ছেড়ে যাওয়ার সময় থেকে গোনা শুরু
    if (prev && prev.view && prev.id !== id) this.win.contentView.removeChildView(prev.view);
    this.activeId = id;
    tab.lastActive = Date.now();
    if (!tab.view) { this.createView(tab); this.load(tab, tab.url); }
    this.win.contentView.addChildView(tab.view);
    if (this.locked) tab.view.setVisible(false);
    if (this.overlay) { this.hideOverlay('status'); this.win.contentView.addChildView(this.overlay); }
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
    if (this.vault) return;            // সুরক্ষিত উইন্ডোর কন্ট্রোল প্যানেল সবসময় চালু থাকে
    const limit = Date.now() - minutes * 60000;
    for (const t of this.tabs.values()) {
      if (t.id === this.activeId || !t.view || t.lastActive > limit || t.dirty) continue;  // না-পাঠানো লেখা থাকলে ঘুমাবে না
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
    if (this.dead) return;
    const t = this.active;
    if (!t || !t.view) return;
    if (this.locked) { t.view.setVisible(false); return; }      // লক অবস্থায় পেজ দেখা যাবে না
    t.view.setVisible(true);
    const [w, h] = this.win.getContentSize();
    const top = this.fullscreen ? 0 : this.layout.top;
    const right = this.fullscreen ? 0 : this.layout.right;
    t.view.setBounds({ x: 0, y: top, width: Math.max(0, w - right), height: Math.max(0, h - top) });
  }

  async savePage() {
    const t = this.active; if (!t || !t.view) return;
    const wc = t.view.webContents;
    const url = wc.getURL();
    if (/^(blob|data):/.test(url) || /\.pdf($|\?)/i.test(url) || wc.getTitle().toLowerCase().endsWith('.pdf')) { wc.downloadURL(url); return; }
    const name = (wc.getTitle() || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 100) || 'page';
    const r = await dialog.showSaveDialog(this.win, {
      title: 'পেজ সেভ করুন',
      defaultPath: path.join(app.getPath('downloads'), name + '.html'),
      filters: [
        { name: 'ওয়েবপেজ, সম্পূর্ণ (.html + ফোল্ডার)', extensions: ['html'] },
        { name: 'ওয়েবপেজ, একক ফাইল (.mhtml)', extensions: ['mhtml'] },
        { name: 'শুধু HTML (.htm)', extensions: ['htm'] }
      ]
    });
    if (r.canceled || !r.filePath) return;
    const ext = path.extname(r.filePath).toLowerCase();
    const type = ext === '.mhtml' || ext === '.mht' ? 'MHTML' : ext === '.htm' ? 'HTMLOnly' : 'HTMLComplete';
    try { await wc.savePage(r.filePath, type); }
    catch (e) { dialog.showMessageBox(this.win, { type: 'error', message: 'পেজ সেভ করা যায়নি', detail: e.message }); }
  }

  zoom(dir) {
    const t = this.active; if (!t || !t.view) return;
    const wc = t.view.webContents;
    let z = wc.getZoomLevel();
    z = dir === 'in' ? Math.min(z + 0.5, 5) : dir === 'out' ? Math.max(z - 0.5, -4) : 0;
    wc.setZoomLevel(z); t.zoom = z;
    try {
      const host = new URL(wc.getURL()).host; const zl = store.get('zoomLevels');
      if (host) { if (z === 0) delete zl[host]; else zl[host] = z; store.save(); }
    } catch (_) {}
    this.sendState();
  }

  contextMenu(tab, p) {
    const wc = tab.view.webContents;
    const h = navHist(wc);
    const items = [];
    const sep = () => { if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' }); };
    const pageUrl = wc.getURL();
    const isWeb = /^https?:/.test(pageUrl);

    // বানান সংশোধন
    if (p.misspelledWord) {
      for (const sug of (p.dictionarySuggestions || []).slice(0, 5)) items.push({ label: sug, click: () => wc.replaceMisspelling(sug) });
      if (!(p.dictionarySuggestions || []).length) items.push({ label: 'কোনো পরামর্শ নেই', enabled: false });
      items.push({ label: 'অভিধানে যোগ করুন', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      sep();
    }
    if (p.linkURL) {
      items.push(
        { label: 'নতুন ট্যাবে লিংক খুলুন', click: () => this.newTab(p.linkURL, false, tab.id) },
        { label: this.vault ? 'নতুন সুরক্ষিত উইন্ডোতে লিংক খুলুন' : 'নতুন উইন্ডোতে লিংক খুলুন', click: () => new Win({ url: p.linkURL, vault: this.vault }) },
        { label: 'ইনকগনিটো উইন্ডোতে লিংক খুলুন', click: () => new Win({ incognito: true, url: p.linkURL }) },
        { label: 'লিংক সেভ করুন…', click: () => wc.downloadURL(p.linkURL) },
        { label: 'লিংক কপি করুন', click: () => clipboard.writeText(p.linkURL) }
      );
      sep();
    }
    if (p.hasImageContents || p.mediaType === 'image') {
      items.push(
        { label: 'নতুন ট্যাবে ছবি খুলুন', click: () => this.newTab(p.srcURL, false, tab.id) },
        { label: 'ছবি সেভ করুন…', click: () => wc.downloadURL(p.srcURL) },
        { label: 'ছবি কপি করুন', click: () => wc.copyImageAt(p.x, p.y) },
        { label: 'ছবির ঠিকানা কপি করুন', click: () => clipboard.writeText(p.srcURL) }
      );
      if (/^https?:/.test(p.srcURL)) items.push({ label: 'Google দিয়ে ছবিটি খুঁজুন', click: () => this.newTab('https://lens.google.com/uploadbyurl?url=' + encodeURIComponent(p.srcURL), true, tab.id) });
      sep();
    }
    if (p.mediaType === 'video' || p.mediaType === 'audio') {
      const zf = wc.getZoomFactor();
      const js = (body) => `(() => { const pick = () => { const at = document.elementsFromPoint(${p.x} / ${zf}, ${p.y} / ${zf}).find((e) => e.tagName === 'VIDEO' || e.tagName === 'AUDIO');
        if (at) return at; const all = [...document.querySelectorAll('video,audio')]; return all.find((v) => !v.paused) || all[0]; }; const v = pick(); if (!v) return; ${body} })()`;
      if (p.mediaType === 'video') items.push({ label: 'পিকচার-ইন-পিকচার (ভাসমান ভিডিও)', click: () => wc.executeJavaScript(js('if (document.pictureInPictureElement) document.exitPictureInPicture(); else v.requestPictureInPicture();'), true).catch(() => {}) });
      items.push(
        { label: p.mediaFlags && p.mediaFlags.isLooping ? '✓ বারবার চালান (লুপ)' : 'বারবার চালান (লুপ)', click: () => wc.executeJavaScript(js('v.loop = !v.loop;'), true).catch(() => {}) },
        { label: 'কন্ট্রোল দেখান/লুকান', click: () => wc.executeJavaScript(js('v.controls = !v.controls;'), true).catch(() => {}) }
      );
      if (/^https?:/.test(p.srcURL)) items.push({ label: (p.mediaType === 'video' ? 'ভিডিও' : 'অডিও') + ' সেভ করুন…', click: () => wc.downloadURL(p.srcURL) });
      sep();
    }
    if (p.selectionText) {
      const s = p.selectionText.trim().replace(/\s+/g, ' ');
      const short = s.length > 25 ? s.slice(0, 25) + '…' : s;
      items.push(
        { label: 'কপি', role: 'copy' },
        { label: `“${short}” সার্চ করুন`, click: () => this.newTab(toUrl(s), true, tab.id) },
        { label: 'বাছাই করা লেখা অনুবাদ করুন', submenu: [['bn', 'বাংলায়'], ['en', 'ইংরেজিতে'], ['ar', 'আরবিতে']].map(([l, n]) => ({ label: n, click: () => this.newTab(`https://translate.google.com/?sl=auto&tl=${l}&op=translate&text=${encodeURIComponent(s.slice(0, 4000))}`, true, tab.id) })) }
      );
      sep();
    }
    if (p.isEditable) {
      items.push({ label: 'আনডু', role: 'undo' }, { label: 'রিডু', role: 'redo' }, { type: 'separator' },
        { label: 'কাট', role: 'cut' }, { label: 'কপি', role: 'copy' }, { label: 'পেস্ট', role: 'paste' },
        { label: 'ফরম্যাট ছাড়া পেস্ট', role: 'pasteAndMatchStyle' }, { label: 'সব সিলেক্ট', role: 'selectAll' });
      sep();
    }
    if (!p.linkURL && !p.selectionText && !p.isEditable) {
      items.push(
        { label: 'পেছনে', enabled: h.canGoBack(), click: () => h.goBack() },
        { label: 'সামনে', enabled: h.canGoForward(), click: () => h.goForward() },
        { label: 'রিলোড', click: () => wc.reload() }
      );
      sep();
      items.push({ label: 'পেজ সেভ করুন…', accelerator: 'CmdOrCtrl+S', click: () => this.savePage() },
        { label: 'প্রিন্ট…', accelerator: 'CmdOrCtrl+P', click: () => wc.print() },
        { label: 'স্ক্রিনশট নিন', accelerator: 'CmdOrCtrl+Shift+S', click: () => this.screenshot() });
      if (isWeb) items.push({ label: 'পেজটি অনুবাদ করুন', submenu: [['bn', 'বাংলায়'], ['en', 'ইংরেজিতে'], ['ar', 'আরবিতে']].map(([l, n]) => ({ label: n, click: () => this.translatePage(l) })) });
      sep();
    }
    items.push(
      { label: 'পেজ সোর্স দেখুন', accelerator: 'CmdOrCtrl+U', click: () => this.newTab('view-source:' + pageUrl, true, tab.id) },
      { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) }
    );
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  translatePage(lang = 'bn') {
    const t = this.active; if (!t || !t.view) return;
    const u = t.view.webContents.getURL();
    if (/^https?:/.test(u)) this.newTab(`https://translate.google.com/translate?sl=auto&tl=${lang}&u=${encodeURIComponent(u)}`, true, t.id);
  }

  async screenshot() {
    const t = this.active; if (!t || !t.view) return;
    try {
      const img = await t.view.webContents.capturePage();
      clipboard.writeImage(img);
      const d = new Date(); const pad = (n) => String(n).padStart(2, '0');
      const file = path.join(app.getPath('downloads'), `Ittihad Screenshot ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}.png`);
      fs.writeFileSync(file, img.toPNG());
      this.toast('স্ক্রিনশট Downloads-এ সেভ ও কপি হয়েছে', { label: 'খুলুন', run: () => shell.openPath(file) }, '📷');
    } catch (e) { this.toast('স্ক্রিনশট নেওয়া যায়নি', null, '⚠'); }
  }

  // ---------- ভাসমান স্তর (পরামর্শ, লিংক-স্ট্যাটাস, নোটিফিকেশন) ----------
  createOverlay() {
    this.overlay = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
    this.overlay.setBackgroundColor('#00000000');
    this.overlay.setVisible(false);
    this.ovMode = null; this.ovReady = false;
    this.overlay.webContents.loadFile(path.join(__dirname, 'ui', 'overlay.html'));
    this.overlay.webContents.once('did-finish-load', () => { this.ovReady = true; });
    this.win.contentView.addChildView(this.overlay);
  }

  isDark() { return this.private || nativeTheme.shouldUseDarkColors; }

  get dead() { return !this.win || this.win.isDestroyed() || !this.ui || this.ui.isDestroyed(); }

  setLocked(on) {
    if (this.dead) return;
    this.locked = !!on;
    if (on) { this.hideOverlay(); }
    this.relayout();
    this.ui.send('vault-locked', this.locked);
    if (!on && this.active && this.active.view) this.active.view.webContents.focus();
  }

  showOverlay(mode, b, data) {
    if (this.dead || this.locked || !this.overlay || this.overlay.webContents.isDestroyed()) return;
    if (!this.overlay || !this.ovReady || this.fullscreen) return;
    this.ovMode = mode;
    this.win.contentView.addChildView(this.overlay);       // সবার ওপরে
    this.overlay.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.max(1, Math.round(b.width)), height: Math.max(1, Math.round(b.height)) });
    this.overlay.setVisible(true);
    this.overlay.webContents.send('ov', { mode, dark: this.isDark(), ...data });
  }

  hideOverlay(mode) {
    if (this.dead || !this.overlay || this.overlay.webContents.isDestroyed()) return;
    if (!this.overlay) return;
    if (mode && this.ovMode !== mode) return;
    if (this.ovMode === 'suggest') { this.omni = null; if (!this.ui.isDestroyed()) this.ui.send('omni-closed'); }
    this.ovMode = null;
    this.overlay.setVisible(false);
  }

  status(url) {
    if (this.dead) return;
    if (this.ovMode === 'suggest' || this.ovMode === 'toast') return;
    if (!url) { this.hideOverlay('status'); return; }
    let text = url; try { text = decodeURI(url); } catch (_) {}
    const [w, h] = this.win.getContentSize();
    const avail = w - this.layout.right;
    const width = Math.min(text.length * 7 + 26, Math.floor(avail * 0.6));
    const y = h - 24;
    let x = 0;
    const c = screen.getCursorScreenPoint(); const cb = this.win.getContentBounds();
    if (c.x - cb.x < width + 30 && c.y - cb.y > y - 40) x = avail - width;
    this.showOverlay('status', { x, y, width, height: 24 }, { text });
  }

  toast(text, action, icon) {
    if (this.dead) return;
    if (this.ovMode === 'suggest') return;
    const [w] = this.win.getContentSize();
    const width = Math.min(400, w - 40);
    this.toastAction = action && action.run;
    this.showOverlay('toast', { x: w - this.layout.right - width - 16, y: this.layout.top + 12, width, height: 46 }, { text, icon, action: action && action.label });
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.hideOverlay('toast'), 4500);
  }

  // ---------- ঠিকানা বার ----------
  async omniInput(text, rect) {
    if (!text || !text.trim()) { this.hideOverlay('suggest'); return; }
    const seq = (this.omniSeq = (this.omniSeq || 0) + 1);
    this.omni = { text, rect, index: -1, items: localSuggestions(text, this) };
    this.renderOmni();
    const remote = await remoteSuggestions(text, this.ses);
    if (seq !== this.omniSeq || !this.omni || !remote.length) return;
    const have = new Set(this.omni.items.filter((i) => i.type === 'search').map((i) => i.title.toLowerCase()));
    const extra = remote.filter((r) => !have.has(r.toLowerCase())).slice(0, 4).map((r) => ({ type: 'search', title: r, url: toUrl(r) }));
    // সার্চ পরামর্শ প্রথম আইটেমের ঠিক পরে
    this.omni.items.splice(1, 0, ...extra);
    this.omni.items = this.omni.items.slice(0, 9);
    this.renderOmni();
  }

  renderOmni() {
    const o = this.omni; if (!o) return;
    const r = o.rect;
    this.showOverlay('suggest', { x: r.x, y: r.y + r.height - 2, width: r.width, height: o.items.length * 36 + 14 }, { items: o.items, index: o.index, query: o.text.trim() });
  }

  omniMove(d) {
    const o = this.omni; if (!o || !o.items.length) return;
    o.index = o.index + d;
    if (o.index < -1) o.index = o.items.length - 1;
    if (o.index >= o.items.length) o.index = -1;
    const it = o.items[o.index];
    this.ui.send('omni-fill', it ? (it.type === 'search' ? it.title : it.url) : o.text);
    this.renderOmni();
  }

  openSuggestion(it, newTab) {
    if (it.type === 'tab') {
      const w = windows.get(it.winId);
      if (w && w.tabs.has(it.tabId)) { w.activate(it.tabId); w.win.focus(); return; }
    }
    this.go(it.url, newTab);
  }

  go(target, newTab) {
    const t = this.active;
    if (newTab || !t) this.newTab(target); else { this.load(t, target); t.view.webContents.focus(); }
  }

  omniCommit(text, mods = {}) {
    const o = this.omni;
    const it = o && o.index >= 0 ? o.items[o.index] : null;
    this.hideOverlay('suggest');
    if (it) { this.openSuggestion(it, mods.alt); return; }
    let q = String(text || '').trim();
    if (!q) return;
    if (mods.ctrl && /^[\w-]+$/.test(q)) q = 'www.' + q + '.com';   // Ctrl+Enter: example → www.example.com
    this.go(toUrl(q), mods.alt);
  }

  // ---------- ট্যাব ----------
  pinnedCount() { return this.order.filter((id) => this.tabs.get(id) && this.tabs.get(id).pinned).length; }

  togglePin(id) {
    const t = this.tabs.get(id); if (!t) return;
    t.pinned = !t.pinned;
    this.order.splice(this.order.indexOf(id), 1);
    const pc = this.pinnedCount();
    this.order.splice(t.pinned ? pc - 1 : pc, 0, id);
    this.sendState();
  }

  duplicate(id) {
    const t = this.tabs.get(id); if (!t) return;
    const u = t.view ? t.view.webContents.getURL() : t.url;
    this.newTab(realUrl(u), true, id);
  }

  restoreTabs(r) {
    r.tabs.forEach((x, i) => {
      const tab = { id: tabSeq++, url: x.url, title: x.title || x.url, favicon: '', loading: false, blocked: 0, lastActive: Date.now(), view: null, sleeping: true, pinned: !!x.pinned, keepAlive: !!x.keepAlive };
      this.tabs.set(tab.id, tab); this.order.push(tab.id);
      if (i === r.active) this.activeId = null, this._restoreActive = tab.id;
    });
    this.activate(this._restoreActive || this.order[0]);
    if (this.vault) {          // কন্ট্রোল প্যানেলগুলো ব্যাকগ্রাউন্ডে একে একে লোড — সব সচল থাকে
      let delay = 800;
      for (const id of this.order) {
        const t = this.tabs.get(id);
        if (t.view) continue;
        setTimeout(() => { if (!this.dead && this.tabs.has(id) && !t.view) { this.createView(t); this.load(t, t.url); t.sleeping = false; this.sendState(); } }, delay);
        delay += 700;
      }
    }
  }

  tabMenu(id) {
    const t = this.tabs.get(id); if (!t) return;
    const i = this.order.indexOf(id);
    const muted = t.view ? t.view.webContents.isAudioMuted() : false;
    const bm = bmList(this).some((b) => b.url === t.url);
    const closeMany = (ids) => ids.forEach((x) => { if (!this.tabs.get(x).pinned) this.closeTab(x); });
    Menu.buildFromTemplate([
      { label: 'ডানে নতুন ট্যাব', click: () => this.newTab(NEWTAB, true, id) },
      { type: 'separator' },
      { label: 'রিলোড', click: () => { if (t.view) t.view.webContents.reload(); else this.activate(id); } },
      { label: 'ডুপ্লিকেট করুন', click: () => this.duplicate(id) },
      { label: t.pinned ? 'আনপিন করুন' : 'পিন করুন', click: () => this.togglePin(id) },
      { label: 'সেশন সচল রাখুন (অটো-লগআউট ঠেকায়)', type: 'checkbox', checked: !!t.keepAlive, enabled: /^https?:/.test(t.url || ''), click: () => { t.keepAlive = !t.keepAlive; this.sendState(); if (t.keepAlive) this.toast('এই ট্যাবের সেশন প্রতি ৪ মিনিটে সচল রাখা হবে', null, '⏱'); } },
      { label: muted ? 'সাইটের শব্দ চালু করুন' : 'সাইট মিউট করুন', enabled: !!t.view, click: () => { t.view.webContents.setAudioMuted(!muted); this.sendState(); } },
      { label: bm ? 'বুকমার্ক থেকে সরান' : 'বুকমার্ক করুন', enabled: /^https?:/.test(t.url || ''), click: () => toggleBookmarkFor(t.url, t.title, this) },
      { label: 'নতুন উইন্ডোতে সরান', enabled: this.order.length > 1 && !this.incognito, click: () => { const u = realUrl(t.view ? t.view.webContents.getURL() : t.url); this.closeTab(id); new Win({ url: u, vault: this.vault }); } },
      { type: 'separator' },
      { label: 'ট্যাব বন্ধ করুন', accelerator: 'CmdOrCtrl+W', click: () => this.closeTab(id) },
      { label: 'অন্য সব ট্যাব বন্ধ করুন', enabled: this.order.length > 1, click: () => closeMany(this.order.filter((x) => x !== id)) },
      { label: 'ডানের সব ট্যাব বন্ধ করুন', enabled: i < this.order.length - 1, click: () => closeMany(this.order.slice(i + 1)) },
      { type: 'separator' },
      { label: 'বন্ধ করা ট্যাব আবার খুলুন', accelerator: 'CmdOrCtrl+Shift+T', enabled: this.closed.length > 0, click: () => { const c = this.closed.pop(); if (c) this.newTab(c.url); } }
    ]).popup({ window: this.win });
  }

  historyMenu(dir) {
    const t = this.active; if (!t || !t.view) return;
    const nh = t.view.webContents.navigationHistory;
    if (!nh || !nh.getAllEntries) return;
    const all = nh.getAllEntries(); const cur = nh.getActiveIndex();
    const idxs = [];
    if (dir === 'back') for (let i = cur - 1; i >= 0 && idxs.length < 15; i--) idxs.push(i);
    else for (let i = cur + 1; i < all.length && idxs.length < 15; i++) idxs.push(i);
    if (!idxs.length) return;
    const items = idxs.map((i) => ({ label: (all[i].title || prettyUrl(all[i].url)).slice(0, 70), click: () => nh.goToIndex(i) }));
    items.push({ type: 'separator' }, { label: 'পুরো হিস্টোরি দেখুন', click: () => this.ui.send('panel', 'history') });
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  tabSearch() {
    const items = [];
    for (const ww of windows.values()) {
      if (ww.mode !== this.mode) continue;
      for (const id of ww.order) {
        const t = ww.tabs.get(id);
        items.push({ label: (id === ww.activeId && ww === this ? '● ' : '') + (t.title || t.url || 'নতুন ট্যাব').slice(0, 70), click: () => { ww.activate(id); ww.win.focus(); } });
      }
    }
    if (this.closed.length) {
      items.push({ type: 'separator' }, { label: 'সম্প্রতি বন্ধ করা', enabled: false });
      for (const c of this.closed.slice(-5).reverse()) items.push({ label: (c.title || c.url).slice(0, 70), click: () => this.newTab(c.url) });
    }
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  bookmarkMenu(url) {
    const b = bmList(this).find((x) => x.url === url); if (!b) return;
    Menu.buildFromTemplate([
      { label: 'খুলুন', click: () => this.go(url) },
      { label: 'নতুন ট্যাবে খুলুন', click: () => this.newTab(url) },
      { label: 'নতুন উইন্ডোতে খুলুন', click: () => new Win({ url, vault: this.vault }) },
      { label: 'ইনকগনিটো উইন্ডোতে খুলুন', click: () => new Win({ incognito: true, url }) },
      { type: 'separator' },
      { label: 'এডিট করুন…', click: () => this.ui.send('bookmark-edit', url) },
      { label: 'মুছে ফেলুন', click: () => toggleBookmarkFor(url, '', this) },
      { type: 'separator' },
      { label: 'বুকমার্ক বার লুকান', click: () => { store.get('settings').showBookmarksBar = false; store.save(); broadcast(); } }
    ]).popup({ window: this.win });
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
      vault: this.vault,
      locked: !!this.locked,
      updateReady: updateState.status === 'ready' ? updateState.version : '',
      activeId: this.activeId,
      tabs: this.order.map((id) => {
        const x = this.tabs.get(id);
        return { id: x.id, title: x.title, url: x.url, favicon: x.favicon, loading: x.loading, sleeping: !!x.sleeping, audible: !!x.audible, muted: x.view ? x.view.webContents.isAudioMuted() : false, pinned: !!x.pinned, keepAlive: !!x.keepAlive };
      }),
      url: url && url.startsWith(NEWTAB) ? '' : url,
      secure: /^https:|^ittihad:/.test(url || ''),
      canBack: h ? h.canGoBack() : false,
      canForward: h ? h.canGoForward() : false,
      loading: t ? t.loading : false,
      zoom: t && t.zoom ? Math.round(Math.pow(1.2, t.zoom) * 100) : 100,
      bookmarked: !!bmList(this).find((b) => b.url === url),
      blockedHere: t ? t.blocked || 0 : 0,
      blockedTotal: store.get('stats').blockedTotal || 0,
      adblock: s.adblock,
      adblockReady: !!blocker,
      vpn: { connected: store.get('vpn').connected, server: (activeServer() || {}).name || '' },
      bookmarks: bmList(this),
      showBookmarksBar: s.showBookmarksBar,
      theme: s.theme,
      dark: this.private || nativeTheme.shouldUseDarkColors,
      dangerous: t ? /^ittihad:\/\/danger\//.test(t.url || '') : false
    };
  }

  sendState() {
    if (this.dead) return;
    if (this.ui.isDestroyed()) return;
    this.ui.send('state', this.state());
    if (!this.private) scheduleSessionSave();
    if (this.vault) scheduleVaultSessionSave();
  }

  mainMenu() {
    const items = [
      { label: 'নতুন ট্যাব', accelerator: 'CmdOrCtrl+T', click: () => this.newTab() },
      { label: 'নতুন উইন্ডো', accelerator: 'CmdOrCtrl+N', click: () => new Win() },
      { label: 'নতুন ইনকগনিটো উইন্ডো', accelerator: 'CmdOrCtrl+Shift+N', click: () => new Win({ incognito: true }) },
      { label: '🔒 নতুন সুরক্ষিত উইন্ডো', accelerator: 'CmdOrCtrl+Shift+L', click: () => openVaultWindow(this.win) },
      ...(this.vault ? [{ label: '🔒 এখনই লক করুন (ট্যাব চালু থাকবে)', click: () => softLockVault() }, { label: 'সুরক্ষিত উইন্ডো সম্পূর্ণ বন্ধ করুন', click: () => lockVault() }] : []),
      { type: 'separator' },
      { label: 'হিস্টোরি', accelerator: 'CmdOrCtrl+H', click: () => this.ui.send('panel', 'history') },
      { label: 'পাসওয়ার্ড', click: () => this.ui.send('panel', 'passwords') },
      { label: 'টাস্ক ম্যানেজার', accelerator: 'Shift+Esc', click: () => this.ui.send('panel', 'tasks') },
      { label: 'সিঙ্ক', click: () => this.ui.send('panel', 'settings') },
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
      ...(updateState.status === 'ready' ? [{ label: `⬆ আপডেট করুন (ভার্সন ${updateState.version}) — রিস্টার্ট`, click: () => installUpdateNow() }] : []),
      { label: 'সেটিংস', click: () => this.ui.send('panel', 'settings') },
      { label: 'পেজ সেভ করুন…', accelerator: 'CmdOrCtrl+S', click: () => this.savePage() },
      { label: 'স্ক্রিনশট নিন', accelerator: 'CmdOrCtrl+Shift+S', click: () => this.screenshot() },
      { label: 'পেজটি বাংলায় অনুবাদ করুন', click: () => this.translatePage('bn') },
      { label: 'ব্রাউজিং ডেটা মুছুন…', click: () => this.ui.send('panel', 'settings') },
      { label: 'Ittihad Browser সম্পর্কে', click: () => dialog.showMessageBox(this.win, { title: 'Ittihad Browser', message: `Ittihad Browser ${app.getVersion()}`, detail: `Chromium ${process.versions.chrome}\nইত্তিহাদুল উম্মাহ` }) },
      { type: 'separator' },
      { label: 'বন্ধ করুন', click: () => app.quit() }
    ];
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }
}

// ---------- UI থেকে আসা কমান্ড ----------
function winOf(e) {
  const bw = BrowserWindow.fromWebContents(e.sender);
  return (bw && windows.get(bw.id)) || [...windows.values()].find((w) => w.overlay && w.overlay.webContents === e.sender);
}

function toggleBookmarkFor(url, title, w) {
  if (!/^https?:/.test(url || '')) return false;
  const b = bmList(w); const i = b.findIndex((x) => x.url === url);
  const vault = w && w.vault;
  const tb = store.get('tombstones').bookmarks;
  let added = false;
  if (i >= 0) { b.splice(i, 1); if (!vault) tb[url] = Date.now(); }
  else { b.push({ title: title || url, url, added: Date.now() }); if (!vault) delete tb[url]; added = true; }
  bmSaved(w); broadcast();
  return added;
}

// সুরক্ষিত উইন্ডোর বুকমার্ক/হিস্টোরি আলাদা ও এনক্রিপ্টেড
function bmList(w) { return w && w.vault ? (guard.vault ? guard.vault.bookmarks : []) : store.get('bookmarks'); }
function historyList(w) { return w && w.vault ? (guard.vault ? guard.vault.history : []) : store.get('history'); }
function bmSaved(w) { if (w && w.vault) saveVaultSoon(); else { store.save(); scheduleSync(); } }

const LOCKED_OK = new Set(['layout', 'win-min', 'win-max', 'win-close']);
ipcMain.on('cmd', (e, action, arg) => {
  const w = winOf(e); if (!w) return;
  if (w.locked && !LOCKED_OK.has(action)) return;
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
    case 'omni-input': w.omniInput(arg.text, arg.rect); break;
    case 'omni-move': w.omniMove(arg); break;
    case 'omni-hover': if (w.omni) { w.omni.index = arg; w.renderOmni(); } break;
    case 'omni-pick': { const it = w.omni && w.omni.items[arg]; w.hideOverlay('suggest'); if (it) w.openSuggestion(it); break; }
    case 'omni-commit': w.omniCommit(arg.text, arg); break;
    case 'omni-close': w.hideOverlay('suggest'); break;
    case 'toast-click': { const run = w.toastAction; w.hideOverlay('toast'); if (run) run(); break; }
    case 'tab-menu': w.tabMenu(arg); break;
    case 'history-menu': w.historyMenu(arg); break;
    case 'bookmark-menu': w.bookmarkMenu(arg); break;
    case 'pin': w.togglePin(arg); break;
    case 'screenshot': w.screenshot(); break;
    case 'vault-lock': softLockVault(); break;
    case 'tab-search': w.tabSearch(); break;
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
      const added = toggleBookmarkFor(t.url, t.title, w);
      const u = t.url;
      w.toast(added ? 'বুকমার্ক যোগ হয়েছে' : 'বুকমার্ক সরানো হয়েছে', added ? { label: 'নাম বদলান', run: () => w.ui.send('bookmark-edit', u) } : null, added ? '★' : '☆');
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
  const gw = winOf(e);
  if (gw && gw.locked) return null;
  switch (what) {
    case 'settings': return store.get('settings');
    case 'vpn': return store.get('vpn');
    case 'history': return historyList(gw).slice(0, 1000);
    case 'bookmarks': return bmList(gw);
    case 'downloads': return publicDownloads(winOf(e));
    case 'stats': return store.get('stats');
    case 'versions': return { app: app.getVersion(), chrome: process.versions.chrome };
  }
  return null;
});

ipcMain.handle('do', async (e, action, arg) => {
  const w = winOf(e);
  if (w && w.locked) {
    if (action === 'vault-unlock') return unlockVaultWindows(String(arg || ''));
    if (action === 'vault-close') { lockVault(); return true; }
    return null;
  }
  switch (action) {
    case 'set-setting': {
      const s = store.get('settings');
      s[arg.key] = arg.value; store.get('sync').settingsTime = Date.now(); store.save(); scheduleSync();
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
    case 'delete-bookmark': {
      if (w && w.vault) { if (guard.vault) guard.vault.bookmarks = guard.vault.bookmarks.filter((b) => b.url !== arg); saveVaultSoon(); broadcast(); return true; }
      store.get('tombstones').bookmarks[arg] = Date.now(); store.set('bookmarks', store.get('bookmarks').filter((b) => b.url !== arg)); scheduleSync(); broadcast(); return true;
    }
    case 'delete-history-item': {
      if (w && w.vault) { if (guard.vault) guard.vault.history = guard.vault.history.filter((h) => h.time !== arg); saveVaultSoon(); return true; }
      store.set('history', store.get('history').filter((h) => h.time !== arg)); return true;
    }
    case 'clear-data': {
      if (w && w.vault) {
        if (guard.vault) guard.vault.history = []; saveVaultSoon();
        if (arg && arg.cookies) await w.ses.clearStorageData();
        await w.ses.clearCache(); return true;
      }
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
    // ----- টাস্ক ম্যানেজার -----
    case 'task-list': {
      const metrics = new Map(app.getAppMetrics().map((m) => [m.pid, m]));
      const rows = [];
      let total = 0;
      for (const m of metrics.values()) total += (m.memory && m.memory.workingSetSize) || 0;
      for (const id of w.order) {
        const t = w.tabs.get(id);
        if (!t.view) { rows.push({ id, title: t.title || t.url, sleeping: true, mem: 0, cpu: 0 }); continue; }
        const m = metrics.get(t.view.webContents.getOSProcessId());
        rows.push({ id, title: t.title || t.url, mem: m ? Math.round(m.memory.workingSetSize / 1024) : 0, cpu: m ? Math.round(m.cpu.percentCPUUsage * 10) / 10 : 0 });
      }
      return { rows, total: Math.round(total / 1024) };
    }
    case 'task-end': { const t = w.tabs.get(arg); if (t && t.view) { try { t.view.webContents.forcefullyCrashRenderer(); } catch (_) { w.closeTab(arg); } } return true; }
    case 'task-sleep': { const t = w.tabs.get(arg); if (t && t.view && arg !== w.activeId) { t.url = t.view.webContents.getURL() || t.url; w.destroyView(t); t.sleeping = true; w.sendState(); } return true; }

    // ----- সাইটের তথ্য -----
    case 'site-info': {
      const t = w.active; if (!t || !t.view) return null;
      const url = realUrl(t.view.webContents.getURL());
      let origin = ''; let host = '';
      try { const u = new URL(url); origin = u.origin; host = u.host; } catch (_) {}
      if (!/^https?:/.test(url)) return { url, internal: true };
      const cookies = await w.ses.cookies.get({ url }).catch(() => []);
      const mem = permMemory.get(w.ses) || new Map();
      const perms = [...mem.entries()].filter(([k]) => k.startsWith(origin + '|')).map(([k, v]) => ({ perm: k.split('|')[1], allowed: v }));
      const pw = store.get('passwords').filter((p) => p.origin === origin).length;
      return { url, origin, host, secure: url.startsWith('https:'), cookies: cookies.length, perms, blocked: t.blocked || 0, zoom: t.zoom ? Math.round(Math.pow(1.2, t.zoom) * 100) : 100, passwords: pw, threat: isThreat(url) };
    }
    case 'site-perm-reset': { const mem = permMemory.get(w.ses); if (mem) for (const k of [...mem.keys()]) if (k.startsWith(arg + '|')) mem.delete(k); return true; }
    case 'site-clear': {
      await w.ses.clearStorageData({ origin: arg });
      const host = new URL(arg).hostname;
      const cookies = await w.ses.cookies.get({}).catch(() => []);
      for (const c of cookies) {
        const d = (c.domain || '').replace(/^\./, '');
        if (host === d || host.endsWith('.' + d)) await w.ses.cookies.remove((c.secure ? 'https://' : 'http://') + d + (c.path || '/'), c.name).catch(() => {});
      }
      if (w.active && w.active.view) w.active.view.webContents.reload();
      return true;
    }
    case 'bookmark-update': {
      const b = bmList(w).find((x) => x.url === arg.oldUrl); if (!b) return false;
      const nu = /^https?:/.test(arg.url) ? arg.url : toUrl(arg.url);
      if (nu !== b.url) { if (!w.vault) store.get('tombstones').bookmarks[b.url] = Date.now(); b.url = nu; }
      b.title = String(arg.title || '').trim() || nu; b.added = Date.now();
      bmSaved(w); broadcast(); return true;
    }
    case 'bookmark-move': {
      const b = bmList(w); const i = b.findIndex((x) => x.url === arg.url);
      if (i < 0) return false; const [x] = b.splice(i, 1); b.splice(Math.max(0, Math.min(arg.to, b.length)), 0, x);
      bmSaved(w); broadcast(); return true;
    }

    // ----- পাসওয়ার্ড ম্যানেজার -----
    case 'passwords-list': {
      const inV = w && w.vault;
      const src = inV ? (guard.vault ? guard.vault.passwords : []) : store.get('passwords');
      if (!guard.canView()) return { locked: true, hasMaster: guard.isSet(), count: src.length, vault: !!inV };
      return { locked: false, vault: !!inV, secondsLeft: Math.round((guard.viewUntil - Date.now()) / 1000),
        items: src.map((p) => ({ id: p.id, origin: p.origin, username: p.username, updated: p.updated })).sort((a, b) => a.origin.localeCompare(b.origin)) };
    }
    case 'passwords-unlock': {
      const ok = await ensureMaster(w.win, { vault: w.vault, title: 'পাসওয়ার্ড দেখতে যাচাই করুন', message: 'নিরাপত্তার জন্য সেভ করা পাসওয়ার্ড দেখা, কপি বা এক্সপোর্টের আগে মাস্টার পাসওয়ার্ড দিন। ৩ মিনিট পর আবার লক হয়ে যাবে।' });
      if (ok) {
        guard.grantView();
        if (!vaultWindows().length) { try { guard.saveVault(); } catch (_) {} guard.key = null; guard.vault = null; }   // শুধু দেখার জন্য — ভল্টের চাবি রাখা হয় না
      }
      return ok;
    }
    case 'passwords-lock': guard.lockView(); return true;
    case 'master-change': {
      if (!guard.isSet()) return ensureMaster(w.win, {});
      const ok = await askMaster(w.win, { mode: 'change', title: 'মাস্টার পাসওয়ার্ড বদলান', message: 'বর্তমান পাসওয়ার্ড ও নতুন পাসওয়ার্ড দিন।' });
      if (ok && !vaultWindows().length) { guard.key = null; guard.vault = null; }
      return ok;
    }
    case 'master-status': return { set: guard.isSet(), vaultOpen: vaultWindows().length > 0 };
    case 'vault-open': openVaultWindow(w.win); return true;
    case 'password-reveal': {
      if (!guard.canView()) return { error: 'locked' };
      const p = findPw(w, arg); return p ? pwText(w, p) : '';
    }
    case 'password-copy': {
      if (!guard.canView()) return false;
      const p = findPw(w, arg); if (!p) return false;
      const txt = pwText(w, p); clipboard.writeText(txt);
      setTimeout(() => { if (clipboard.readText() === txt) clipboard.clear(); }, 30000);
      return true;
    }
    case 'password-delete': {
      if (!guard.canView()) return false;
      if (w.vault) { if (guard.vault) guard.vault.passwords = guard.vault.passwords.filter((x) => x.id !== arg); saveVaultSoon(); return true; }
      const list = store.get('passwords'); const p = list.find((x) => x.id === arg);
      if (p) { store.get('tombstones').passwords[p.origin + '|' + p.username] = Date.now(); store.data.passwords = list.filter((x) => x.id !== arg); store.save(); scheduleSync(); }
      return true;
    }
    case 'never-save-list': return store.get('neverSave');
    case 'never-save-remove': store.data.neverSave = store.get('neverSave').filter((o) => o !== arg); store.save(); return true;
    case 'passwords-import-csv': {
      const r = await dialog.showOpenDialog(w.win, { title: 'Chrome থেকে এক্সপোর্ট করা পাসওয়ার্ড ফাইল (.csv)', filters: [{ name: 'CSV', extensions: ['csv'] }], properties: ['openFile'] });
      if (r.canceled || !r.filePaths[0]) return null;
      const rows = parseCsv(fs.readFileSync(r.filePaths[0], 'utf8').replace(/^\uFEFF/, ''));
      const head = (rows.shift() || []).map((h) => h.trim().toLowerCase());
      const iu = head.indexOf('url'), iu2 = head.indexOf('username'), ip = head.indexOf('password');
      if (iu < 0 || ip < 0) return { error: 'ফাইলটি Chrome-এর পাসওয়ার্ড CSV নয়' };
      let n = 0;
      for (const row of rows) {
        const origin = originOf(row[iu]); const pass = row[ip];
        if (!origin || !pass) continue;
        savePassword(origin, iu2 >= 0 ? row[iu2] : '', pass); n++;
      }
      return { count: n, file: r.filePaths[0] };
    }
    case 'passwords-export-csv': {
      if (!guard.canView()) return { error: 'আগে মাস্টার পাসওয়ার্ড দিয়ে আনলক করুন' };
      const c = await dialog.showMessageBox(w.win, { type: 'warning', buttons: ['এক্সপোর্ট করুন', 'বাতিল'], defaultId: 1, cancelId: 1, message: 'পাসওয়ার্ড এক্সপোর্ট', detail: 'এক্সপোর্ট করা ফাইলে সব পাসওয়ার্ড খোলা অবস্থায় (এনক্রিপশন ছাড়া) থাকবে। যে কেউ ফাইলটি পেলে আপনার পাসওয়ার্ড দেখতে পারবে। কাজ শেষে ফাইলটি মুছে ফেলুন।' });
      if (c.response !== 0) return null;
      const r = await dialog.showSaveDialog(w.win, { defaultPath: path.join(app.getPath('documents'), 'ittihad-passwords.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
      if (r.canceled || !r.filePath) return null;
      const lines = ['name,url,username,password,note'].concat(store.get('passwords').map((p) => [new URL(p.origin).host, p.origin + '/', p.username, vault.dec(p.pass), ''].map(csvCell).join(',')));
      fs.writeFileSync(r.filePath, lines.join('\n')); return { path: r.filePath };
    }
    case 'form-history-clear': store.data.formHistory = {}; store.save(); return true;
    case 'form-history-count': return Object.values(store.get('formHistory')).reduce((a, x) => a + x.length, 0);

    // ----- সিঙ্ক -----
    case 'sync-status': { const c = store.get('sync'); return { enabled: c.enabled, folder: c.folder, hasPass: !!c.passEnc, lastSync: c.lastSync, lastError: c.lastError, devices: c.devices, encrypted: safeStorage.isEncryptionAvailable() }; }
    case 'sync-choose-folder': {
      const home = app.getPath('home');
      const guess = ['Google Drive', 'My Drive', 'GoogleDrive', 'OneDrive', 'Dropbox'].map((n) => path.join(home, n)).find((p) => fs.existsSync(p));
      const r = await dialog.showOpenDialog(w.win, { title: 'Google Drive (বা OneDrive) ফোল্ডার নির্বাচন করুন', defaultPath: guess || home, properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return null;
      store.get('sync').folder = r.filePaths[0]; store.save(); return r.filePaths[0];
    }
    case 'sync-set-pass': {
      if (typeof arg !== 'string' || arg.length < 8) return { error: 'কমপক্ষে ৮ অক্ষরের পাসওয়ার্ড দিন' };
      store.get('sync').passEnc = vault.enc(arg); store.save(); return { ok: true };
    }
    case 'sync-enable': {
      const c = store.get('sync'); c.enabled = !!arg; store.save();
      if (!c.enabled) return { ok: true };
      const fresh = backup.isFresh();
      const r = await sync.run(); broadcast();
      // নতুন কম্পিউটার: অন্য কম্পিউটারের ব্যাকআপ থাকলে সব ফেরত আনার প্রস্তাব
      if (fresh) { const other = backup.list().find((x) => !x.mine); if (other) r.offerRestore = other; }
      backup.run().catch(() => {});
      return r;
    }
    case 'backup-status': { const b = backup.cfg(); return { enabled: b.enabled, last: b.last, lastError: b.lastError, ready: backup.ready(), busy: backup.busy }; }
    case 'backup-enable': backup.cfg().enabled = !!arg; store.save(); if (arg) backup.run().catch(() => {}); return true;
    case 'backup-now': return backup.run(true);
    case 'backup-list': return backup.list();
    case 'backup-restore': return restoreBackup(w, arg);
    case 'sync-now': { const r = await sync.run(); broadcast(); return r; }

    case 'update-threats': { const n = await loadThreats(true); return n; }
    case 'threat-count': return threatHosts.size;
    case 'relaunch': store.flush(); app.relaunch(); app.exit(0); return true;
    case 'update-status': return { ...updateState, current: app.getVersion(), packaged: app.isPackaged, auto: !!updater, dataPath: app.getPath('userData') };
    case 'update-check': if (updater) { updater.checkForUpdates().catch(() => {}); return true; } return false;
    case 'update-install': installUpdateNow(); return true;
    case 'update-from-file': return updateFromFile(w);
    case 'open-data-folder': shell.openPath(app.getPath('userData')); return true;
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
  // Google Chrome-এর (Windows) কিবোর্ড শর্টকাট
  const W = () => windows.get(BrowserWindow.getFocusedWindow()?.id);
  const A = (fn) => () => { const w = W(); if (w && !w.locked) fn(w); };
  const AW = (fn) => () => { const w = W(); const wc = w && !w.locked && w.active && w.active.view && w.active.view.webContents; if (wc) fn(wc, w); };
  const tabRel = (w, d) => { const i = w.order.indexOf(w.activeId); w.activate(w.order[(i + d + w.order.length) % w.order.length]); };
  const moveTab = (w, d) => { const i = w.order.indexOf(w.activeId); const j = i + d; if (j < 0 || j >= w.order.length) return; const [x] = w.order.splice(i, 1); w.order.splice(j, 0, x); w.sendState(); };
  const back = AW((wc) => { if (navHist(wc).canGoBack()) navHist(wc).goBack(); });
  const fwd = AW((wc) => { if (navHist(wc).canGoForward()) navHist(wc).goForward(); });
  const reload = AW((wc) => wc.reload());
  const hard = AW((wc) => wc.reloadIgnoringCache());
  const closeTab = A((w) => w.closeTab(w.activeId));
  const addr = A((w) => w.ui.send('focus-address'));
  const menu = A((w) => w.mainMenu());
  const findStep = (dir) => A((w) => w.ui.send('find-step', dir));
  const devtools = AW((wc) => wc.toggleDevTools());
  const item = (label, accelerator, click) => ({ label, accelerator, click });

  const tpl = [{
    label: 'Ittihad',
    submenu: [
      // ট্যাব ও উইন্ডো
      item('New Tab', 'CmdOrCtrl+T', A((w) => w.newTab())),
      item('New Window', 'CmdOrCtrl+N', () => new Win()),
      item('Incognito', 'CmdOrCtrl+Shift+N', () => new Win({ incognito: true })),
      item('Secure Window', 'CmdOrCtrl+Shift+L', () => openVaultWindow(BrowserWindow.getFocusedWindow())),
      item('Close Tab', 'CmdOrCtrl+W', closeTab),
      item('Close Tab 2', 'CmdOrCtrl+F4', closeTab),
      item('Close Window', 'CmdOrCtrl+Shift+W', A((w) => w.win.close())),
      item('Reopen Tab', 'CmdOrCtrl+Shift+T', A((w) => { const c = w.closed.pop(); if (c) w.newTab(c.url); })),
      item('Next Tab', 'Ctrl+Tab', A((w) => tabRel(w, 1))),
      item('Next Tab 2', 'CmdOrCtrl+PageDown', A((w) => tabRel(w, 1))),
      item('Prev Tab', 'Ctrl+Shift+Tab', A((w) => tabRel(w, -1))),
      item('Prev Tab 2', 'CmdOrCtrl+PageUp', A((w) => tabRel(w, -1))),
      item('Move Tab Right', 'CmdOrCtrl+Shift+PageDown', A((w) => moveTab(w, 1))),
      item('Move Tab Left', 'CmdOrCtrl+Shift+PageUp', A((w) => moveTab(w, -1))),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => item('Tab ' + n, 'CmdOrCtrl+' + n, A((w) => w.order[n - 1] && w.activate(w.order[n - 1])))),
      item('Last Tab', 'CmdOrCtrl+9', A((w) => w.activate(w.order[w.order.length - 1]))),
      item('Tab Search', 'CmdOrCtrl+Shift+A', A((w) => w.tabSearch())),
      item('Quit', 'CmdOrCtrl+Shift+Q', () => app.quit()),
      // নেভিগেশন
      item('Back', 'Alt+Left', back),
      item('Forward', 'Alt+Right', fwd),
      item('Home', 'Alt+Home', A((w) => { const t = w.active; if (t) w.load(t, store.get('settings').homePage || NEWTAB); })),
      item('Reload', 'CmdOrCtrl+R', reload),
      item('Reload 2', 'F5', reload),
      item('Hard Reload', 'CmdOrCtrl+Shift+R', hard),
      item('Hard Reload 2', 'Shift+F5', hard),
      item('Hard Reload 3', 'CmdOrCtrl+F5', hard),
      item('Open File', 'CmdOrCtrl+O', A(async (w) => {
        const r = await dialog.showOpenDialog(w.win, { title: 'ফাইল খুলুন', properties: ['openFile'], filters: [{ name: 'ওয়েবপেজ, PDF, ছবি', extensions: ['html', 'htm', 'mhtml', 'pdf', 'txt', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'] }, { name: 'সব ফাইল', extensions: ['*'] }] });
        if (!r.canceled && r.filePaths[0]) w.newTab(pathToFileURL(r.filePaths[0]).toString());
      })),
      // ঠিকানা বার
      item('Address', 'CmdOrCtrl+L', addr),
      item('Address 2', 'Alt+D', addr),
      item('Address 3', 'F6', addr),
      item('Search', 'CmdOrCtrl+K', addr),
      item('Search 2', 'CmdOrCtrl+E', addr),
      // পেজ
      item('Find', 'CmdOrCtrl+F', A((w) => w.ui.send('find-open'))),
      item('Find Next', 'CmdOrCtrl+G', findStep(1)),
      item('Find Next 2', 'F3', findStep(1)),
      item('Find Prev', 'CmdOrCtrl+Shift+G', findStep(-1)),
      item('Find Prev 2', 'Shift+F3', findStep(-1)),
      item('Save Page', 'CmdOrCtrl+S', A((w) => w.savePage())),
      item('Print', 'CmdOrCtrl+P', AW((wc) => wc.print())),
      item('View Source', 'CmdOrCtrl+U', A((w) => { const wc = w.active?.view?.webContents; if (wc) w.newTab('view-source:' + wc.getURL(), true, w.activeId); })),
      item('Screenshot', 'CmdOrCtrl+Shift+S', A((w) => w.screenshot())),
      item('Zoom In', 'CmdOrCtrl+=', A((w) => w.zoom('in'))),
      item('Zoom In 2', 'CmdOrCtrl+Plus', A((w) => w.zoom('in'))),
      item('Zoom In 3', 'CmdOrCtrl+Shift+=', A((w) => w.zoom('in'))),
      item('Zoom Out', 'CmdOrCtrl+-', A((w) => w.zoom('out'))),
      item('Zoom Reset', 'CmdOrCtrl+0', A((w) => w.zoom('reset'))),
      item('Fullscreen', 'F11', A((w) => { w.fullscreen = !w.win.isFullScreen(); w.win.setFullScreen(w.fullscreen); w.ui.send('fullscreen', w.fullscreen); w.relayout(); })),
      // বুকমার্ক
      item('Bookmark', 'CmdOrCtrl+D', A((w) => w.ui.send('cmd-bookmark'))),
      item('Bookmark All', 'CmdOrCtrl+Shift+D', A((w) => {
        let n = 0;
        for (const id of w.order) { const t = w.tabs.get(id); if (/^https?:/.test(t.url || '') && !bmList(w).some((b) => b.url === t.url)) { bmList(w).push({ title: t.title || t.url, url: t.url, added: Date.now() }); n++; } }
        bmSaved(w); broadcast(); w.toast(`${n}টি ট্যাব বুকমার্ক হয়েছে`, null, '★');
      })),
      item('Bookmarks Bar', 'CmdOrCtrl+Shift+B', () => { const s = store.get('settings'); s.showBookmarksBar = !s.showBookmarksBar; store.save(); broadcast(); }),
      item('Bookmark Manager', 'CmdOrCtrl+Shift+O', A((w) => w.ui.send('panel', 'bookmarks'))),
      // প্যানেল ও টুল
      item('History', 'CmdOrCtrl+H', A((w) => w.ui.send('panel', 'history'))),
      item('Downloads', 'CmdOrCtrl+J', A((w) => w.ui.send('panel', 'downloads'))),
      item('Clear Data', 'CmdOrCtrl+Shift+Delete', A((w) => w.ui.send('panel', 'settings'))),
      item('Task Manager', 'Shift+Escape', A((w) => w.ui.send('panel', 'tasks'))),
      item('Menu', 'Alt+F', menu),
      item('Menu 2', 'Alt+E', menu),
      item('Menu 3', 'F10', menu),
      item('Help', 'F1', A((w) => w.newTab('https://github.com/ettihadulummah-design/ittihad-browser#readme'))),
      item('DevTools', 'F12', devtools),
      item('DevTools 2', 'CmdOrCtrl+Shift+I', devtools),
      item('Inspect', 'CmdOrCtrl+Shift+C', AW((wc) => wc.openDevTools({ mode: 'right' }))),
      item('Console', 'CmdOrCtrl+Shift+J', AW((wc) => wc.openDevTools({ mode: 'bottom' })))
    ]
  }, {
    label: 'Edit',
    submenu: [{ role: 'undo' }, { role: 'redo' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      { role: 'pasteAndMatchStyle', accelerator: 'CmdOrCtrl+Shift+V' }, { role: 'selectAll' }]
  }];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

function urlFromArgv(argv) {
  return argv.slice(1).find((a) => /^https?:\/\//i.test(a));
}

app.on('second-instance', (e, argv) => {
  const url = urlFromArgv(argv);
  const w = [...windows.values()].find((x) => !x.private);
  if (w) { if (url) w.newTab(url); if (w.win.isMinimized()) w.win.restore(); w.win.focus(); }
  else new Win({ url });
});

app.on('open-url', (e, url) => {
  e.preventDefault();
  const w = [...windows.values()].find((x) => !x.private);
  if (w) w.newTab(url); else if (app.isReady()) new Win({ url });
});

nativeTheme.on('updated', () => {
  if (process.platform === 'darwin') return;
  for (const w of windows.values()) { try { w.win.setTitleBarOverlay(overlayColors(w.private, w.vault)); } catch (_) {} }
});

app.whenReady().then(() => {
  nativeTheme.themeSource = store.get('settings').theme || 'system';
  configureDns();
  shortcuts();
  const argUrl = urlFromArgv(process.argv);
  const saved = store.get('session') || [];
  const mode = store.get('settings').startup || 'continue';
  if (argUrl) new Win({ url: argUrl });
  else if (mode === 'continue' && saved.length) saved.forEach((r) => new Win({ restore: r }));
  else new Win();
  loadBlocker().then(() => broadcast());
  loadThreats().catch(() => {});
  setupUpdater();
  try {
    const { powerMonitor } = require('electron');
    const onAway = () => { if (store.get('settings').vaultLockOnAway !== false && vaultWindows().length) softLockVault(); };
    powerMonitor.on('lock-screen', onAway);
    powerMonitor.on('suspend', onAway);
  } catch (_) {}
  backup.defaultSession = session.defaultSession;
  setTimeout(() => backup.run().catch(() => {}), 90 * 1000);            // চালুর দেড় মিনিট পর (দিনে একবার)
  setInterval(() => backup.run().catch(() => {}), 60 * 60 * 1000);     // প্রতি ঘণ্টায় দেখে — ২৪ ঘণ্টা পার হলে ব্যাকআপ
  setTimeout(() => sync.run().then(() => broadcast()).catch(() => {}), 8000);
  setInterval(() => sync.run().then(() => broadcast()).catch(() => {}), 3 * 60 * 1000);
  setInterval(() => loadThreats().catch(() => {}), 6 * 3600 * 1000);
  setInterval(() => {
    const m = store.get('settings').tabSleepMinutes;
    if (m > 0) for (const w of windows.values()) w.sleepIdleTabs(m);
  }, 60000);
});

app.on('window-all-closed', () => { store && store.flush(); if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!windows.size) new Win(); });
let quitSynced = false;
let vaultQuitDone = false;
app.on('before-quit', (e) => {
  if (!quitting) { clearTimeout(sessionTimer); saveSession(); clearTimeout(vaultSessionTimer); saveVaultSession(); quitting = true; }
  store.flush();
  const needSync = !quitSynced && store.get('sync').enabled;
  const needVault = !vaultQuitDone && !!guard.vault;
  if (needSync || needVault) {
    e.preventDefault(); quitSynced = true; vaultQuitDone = true;
    const tasks = [];
    if (needVault) tasks.push(captureVaultCookies().then(() => { try { guard.saveVault(); } catch (_) {} }));
    if (needSync) tasks.push(sync.run());
    Promise.race([Promise.allSettled(tasks), new Promise((r) => setTimeout(r, 4000))]).finally(() => app.quit());
  }
});
