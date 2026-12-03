// ============================================================
//  দৈনিক ব্যাকআপ (Google Drive / OneDrive ফোল্ডারে) ও ফেরত আনা
//  • পুরো ডেটা একটি ফাইলে, সিঙ্ক পাসওয়ার্ড দিয়ে AES-256-GCM এনক্রিপ্টেড
//  • সুরক্ষিত উইন্ডোর ডেটা আগে থেকেই মাস্টার পাসওয়ার্ডে এনক্রিপ্টেড — সেভাবেই যায়
//  • প্রতিটি কম্পিউটারের সর্বশেষ ১৪ দিনের ব্যাকআপ রাখা হয়
// ============================================================
const fs = require('fs');
const path = require('path');
const os = require('os');
const { encrypt, decrypt } = require('./sync');

const SUBDIR = 'IttihadBrowserBackup';
const EXT = '.ibbak';
const KEEP = 14;
const DAY = 24 * 3600 * 1000;

// কুকি ছোট করে রাখা (শুধু স্থায়ী কুকি — সাইটের "লগইন মনে রাখুন")
function slimCookies(list) {
  return (list || []).filter((c) => !c.session && c.expirationDate && c.expirationDate * 1000 > Date.now())
    .map((c) => ({ domain: c.domain, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, expirationDate: c.expirationDate, sameSite: c.sameSite, hostOnly: c.hostOnly }));
}

async function importCookies(ses, list, { allowSession = false, skipExisting = false } = {}) {
  let ok = 0;
  let have = null;
  if (skipExisting) { have = new Set((await ses.cookies.get({}).catch(() => [])).map((c) => c.domain + '|' + c.name + '|' + c.path)); }
  for (const c of list || []) {
    if (have && have.has(c.domain + '|' + c.name + '|' + c.path)) continue;
    if (c.expirationDate && c.expirationDate * 1000 < Date.now()) continue;
    if (!c.expirationDate && !allowSession) continue;
    const host = String(c.domain || '').replace(/^\./, '');
    if (!host) continue;
    const d = {
      url: (c.secure ? 'https://' : 'http://') + host + (c.path || '/'),
      name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly,
      sameSite: c.sameSite || 'unspecified'
    };
    if (c.expirationDate) d.expirationDate = c.expirationDate;      // না থাকলে সেশন কুকি
    if (!c.hostOnly && !String(c.name).startsWith('__Host-')) d.domain = c.domain;
    try { await ses.cookies.set(d); ok++; } catch (_) {}
  }
  try { await ses.cookies.flushStore(); } catch (_) {}
  return ok;
}

class Backup {
  /**
   * @param ctx { store, vault (DPAPI), guard, sync, defaultSession, appVersion }
   */
  constructor(ctx) { Object.assign(this, ctx); this.busy = false; }

  cfg() {
    const b = this.store.data.backup || (this.store.data.backup = { enabled: true, last: 0, lastError: '', lastFile: '' });
    return b;
  }
  syncCfg() { return this.store.get('sync'); }
  dir() { return path.join(this.syncCfg().folder, SUBDIR); }
  pass() { return this.sync.passphrase(); }
  ready() { const s = this.syncCfg(); return !!(s.folder && s.passEnc && fs.existsSync(s.folder)); }

  async snapshot() {
    const s = this.store;
    const cookies = slimCookies(await this.defaultSession.cookies.get({}).catch(() => []));
    let vaultBlob = '';
    try { vaultBlob = fs.readFileSync(this.guard.file, 'utf8'); } catch (_) {}
    const m = s.data.master || {};
    return {
      v: 1, app: 'ittihad-browser', appVersion: this.appVersion, time: Date.now(),
      device: this.syncCfg().deviceId, deviceName: os.hostname(),
      settings: s.get('settings'),
      bookmarks: s.get('bookmarks'),
      history: s.get('history'),
      passwords: s.get('passwords').map((p) => ({ origin: p.origin, username: p.username, password: this.vault.dec(p.pass), created: p.created, updated: p.updated })),
      neverSave: s.get('neverSave'),
      formHistory: s.get('formHistory'),
      zoomLevels: s.get('zoomLevels') || {},
      session: s.get('session') || [],
      vpn: s.get('vpn'),
      cookies,
      master: m.hash ? { hash: m.hash, salt: m.salt, vaultSalt: m.vaultSalt } : null,
      vaultBlob
    };
  }

