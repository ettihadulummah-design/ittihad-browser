// ============================================================
//  প্রতিটি ওয়েবপেজে চলে (ওয়েবসাইট এই কোড দেখতে বা ব্যবহার করতে পারে না):
//  ১. Chrome পরিচয় (WhatsApp Web ইত্যাদি)
//  ২. ফর্মের লেখা মনে রাখা ও পরামর্শ দেওয়া
//  ৩. পাসওয়ার্ড সেভ ও অটো-ফিল
//  ৪. না-পাঠানো লেখা থাকলে ট্যাব ঘুমাতে না দেওয়া
// ============================================================
const { webFrame, ipcRenderer } = require('electron');

// ---------- ১. Chrome পরিচয় ----------
const m = /Chrome\/(\d+)/.exec(navigator.userAgent);
const major = m ? m[1] : '140';
webFrame.executeJavaScript(`(() => {
  try {
    const d = navigator.userAgentData; if (!d) return;
    const brands = [{ brand: 'Google Chrome', version: '${major}' }, { brand: 'Chromium', version: '${major}' }, { brand: 'Not.A/Brand', version: '99' }];
    const full = brands.map((b) => ({ brand: b.brand, version: b.version === '99' ? '99.0.0.0' : '${major}.0.0.0' }));
    const proto = Object.getPrototypeOf(d);
    Object.defineProperty(proto, 'brands', { configurable: true, get: () => brands.map((b) => ({ ...b })) });
    const orig = proto.getHighEntropyValues;
    proto.getHighEntropyValues = function (hints) {
      return orig.call(this, hints).then((r) => { r.brands = brands; if (r.fullVersionList) r.fullVersionList = full; return r; });
    };
    const toJSON = proto.toJSON;
    if (toJSON) proto.toJSON = function () { const o = toJSON.call(this); o.brands = brands; return o; };
  } catch (e) {}
})();`).catch(() => {});

// ---------- সহায়ক ----------
const TEXT_TYPES = new Set(['text', 'search', 'email', 'tel', 'url', 'number', '']);
const SENSITIVE = /(card|cc-?(num|csc|exp)|cvv|cvc|otp|one-?time|\bpin\b|captcha|secret|token|iban|routing|security.?code|verification)/i;

function isTextInput(el) {
  return el instanceof HTMLInputElement && TEXT_TYPES.has((el.getAttribute('type') || '').toLowerCase()) && !el.readOnly && !el.disabled;
}
function fieldKey(el) {
  return (el.getAttribute('name') || el.id || el.getAttribute('aria-label') || el.placeholder || '').trim().toLowerCase().slice(0, 80);
}
function isSensitive(el) {
  const hay = [el.name, el.id, el.getAttribute('autocomplete'), el.getAttribute('aria-label'), el.placeholder].join(' ');
  return SENSITIVE.test(hay);
}
function setValue(el, v) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

// ---------- ২. ফর্মের লেখা মনে রাখা ----------
let dlSeq = 0;
document.addEventListener('change', (e) => {
  const el = e.target;
  if (!e.isTrusted || !isTextInput(el) || isSensitive(el)) return;
  const v = el.value.trim();
  const key = fieldKey(el);
  if (!key || !v || v.length > 200 || /^\d{12,19}$/.test(v.replace(/[\s-]/g, ''))) return;
  ipcRenderer.invoke('web:form-save', { key, value: v }).catch(() => {});
}, true);

document.addEventListener('focusin', async (e) => {
  const el = e.target;
  if (!isTextInput(el) || isSensitive(el)) return;
  if (el.dataset.ittihadUser === '1') return;       // ইউজারনেম ঘর — নিচে আলাদাভাবে
  const key = fieldKey(el);
  if (!key) return;
  let values = [];
  try { values = await ipcRenderer.invoke('web:form-suggest', key); } catch (_) {}
  if (!values || !values.length) return;
  attachList(el, values);
}, true);

