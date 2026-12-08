'use strict';
// Styled HD QR per the owner's qr-code-styling options (options.json):
// white extra-rounded dots + extra-rounded corner squares on black, centre COR logo,
// errorCorrectionLevel H, hideBackgroundDots under the logo, logo size 0.4.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const sharp = require('sharp');

const LOGO_PATH = path.join(__dirname, '../../public/qr-logo-512.png'); // 512px logo: the 4000px original made every render ~7-10x slower (measured 950ms -> ~100ms at 1024px output)
let logoB64 = null;
function logoDataUri() {
  if (!logoB64) logoB64 = 'data:image/png;base64,' + fs.readFileSync(LOGO_PATH).toString('base64');
  return logoB64;
}

function inFinder(x, y, n) {
  return (x < 8 && y < 8) || (x >= n - 8 && y < 8) || (x < 8 && y >= n - 8);
}
function finderOrigins(n) { return [[0, 0], [n - 7, 0], [0, n - 7]]; }

// Rounded-rect path with per-corner radii (module-relative units).
function roundedRectPath(x, y, w, h, rTL, rTR, rBR, rBL) {
  return [
    `M ${x + rTL} ${y}`,
    `H ${x + w - rTR}`, rTR ? `A ${rTR} ${rTR} 0 0 1 ${x + w} ${y + rTR}` : `L ${x + w} ${y}`,
    `V ${y + h - rBR}`, rBR ? `A ${rBR} ${rBR} 0 0 1 ${x + w - rBR} ${y + h}` : `L ${x + w} ${y + h}`,
    `H ${x + rBL}`, rBL ? `A ${rBL} ${rBL} 0 0 1 ${x} ${y + h - rBL}` : `L ${x} ${y + h}`,
    `V ${y + rTL}`, rTL ? `A ${rTL} ${rTL} 0 0 1 ${x + rTL} ${y}` : `L ${x} ${y}`,
    'Z'
  ].join(' ');
}

function buildSvg(data, sizePx, logoScale = 0.28, cornerScale = 1) {
  const qr = QRCode.create(data, { errorCorrectionLevel: 'H' });
  const n = qr.modules.size;
  const bits = qr.modules.data;
  const at = (x, y) => (x < 0 || y < 0 || x >= n || y >= n) ? 0 : bits[y * n + x];
  const cell = sizePx / n;
  const logoSize = sizePx * logoScale;
  const logoMin = (sizePx - logoSize) / 2, logoMax = logoMin + logoSize;
  const underLogo = (x, y) => {
    const cx = (x + 0.5) * cell, cy = (y + 0.5) * cell;
    return cx > logoMin && cx < logoMax && cy > logoMin && cy < logoMax;
  };
  const R = 0.5; // extra-rounded corner radius, in cells
  let dots = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!at(x, y) || inFinder(x, y, n) || underLogo(x, y)) continue;
    const up = at(x, y - 1), dn = at(x, y + 1), lf = at(x - 1, y), rt = at(x + 1, y);
    // corner is rounded only when both neighbouring sides are empty (qr-code-styling extra-rounded)
    const rTL = (!up && !lf) ? R : 0, rTR = (!up && !rt) ? R : 0, rBR = (!dn && !rt) ? R : 0, rBL = (!dn && !lf) ? R : 0;
    dots += roundedRectPath(x, y, 1, 1, rTL, rTR, rBR, rBL);
  }
  let finders = '';
  for (const [fx, fy] of finderOrigins(n)) {
    // Corner (finder) squares scale around their own centre; cornerScale 1 = standard size.
    const cs = cornerScale, cx = fx + 3.5, cy = fy + 3.5;
    const o = 7 * cs, i5 = 5 * cs, i3 = 3 * cs;
    finders += roundedRectPath(cx - o / 2, cy - o / 2, o, o, 2 * cs, 2 * cs, 2 * cs, 2 * cs) + roundedRectPath(cx - i5 / 2, cy - i5 / 2, i5, i5, 1.4 * cs, 1.4 * cs, 1.4 * cs, 1.4 * cs);
    finders += roundedRectPath(cx - i3 / 2, cy - i3 / 2, i3, i3, 1 * cs, 1 * cs, 1 * cs, 1 * cs);
  }
  // Background is ALWAYS transparent (owner's rule): only the white dots, finder squares and the logo are drawn.
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${n} ${n}">` +
    `<path d="${dots}" fill="#ffffff"/>` +
    `<path d="${finders}" fill="#ffffff" fill-rule="evenodd"/>` +
    `<image href="${logoDataUri()}" x="${logoMin / cell}" y="${logoMin / cell}" width="${logoSize / cell}" height="${logoSize / cell}" preserveAspectRatio="none"/>` +
    `</svg>`;
  return svg;
}

