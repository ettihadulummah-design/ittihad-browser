const $ = (id) => document.getElementById(id);
let mode = 'verify';

window.lock.onInit((d) => {
  mode = d.mode;
  document.body.classList.toggle('dark', !!d.dark);
  document.body.classList.toggle('vault', !!d.vault);
  $('title').textContent = d.title;
  $('msg').textContent = d.message || '';
  $('oldBox').hidden = mode !== 'change';
  $('p2Box').hidden = mode === 'verify';
  $('warn').hidden = mode === 'verify';
  $('forgot').hidden = mode !== 'verify';
  $('l1').textContent = mode === 'verify' ? 'মাস্টার পাসওয়ার্ড' : 'নতুন মাস্টার পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর, অক্ষর ও সংখ্যা)';
  $('ok').textContent = mode === 'verify' ? 'আনলক' : 'সেভ করুন';
  (mode === 'change' ? $('old') : $('p1')).focus();
});

window.lock.onError((msg) => {
  $('err').textContent = msg;
  $('ok').disabled = false;
  $('p1').select();
});

function submit() {
  $('err').textContent = '';
  if (mode !== 'verify' && $('p1').value !== $('p2').value) { $('err').textContent = 'দুইবার লেখা পাসওয়ার্ড মেলেনি'; return; }
  if (!$('p1').value) return;
  $('ok').disabled = true;
  $('err').textContent = 'যাচাই হচ্ছে…';
  window.lock.submit({ old: $('old').value, pass: $('p1').value });
}

$('f').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
$('ok').addEventListener('click', submit);
$('cancel').addEventListener('click', () => window.lock.cancel());
$('forgot').addEventListener('click', () => window.lock.forgot());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.lock.cancel();
  if (e.key === 'Enter') { e.preventDefault(); submit(); }
});
