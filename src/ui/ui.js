// ============================================================
//  Ittihad Browser — ইন্টারফেস (ট্যাব, টুলবার, প্যানেল)
// ============================================================
const api = window.ittihad;
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
document.body.classList.add(params.get('platform') === 'darwin' ? 'darwin' : params.get('platform') === 'win32' ? 'win' : 'linux');
if (params.get('incognito') === '1') document.body.classList.add('incognito');
if (params.get('vault') === '1') document.body.classList.add('vault');

// ---------- আইকন ----------
const P = {
  back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  forward: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  reload: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  stop: '<path d="M18 6 6 18M6 6l12 12"/>',
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  starFill: '<path fill="currentColor" d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  vpn: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  menu: '<circle cx="12" cy="5" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  warn: '<path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>',
  vol: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  mute: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'
};
const svg = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${P[name]}</svg>`;
for (const [id, ic] of Object.entries({ back: 'back', forward: 'forward', reload: 'reload', home: 'home', newtab: 'plus', shield: 'shield', vpn: 'vpn', dl: 'download', menu: 'menu', 'find-prev': 'up', 'find-next': 'down', 'find-close': 'close', 'panel-close': 'close', star: 'star' })) {
  $(id).insertAdjacentHTML('afterbegin', svg(ic));
}

// নিরাপদ DOM বিল্ডার (ওয়েবসাইটের টাইটেল কখনো HTML হিসেবে বসানো হয় না)
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;            // শুধু আমাদের নিজস্ব আইকনের জন্য
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const globe = () => h('span', { class: 'fav-g', html: svg('globe') });
const favImg = (src) => src ? h('img', { src, onerror: (e) => e.target.replaceWith(globe()) }) : globe();
const bn = (n) => Number(n || 0).toLocaleString('bn-BD');
const CITY_NAMES = { dhaka: 'ঢাকা', chattogram: 'চট্টগ্রাম', sylhet: 'সিলেট', rajshahi: 'রাজশাহী', khulna: 'খুলনা', barishal: 'বরিশাল', rangpur: 'রংপুর', mymensingh: 'ময়মনসিংহ', cumilla: 'কুমিল্লা', narayanganj: 'নারায়ণগঞ্জ', gazipur: 'গাজীপুর', coxsbazar: 'কক্সবাজার', bogura: 'বগুড়া', jashore: 'যশোর', noakhali: 'নোয়াখালী', feni: 'ফেনী', brahmanbaria: 'ব্রাহ্মণবাড়িয়া', tangail: 'টাঙ্গাইল', dinajpur: 'দিনাজপুর', kishoreganj: 'কিশোরগঞ্জ' };

let S = null;          // সর্বশেষ স্টেট
let panel = null;      // খোলা প্যানেলের নাম

// ---------- লেআউট ----------
function layout() {
  const top = $('chrome').offsetHeight;
  $('panel').style.top = top + 'px';
  api.cmd('layout', { top, right: panel ? $('panel').offsetWidth : 0 });
}
new ResizeObserver(layout).observe($('chrome'));
window.addEventListener('resize', layout);

// ---------- ট্যাব ----------
let dragId = null;
function renderTabs() {
  const box = $('tabs');
  box.textContent = '';
  const avail = box.parentElement.clientWidth - 140;
  const narrow = S.tabs.length * 90 > avail;
  S.tabs.forEach((t, i) => {
    const isActive = t.id === S.activeId;
    const fav = h('span', { class: 'fav' }, t.loading && !t.sleeping ? h('span', { class: 'spinner' }) : (t.url && t.url.startsWith('ittihad://newtab') ? h('img', { src: '../../assets/icon.png' }) : favImg(t.favicon)));
    const tab = h('div', {
      class: 'tab' + (isActive ? ' active' : '') + (t.sleeping ? ' sleeping' : '') + (narrow ? ' narrow' : '') + (t.pinned ? ' pinned' : ''),
      role: 'tab', title: t.title + (t.sleeping ? ' (ঘুমন্ত — মেমোরি বাঁচাচ্ছে)' : ''), draggable: 'true',
      onmousedown: (e) => { if (e.button === 0 && !e.target.closest('button')) api.cmd('activate', t.id); },
      onauxclick: (e) => { if (e.button === 1 && !t.pinned) api.cmd('close-tab', t.id); },
      oncontextmenu: (e) => { e.preventDefault(); api.cmd('tab-menu', t.id); },
      ondragstart: (e) => { dragId = t.id; e.currentTarget.classList.add('dragging'); },
      ondragend: (e) => { e.currentTarget.classList.remove('dragging'); dragId = null; },
      ondragover: (e) => e.preventDefault(),
      ondrop: (e) => { e.preventDefault(); if (dragId && dragId !== t.id) api.cmd('move-tab', { id: dragId, to: i }); }
    },
      fav,
      h('span', { class: 'title' }, t.title || 'নতুন ট্যাব'),
      (t.audible || t.muted) ? h('button', { class: 'audio', title: t.muted ? 'আনমিউট' : 'মিউট', html: svg(t.muted ? 'mute' : 'vol'), onclick: () => api.cmd('mute', t.id) }) : null,
      h('button', { class: 'close', title: 'ট্যাব বন্ধ (Ctrl+W)', html: svg('close'), onclick: (e) => { e.stopPropagation(); api.cmd('close-tab', t.id); } })
    );
    box.append(tab);
  });
}

// ---------- টুলবার ----------
function renderToolbar() {
  $('back').disabled = !S.canBack;
  $('forward').disabled = !S.canForward;
  $('reload').innerHTML = svg(S.loading ? 'stop' : 'reload');
  $('reload').title = S.loading ? 'থামান' : 'রিলোড (Ctrl+R)';
  const addr = $('address');
  if (document.activeElement !== addr) addr.value = S.url;
  const si = $('site-icon');
  const isHttp = S.url.startsWith('http://');
  si.innerHTML = S.url ? svg(isHttp ? 'warn' : 'lock') : svg('search');
  si.className = isHttp ? 'insecure' : '';
  si.title = isHttp ? 'অনিরাপদ সংযোগ (HTTP)' : S.url ? 'নিরাপদ সংযোগ (HTTPS)' : '';
  $('star').innerHTML = svg(S.bookmarked ? 'starFill' : 'star');
  $('star').classList.toggle('on', S.bookmarked);
  $('star').hidden = !S.url;
  $('zoom-chip').hidden = S.zoom === 100;
  $('zoom-chip').textContent = S.zoom + '%';
  const sh = $('shield');
  sh.className = 'icon-btn ' + (S.adblock ? 'on' : 'off');
  $('shield-count').textContent = S.adblock && S.blockedHere ? (S.blockedHere > 99 ? '99+' : S.blockedHere) : '';
  sh.title = S.adblock ? `অ্যাড ব্লকার চালু — এই পেজে ${bn(S.blockedHere)}টি ব্লক` : 'অ্যাড ব্লকার বন্ধ';
  $('vpn').classList.toggle('on', S.vpn.connected);
  $('vpn').title = S.vpn.connected ? 'VPN সংযুক্ত: ' + S.vpn.server : 'VPN সংযুক্ত নয়';
  $('incog-badge').hidden = !S.incognito;
  $('vault-badge').hidden = !S.vault;
  $('update-badge').hidden = !S.updateReady;
  $('update-badge').title = S.updateReady ? `ভার্সন ${S.updateReady} প্রস্তুত — ক্লিক করলে রিস্টার্ট হয়ে আপডেট হবে` : '';
  document.body.classList.toggle('nobm', !S.showBookmarksBar);
  document.body.classList.toggle('dark', S.dark);
  $('theme').innerHTML = svg(S.dark ? 'sun' : 'moon');
  $('theme').title = S.dark ? 'লাইট মোডে যান' : 'ডার্ক মোডে যান';
  $('theme').hidden = S.incognito || S.vault;
  if (S.dangerous) { si.innerHTML = svg('warn'); si.className = 'insecure'; si.title = 'বিপজ্জনক সাইট!'; }
}

function renderBookmarksBar() {
  const bar = $('bookmarks-bar');
  bar.textContent = '';
  if (!S.showBookmarksBar) return;
  for (const b of S.bookmarks.slice(0, 30)) {
    let host = ''; try { host = new URL(b.url).hostname; } catch (_) {}
    bar.append(h('button', {
      class: 'bm', title: b.title + '\n' + b.url, draggable: 'true',
      oncontextmenu: (e) => { e.preventDefault(); api.cmd('bookmark-menu', b.url); },
      ondragstart: (e) => { e.dataTransfer.setData('text/ittihad-bm', b.url); },
      ondragover: (e) => e.preventDefault(),
      ondrop: (e) => { e.preventDefault(); const u = e.dataTransfer.getData('text/ittihad-bm'); if (u && u !== b.url) api.do('bookmark-move', { url: u, to: S.bookmarks.findIndex((x) => x.url === b.url) }); },
      onclick: (e) => api.cmd(e.ctrlKey || e.metaKey ? 'new-tab' : 'go', b.url),
      onauxclick: (e) => { if (e.button === 1) api.cmd('new-tab', b.url); }
    }, favImg(host ? `https://${host}/favicon.ico` : ''), h('span', {}, b.title)));
  }
}

