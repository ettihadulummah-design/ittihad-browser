// ============================================================
//  Ittihad Sync — Google Drive / OneDrive / যেকোনো সিঙ্ক ফোল্ডার দিয়ে
//  প্রতিটি কম্পিউটার নিজের একটি এনক্রিপ্টেড ফাইল লেখে, অন্যদেরটা পড়ে মিলিয়ে নেয়।
//  এনক্রিপশন: AES-256-GCM, চাবি = scrypt(সিঙ্ক পাসফ্রেজ) — পাসফ্রেজ ছাড়া কেউ পড়তে পারবে না।
// ============================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const SUBDIR = 'IttihadBrowserSync';
const EXT = '.ibsync';
const SYNC_SETTINGS = ['searchEngine', 'theme', 'showBookmarksBar', 'homePage', 'adblock', 'httpsOnly', 'blockThirdPartyCookies', 'secureDns', 'safeBrowsing', 'savePasswords', 'autofillForms', 'tabSleepMinutes'];

function encrypt(obj, pass) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pass, salt, 32, { N: 16384, r: 8, p: 1 });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return JSON.stringify({ app: 'ittihad-sync', v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}

function decrypt(text, pass) {
  const j = JSON.parse(text);
  if (j.app !== 'ittihad-sync') throw new Error('not a sync file');
  const key = crypto.scryptSync(pass, Buffer.from(j.salt, 'base64'), 32, { N: 16384, r: 8, p: 1 });
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(j.iv, 'base64'));
  d.setAuthTag(Buffer.from(j.tag, 'base64'));
  const out = Buffer.concat([d.update(Buffer.from(j.data, 'base64')), d.final()]);
  return JSON.parse(out.toString('utf8'));
}

class Sync {
  /**
   * @param store  Store
   * @param vault  { enc(str)->str, dec(str)->str }  লোকাল পাসওয়ার্ড এনক্রিপশন (Windows DPAPI)
   * @param onChange  ডেটা বদলালে UI আপডেট
   */
  constructor(store, vault, onChange) {
    this.store = store; this.vault = vault; this.onChange = onChange || (() => {});
    this.busy = false;
  }

  cfg() { return this.store.get('sync'); }
  dir() { return path.join(this.cfg().folder, SUBDIR); }
  passphrase() { const c = this.cfg(); return c.passEnc ? this.vault.dec(c.passEnc) : ''; }

  snapshot() {
    const s = this.store;
    const settings = {};
    for (const k of SYNC_SETTINGS) settings[k] = s.get('settings')[k];
    return {
      device: this.cfg().deviceId,
      deviceName: os.hostname(),
      time: Date.now(),
      bookmarks: s.get('bookmarks'),
      history: s.get('history').slice(0, 3000),
      passwords: s.get('passwords').map((p) => ({ origin: p.origin, username: p.username, password: this.vault.dec(p.pass), created: p.created, updated: p.updated })),
      neverSave: s.get('neverSave'),
      formHistory: s.get('formHistory'),
      tombstones: s.get('tombstones'),
      settings,
      settingsTime: this.cfg().settingsTime || 0
    };
  }

