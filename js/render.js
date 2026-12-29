// Draws the paper roll and saves files.
(function (root) {
'use strict';
const { HOLES } = root.Organ;
// Real Style 150 paper, in inches.
// Paper thickness is an estimate (no source gives it); it only affects how the spools turn.
const PAPER = { width: 7, pitch: 0.1227, hole: 0.07, thick: 0.003, takeUp: 3.0, core: 2.25 };
const REAL_SPEED = 8.3;     // feet per minute
const MARGIN = (PAPER.width - 53 * PAPER.pitch) / 2;

// o: {px, tile, speed (ft/min), end (seconds), color, holes:'clear'|'dark', style:'chain'|'slot', start:'bottom'|'top', mirror, lines}
function layout(o) {
  const ppi = o.px / PAPER.width, pps = o.speed * 12 / 60 * ppi;
  const total = Math.max(1, Math.ceil(o.end * pps));
  return { ppi, pps, total, tiles: Math.ceil(total / o.tile), tileStuds: o.tile / ppi / 12, widthStuds: PAPER.width / 12, studsPerSecond: o.speed / 60 };
}

// How fast the two spools turn, in turns per minute, when the roll holds just this song.
// The paper keeps one speed, so the filling take-up spool slows down and the emptying supply roll speeds up.
function spools(o) {
  const v = o.speed * 12, len = o.end / 60 * v, add = PAPER.thick * len / Math.PI, r = (d, x) => Math.sqrt(d * d / 4 + x);
  const rpm = q => v / (2 * Math.PI * q);
  return { takeUp: [rpm(r(PAPER.takeUp, 0)), rpm(r(PAPER.takeUp, add))], supply: [rpm(r(PAPER.core, add)), rpm(r(PAPER.core, 0))] };
}

// A picture for checking what size Roblox really shows: each block has stripes of one width.
function drawTest(canvas, w, h) {
  canvas.width = w; canvas.height = h;
  const c = canvas.getContext('2d'), n = 4, bh = Math.floor(h / n);
  c.fillStyle = '#fff'; c.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const s = 1 << i, y = i * bh, top = Math.round(Math.min(bh * 0.3, w * 0.2));
    c.fillStyle = '#000'; c.font = `bold ${Math.round(top * 0.55)}px sans-serif`; c.textBaseline = 'middle';
    c.fillText(i === 0 ? 'full size' : 'shrunk ' + s + '×', w * 0.04, y + top / 2);
    for (let x = 0; x < w; x += s * 2) c.fillRect(x, y + top, s, bh - top);
  }
}

// Draw picture i. scale < 1 makes a small preview of the same picture.
function drawTile(canvas, holes, o, i, scale) {
  scale = scale || 1;
  const L = layout(o), W = Math.round(o.px * scale), H = Math.round(o.tile * scale);
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  c.setTransform(W / o.px, 0, 0, H / o.tile, 0, 0);
  c.fillStyle = o.color; c.fillRect(0, 0, o.px, o.tile);
  if (o.lines) {
    c.fillStyle = 'rgba(0,0,0,.10)';
    for (let h = 1; h <= 54; h++) c.fillRect((MARGIN + (h - 1) * PAPER.pitch) * L.ppi - 0.5, 0, 1, o.tile);
  }
  const w = PAPER.hole * L.ppi, r = w * 0.3, y0 = i * o.tile, y1 = y0 + o.tile;
  const slot = 0.30 * L.ppi, bridge = 0.035 * L.ppi;
  if (o.holes === 'clear') c.globalCompositeOperation = 'destination-out';
  c.fillStyle = o.holes === 'clear' ? '#000' : '#17110b';
  c.beginPath();
  const punch = (h, a, b) => {
    if (b < y0 || a > y1) return;
    let x = (MARGIN + (h - 1) * PAPER.pitch) * L.ppi; if (o.mirror) x = o.px - x;
    const top = o.start === 'bottom' ? o.tile - (b - y0) : a - y0;
    c.roundRect(x - w / 2, top, w, b - a, r);
  };
  for (const n of holes) {
    const a = n.t0 * L.pps, b = Math.max(a + w, n.t1 * L.pps);
    if (b < y0 || a > y1) continue;
    if (o.style === 'slot' || b - a < slot * 1.5) { punch(n.hole, a, b); continue; }
    // Long notes are a row of slots with thin bridges, so the paper stays strong.
    const k = Math.round((b - a) / (slot + bridge)), s = (b - a + bridge) / k - bridge;
    for (let j = 0; j < k; j++) punch(n.hole, a + j * (s + bridge), a + j * (s + bridge) + s);
  }
  c.fill();
  c.globalCompositeOperation = 'source-over';
}

// ---------- A small .zip writer (stored, since PNG is already packed) ----------
const TABLE = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = d => { let c = ~0; for (let i = 0; i < d.length; i++) c = TABLE[(c ^ d[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(files) {
  const out = [], dir = []; let pos = 0;
  const now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), sum = crc(f.data);
    const common = v => { v.setUint16(0, 20, true); v.setUint16(2, 0x800, true); v.setUint16(6, time, true); v.setUint16(8, date, true); v.setUint32(10, sum, true); v.setUint32(14, f.data.length, true); v.setUint32(18, f.data.length, true); v.setUint16(22, name.length, true); };
    const a = new Uint8Array(30), av = new DataView(a.buffer); av.setUint32(0, 0x04034b50, true); common(new DataView(a.buffer, 4));
    const b = new Uint8Array(46), bv = new DataView(b.buffer); bv.setUint32(0, 0x02014b50, true); bv.setUint16(4, 20, true); common(new DataView(b.buffer, 6)); bv.setUint32(42, pos, true);
    out.push(a, name, f.data); dir.push(b, name); pos += 30 + name.length + f.data.length;
  }
  const size = dir.reduce((s, d) => s + d.length, 0), e = new Uint8Array(22), v = new DataView(e.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, pos, true);
  return new Blob([...out, ...dir, e], { type: 'application/zip' });
}
function save(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
root.Render = { PAPER, REAL_SPEED, spools, drawTest, layout, drawTile, zip, save };
})(self);
