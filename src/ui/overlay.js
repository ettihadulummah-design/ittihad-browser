// ঠিকানা বারের পরামর্শ, লিংকের ঠিকানা (স্ট্যাটাস) ও নোটিফিকেশন — পেজের ওপরে ভাসমান স্তর
const api = window.ittihad;
const root = document.getElementById('root');
const ICON = {
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>',
  tab: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/></svg>',
  url: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>'
};

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

// খোঁজা শব্দ বোল্ড করে দেখানো (নিরাপদভাবে, HTML ছাড়া)
function highlight(text, q) {
  const span = el('span', 't');
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) { span.textContent = text; return span; }
  span.append(document.createTextNode(text.slice(0, i)), el('b', null, text.slice(i, i + q.length)), document.createTextNode(text.slice(i + q.length)));
  return span;
}

function render(d) {
  document.body.classList.toggle('dark', !!d.dark);
  root.textContent = '';
  if (d.mode === 'suggest') {
    const box = el('div', 'box');
    d.items.forEach((it, i) => {
      const row = el('div', 'it' + (i === d.index ? ' sel' : ''));
      const ic = el('span', 'ic');
      if ((it.type === 'history' || it.type === 'bookmark' || it.type === 'tab') && it.favicon) {
        const img = document.createElement('img'); img.src = it.favicon; img.onerror = () => { ic.innerHTML = ICON[it.type]; }; ic.append(img);
      } else ic.innerHTML = ICON[it.type] || ICON.url;
      row.append(ic, highlight(it.title, d.query));
      if (it.sub) row.append(el('span', 's' + (it.type === 'search' ? '' : ' link'), (it.type === 'search' ? '' : ' — ') + it.sub));
      if (it.type === 'tab') row.append(el('span', 'tag', 'ট্যাবে যান'));
      if (it.type === 'bookmark') row.append(el('span', 'tag', 'বুকমার্ক'));
      row.addEventListener('mousedown', (e) => { e.preventDefault(); api.cmd('omni-pick', i); });
      row.addEventListener('mousemove', () => { if (i !== d.index) api.cmd('omni-hover', i); });
      box.append(row);
    });
    root.append(box);
  } else if (d.mode === 'status') {
    root.append(el('div', 'status', d.text));
  } else if (d.mode === 'toast') {
    const t = el('div', 'toast');
    t.append(el('span', null, d.icon || '✓'), el('span', 'msg', d.text));
    if (d.action) t.append(el('span', 'act', d.action));
    t.addEventListener('mousedown', () => api.cmd('toast-click'));
    root.append(t);
  }
}

api.on('ov', render);
