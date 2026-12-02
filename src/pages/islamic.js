// ============================================================
//  নামাজের সময় (অফলাইন গণনা) ও বাংলা/হিজরি তারিখ
//  পদ্ধতি: করাচি (University of Islamic Sciences) — ফজর ও এশা ১৮°, আসর হানাফি।
//  বাংলাদেশে ইসলামিক ফাউন্ডেশনও এই পদ্ধতি অনুসরণ করে।
// ============================================================
(function (root) {
  const CITIES = {
    dhaka: [23.8103, 90.4125], chattogram: [22.3569, 91.7832], sylhet: [24.8949, 91.8687], rajshahi: [24.3745, 88.6042],
    khulna: [22.8456, 89.5403], barishal: [22.7010, 90.3535], rangpur: [25.7439, 89.2752], mymensingh: [24.7471, 90.4203],
    cumilla: [23.4607, 91.1809], narayanganj: [23.6238, 90.5000], gazipur: [23.9999, 90.4203], coxsbazar: [21.4272, 92.0058],
    bogura: [24.8465, 89.3773], jashore: [23.1664, 89.2081], noakhali: [22.8696, 91.0995], feni: [23.0159, 91.3976],
    brahmanbaria: [23.9571, 91.1119], tangail: [24.2513, 89.9167], dinajpur: [25.6217, 88.6354], kishoreganj: [24.4449, 90.7766]
  };
  const rad = (d) => d * Math.PI / 180, deg = (r) => r * 180 / Math.PI;
  const sin = (d) => Math.sin(rad(d)), cos = (d) => Math.cos(rad(d)), tan = (d) => Math.tan(rad(d));
  const asin = (x) => deg(Math.asin(x)), acos = (x) => deg(Math.acos(x)), atan2 = (y, x) => deg(Math.atan2(y, x)), acot = (x) => deg(Math.atan(1 / x));
  const fix = (a, b) => { a = a - b * Math.floor(a / b); return a < 0 ? a + b : a; };

  function julian(y, m, d) {
    if (m <= 2) { y -= 1; m += 12; }
    const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
  }
  function sunPos(jd) {
    const D = jd - 2451545.0;
    const g = fix(357.529 + 0.98560028 * D, 360), q = fix(280.459 + 0.98564736 * D, 360);
    const L = fix(q + 1.915 * sin(g) + 0.020 * sin(2 * g), 360);
    const e = 23.439 - 0.00000036 * D;
    const RA = atan2(cos(e) * sin(L), cos(L)) / 15;
    return { decl: asin(sin(e) * sin(L)), eqt: q / 15 - fix(RA, 24) };
  }

  function prayerTimes(date, lat, lng, tz) {
    const jd = julian(date.getFullYear(), date.getMonth() + 1, date.getDate()) - lng / (15 * 24);
    const midDay = (t) => fix(12 - sunPos(jd + t).eqt, 24);
    const angleTime = (angle, t, ccw) => {
      const decl = sunPos(jd + t).decl, noon = midDay(t);
      const T = acos((-sin(angle) - sin(decl) * sin(lat)) / (cos(decl) * cos(lat))) / 15;
      return noon + (ccw ? -T : T);
    };
    const asrTime = (factor, t) => { const decl = sunPos(jd + t).decl; return angleTime(-acot(factor + tan(Math.abs(lat - decl))), t); };
    // দুই ধাপে নির্ভুলতা বাড়ানো
    let t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, maghrib: 18, isha: 18 };
    for (let i = 0; i < 2; i++) {
      const f = (h) => h / 24;
      t = {
        fajr: angleTime(18, f(t.fajr), true), sunrise: angleTime(0.833, f(t.sunrise), true), dhuhr: midDay(f(t.dhuhr)),
        asr: asrTime(2, f(t.asr)), maghrib: angleTime(0.833, f(t.maghrib)), isha: angleTime(18, f(t.isha))
      };
    }
    const adj = (h) => h + tz - lng / 15;
    const out = {};
    for (const k of Object.keys(t)) out[k] = adj(t[k]);
    out.dhuhr += 1 / 60;          // জোহর: সূর্য হেলার পর ১ মিনিট সতর্কতা
    out.maghrib += 1 / 60;        // মাগরিব: সূর্যাস্তের পর ১ মিনিট সতর্কতা
    return out;
  }

  // ঘণ্টা (দশমিক) → Date
  function toDate(base, h) { const d = new Date(base); d.setHours(0, 0, 0, 0); d.setTime(d.getTime() + Math.round(h * 60) * 60000); return d; }

  // বাংলা তারিখ — বাংলাদেশের সংশোধিত বঙ্গাব্দ (২০১৯): বৈশাখ–আশ্বিন ৩১ দিন, কার্তিক–মাঘ ও চৈত্র ৩০, ফাল্গুন ২৯ (অধিবর্ষে ৩০)
  const BN_MONTHS = ['বৈশাখ', 'জ্যৈষ্ঠ', 'আষাঢ়', 'শ্রাবণ', 'ভাদ্র', 'আশ্বিন', 'কার্তিক', 'অগ্রহায়ণ', 'পৌষ', 'মাঘ', 'ফাল্গুন', 'চৈত্র'];
  function banglaDate(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    let y = d.getFullYear();
    let start = new Date(y, 3, 14);
    if (d < start) { y -= 1; start = new Date(y, 3, 14); }
    const leap = (yy) => (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0;
    const lens = [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, leap(y + 1) ? 30 : 29, 30];
    let days = Math.round((d - start) / 86400000);
    let m = 0;
    while (m < 11 && days >= lens[m]) { days -= lens[m]; m++; }
    const bn = (n) => Number(n).toLocaleString('bn-BD', { useGrouping: false });
    return { day: bn(days + 1), month: BN_MONTHS[m], year: bn(y - 593) };
  }

  function hijriDate(date, adjust) {
    const d = new Date(date.getTime() + (adjust || 0) * 86400000);
    const parts = new Intl.DateTimeFormat('bn-BD-u-ca-islamic-umalqura', { day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(d);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
    return { day: get('day'), month: get('month'), year: get('year') };
  }

  root.IttihadIslamic = { CITIES, prayerTimes, toDate, banglaDate, hijriDate };
  if (typeof module !== 'undefined') module.exports = root.IttihadIslamic;
})(typeof window !== 'undefined' ? window : globalThis);