api.on('state', (s) => {
  S = s;
  renderTabs(); renderToolbar(); renderBookmarksBar();
  document.title = s.locked ? 'Ittihad Browser — লক করা' : (s.tabs.find((t) => t.id === s.activeId) || {}).title || 'Ittihad Browser';
  showLock(!!s.locked);
  if (panel === 'shield') renderPanel();
  if (panel === 'vpn') updateVpnHero();
  layout();
});

$('back').onclick = () => api.cmd('back');
$('forward').onclick = () => api.cmd('forward');
$('reload').onclick = (e) => api.cmd(S && S.loading ? 'stop' : 'reload', e.shiftKey);
$('home').onclick = () => api.cmd('home');
$('newtab').onclick = () => api.cmd('new-tab');
$('menu').onclick = () => api.cmd('menu');
$('star').onclick = () => api.cmd('toggle-bookmark');
$('shield').onclick = () => togglePanel('shield');
$('vpn').onclick = () => togglePanel('vpn');
$('dl').onclick = () => togglePanel('downloads');
$('incog-badge').onclick = () => {};
$('vault-badge').onclick = () => api.cmd('vault-lock');
$('update-badge').onclick = () => api.do('update-install');

// ---------- সুরক্ষিত উইন্ডোর লক স্ক্রিন ----------
let lockShown = false;
function showLock(on) {
  if (on === lockShown) return;
  lockShown = on;
  $('lockscreen').hidden = !on;
  if (on) { closePanel(); $('findbar').hidden = true; $('unlock-err').textContent = ''; $('unlock-pass').value = ''; setTimeout(() => $('unlock-pass').focus(), 50); document.title = 'Ittihad Browser — লক করা'; }
}
api.on('vault-locked', (on) => showLock(!!on));
$('unlock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pass = $('unlock-pass').value; if (!pass) return;
  $('unlock-err').textContent = 'যাচাই হচ্ছে…';
  const r = await api.do('vault-unlock', pass);
  $('unlock-pass').value = '';
  if (r && r.ok) showLock(false); else $('unlock-err').textContent = (r && r.error) || 'আনলক করা যায়নি';
});
$('vault-close').onclick = () => { if (confirm('সব সুরক্ষিত উইন্ডো বন্ধ হবে। লগইন ও ট্যাব সংরক্ষিত থাকবে — পরেরবার মাস্টার পাসওয়ার্ড দিয়ে খুললে আবার ফিরে আসবে।')) api.do('vault-close'); };
$('theme').onclick = () => api.cmd('toggle-theme');
$('titlebar').addEventListener('dblclick', (e) => { if (e.target.classList.contains('drag-fill')) api.cmd('win-max'); });

const addr = $('address');
// ঠিকানা বার: পরামর্শ (হিস্টোরি, বুকমার্ক, খোলা ট্যাব, সার্চ) — কিবোর্ড দিয়ে বাছাই
let suggestOpen = false;
let typed = '';
const omniRect = () => { const r = $('omnibox').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; };
$('omnibox').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!addr.value.trim()) return;
  api.cmd('omni-commit', { text: addr.value, alt: false, ctrl: false });
  suggestOpen = false; addr.blur();
});
addr.addEventListener('input', () => {
  typed = addr.value;
  suggestOpen = !!addr.value.trim();
  api.cmd('omni-input', { text: addr.value, rect: omniRect() });
});
addr.addEventListener('focus', () => setTimeout(() => addr.select(), 0));
addr.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== addr) { api.cmd('omni-close'); suggestOpen = false; } }, 180));
addr.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (suggestOpen) { e.preventDefault(); api.cmd('omni-move', e.key === 'ArrowDown' ? 1 : -1); }
  } else if (e.key === 'Enter' && (e.altKey || e.ctrlKey || e.shiftKey)) {
    e.preventDefault();
    if (addr.value.trim()) { api.cmd('omni-commit', { text: addr.value, alt: e.altKey || e.shiftKey, ctrl: e.ctrlKey }); suggestOpen = false; addr.blur(); }
  } else if (e.key === 'Escape') {
    if (suggestOpen) { api.cmd('omni-close'); suggestOpen = false; addr.value = typed; return; }
    addr.value = S ? S.url : ''; addr.blur(); api.cmd('focus-page');
  }
});
api.on('omni-fill', (text) => { addr.value = text; });
api.on('omni-closed', () => { suggestOpen = false; });
$('site-icon').addEventListener('click', () => togglePanel('site'));
$('back').addEventListener('contextmenu', (e) => { e.preventDefault(); api.cmd('history-menu', 'back'); });
$('forward').addEventListener('contextmenu', (e) => { e.preventDefault(); api.cmd('history-menu', 'forward'); });
api.on('bookmark-edit', (url) => { editingBm = url; openPanel('bookmarks'); });
api.on('focus-address', () => { addr.focus(); addr.select(); });
api.on('cmd-bookmark', () => api.cmd('toggle-bookmark'));
api.on('fullscreen', (on) => { $('chrome').hidden = on; if (on) $('panel').hidden = true; else if (panel) $('panel').hidden = false; });

// ---------- পেজে খোঁজা ----------
const findInput = $('find-input');
function openFind() { $('findbar').hidden = false; findInput.focus(); findInput.select(); layout(); if (findInput.value) api.cmd('find', { text: findInput.value }); }
function closeFind() { $('findbar').hidden = true; api.cmd('find-stop'); layout(); api.cmd('focus-page'); }
api.on('find-open', openFind);
findInput.addEventListener('input', () => { if (findInput.value) api.cmd('find', { text: findInput.value }); else { api.cmd('find-stop'); $('find-count').textContent = '0/0'; } });
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') api.cmd('find', { text: findInput.value, next: true, forward: !e.shiftKey });
  if (e.key === 'Escape') closeFind();
});
$('find-next').onclick = () => api.cmd('find', { text: findInput.value, next: true, forward: true });
$('find-prev').onclick = () => api.cmd('find', { text: findInput.value, next: true, forward: false });
$('find-close').onclick = closeFind;
api.on('find-step', (dir) => {
  if ($('findbar').hidden || !findInput.value) { openFind(); return; }
  api.cmd('find', { text: findInput.value, next: true, forward: dir > 0 });
});
api.on('find-result', (r) => { $('find-count').textContent = `${bn(r.active)}/${bn(r.total)}`; });

// ---------- ডাউনলোড ব্যাজ ----------
let DL = [];
api.on('downloads', (list) => {
  DL = list;
  const active = list.filter((d) => d.state === 'progressing');
  const ring = $('dl-ring');
  if (active.length) {
    const tot = active.reduce((a, d) => a + (d.total || 0), 0);
    const rec = active.reduce((a, d) => a + (d.received || 0), 0);
    const pct = tot ? Math.round((rec / tot) * 100) : 10;
    ring.style.background = `conic-gradient(var(--accent) ${pct}%, transparent 0)`;
    ring.style.mask = 'radial-gradient(circle, transparent 12px, #000 13px)';
  } else ring.style.background = 'none';
  if (panel === 'downloads') renderPanel();
});