  merge(r) {
    const s = this.store;
    let changed = false;
    const tomb = s.get('tombstones');

    // মুছে ফেলার রেকর্ড মেলানো (যেটা নতুন সেটা থাকবে)
    for (const kind of ['bookmarks', 'passwords']) {
      const rt = (r.tombstones && r.tombstones[kind]) || {};
      for (const [k, t] of Object.entries(rt)) if (!tomb[kind][k] || tomb[kind][k] < t) { tomb[kind][k] = t; changed = true; }
    }

    // বুকমার্ক
    const bms = s.get('bookmarks');
    const have = new Map(bms.map((b) => [b.url, b]));
    for (const b of r.bookmarks || []) {
      if (!b.url || have.has(b.url)) continue;
      if ((tomb.bookmarks[b.url] || 0) >= (b.added || 0)) continue;
      const nb = { title: b.title, url: b.url, added: b.added || Date.now() };
      bms.push(nb); have.set(b.url, nb); changed = true;
    }
    const keptB = bms.filter((b) => !((tomb.bookmarks[b.url] || 0) >= (b.added || 0) && tomb.bookmarks[b.url]));
    if (keptB.length !== bms.length) { s.data.bookmarks = keptB; changed = true; }

    // হিস্টোরি
    const hist = s.get('history');
    const hk = new Set(hist.map((h) => h.url + '|' + h.time));
    let addedH = 0;
    for (const h of r.history || []) {
      const k = h.url + '|' + h.time;
      if (!hk.has(k)) { hist.push(h); hk.add(k); addedH++; }
    }
    if (addedH) { hist.sort((a, b) => b.time - a.time); if (hist.length > 5000) hist.length = 5000; changed = true; }

    // পাসওয়ার্ড
    const pws = s.get('passwords');
    const pk = (p) => p.origin + '|' + p.username;
    const pmap = new Map(pws.map((p) => [pk(p), p]));
    for (const p of r.passwords || []) {
      const k = pk(p);
      if ((tomb.passwords[k] || 0) >= (p.updated || 0)) continue;
      const cur = pmap.get(k);
      if (!cur) {
        const np = { id: crypto.randomBytes(6).toString('hex'), origin: p.origin, username: p.username, pass: this.vault.enc(p.password), created: p.created || Date.now(), updated: p.updated || Date.now() };
        pws.push(np); pmap.set(k, np); changed = true;
      } else if ((p.updated || 0) > (cur.updated || 0)) {
        cur.pass = this.vault.enc(p.password); cur.updated = p.updated; changed = true;
      }
    }
    const keptP = pws.filter((p) => !(tomb.passwords[pk(p)] && tomb.passwords[pk(p)] >= (p.updated || 0)));
    if (keptP.length !== pws.length) { s.data.passwords = keptP; changed = true; }

    // "কখনো সেভ নয়" তালিকা
    const ns = new Set(s.get('neverSave'));
    for (const o of r.neverSave || []) if (!ns.has(o)) { ns.add(o); changed = true; }
    s.data.neverSave = [...ns];

    // ফর্মের লেখা
    const fh = s.get('formHistory');
    for (const [key, arr] of Object.entries(r.formHistory || {})) {
      const mine = fh[key] || (fh[key] = []);
      for (const it of arr) {
        const ex = mine.find((x) => x.v === it.v);
        if (!ex) { mine.push({ ...it }); changed = true; }
        else if (it.n > ex.n || it.t > ex.t) { ex.n = Math.max(ex.n, it.n); ex.t = Math.max(ex.t, it.t); }
      }
      mine.sort((a, b) => b.n - a.n || b.t - a.t);
      if (mine.length > 30) mine.length = 30;
    }

    // সেটিংস (যেটা সর্বশেষ বদলানো হয়েছে)
    if ((r.settingsTime || 0) > (this.cfg().settingsTime || 0) && r.settings) {
      Object.assign(s.get('settings'), r.settings);
      this.cfg().settingsTime = r.settingsTime;
      changed = true;
    }
    return changed;
  }

  async run() {
    const c = this.cfg();
    if (!c.enabled || !c.folder) return { ok: false, error: 'সিঙ্ক চালু নেই' };
    if (this.busy) return { ok: true, busy: true };
    const pass = this.passphrase();
    if (!pass) return this.fail('সিঙ্ক পাসওয়ার্ড দেওয়া হয়নি');
    if (!fs.existsSync(c.folder)) return this.fail('সিঙ্ক ফোল্ডার পাওয়া যাচ্ছে না: ' + c.folder);
    this.busy = true;
    try {
      fs.mkdirSync(this.dir(), { recursive: true });
      const files = fs.readdirSync(this.dir()).filter((f) => f.endsWith(EXT));
      let changed = false; let devices = 1; let bad = 0;
      for (const f of files) {
        if (f === c.deviceId + EXT) continue;
        try {
          const r = decrypt(fs.readFileSync(path.join(this.dir(), f), 'utf8'), pass);
          if (this.merge(r)) changed = true;
          devices++;
        } catch (e) { bad++; }
      }
      if (bad && devices === 1) return this.fail('সিঙ্ক পাসওয়ার্ড মিলছে না — প্রথম কম্পিউটারে যে পাসওয়ার্ড দিয়েছিলেন সেটিই দিন');
      const tmp = path.join(this.dir(), c.deviceId + EXT + '.tmp');
      fs.writeFileSync(tmp, encrypt(this.snapshot(), pass));
      fs.renameSync(tmp, path.join(this.dir(), c.deviceId + EXT));
      c.lastSync = Date.now(); c.devices = devices;
      c.lastError = bad ? `${bad}টি কম্পিউটারের ডেটা পড়া যায়নি — সব কম্পিউটারে একই সিঙ্ক পাসওয়ার্ড দিন` : '';
      this.store.save();
      if (changed) this.onChange();
      return { ok: true, devices, changed, warning: c.lastError };
    } catch (e) {
      return this.fail(e.message);
    } finally { this.busy = false; }
  }

  fail(msg) { this.cfg().lastError = msg; this.store.save(); return { ok: false, error: msg }; }
}

module.exports = { Sync, encrypt, decrypt };
