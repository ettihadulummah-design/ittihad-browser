// ============================================================
//  মাস্টার পাসওয়ার্ড ও সুরক্ষিত ভল্ট
//  • মাস্টার পাসওয়ার্ড কোথাও সংরক্ষণ হয় না — শুধু scrypt হ্যাশ (লবণসহ)।
//  • ভুল পাসওয়ার্ডে ক্রমবর্ধমান অপেক্ষা (৫ বার ভুল → ১ মিনিট, তারপর দ্বিগুণ, সর্বোচ্চ ৩০ মিনিট)।
//  • সুরক্ষিত উইন্ডোর হিস্টোরি/পাসওয়ার্ড/বুকমার্ক AES-256-GCM দিয়ে এনক্রিপ্টেড;
//    চাবি মাস্টার পাসওয়ার্ড থেকে তৈরি হয় এবং শুধু আনলক থাকা অবস্থায় মেমোরিতে থাকে।
// ============================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const VIEW_WINDOW_MS = 3 * 60 * 1000;     // পাসওয়ার্ড দেখার অনুমতি ৩ মিনিট
const bn = (n) => Number(n).toLocaleString('bn-BD');
const EMPTY_VAULT = () => ({ history: [], passwords: [], bookmarks: [] });

function kdf(pass, salt) { return crypto.scryptSync(String(pass), salt, 32, SCRYPT); }

class Guard {
  constructor(store, dir) {
    this.store = store;
    this.file = path.join(dir, 'ittihad-vault.bin');
    this.key = null;          // ভল্টের চাবি (শুধু আনলক অবস্থায়)
    this.vault = null;        // ডিক্রিপ্ট করা ভল্ট ডেটা
    this.viewUntil = 0;       // পাসওয়ার্ড দেখার অনুমতির মেয়াদ
    if (!store.data.master) store.data.master = { hash: '', salt: '', vaultSalt: '', fails: 0, lockUntil: 0 };
  }

  m() { return this.store.data.master; }
  isSet() { return !!this.m().hash; }
  isVaultOpen() { return !!this.key; }
  canView() { return Date.now() < this.viewUntil; }

  waitSeconds() { return Math.max(0, Math.ceil((this.m().lockUntil - Date.now()) / 1000)); }

  // পাসওয়ার্ড যাচাই — সফল হলে ভল্টের চাবিও তৈরি হয়
  verify(pass) {
    const m = this.m();
    if (!this.isSet()) return { ok: false, error: 'মাস্টার পাসওয়ার্ড সেট করা হয়নি' };
    const wait = this.waitSeconds();
    if (wait) return { ok: false, error: `অনেকবার ভুল হয়েছে। ${bn(wait)} সেকেন্ড পর আবার চেষ্টা করুন।`, wait };
    const h = kdf(pass, Buffer.from(m.salt, 'base64'));
    const ok = crypto.timingSafeEqual(h, Buffer.from(m.hash, 'base64'));
    const log = m.log || (m.log = []);
    if (!ok) {
      log.push({ t: Date.now(), ok: false }); if (log.length > 50) log.splice(0, log.length - 50);
      m.fails = (m.fails || 0) + 1;
      let msg = 'পাসওয়ার্ড ভুল হয়েছে।';
      if (m.fails >= 5) {
        const secs = Math.min(30 * 60, 60 * Math.pow(2, m.fails - 5));
        m.lockUntil = Date.now() + secs * 1000;
        msg += ` নিরাপত্তার জন্য ${secs >= 60 ? bn(Math.round(secs / 60)) + ' মিনিট' : bn(secs) + ' সেকেন্ড'} অপেক্ষা করতে হবে।`;
      } else msg += ` আর ${bn(5 - m.fails)} বার ভুল হলে কিছুক্ষণ অপেক্ষা করতে হবে।`;
      this.store.save();
      return { ok: false, error: msg };
    }
    // শেষ সফল খোলার পর কতবার ভুল চেষ্টা হয়েছে — অনুপ্রবেশের সতর্কতা
    let prevOk = 0, failsSince = 0;
    for (let i = log.length - 1; i >= 0; i--) { if (log[i].ok) { prevOk = log[i].t; break; } failsSince++; }
    this.lastSummary = { prevOk, failsSince };
    log.push({ t: Date.now(), ok: true }); if (log.length > 50) log.splice(0, log.length - 50);
    m.fails = 0; m.lockUntil = 0; this.store.save();
    if (!this.key) this.openVault(pass);     // আগে থেকে খোলা থাকলে মেমোরির ডেটাই রাখা
    return { ok: true };
  }