  async run(force = false) {
    const b = this.cfg();
    if (!force && (!b.enabled || Date.now() - (b.last || 0) < DAY)) return { ok: true, skipped: true };
    if (!this.ready()) return this.fail('আগে সিঙ্ক ফোল্ডার ও সিঙ্ক পাসওয়ার্ড সেট করুন');
    if (this.busy) return { ok: true, busy: true };
    this.busy = true;
    try {
      const snap = await this.snapshot();
      fs.mkdirSync(this.dir(), { recursive: true });
      const day = new Date().toISOString().slice(0, 10);
      const name = `backup-${this.syncCfg().deviceId}-${day}${EXT}`;
      const meta = { time: snap.time, deviceName: snap.deviceName, device: snap.device, appVersion: snap.appVersion,
        counts: { passwords: snap.passwords.length, bookmarks: snap.bookmarks.length, history: snap.history.length, cookies: snap.cookies.length } };
      const tmp = path.join(this.dir(), name + '.tmp');
      fs.writeFileSync(tmp, JSON.stringify({ app: 'ittihad-backup', meta, payload: encrypt(snap, this.pass()) }));
      fs.renameSync(tmp, path.join(this.dir(), name));
      // পুরনো ব্যাকআপ মুছে শুধু সর্বশেষ ১৪টি রাখা (এই কম্পিউটারের)
      const mine = fs.readdirSync(this.dir()).filter((f) => f.startsWith(`backup-${this.syncCfg().deviceId}-`) && f.endsWith(EXT)).sort();
      while (mine.length > KEEP) { try { fs.unlinkSync(path.join(this.dir(), mine.shift())); } catch (_) {} }
      b.last = Date.now(); b.lastError = ''; b.lastFile = name; this.store.save();
      return { ok: true, file: name, meta };
    } catch (e) {
      return this.fail(e.message);
    } finally { this.busy = false; }
  }

  fail(msg) { const b = this.cfg(); b.lastError = msg; this.store.save(); return { ok: false, error: msg }; }