async function styledQrPng(data, sizePx = 1600, logoScale = 0.28, cornerScale = 1) {
  const svg = buildSvg(data, sizePx, logoScale, cornerScale);
  return sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = { styledQrPng, buildSvg };

// ---- Fluid/blob style v2: full-width modules; convex corners fully rounded, concave
// corners filleted with discs at grid points, slight diagonal bridges. Module centres are
// never touched, so the sampling grid stays exact — melted look, scanner-safe geometry.
function buildFluidSvg(data, sizePx, logoScale = 0.28) {
  const qr = QRCode.create(data, { errorCorrectionLevel: 'H' });
  const n = qr.modules.size; const bits = qr.modules.data;
  const at = (x, y) => (x < 0 || y < 0 || x >= n || y >= n) ? 0 : bits[y * n + x];
  const cell = sizePx / n; const logoSize = sizePx * logoScale;
  const logoMin = (sizePx - logoSize) / 2, logoMax = logoMin + logoSize;
  const underLogo = (x, y) => { const cx = (x + 0.5) * cell, cy = (y + 0.5) * cell; return cx > logoMin && cx < logoMax && cy > logoMin && cy < logoMax; };
  const active = (x, y) => at(x, y) && !inFinder(x, y, n) && !underLogo(x, y);
  const R = 0.5;
  let dots = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!active(x, y)) continue;
    const up = active(x, y - 1), dn = active(x, y + 1), lf = active(x - 1, y), rt = active(x + 1, y);
    const rTL = (!up && !lf) ? R : 0, rTR = (!up && !rt) ? R : 0, rBR = (!dn && !rt) ? R : 0, rBL = (!dn && !lf) ? R : 0;
    dots += roundedRectPath(x, y, 1, 1, rTL, rTR, rBR, rBL);
  }
  // Fillet discs at grid corners: L (2 adjacent) and T (3) patterns get a full disc;
  // checkerboard (2 diagonal) gets a small bridge disc.
  let discs = '';
  for (let gy = 0; gy <= n; gy++) for (let gx = 0; gx <= n; gx++) {
    const a = active(gx - 1, gy - 1), b = active(gx, gy - 1), c = active(gx - 1, gy), d = active(gx, gy);
    const cnt = a + b + c + d;
    if (cnt === 3 || (cnt === 2 && a === d && b === c && a !== b)) { /* L or T handled below */ }
    if (cnt === 3) discs += `<circle cx="${gx}" cy="${gy}" r="0.5"/>`;
    else if (cnt === 2) {
      if ((a && d) || (b && c)) discs += `<circle cx="${gx}" cy="${gy}" r="0.24"/>`; // diagonal touch
      else if (a !== b || c !== d) { /* straight edge: skip */ }
      else discs += `<circle cx="${gx}" cy="${gy}" r="0.5"/>`; // L shape: a==b? no—adjacent pairs
    }
  }
  let finders = '';
  for (const [fx, fy] of finderOrigins(n)) {
    finders += roundedRectPath(fx, fy, 7, 7, 2.8, 2.8, 2.8, 2.8) + roundedRectPath(fx + 1, fy + 1, 5, 5, 2, 2, 2, 2);
    finders += roundedRectPath(fx + 2, fy + 2, 3, 3, 1.4, 1.4, 1.4, 1.4);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${n} ${n}">` +
    `<path d="${dots}" fill="#ffffff"/><g fill="#ffffff">${discs}</g>` +
    `<path d="${finders}" fill="#ffffff" fill-rule="evenodd"/>` +
    `<image href="${logoDataUri()}" x="${logoMin / cell}" y="${logoMin / cell}" width="${logoSize / cell}" height="${logoSize / cell}" preserveAspectRatio="none"/>` +
    `</svg>`;
}
async function styledFluidQrPng(data, sizePx = 1600, logoScale = 0.28) {
  return sharp(Buffer.from(buildFluidSvg(data, sizePx, logoScale))).png().toBuffer();
}
module.exports.styledFluidQrPng = styledFluidQrPng;
module.exports.buildFluidSvg = buildFluidSvg;