  create(pass) {
    if (this.isSet()) return { ok: false, error: 'মাস্টার পাসওয়ার্ড আগেই সেট করা আছে' };
    const err = Guard.weak(pass); if (err) return { ok: false, error: err };
    const salt = crypto.randomBytes(16), vaultSalt = crypto.randomBytes(16);
    Object.assign(this.m(), { hash: kdf(pass, salt).toString('base64'), salt: salt.toString('base64'), vaultSalt: vaultSalt.toString('base64'), fails: 0, lockUntil: 0 });
    this.store.save();
    this.key = kdf(pass, vaultSalt);
    this.vault = EMPTY_VAULT();
    this.saveVault();
    this.store.flush();
    return { ok: true };
  }

  change(oldPass, newPass) {
    const v = this.verify(oldPass); if (!v.ok) return v;
    const err = Guard.weak(newPass); if (err) return { ok: false, error: err };
    const data = this.vault || EMPTY_VAULT();
    const salt = crypto.randomBytes(16), vaultSalt = crypto.randomBytes(16);
    Object.assign(this.m(), { hash: kdf(newPass, salt).toString('base64'), salt: salt.toString('base64'), vaultSalt: vaultSalt.toString('base64') });
    this.key = kdf(newPass, vaultSalt); this.vault = data;
    this.saveVault(); this.store.flush();
    return { ok: true };
  }

  static weak(p) {
    p = String(p || '');
    if (p.length < 8) return 'কমপক্ষে ৮ অক্ষরের পাসওয়ার্ড দিন';
    if (!/[0-9]/.test(p) || !/[^0-9]/.test(p)) return 'পাসওয়ার্ডে অক্ষর ও সংখ্যা দুটোই রাখুন';
    return '';
  }

  openVault(pass) {
    this.key = kdf(pass, Buffer.from(this.m().vaultSalt, 'base64'));
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const d = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(j.iv, 'base64'));
      d.setAuthTag(Buffer.from(j.tag, 'base64'));
      this.vault = { ...EMPTY_VAULT(), ...JSON.parse(Buffer.concat([d.update(Buffer.from(j.data, 'base64')), d.final()]).toString('utf8')) };
    } catch (e) {
      this.vault = EMPTY_VAULT();
    }
  }

  saveVault() {
    if (!this.key || !this.vault) return;
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([c.update(JSON.stringify(this.vault), 'utf8'), c.final()]);
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }));
    fs.renameSync(tmp, this.file);
  }

  grantView() { this.viewUntil = Date.now() + VIEW_WINDOW_MS; }
  lockView() { this.viewUntil = 0; }

  lockVault() {
    if (this.key) this.saveVault();
    if (this.key) this.key.fill(0);
    this.key = null; this.vault = null; this.viewUntil = 0;
  }

  // পাসওয়ার্ড ভুলে গেলে: ভল্ট ও সব সেভ করা পাসওয়ার্ড মুছে নতুন করে শুরু
  reset() {
    this.lockVault();
    try { fs.unlinkSync(this.file); } catch (_) {}
    this.store.data.master = { hash: '', salt: '', vaultSalt: '', fails: 0, lockUntil: 0 };
    this.store.data.passwords = [];
    this.store.flush();
  }
}

module.exports = { Guard };