// ---------- সাইড প্যানেল ----------
api.on('panel', (name) => openPanel(name));
function togglePanel(name) { if (panel === name) closePanel(); else openPanel(name); }
function openPanel(name) {
  panel = name;
  $('panel').hidden = false;
  document.querySelectorAll('.panel-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.panel === name));
  renderPanel();
  layout();
}
function closePanel() { panel = null; $('panel').hidden = true; layout(); }
$('panel-close').onclick = closePanel;
document.querySelectorAll('.panel-tabs button').forEach((b) => (b.onclick = () => openPanel(b.dataset.panel)));

async function renderPanel() {
  const body = $('panel-body');
  const scroll = body.scrollTop;
  const view = await (PANELS[panel] || (() => h('div')))();
  body.textContent = '';
  body.append(view);
  body.scrollTop = scroll;
}

const toggleRow = (title, desc, key, value) => h('div', { class: 'row' },
  h('div', { class: 'grow' }, h('div', {}, title), desc ? h('div', { class: 'muted' }, desc) : null),
  h('input', { type: 'checkbox', class: 'toggle', checked: value, onchange: async (e) => { await api.do('set-setting', { key, value: e.target.checked }); renderPanel(); } }));

let vpnInfo = null; let vpnBusy = false; let editing = null; let editingBm = null;

const PANELS = {
  async shield() {
    const s = await api.get('settings');
    return h('div', {},
      h('div', { class: 'card', style: 'text-align:center' },
        h('div', { class: 'muted' }, 'এই পেজে ব্লক হয়েছে'),
        h('div', { class: 'big' }, bn(S ? S.blockedHere : 0)),
        h('div', { class: 'muted' }, `মোট ব্লক: ${bn(S ? S.blockedTotal : 0)}টি বিজ্ঞাপন ও ট্র্যাকার`),
        S && S.adblock && !S.adblockReady ? h('div', { class: 'muted', style: 'margin-top:6px' }, 'ফিল্টার তালিকা লোড হচ্ছে… (প্রথমবার ইন্টারনেট লাগবে)') : null
      ),
      h('div', { class: 'card' },
        h('h3', {}, 'সুরক্ষা'),
        toggleRow('অ্যাড ও ট্র্যাকার ব্লকার', 'YouTube সহ সব সাইটের বিজ্ঞাপন, পপআপ ও ট্র্যাকার বন্ধ', 'adblock', s.adblock),
        toggleRow('ম্যালওয়্যার ও ফিশিং সুরক্ষা', 'ভাইরাস ছড়ানো ও পাসওয়ার্ড চুরির সাইটে ঢোকার আগে সতর্ক করে', 'safeBrowsing', s.safeBrowsing),
        toggleRow('HTTPS-Only মোড', 'সব সাইট এনক্রিপ্টেড সংযোগে খুলবে', 'httpsOnly', s.httpsOnly),
        toggleRow('থার্ড-পার্টি কুকি ব্লক', 'অন্য সাইটের ট্র্যাকিং কুকি পাঠানো বন্ধ', 'blockThirdPartyCookies', s.blockThirdPartyCookies),
        toggleRow('সিকিউর DNS (DoH)', 'Cloudflare/Google এনক্রিপ্টেড DNS — ISP আপনার ব্রাউজিং দেখতে পায় না', 'secureDns', s.secureDns),
        toggleRow('নোটিফিকেশন অনুরোধ ব্লক', null, 'blockNotifications', s.blockNotifications),
        toggleRow('লোকেশন অনুরোধ ব্লক', null, 'blockLocation', s.blockLocation)
      ),
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn ghost', onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'আপডেট হচ্ছে…'; const ok = await api.do('update-adblock-lists'); e.target.textContent = ok ? 'অ্যাড ফিল্টার আপডেট ✓' : 'আপডেট ব্যর্থ — ইন্টারনেট দেখুন'; } }, 'অ্যাড ফিল্টার আপডেট'),
        h('button', { class: 'btn ghost', onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'আপডেট হচ্ছে…'; const n = await api.do('update-threats'); e.target.textContent = n ? `${bn(n)}টি বিপজ্জনক সাইট তালিকাভুক্ত ✓` : 'আপডেট ব্যর্থ — ইন্টারনেট দেখুন'; } }, 'বিপজ্জনক সাইটের তালিকা আপডেট'))
    );
  },

  async vpn() {
    const v = await api.get('vpn');
    const hero = h('div', { class: 'card vpn-hero', id: 'vpn-hero' });
    const list = h('div', { class: 'card' }, h('h3', {}, 'সার্ভার'));
    for (const srv of v.servers) {
      list.append(h('div', {
        class: 'srv' + (v.activeId === srv.id ? ' sel' : ''),
        onclick: async () => { if (vpnBusy) return; vpnBusy = true; updateVpnHero(); vpnInfo = await api.do('vpn-connect', srv.id); vpnBusy = false; renderPanel(); }
      },
        h('span', { html: svg('vpn') }),
        h('div', { class: 'grow' }, h('div', {}, srv.name), h('div', { class: 'muted' }, `${srv.type.toUpperCase()} · ${srv.host}:${srv.port}`)),
        h('button', { class: 'link', onclick: (e) => { e.stopPropagation(); editing = { ...srv }; renderPanel(); } }, 'এডিট'),
        h('button', { class: 'link', onclick: async (e) => { e.stopPropagation(); await api.do('vpn-delete-server', srv.id); renderPanel(); } }, 'মুছুন')
      ));
    }
    list.append(h('button', { class: 'btn ghost', style: 'margin-top:8px', onclick: () => { editing = { name: '', type: 'socks5', host: '', port: 1080, user: '', pass: '' }; renderPanel(); } }, '+ নতুন সার্ভার যোগ করুন'));

    const wrap = h('div', {}, hero, editing ? serverForm() : list,
      h('div', { class: 'card muted' },
        'VPN চালু থাকলে এই ব্রাউজারের সব ট্রাফিক আপনার নির্বাচিত সার্ভার দিয়ে যায়, DNS-ও সার্ভারের মাধ্যমে হয় এবং WebRTC দিয়ে আসল IP ফাঁস হওয়া বন্ধ থাকে। ',
        'SOCKS5, HTTP, HTTPS প্রক্সি সাপোর্টেড। Tor বা Cloudflare WARP ব্যবহার করতে আগে সেগুলো কম্পিউটারে চালু করুন।'));
    setTimeout(updateVpnHero, 0);
    return wrap;
  },

  async bookmarks() {
    const all = await api.get('bookmarks');
    const listBox = h('div');
    const draw = (q) => {
      listBox.textContent = '';
      all.filter((b) => !q || (b.title + b.url).toLowerCase().includes(q)).forEach((b) => {
        if (editingBm === b.url) {
          const ti = h('input', { class: 'field', value: b.title });
          const ui = h('input', { class: 'field', value: b.url, style: 'margin-top:6px' });
          const save = async () => { await api.do('bookmark-update', { oldUrl: b.url, title: ti.value, url: ui.value }); editingBm = null; renderPanel(); };
          ti.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
          listBox.append(h('div', { class: 'card', style: 'padding:10px' }, h('label', { class: 'lbl', style: 'margin-top:0' }, 'নাম'), ti, h('label', { class: 'lbl' }, 'ঠিকানা'), ui,
            h('div', { style: 'display:flex;gap:6px;margin-top:8px' }, h('button', { class: 'btn', onclick: save }, 'সেভ'), h('button', { class: 'btn ghost', onclick: () => { editingBm = null; renderPanel(); } }, 'বাতিল'))));
          setTimeout(() => { ti.focus(); ti.select(); }, 50);
          return;
        }
        const row = item(b.title, b.url, () => api.do('delete-bookmark', b.url).then(renderPanel));
        row.insertBefore(h('button', { class: 'icon-btn small x', title: 'এডিট', html: '✎', onclick: (e) => { e.stopPropagation(); editingBm = b.url; renderPanel(); } }), row.lastChild);
        listBox.append(row);
      });
      if (!listBox.childNodes.length) listBox.append(h('div', { class: 'muted' }, 'কোনো বুকমার্ক নেই। তারকা (☆) চিহ্নে ক্লিক করে যোগ করুন।'));
    };
    draw('');
    return h('div', {}, h('input', { class: 'field search-small', placeholder: 'বুকমার্কে খুঁজুন', oninput: (e) => draw(e.target.value.toLowerCase()) }), listBox);
  },

  async history() {
    const all = await api.get('history');
    const listBox = h('div');
    const draw = (q) => {
      listBox.textContent = '';
      let day = '';
      for (const it of all) {
        if (q && !(it.title + it.url).toLowerCase().includes(q)) continue;
        const d = new Date(it.time).toLocaleDateString('bn-BD', { weekday: 'long', day: 'numeric', month: 'long' });
        if (d !== day) { day = d; listBox.append(h('div', { class: 'day' }, d)); }
        listBox.append(item(it.title, it.url, () => api.do('delete-history-item', it.time).then(renderPanel),
          new Date(it.time).toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' })));
      }
      if (!listBox.childNodes.length) listBox.append(h('div', { class: 'muted' }, S && S.incognito ? 'ইনকগনিটো মোডে হিস্টোরি সংরক্ষণ হয় না।' : 'হিস্টোরি খালি।'));
    };
    draw('');
    return h('div', {},
      h('input', { class: 'field search-small', placeholder: 'হিস্টোরিতে খুঁজুন', oninput: (e) => draw(e.target.value.toLowerCase()) }),
      h('button', { class: 'btn ghost', style: 'margin-bottom:8px', onclick: async () => { if (confirm('সব হিস্টোরি মুছে ফেলবেন?')) { await api.do('clear-data', { cookies: false }); renderPanel(); } } }, 'সব হিস্টোরি মুছুন'),
      listBox);
  },

  async site() {
    const d = await api.do('site-info');
    if (!d) return h('div', { class: 'muted' }, 'কোনো পেজ খোলা নেই');
    if (d.internal) return h('div', { class: 'card' }, h('h3', {}, 'Ittihad Browser-এর নিজস্ব পেজ'), h('div', { class: 'muted' }, 'এটি ব্রাউজারের ভেতরের পেজ — সম্পূর্ণ নিরাপদ।'));
    const names = { media: 'ক্যামেরা/মাইক', geolocation: 'লোকেশন', notifications: 'নোটিফিকেশন', 'clipboard-read': 'ক্লিপবোর্ড', 'display-capture': 'স্ক্রিন শেয়ার' };
    return h('div', {},
      h('div', { class: 'card' },
        h('h3', {}, d.host),
        h('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:6px;color:' + (d.threat ? 'var(--danger)' : d.secure ? 'var(--accent)' : 'var(--danger)') },
          h('span', { html: svg(d.secure && !d.threat ? 'lock' : 'warn') }),
          h('b', {}, d.threat ? 'বিপজ্জনক সাইট!' : d.secure ? 'সংযোগ নিরাপদ (HTTPS)' : 'সংযোগ নিরাপদ নয় (HTTP)')),
        h('div', { class: 'muted', style: 'margin-top:4px' }, d.secure ? 'এই সাইটে পাঠানো তথ্য (যেমন পাসওয়ার্ড) এনক্রিপ্টেড থাকে।' : 'এই সাইটে পাসওয়ার্ড বা ব্যক্তিগত তথ্য দেবেন না — অন্যরা দেখে ফেলতে পারে।')
      ),
      h('div', { class: 'card' },
        h('div', { class: 'row' }, h('div', { class: 'grow' }, 'ব্লক করা বিজ্ঞাপন ও ট্র্যাকার'), h('b', {}, bn(d.blocked))),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, 'কুকি'), h('b', {}, bn(d.cookies))),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, 'সেভ করা পাসওয়ার্ড'), h('b', {}, bn(d.passwords))),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, 'জুম'), h('b', {}, bn(d.zoom) + '%'), d.zoom !== 100 ? h('button', { class: 'link', onclick: () => { api.cmd('zoom', 'reset'); setTimeout(renderPanel, 200); } }, 'রিসেট') : null)
      ),
      h('div', { class: 'card' },
        h('h3', {}, 'অনুমতি'),
        d.perms.length ? d.perms.map((x) => h('div', { class: 'row' }, h('div', { class: 'grow' }, names[x.perm] || x.perm), h('span', { style: 'color:' + (x.allowed ? 'var(--accent)' : 'var(--danger)') }, x.allowed ? 'অনুমতি আছে' : 'ব্লক করা')))
          : h('div', { class: 'muted' }, 'এই সাইট কোনো বিশেষ অনুমতি চায়নি'),
        d.perms.length ? h('button', { class: 'link', onclick: async () => { await api.do('site-perm-reset', d.origin); renderPanel(); } }, 'অনুমতি রিসেট করুন') : null
      ),
      h('button', { class: 'btn danger', onclick: async () => { if (confirm(d.host + '-এর কুকি ও সাইট ডেটা মুছে ফেলবেন? এই সাইট থেকে লগআউট হয়ে যাবেন।')) { await api.do('site-clear', d.origin); renderPanel(); } } }, 'এই সাইটের ডেটা মুছুন')
    );
  },

  async passwords() {
    const s = await api.get('settings');
    const res = await api.do('passwords-list');
    const formCount = await api.do('form-history-count');
    const ms = await api.do('master-status');
    const toggles = h('div', { class: 'card' },
      toggleRow('পাসওয়ার্ড সেভ করার প্রস্তাব দিন', 'লগইনের পর জিজ্ঞেস করবে; পরের বার নিজে থেকে পূরণ হবে', 'savePasswords', s.savePasswords),
      toggleRow('ফর্মের আগের লেখা পরামর্শ দিন', `সর্বশেষ ৫টি লেখা দেখাবে (${bn(formCount)}টি সংরক্ষিত)`, 'autofillForms', s.autofillForms),
      h('button', { class: 'link', onclick: async () => { if (confirm('ফর্মের সব সংরক্ষিত লেখা মুছে ফেলবেন?')) { await api.do('form-history-clear'); renderPanel(); } } }, 'ফর্মের সংরক্ষিত লেখা মুছুন'));

    // ---- লক অবস্থা ----
    if (res.locked) {
      return h('div', {},
        h('div', { class: 'card lock-card' },
          h('div', { class: 'lock-ic' }, '🔒'),
          h('h3', {}, res.vault ? 'সুরক্ষিত উইন্ডোর পাসওয়ার্ড লক করা' : 'সেভ করা পাসওয়ার্ড লক করা'),
          h('div', { class: 'muted', style: 'margin:6px 0 12px' }, res.hasMaster
            ? `${bn(res.count)}টি পাসওয়ার্ড সুরক্ষিত আছে। দেখতে মাস্টার পাসওয়ার্ড দিন।`
            : `${bn(res.count)}টি পাসওয়ার্ড সেভ আছে। এগুলো সুরক্ষিত রাখতে প্রথমে একটি মাস্টার পাসওয়ার্ড তৈরি করুন।`),
          h('button', { class: 'btn', onclick: async () => { if (await api.do('passwords-unlock')) renderPanel(); } }, res.hasMaster ? 'আনলক করুন' : 'মাস্টার পাসওয়ার্ড তৈরি করুন')),
        toggles);
    }

    // ---- আনলক অবস্থা ----
    const list = res.items;
    const listBox = h('div');
    const draw = (q) => {
      listBox.textContent = '';
      const items = list.filter((p) => !q || (p.origin + p.username).toLowerCase().includes(q));
      if (!items.length) listBox.append(h('div', { class: 'muted' }, list.length ? 'কিছু পাওয়া যায়নি' : 'এখনো কোনো পাসওয়ার্ড সেভ হয়নি।'));
      for (const p of items) {
        const host = p.origin.replace(/^https?:\/\//, '');
        const passEl = h('div', { class: 'u', style: 'font-family:monospace' }, '••••••••');
        let shown = false;
        listBox.append(h('div', { class: 'list-item', style: 'cursor:default;align-items:flex-start' },
          favImg(`${p.origin}/favicon.ico`),
          h('div', { class: 'grow' }, h('div', { class: 't' }, host), h('div', { class: 'u' }, p.username || '(ইউজারনেম নেই)'), passEl),
          h('div', { style: 'display:flex;flex-direction:column;align-items:flex-end' },
            h('button', { class: 'link', onclick: async (e) => {
              shown = !shown;
              if (shown) { const v = await api.do('password-reveal', p.id); if (v && v.error) { renderPanel(); return; } passEl.textContent = v; } else passEl.textContent = '••••••••';
              e.target.textContent = shown ? 'লুকান' : 'দেখুন';
            } }, 'দেখুন'),
            h('button', { class: 'link', onclick: async (e) => { if (await api.do('password-copy', p.id)) e.target.textContent = 'কপি হয়েছে ✓'; else renderPanel(); } }, 'কপি'),
            h('button', { class: 'link', style: 'color:var(--danger)', onclick: async () => { if (confirm(host + '-এর পাসওয়ার্ড মুছে ফেলবেন?')) { await api.do('password-delete', p.id); renderPanel(); } } }, 'মুছুন'))
        ));
      }
    };
    draw('');
    const left = h('span', {}, '');
    const tick = () => { const sec = Math.max(0, res.secondsLeft - Math.round((Date.now() - t0) / 1000)); left.textContent = `${bn(Math.floor(sec / 60))}:${bn(String(sec % 60).padStart(2, '0')).padStart(2, '০')}`; if (!sec && panel === 'passwords') renderPanel(); };
    const t0 = Date.now(); clearInterval(window.__pwTimer); window.__pwTimer = setInterval(() => { if (panel !== 'passwords') return clearInterval(window.__pwTimer); tick(); }, 1000); tick();
    return h('div', {},
      h('div', { class: 'card', style: 'display:flex;align-items:center;gap:10px' },
        h('span', {}, '🔓'), h('div', { class: 'grow' }, h('div', {}, 'আনলক আছে — নিজে থেকে লক হবে ', left, ' পর')),
        h('button', { class: 'btn ghost', onclick: async () => { await api.do('passwords-lock'); renderPanel(); } }, 'এখনই লক')),
      h('input', { class: 'field search-small', placeholder: `সেভ করা পাসওয়ার্ডে খুঁজুন (${bn(list.length)}টি)`, oninput: (e) => draw(e.target.value.toLowerCase()) }),
      listBox,
      res.vault ? null : h('div', { class: 'card', style: 'margin-top:12px' },
        h('h3', {}, 'Chrome থেকে পাসওয়ার্ড আনুন'),
        h('div', { class: 'muted', style: 'margin-bottom:8px' }, 'Chrome-এ: Settings → Passwords → Settings → "Export passwords" → .csv ফাইল দিন। কাজ শেষে .csv ফাইলটি মুছে ফেলবেন।'),
        h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' },
          h('button', { class: 'btn', onclick: async () => { const r = await api.do('passwords-import-csv'); if (r) { alert(r.error || `${bn(r.count)}টি পাসওয়ার্ড আনা হয়েছে। নিরাপত্তার জন্য এখন ফাইলটি মুছে ফেলুন:\n${r.file}`); renderPanel(); } } }, 'CSV থেকে আনুন'),
          h('button', { class: 'btn ghost', onclick: async () => { const r = await api.do('passwords-export-csv'); if (r) alert(r.error || ('সেভ হয়েছে: ' + r.path)); } }, 'এক্সপোর্ট'))),
      h('div', { class: 'card', style: 'margin-top:12px' },
        h('button', { class: 'link', onclick: async () => { if (await api.do('master-change')) alert('মাস্টার পাসওয়ার্ড বদলানো হয়েছে'); } }, ms.set ? 'মাস্টার পাসওয়ার্ড বদলান' : 'মাস্টার পাসওয়ার্ড তৈরি করুন')),
      toggles);
  },

  async tasks() {
    const r = await api.do('task-list');
    const box = h('div', {},
      h('div', { class: 'card' }, h('div', { class: 'muted' }, 'পুরো ব্রাউজারের মোট মেমোরি'), h('div', { class: 'big', style: 'font-size:24px' }, bn(r.total) + ' MB')));
    for (const x of r.rows) {
      box.append(h('div', { class: 'list-item', style: 'cursor:default' },
        h('div', { class: 'grow' }, h('div', { class: 't' }, x.title), h('div', { class: 'u' }, x.sleeping ? 'ঘুমন্ত — মেমোরি ব্যবহার করছে না' : `মেমোরি ${bn(x.mem)} MB · CPU ${bn(x.cpu)}%`)),
        x.sleeping ? null : h('button', { class: 'link', onclick: async () => { await api.do('task-sleep', x.id); renderPanel(); } }, 'ঘুম পাড়ান'),
        x.sleeping ? null : h('button', { class: 'link', style: 'color:var(--danger)', onclick: async () => { await api.do('task-end', x.id); setTimeout(renderPanel, 300); } }, 'বন্ধ করুন')));
    }
    clearTimeout(window.__taskTimer);
    window.__taskTimer = setTimeout(() => { if (panel === 'tasks') renderPanel(); }, 3000);
    return box;
  },

  async downloads() {
    const box = h('div');
    if (!DL.length) box.append(h('div', { class: 'muted' }, 'এখনো কোনো ডাউনলোড নেই। ফাইল আপনার Downloads ফোল্ডারে সেভ হবে।'));
    for (const d of DL) {
      const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
      const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
      const status = d.state === 'completed' ? 'সম্পন্ন · ' + mb(d.total || d.received)
        : d.state === 'cancelled' ? 'বাতিল' : d.state === 'interrupted' ? 'বাধাগ্রস্ত'
        : (d.paused ? 'থামানো · ' : '') + `${mb(d.received)} / ${d.total ? mb(d.total) : '?'}`;
      const act = (op, label) => h('button', { class: 'link', onclick: (e) => { e.stopPropagation(); api.do('download-action', { id: d.id, op }); } }, label);
      box.append(h('div', { class: 'card', style: 'padding:10px' },
        h('div', { class: 't', style: 'font-weight:600;word-break:break-all' }, d.name),
        h('div', { class: 'muted' }, status),
        d.state === 'progressing' ? h('div', { class: 'progress' }, h('i', { style: `width:${pct}%` })) : null,
        h('div', { style: 'margin-top:6px' },
          d.state === 'completed' ? [act('open', 'খুলুন'), act('folder', 'ফোল্ডারে দেখান')] : null,
          d.state === 'progressing' ? [act(d.paused ? 'resume' : 'pause', d.paused ? 'চালু করুন' : 'থামান'), act('cancel', 'বাতিল')] : null)
      ));
    }
    return box;
  },

  async settings() {
    const s = await api.get('settings');
    const ver = await api.get('versions');
    const sel = (key, opts) => h('select', { onchange: (e) => api.do('set-setting', { key, value: e.target.value }) },
      ...opts.map(([v, t]) => h('option', { value: v, selected: s[key] === v }, t)));
    return h('div', {},
      h('div', { class: 'card' },
        h('h3', {}, 'সাধারণ'),
        h('label', { class: 'lbl' }, 'সার্চ ইঞ্জিন'),
        sel('searchEngine', [['google', 'Google'], ['duckduckgo', 'DuckDuckGo (প্রাইভেট)'], ['brave', 'Brave Search (প্রাইভেট)'], ['bing', 'Bing']]),
        h('label', { class: 'lbl' }, 'হোম পেজ'),
        h('input', { class: 'field', value: s.homePage, onchange: (e) => api.do('set-setting', { key: 'homePage', value: e.target.value.trim() || 'ittihad://newtab' }) }),
        toggleRow('বুকমার্ক বার দেখান', 'Ctrl+Shift+B', 'showBookmarksBar', s.showBookmarksBar),
        h('label', { class: 'lbl' }, 'ব্রাউজার চালু হলে'),
        sel('startup', [['continue', 'আগের খোলা ট্যাবগুলো ফিরিয়ে আনুন'], ['newtab', 'নতুন ট্যাব খুলুন'], ['home', 'হোম পেজ খুলুন']]),
        toggleRow('বানান পরীক্ষা (ইংরেজি)', 'ভুল বানানের নিচে লাল দাগ; রাইট-ক্লিকে সংশোধন', 'spellcheck', s.spellcheck !== false),
        toggleRow('ঠিকানা বারে সার্চ পরামর্শ', 'লেখার সময় সার্চ ইঞ্জিন থেকে পরামর্শ আনে', 'searchSuggest', s.searchSuggest !== false)
      ),
      h('div', { class: 'card' },
        h('h3', {}, '🕌 নামাজের সময় ও তারিখ (নতুন ট্যাবে)'),
        toggleRow('নতুন ট্যাবে নামাজের সময় দেখান', null, 'showPrayer', s.showPrayer !== false),
        h('label', { class: 'lbl' }, 'জেলা'),
        sel('prayerCity', Object.entries(CITY_NAMES)),
        h('label', { class: 'lbl' }, 'হিজরি তারিখ সমন্বয় (চাঁদ দেখা অনুযায়ী)'),
        h('select', { onchange: (e) => api.do('set-setting', { key: 'hijriAdjust', value: Number(e.target.value) }) },
          ...[[-2, '−২ দিন'], [-1, '−১ দিন'], [0, 'সমন্বয় নেই'], [1, '+১ দিন'], [2, '+২ দিন']].map(([v, t]) => h('option', { value: v, selected: Number(s.hijriAdjust || 0) === v }, t))),
        h('div', { class: 'muted', style: 'margin-top:6px' }, 'সময় গাণিতিকভাবে হিসাব করা (করাচি পদ্ধতি, হানাফি আসর) — স্থানীয় মসজিদের সময়ের সাথে ১-২ মিনিট পার্থক্য হতে পারে।')
      ),
      h('div', { class: 'card' },
        h('h3', {}, 'চেহারা'),
        h('div', { style: 'display:flex;gap:8px' },
          ...[['light', '☀ লাইট'], ['dark', '🌙 ডার্ক'], ['system', '💻 সিস্টেম']].map(([v, t]) => h('button', { class: 'btn' + (s.theme === v ? '' : ' ghost'), onclick: async () => { await api.do('set-setting', { key: 'theme', value: v }); renderPanel(); } }, t))),
        toggleRow('ওয়েবসাইটগুলোও ডার্ক করুন', 'যেসব সাইটে ডার্ক মোড নেই সেগুলোও ডার্ক দেখাবে (রিস্টার্ট লাগবে)', 'forceDarkPages', s.forceDarkPages),
        h('button', { class: 'link', onclick: () => api.do('relaunch') }, 'এখনই ব্রাউজার রিস্টার্ট করুন')
      ),
      await updateCard(),
      h('div', { class: 'card' },
        h('h3', {}, '🔒 সুরক্ষিত উইন্ডো'),
        h('div', { class: 'muted', style: 'margin-bottom:8px' }, 'গুরুত্বপূর্ণ কন্ট্রোল প্যানেলের জন্য আলাদা উইন্ডো: লগইন সবসময় থাকে, বন্ধ করে খুললে সব ট্যাব ফিরে আসে — কিন্তু মাস্টার পাসওয়ার্ড ছাড়া কেউ দেখতে পারে না। হিস্টোরি, বুকমার্ক, পাসওয়ার্ড ও লগইন এনক্রিপ্টেড। শর্টকাট: Ctrl+Shift+L। ট্যাবে রাইট-ক্লিক → "সেশন সচল রাখুন" দিলে প্যানেল অটো-লগআউট হবে না।'),
        h('button', { class: 'btn', onclick: () => api.do('vault-open') }, 'সুরক্ষিত উইন্ডো খুলুন'),
        toggleRow('আগের ট্যাব ও লগইন ফিরিয়ে আনুন', 'খোলার সময় শেষবারের সব ট্যাব (কন্ট্রোল প্যানেল) লগইনসহ চালু হবে', 'vaultRestoreTabs', s.vaultRestoreTabs !== false),
        toggleRow('স্ক্রিনশট ও স্ক্রিন-শেয়ার থেকে লুকান', 'স্ক্রিনশট, রেকর্ডিং বা মিটিংয়ে স্ক্রিন শেয়ারে উইন্ডোটি কালো দেখাবে (নতুন উইন্ডো থেকে কার্যকর)', 'vaultScreenProtect', s.vaultScreenProtect !== false),
        toggleRow('কম্পিউটার লক/স্লিপ হলে লক করুন', 'Windows+L চাপলে বা কম্পিউটার ঘুমালে সাথে সাথে লক স্ক্রিন', 'vaultLockOnAway', s.vaultLockOnAway !== false),
        h('label', { class: 'lbl' }, 'অব্যবহৃত থাকলে লক স্ক্রিন আসবে (ট্যাব ও লগইন চালু থাকে)'),
        h('select', { onchange: (e) => api.do('set-setting', { key: 'vaultAutoLock', value: Number(e.target.value) }) },
          ...[[5, '৫ মিনিট পর'], [10, '১০ মিনিট পর'], [30, '৩০ মিনিট পর'], [60, '১ ঘণ্টা পর'], [0, 'শুধু উইন্ডো বন্ধ করলে']].map(([v, t]) => h('option', { value: v, selected: Number(s.vaultAutoLock ?? 10) === v }, t))),
        h('button', { class: 'link', style: 'margin-top:8px', onclick: async () => { if (await api.do('master-change')) alert('মাস্টার পাসওয়ার্ড সেট হয়েছে'); } }, 'মাস্টার পাসওয়ার্ড বদলান / তৈরি করুন')
      ),
      await syncCard(),
      h('div', { class: 'card' },
        h('h3', {}, 'Chrome থেকে আনুন ও ফাইলে এক্সপোর্ট'),
        h('div', { class: 'muted', style: 'margin-bottom:8px' }, 'এই কম্পিউটারের Chrome, Edge ও Brave-এর বুকমার্ক ও হিস্টোরি এক ক্লিকে চলে আসবে।'),
        h('button', { class: 'btn', onclick: async (e) => {
          e.target.disabled = true; e.target.textContent = 'আনা হচ্ছে…';
          const r = await api.do('import-browsers');
          e.target.disabled = false;
          e.target.textContent = r.sources.length ? `✓ ${bn(r.bookmarks)}টি বুকমার্ক, ${bn(r.history)}টি হিস্টোরি আনা হয়েছে` : 'এই কম্পিউটারে Chrome/Edge/Brave পাওয়া যায়নি';
          if (r.historyNote && !r.history) alert(r.historyNote);
        } }, 'Chrome থেকে সব আনুন'),
        h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-top:10px' },
          h('button', { class: 'btn ghost', onclick: async () => { const r = await api.do('import-html'); if (r) alert(`${bn(r.bookmarks)}টি নতুন বুকমার্ক যোগ হয়েছে`); } }, 'বুকমার্ক HTML আনুন'),
          h('button', { class: 'btn ghost', onclick: async () => { const r = await api.do('export-html'); if (r) alert('সেভ হয়েছে: ' + r.path); } }, 'বুকমার্ক এক্সপোর্ট'),
          h('button', { class: 'btn ghost', onclick: async () => { const r = await api.do('export-backup'); if (r) alert('ব্যাকআপ সেভ হয়েছে: ' + r.path); } }, 'সব ডেটা ফাইলে এক্সপোর্ট'),
          h('button', { class: 'btn ghost', onclick: async () => { const r = await api.do('import-backup'); if (r) alert(r.error || `ব্যাকআপ ফেরত আনা হয়েছে (${bn(r.bookmarks)}টি নতুন বুকমার্ক)`); } }, 'এক্সপোর্ট ফাইল থেকে আনুন')),
        h('div', { class: 'muted', style: 'margin-top:8px' }, 'Drive ছাড়া হাতে নিতে চাইলে: "সব ডেটা ফাইলে এক্সপোর্ট" → পেনড্রাইভে নিন → অন্য কম্পিউটারে "এক্সপোর্ট ফাইল থেকে আনুন"। (পাসওয়ার্ড এতে থাকে না — সেগুলোর জন্য ওপরের Drive ব্যাকআপ ব্যবহার করুন।)')
      ),
      h('div', { class: 'card' },
        h('h3', {}, 'পারফরম্যান্স'),
        h('label', { class: 'lbl' }, 'মেমোরি সেভার — নিষ্ক্রিয় ট্যাব ঘুমাবে'),
        h('select', { onchange: (e) => api.do('set-setting', { key: 'tabSleepMinutes', value: Number(e.target.value) }) },
          ...[[5, '৫ মিনিট পর'], [10, '১০ মিনিট পর'], [30, '৩০ মিনিট পর'], [60, '১ ঘণ্টা পর'], [0, 'বন্ধ']].map(([v, t]) => h('option', { value: v, selected: s.tabSleepMinutes === v }, t)))
      ),
      h('div', { class: 'card' },
        h('h3', {}, 'প্রাইভেসি'),
        h('button', { class: 'btn danger', onclick: async () => { if (confirm('হিস্টোরি, কুকি, ক্যাশ ও সাইট ডেটা মুছে যাবে। আপনি সব সাইট থেকে লগআউট হয়ে যাবেন। নিশ্চিত?')) { await api.do('clear-data', { cookies: true }); alert('সব ব্রাউজিং ডেটা মুছে ফেলা হয়েছে।'); } } }, 'সব ব্রাউজিং ডেটা মুছুন')
      ),
      h('div', { class: 'card' },
        h('button', { class: 'btn ghost', onclick: async (e) => { await api.do('set-default-browser'); e.target.textContent = 'ডিফল্ট ব্রাউজার হিসেবে সেট করার অনুরোধ পাঠানো হয়েছে ✓'; } }, 'ডিফল্ট ব্রাউজার বানান'),
        h('div', { class: 'muted', style: 'margin-top:10px' }, `Ittihad Browser ${ver.app} · Chromium ${ver.chrome}`),
        h('div', { class: 'muted' }, 'ইত্তিহাদুল উম্মাহ')
      )
    );
  }
};

