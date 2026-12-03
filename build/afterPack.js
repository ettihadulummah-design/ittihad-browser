// ইনস্টলার বানানোর সময় Electron-এর নিরাপত্তা "ফিউজ" চালু করা হয়:
//  • কুকি এনক্রিপশন — লগইন কুকি ডিস্কে Windows (DPAPI) দিয়ে এনক্রিপ্টেড থাকে
//  • RunAsNode ও Node ডিবাগ অপশন বন্ধ — অন্য প্রোগ্রাম ব্রাউজারকে অপব্যবহার করতে পারে না
const path = require('path');
const fs = require('fs');

exports.default = async function afterPack(ctx) {
  let fuses;
  try { fuses = require('@electron/fuses'); } catch (e) { console.warn('  • @electron/fuses পাওয়া যায়নি — ফিউজ বাদ'); return; }
  const { flipFuses, FuseVersion, FuseV1Options } = fuses;
  const dir = ctx.appOutDir;
  let exe;
  if (ctx.electronPlatformName === 'win32') { const all = fs.readdirSync(dir); exe = all.find((f) => /^IttihadBrowser\.exe$/i.test(f)) || all.find((f) => /\.exe$/i.test(f) && !/uninstall|elevate/i.test(f)); }
  else if (ctx.electronPlatformName === 'darwin') exe = fs.readdirSync(dir).find((f) => f.endsWith('.app'));
  else exe = ctx.packager.executableName;
  if (!exe) { console.warn('  • এক্সিকিউটেবল পাওয়া যায়নি — ফিউজ বাদ'); return; }
  await flipFuses(path.join(dir, exe), {
    version: FuseVersion.V1,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false
  });
  console.log('  • নিরাপত্তা ফিউজ চালু হয়েছে:', exe);
};
