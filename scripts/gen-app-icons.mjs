// Renders the app icon (taiji with a speech bubble in its centre) to every
// Android launcher PNG, and the iOS/desktop/web icons. Run: node scripts/gen-app-icons.mjs
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import pngToIco from 'png-to-ico';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The app's two colors: mine and from others (main.css: --accent, --incoming).
const VIOLET = '#7c3aed';
const YELLOW = '#ffc52e';
const CREAM = '#faf3ea';

// Taiji on a 1000x1000 disc centred at (500,500). `a` = upper/left colour, `b` = the other.
const taiji = (a, b) => `
  <circle cx="500" cy="500" r="500" fill="${a}"/>
  <path d="M500 0 A500 500 0 0 1 500 1000 A250 250 0 0 1 500 500 A250 250 0 0 0 500 0 Z" fill="${b}"/>
  <circle cx="500" cy="250" r="62" fill="${b}"/>
  <circle cx="500" cy="750" r="62" fill="${a}"/>`;

// Speech bubble in the centre of the disc; tail points down-left, inside the disc.
const BUBBLE = 'M350 372 h300 a60 60 0 0 1 60 60 v96 a60 60 0 0 1 -60 60 h-170 l-95 75 v-75 h-35 a60 60 0 0 1 -60 -60 v-96 a60 60 0 0 1 60 -60 z';
const disc = `
  <defs><clipPath id="b"><path d="${BUBBLE}"/></clipPath></defs>
  ${taiji(VIOLET, YELLOW)}
  <path d="${BUBBLE}" fill="${CREAM}" stroke="${CREAM}" stroke-width="44" stroke-linejoin="round"/>
  <g clip-path="url(#b)">${taiji(YELLOW, VIOLET)}</g>`;

// Layers: `scale` = disc diameter as a fraction of the canvas.
const svg = (size, { scale, bg, radius }) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  ${bg ? `<rect width="${size}" height="${size}" rx="${radius}" fill="${bg}"/>` : ''}
  <g transform="translate(${(size * (1 - scale)) / 2} ${(size * (1 - scale)) / 2}) scale(${(size * scale) / 1000})">${disc}</g></svg>`;

const root = path.resolve(import.meta.dirname, '..');
const res = path.join(root, 'android/app/src/main/res');
const dens = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function render(size, opts, out) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:transparent">${svg(size, opts)}</body>`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out, omitBackground: !opts.opaque });
}

const iosAssets = path.join(root, 'platforms/ios/Assets.xcassets');
await render(1024, { scale: 0.86, bg: CREAM, radius: 0, opaque: true },
  path.join(iosAssets, 'AppIcon.appiconset/AppIcon.png'));
for (const scale of [2, 3]) {
  await render(112 * scale, { scale: 1 }, path.join(iosAssets, `LaunchLogo.imageset/LaunchLogo@${scale}x.png`));
}
if (process.argv.includes('--ios')) {
  await browser.close();
  process.exit(0);
}

for (const [d, px] of Object.entries(dens)) {
  const dir = path.join(res, `mipmap-${d}`);
  await render(px * 2.25, { scale: 0.62 }, path.join(dir, 'ic_launcher_foreground.png')); // 108dp adaptive layer
  await render(px, { scale: 1, bg: CREAM, radius: px * 0.12 }, path.join(dir, 'ic_launcher.png'));
  await render(px, { scale: 1 }, path.join(dir, 'ic_launcher_round.png'));
}
// The picture while the app starts (drawable/launch_screen.xml).
await render(512, { scale: 1 }, path.join(res, 'drawable-nodpi/launch_logo.png'));
await render(1024, { scale: 0.86, bg: CREAM, radius: 224 }, path.join(root, 'assets/icon/app-icon-1024.png'));
await render(1024, { scale: 1 }, path.join(root, 'assets/icon/app-icon-1024-transparent.png'));
// Play Console's Store listing "App icon" slot: 512x512, full-bleed (opaque corners — Play
// doesn't crop/mask the listing icon itself, so a self-contained rounded-square treatment like
// this one is fine, same style as app-icon-1024.png above, just Play's own exact required size).
await render(512, { scale: 0.86, bg: CREAM, radius: 112 }, path.join(root, 'assets/icon/play-store-icon-512.png'));
// Play Console's feature graphic.
await page.setViewportSize({ width: 1024, height: 500 });
await page.setContent(`<body style="margin:0;width:1024px;height:500px;background:${CREAM};display:flex;align-items:center;font-family:Helvetica,Arial,sans-serif">
  <svg width="420" height="420" viewBox="0 0 1000 1000" style="margin:0 66px 0 46px">${disc}</svg>
  <div><div style="font-size:80px;font-weight:700;color:${VIOLET};line-height:1">IinPublic</div>
  <div style="font-size:34px;font-weight:700;color:#6b4a00;margin-top:20px">Build your digital you.</div>
  <div style="font-size:24px;color:#4b4759;margin-top:14px">Answer once. Your chatbot repeats you.</div></div></body>`);
await page.screenshot({ path: path.join(root, 'assets/icon/play-store-feature-graphic-1024x500.png') });

// favicon.ico: PNG pictures in one .ico file.
const frames = [];
for (const size of [16, 32, 48, 256]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:transparent">${svg(size, { scale: 1 })}</body>`);
  frames.push({ size, png: await page.screenshot({ omitBackground: true }) });
}
const header = Buffer.alloc(6 + 16 * frames.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);
let offset = header.length;
frames.forEach(({ size, png }, index) => {
  const at = 6 + 16 * index;
  header.writeUInt8(size % 256, at);
  header.writeUInt8(size % 256, at + 1);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(png.length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += png.length;
});
fs.writeFileSync(path.join(root, 'public/favicon.ico'), Buffer.concat([header, ...frames.map((frame) => frame.png)]));

// The desktop app: Linux (.png), Windows (.ico), macOS (.icns; only a Mac can write that one).
const desktop = path.join(root, 'platforms/desktop/resources');
const tile = (size) => ({ scale: 0.86, bg: CREAM, radius: size * 0.21875 }); // as app-icon-1024.png
await render(1024, tile(1024), path.join(desktop, 'icon.png'));
const pictures = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-icons-'));
try {
  const windows = [16, 32, 48, 64, 128, 256].map((size) => ({ size, file: path.join(pictures, `win-${size}.png`) }));
  for (const { size, file } of windows) await render(size, tile(size), file);
  fs.writeFileSync(path.join(desktop, 'icon.ico'), await pngToIco(windows.map(({ file }) => file)));
  if (process.platform === 'darwin') {
    const iconset = path.join(pictures, 'icon.iconset');
    for (const size of [16, 32, 128, 256, 512]) {
      await render(size, tile(size), path.join(iconset, `icon_${size}x${size}.png`));
      await render(size * 2, tile(size * 2), path.join(iconset, `icon_${size}x${size}@2x.png`));
    }
    execFileSync('iconutil', ['-c', 'icns', '-o', path.join(desktop, 'icon.icns'), iconset]);
  } else console.log('not on a Mac: platforms/desktop/resources/icon.icns is unchanged');
} finally {
  fs.rmSync(pictures, { recursive: true, force: true });
}
await browser.close();
console.log('done');
