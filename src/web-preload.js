// প্রতিটি ওয়েবপেজের আগে চলে: navigator.userAgentData-তে "Google Chrome" যোগ করে,
// যাতে WhatsApp Web-এর মতো সাইট ব্রাউজারকে Chrome হিসেবে চেনে।
const { webFrame } = require('electron');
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
