'use strict';
// Styled HD QR per the owner's qr-code-styling options (options.json):
// white extra-rounded dots + extra-rounded corner squares on black, centre COR logo,
// errorCorrectionLevel H, hideBackgroundDots under the logo, logo size 0.4.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const sharp = require('sharp');

const LOGO_PATH = path.join(__dirname, '../../public/qr-logo.png');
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

function buildSvg(data, sizePx, logoScale = 0.4) {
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
    finders += roundedRectPath(fx, fy, 7, 7, 2, 2, 2, 2) + roundedRectPath(fx + 1, fy + 1, 5, 5, 1.4, 1.4, 1.4, 1.4);
    finders += roundedRectPath(fx + 2, fy + 2, 3, 3, 1, 1, 1, 1);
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

async function styledQrPng(data, sizePx = 1600, logoScale = 0.4) {
  const svg = buildSvg(data, sizePx, logoScale);
  return sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = { styledQrPng, buildSvg };