async function updateCard() {
  const u = await api.do('update-status');
  const msg = {
    idle: 'স্বয়ংক্রিয় আপডেট চালু আছে',
    checking: 'নতুন ভার্সন খোঁজা হচ্ছে…',
    latest: '✓ আপনি সর্বশেষ ভার্সন ব্যবহার করছেন',
    downloading: `নতুন ভার্সন ${u.version} ডাউনলোড হচ্ছে… ${bn(u.progress)}%`,
    ready: `✓ ভার্সন ${u.version} প্রস্তুত — রিস্টার্ট করলেই আপডেট হবে`,
    error: 'আপডেট খোঁজা যায়নি' + (u.error ? ` (${u.error.slice(0, 80)})` : '')
  }[u.status] || '';
  if (u.status === 'downloading' || u.status === 'checking') setTimeout(() => { if (panel === 'settings') renderPanel(); }, 2000);
  return h('div', { class: 'card' },
    h('h3', {}, '⬆ আপডেট'),
    h('div', {}, `বর্তমান ভার্সন: ${u.current}`),
    h('div', { class: 'muted', style: 'margin:4px 0 10px' }, u.packaged ? msg : 'ডেভেলপার মোডে স্বয়ংক্রিয় আপডেট বন্ধ'),
    h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' },
      u.status === 'ready'
        ? h('button', { class: 'btn', onclick: () => api.do('update-install') }, 'এখনই রিস্টার্ট করে আপডেট')
        : h('button', { class: 'btn ghost', disabled: !u.auto, onclick: async () => { await api.do('update-check'); setTimeout(renderPanel, 600); } }, 'আপডেট খুঁজুন'),
      h('button', { class: 'btn ghost', onclick: () => api.do('update-from-file') }, 'ফাইল থেকে আপডেট…')),
    h('div', { class: 'muted', style: 'margin-top:10px' }, 'আপডেটে আপনার পাসওয়ার্ড, বুকমার্ক, হিস্টোরি, সেটিংস ও সুরক্ষিত উইন্ডোর ডেটা অক্ষত থাকে — এগুলো ব্রাউজারের ফাইলে নয়, আলাদা ডেটা-ফোল্ডারে থাকে।'),
    h('button', { class: 'link', onclick: () => api.do('open-data-folder') }, 'ডেটা-ফোল্ডার দেখুন'));
}