function attachList(el, values) {
  let id = el.getAttribute('list');
  let dl = id && document.getElementById(id);
  if (!dl || !id.startsWith('__ittihad_dl_')) {
    if (id && !id.startsWith('__ittihad_dl_')) return;  // সাইটের নিজস্ব তালিকা থাকলে হাত দিই না
    id = '__ittihad_dl_' + (++dlSeq);
    dl = document.createElement('datalist');
    dl.id = id;
    (document.body || document.documentElement).appendChild(dl);
    el.setAttribute('list', id);
  }
  dl.textContent = '';
  for (const v of values) { const o = document.createElement('option'); o.value = v; dl.appendChild(o); }
}

// ---------- ৩. পাসওয়ার্ড ----------
function passwordFields(root = document) {
  return [...root.querySelectorAll('input[type="password"]')].filter((p) => !p.disabled && p.offsetParent !== null);
}
function usernameFor(pw) {
  const scope = pw.form || document;
  const inputs = [...scope.querySelectorAll('input')].filter((i) => isTextInput(i) && i.offsetParent !== null);
  // পাসওয়ার্ড ঘরের ঠিক আগের টেক্সট/ইমেইল ঘর
  let best = null;
  for (const i of inputs) {
    if (i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING) best = i;
  }
  return best || inputs.find((i) => /user|email|login|mobile|phone|id/i.test(i.name + i.id + i.autocomplete)) || null;
}

let creds = null;
let filledOnce = false;
async function loadCreds() {
  if (creds) return creds;
  try { creds = await ipcRenderer.invoke('web:cred-get'); } catch (_) { creds = []; }
  return creds;
}

async function tryAutofill() {
  const pws = passwordFields();
  if (!pws.length) return;
  const list = await loadCreds();
  if (!list.length) return;
  const pw = pws[0];
  const user = usernameFor(pw);
  if (user) {
    user.dataset.ittihadUser = '1';
    if (list.length > 1) attachList(user, list.map((c) => c.username));
    if (!user._ittihadHooked) {
      user._ittihadHooked = true;
      user.addEventListener('input', () => {
        const c = list.find((x) => x.username === user.value);
        if (c && !pw.value) setValue(pw, c.password);
      });
    }
  }
  if (filledOnce || list.length !== 1) return;
  if (pw.value || (user && user.value && user.value !== list[0].username)) return;
  filledOnce = true;
  if (user && !user.value) setValue(user, list[0].username);
  setValue(pw, list[0].password);
}

let lastSent = '';
function captureLogin() {
  const pw = passwordFields().find((p) => p.value);
  if (!pw) return;
  const user = usernameFor(pw);
  const username = user ? user.value.trim() : '';
  const sig = username + '\u0000' + pw.value;
  if (sig === lastSent) return;
  lastSent = sig;
  ipcRenderer.invoke('web:cred-submit', { username, password: pw.value }).catch(() => {});
}
document.addEventListener('submit', () => { captureLogin(); ipcRenderer.send('web:dirty', false); }, true);
document.addEventListener('click', (e) => {
  if (!e.isTrusted) return;
  const b = e.target.closest && e.target.closest('button, input[type="submit"], input[type="button"], [role="button"], a');
  if (b) setTimeout(captureLogin, 0);
}, true);
document.addEventListener('keydown', (e) => {
  if (e.isTrusted && e.key === 'Enter' && e.target instanceof HTMLInputElement) setTimeout(captureLogin, 0);
}, true);

// ---------- ৪. না-পাঠানো লেখা ----------
let dirty = false;
document.addEventListener('input', (e) => {
  if (!e.isTrusted || dirty) return;
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t && t.isContentEditable)) {
    dirty = true; ipcRenderer.send('web:dirty', true);
  }
}, true);

// পেজ লোড ও পরে আসা লগইন ফর্ম (SPA)
function scan() { tryAutofill().catch(() => {}); }
window.addEventListener('DOMContentLoaded', () => {
  scan();
  let t = null;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 400); })
    .observe(document.documentElement, { childList: true, subtree: true });
});
window.addEventListener('load', scan);