  list() {
    if (!this.ready()) return [];
    let files = [];
    try { files = fs.readdirSync(this.dir()).filter((f) => f.endsWith(EXT)); } catch (_) { return []; }
    const out = [];
    for (const f of files) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(this.dir(), f), 'utf8'));
        if (j.app === 'ittihad-backup') out.push({ file: f, ...j.meta, mine: j.meta.device === this.syncCfg().deviceId });
      } catch (_) {}
    }
    return out.sort((a, b) => b.time - a.time);
  }

  // এই কম্পিউটার কি একদম নতুন (প্রায় খালি)?
  isFresh() {
    const s = this.store;
    return !s.get('passwords').length && s.get('history').length < 20 && s.get('bookmarks').length <= 3;
  }

  /**
   * ব্যাকআপ থেকে ফেরত আনা — বর্তমান ডেটার সাথে মিলিয়ে নেয় (কিছু মুছে না)
   * @returns সারাংশ
   */
  async restore(file, { vaultLocked }) {
    if (!this.ready()) return { ok: false, error: 'সিঙ্ক ফোল্ডার/পাসওয়ার্ড সেট নেই' };
    if (path.basename(file) !== file || !file.endsWith(EXT)) return { ok: false, error: 'ভুল ফাইল' };
    let snap;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(this.dir(), file), 'utf8'));
      snap = decrypt(j.payload, this.pass());
    } catch (e) {
      return { ok: false, error: 'ব্যাকআপ খোলা যায়নি — সিঙ্ক পাসওয়ার্ড ঠিক আছে কিনা দেখুন (যে কম্পিউটারে ব্যাকআপ নেওয়া হয়েছিল, সেখানকার পাসওয়ার্ডই দিতে হবে)' };
    }
    const s = this.store;
    const res = { ok: true, passwords: 0, bookmarks: 0, history: 0, form: 0, cookies: 0, vault: '' };

    // বুকমার্ক
    const bms = s.get('bookmarks'); const haveB = new Set(bms.map((b) => b.url));
    for (const b of snap.bookmarks || []) if (b.url && !haveB.has(b.url)) { bms.push({ ...b, added: b.added || Date.now() }); haveB.add(b.url); res.bookmarks++; }
    // হিস্টোরি
    const hist = s.get('history'); const haveH = new Set(hist.map((h) => h.url + '|' + h.time));
    for (const h of snap.history || []) { const k = h.url + '|' + h.time; if (!haveH.has(k)) { hist.push(h); haveH.add(k); res.history++; } }
    hist.sort((a, b) => b.time - a.time); if (hist.length > 5000) hist.length = 5000;
    // পাসওয়ার্ড (নতুনটা জেতে)
    const pws = s.get('passwords');
    for (const p of snap.passwords || []) {
      if (!p.password) continue;
      const ex = pws.find((x) => x.origin === p.origin && x.username === p.username);
      if (!ex) { pws.push({ id: require('crypto').randomBytes(6).toString('hex'), origin: p.origin, username: p.username, pass: this.vault.enc(p.password), created: p.created || Date.now(), updated: p.updated || Date.now() }); res.passwords++; }
      else if ((p.updated || 0) > (ex.updated || 0)) { ex.pass = this.vault.enc(p.password); ex.updated = p.updated; res.passwords++; }
    }
    // অটোফিল
    const fh = s.get('formHistory');
    for (const [k, arr] of Object.entries(snap.formHistory || {})) {
      const mine = fh[k] || (fh[k] = []);
      for (const it of arr) { const ex = mine.find((x) => x.v === it.v); if (!ex) { mine.push({ ...it }); res.form++; } else { ex.n = Math.max(ex.n, it.n); ex.t = Math.max(ex.t, it.t); } }
      mine.sort((a, b) => b.t - a.t); if (mine.length > 30) mine.length = 30;
    }
    // অন্যান্য
    s.data.neverSave = [...new Set([...(s.get('neverSave') || []), ...(snap.neverSave || [])])];
    s.data.zoomLevels = { ...(snap.zoomLevels || {}), ...(s.get('zoomLevels') || {}) };
    if (snap.settings) Object.assign(s.get('settings'), snap.settings);
    if (snap.vpn && snap.vpn.servers) {
      const v = s.get('vpn'); const ids = new Set(v.servers.map((x) => x.id));
      for (const x of snap.vpn.servers) if (!ids.has(x.id)) v.servers.push(x);
    }
    if (snap.session && snap.session.length && (!s.get('session') || !s.get('session').length)) s.data.session = snap.session;
    // সাইটের লগইন (কুকি)
    res.cookies = await importCookies(this.defaultSession, snap.cookies);
    // সুরক্ষিত উইন্ডো — মাস্টার পাসওয়ার্ডসহ (এখানে আগে কিছু না থাকলে)
    if (snap.vaultBlob && snap.master) {
      const m = s.data.master || {};
      if (!m.hash) {
        if (!vaultLocked) res.vault = 'সুরক্ষিত উইন্ডো খোলা থাকায় এর ডেটা আনা হয়নি — বন্ধ করে আবার চেষ্টা করুন';
        else {
          fs.writeFileSync(this.guard.file, snap.vaultBlob);
          s.data.master = { ...snap.master, fails: 0, lockUntil: 0 };
          res.vault = 'সুরক্ষিত উইন্ডোর ডেটা আনা হয়েছে — আগের মাস্টার পাসওয়ার্ড দিয়ে খুলুন';
        }
      } else if (m.hash !== snap.master.hash) {
        res.vault = 'এই কম্পিউটারে আলাদা মাস্টার পাসওয়ার্ড আছে, তাই সুরক্ষিত উইন্ডোর ব্যাকআপ আনা হয়নি';
      }
    }
    s.flush();
    return res;
  }
}

module.exports = { Backup, slimCookies, importCookies };