async function syncCard() {
  const st = await api.do('sync-status');
  const passInput = h('input', { class: 'field', type: 'password', placeholder: st.hasPass ? '•••••••• (সেট করা আছে — বদলাতে নতুন লিখুন)' : 'সিঙ্ক পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)' });
  const status = h('div', { class: 'muted', style: 'margin-top:8px' },
    st.enabled ? (st.lastError ? '⚠ ' + st.lastError : st.lastSync ? `✓ সর্বশেষ সিঙ্ক: ${new Date(st.lastSync).toLocaleString('bn-BD')} · ${bn(st.devices)}টি কম্পিউটার যুক্ত` : 'সিঙ্ক হচ্ছে…') : 'সিঙ্ক বন্ধ আছে');
  return h('div', { class: 'card' },
    h('h3', {}, '🔄 Ittihad Sync ও দৈনিক ব্যাকআপ (Google Drive)'),
    h('div', { class: 'muted', style: 'margin-bottom:8px' }, 'বুকমার্ক, পাসওয়ার্ড, হিস্টোরি, ফর্মের লেখা ও সেটিংস আপনার সব কম্পিউটারে একই থাকবে। ডেটা আপনার সিঙ্ক পাসওয়ার্ড দিয়ে এনক্রিপ্ট হয়ে Drive-এ থাকে — Google-ও পড়তে পারে না।'),
    h('label', { class: 'lbl' }, '১. সিঙ্ক ফোল্ডার (Google Drive for Desktop-এর ফোল্ডার)'),
    h('div', { style: 'display:flex;gap:6px;align-items:center' },
      h('div', { class: 'field', style: 'display:flex;align-items:center;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1', title: st.folder }, st.folder || 'নির্বাচন করা হয়নি'),
      h('button', { class: 'btn ghost', onclick: async () => { if (await api.do('sync-choose-folder')) renderPanel(); } }, 'বাছাই')),
    h('label', { class: 'lbl' }, '২. সিঙ্ক পাসওয়ার্ড (সব কম্পিউটারে একই দিন — হারালে ডেটা ফেরত পাওয়া যাবে না)'),
    h('div', { style: 'display:flex;gap:6px' }, passInput,
      h('button', { class: 'btn ghost', onclick: async () => { const r = await api.do('sync-set-pass', passInput.value); if (r.error) alert(r.error); else { passInput.value = ''; renderPanel(); } } }, 'সেভ')),
    h('div', { class: 'row', style: 'margin-top:6px' },
      h('div', { class: 'grow' }, h('div', {}, '৩. সিঙ্ক চালু করুন')),
      h('input', { type: 'checkbox', class: 'toggle', checked: st.enabled, onchange: async (e) => {
        if (e.target.checked && (!st.folder || !st.hasPass)) { alert('আগে ফোল্ডার বাছাই করুন ও সিঙ্ক পাসওয়ার্ড সেভ করুন'); e.target.checked = false; return; }
        const r = await api.do('sync-enable', e.target.checked); if (r && r.error) alert(r.error);
        if (r && r.offerRestore) { await api.do('backup-restore', r.offerRestore.file); }
        renderPanel();
      } })),
    status,
    st.enabled ? h('button', { class: 'link', onclick: async (e) => { e.target.textContent = 'সিঙ্ক হচ্ছে…'; const r = await api.do('sync-now'); if (r.error) alert(r.error); renderPanel(); } }, 'এখনই সিঙ্ক করুন') : null,
    await backupSection(st)
  );
}

async function backupSection(st) {
  const b = await api.do('backup-status');
  const listBox = h('div');
  const status = b.lastError ? '⚠ ' + b.lastError
    : b.last ? `✓ সর্বশেষ ব্যাকআপ: ${new Date(b.last).toLocaleString('bn-BD')}` : 'এখনো কোনো ব্যাকআপ নেওয়া হয়নি';
  return h('div', { style: 'border-top:1px solid var(--line);margin-top:12px;padding-top:10px' },
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('div', {}, '💾 দৈনিক স্বয়ংক্রিয় ব্যাকআপ'), h('div', { class: 'muted' }, 'পাসওয়ার্ড, অটোফিল, বুকমার্ক, হিস্টোরি, সেটিংস, সাইটের লগইন ও সুরক্ষিত উইন্ডো — দিনে একবার, ১৪ দিনের কপি থাকে')),
      h('input', { type: 'checkbox', class: 'toggle', checked: b.enabled, onchange: async (e) => { await api.do('backup-enable', e.target.checked); renderPanel(); } })),
    h('div', { class: 'muted', style: 'margin:4px 0 8px' }, b.ready ? status : 'ব্যাকআপের জন্য ওপরের সিঙ্ক ফোল্ডার ও সিঙ্ক পাসওয়ার্ড সেট করুন'),
    h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' },
      h('button', { class: 'btn ghost', disabled: !b.ready, onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'ব্যাকআপ হচ্ছে…'; const r = await api.do('backup-now'); if (!r.ok) alert(r.error); renderPanel(); } }, 'এখনই ব্যাকআপ নিন'),
      h('button', { class: 'btn ghost', disabled: !b.ready, onclick: async () => {
        const list = await api.do('backup-list');
        listBox.textContent = '';
        if (!list.length) { listBox.append(h('div', { class: 'muted', style: 'margin-top:8px' }, 'এই ফোল্ডারে কোনো ব্যাকআপ পাওয়া যায়নি')); return; }
        listBox.append(h('div', { class: 'lbl' }, 'কোন ব্যাকআপ থেকে ফেরত আনবেন?'));
        for (const x of list.slice(0, 20)) {
          listBox.append(h('div', { class: 'list-item', onclick: () => api.do('backup-restore', x.file) },
            h('div', { class: 'grow' },
              h('div', { class: 't' }, `${new Date(x.time).toLocaleString('bn-BD')} · ${x.deviceName}${x.mine ? ' (এই কম্পিউটার)' : ''}`),
              h('div', { class: 'u' }, `পাসওয়ার্ড ${bn(x.counts.passwords)} · বুকমার্ক ${bn(x.counts.bookmarks)} · হিস্টোরি ${bn(x.counts.history)} · লগইন ${bn(x.counts.cookies)}`)),
            h('span', { class: 'link' }, 'ফেরত আনুন')));
        }
      } }, 'ব্যাকআপ থেকে ফেরত আনুন')),
    listBox
  );
}

function item(title, url, onDelete, meta) {
  let host = ''; try { host = new URL(url).hostname; } catch (_) {}
  return h('div', { class: 'list-item', title: url, onclick: (e) => api.do('open', url) },
    favImg(host ? `https://${host}/favicon.ico` : ''),
    h('div', { class: 'grow' }, h('div', { class: 't' }, title || url), h('div', { class: 'u' }, (meta ? meta + ' · ' : '') + host)),
    h('button', { class: 'icon-btn small x', title: 'মুছুন', html: svg('close'), onclick: (e) => { e.stopPropagation(); onDelete(); } }));
}

function updateVpnHero() {
  const hero = $('vpn-hero'); if (!hero || !S) return;
  const on = S.vpn.connected;
  hero.textContent = '';
  hero.append(...[
    h('button', {
      class: 'power' + (on ? ' on' : '') + (vpnBusy ? ' busy' : ''), html: svg('power'), title: on ? 'বিচ্ছিন্ন করুন' : 'সংযুক্ত করুন',
      onclick: async () => {
        if (vpnBusy) return;
        const v = await api.get('vpn');
        vpnBusy = true; updateVpnHero();
        if (on) { await api.do('vpn-disconnect'); vpnInfo = null; }
        else {
          const id = v.activeId || (v.servers[0] && v.servers[0].id);
          if (!id) { vpnBusy = false; editing = { name: '', type: 'socks5', host: '', port: 1080, user: '', pass: '' }; renderPanel(); return; }
          vpnInfo = await api.do('vpn-connect', id);
        }
        vpnBusy = false; renderPanel();
      }
    }),
    h('div', { style: 'font-size:16px;font-weight:700' }, vpnBusy ? 'সংযোগ হচ্ছে…' : on ? 'সুরক্ষিত — VPN সংযুক্ত' : 'VPN সংযুক্ত নয়'),
    h('div', { class: 'muted' }, on ? S.vpn.server : 'সংযুক্ত করতে বোতামে চাপুন'),
    vpnInfo ? h('div', { class: 'muted', style: 'margin-top:8px' }, vpnInfo.ok ? `আপনার দৃশ্যমান IP: ${vpnInfo.ip}${vpnInfo.country ? ' · ' + vpnInfo.country : ''}${vpnInfo.city ? ', ' + vpnInfo.city : ''}` : vpnInfo.error) : null,
    h('button', { class: 'link', style: 'margin-top:6px', onclick: async () => { vpnInfo = { ok: true, ip: 'যাচাই হচ্ছে…' }; updateVpnHero(); vpnInfo = await api.do('vpn-check'); updateVpnHero(); } }, 'IP যাচাই করুন')
  ].filter(Boolean));
}

function serverForm() {
  const f = editing;
  const inp = (key, label, type = 'text') => [h('label', { class: 'lbl' }, label), h('input', { class: 'field', type, value: f[key] ?? '', oninput: (e) => (f[key] = e.target.value) })];
  return h('div', { class: 'card' },
    h('h3', {}, f.id ? 'সার্ভার এডিট' : 'নতুন সার্ভার'),
    ...inp('name', 'নাম (যেমন: সিঙ্গাপুর সার্ভার)'),
    h('label', { class: 'lbl' }, 'ধরন'),
    h('select', { onchange: (e) => (f.type = e.target.value) }, ...[['socks5', 'SOCKS5'], ['socks4', 'SOCKS4'], ['http', 'HTTP'], ['https', 'HTTPS']].map(([v, t]) => h('option', { value: v, selected: f.type === v }, t))),
    ...inp('host', 'হোস্ট / IP'),
    ...inp('port', 'পোর্ট', 'number'),
    ...inp('user', 'ইউজারনেম (ঐচ্ছিক — শুধু HTTP/HTTPS)'),
    ...inp('pass', 'পাসওয়ার্ড (ঐচ্ছিক)', 'password'),
    h('div', { style: 'display:flex;gap:8px;margin-top:12px' },
      h('button', { class: 'btn', onclick: async () => {
        if (!f.host || !f.port) { alert('হোস্ট ও পোর্ট দিন'); return; }
        f.name = f.name || `${f.host}:${f.port}`;
        await api.do('vpn-save-server', f); editing = null; renderPanel();
      } }, 'সেভ করুন'),
      h('button', { class: 'btn ghost', onclick: () => { editing = null; renderPanel(); } }, 'বাতিল'))
  );
}

layout();
