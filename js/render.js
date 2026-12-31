// Draws the paper roll and saves files.
(function (root) {
'use strict';
const { HOLES } = root.Organ;
// Real Style 150 paper, in inches.
const PAPER = { width: 7, pitch: 0.1227, hole: 0.07 };
const MARGIN = (PAPER.width - 53 * PAPER.pitch) / 2;

// o: {px, tile, speed (ft/min), end (seconds), color, holes:'clear'|'dark', style:'chain'|'slot', start:'bottom'|'top', mirror, lines, label: [text]}
function layout(o) {
  const ppi = o.px / PAPER.width, pps = o.speed * 12 / 60 * ppi;
  const total = Math.max(1, Math.ceil(o.end * pps));
  return { ppi, pps, total, tiles: Math.ceil(total / o.tile), tileStuds: o.tile / ppi / 12, widthStuds: PAPER.width / 12, studsPerSecond: o.speed / 60 };
}

// The holes as they are cut in the paper: { x, a, b } in pixels from the start of the roll.
// No hole touches the place where two pictures join, so every join is plain paper and can't be seen.
function cuts(holes, o) {
  const L = layout(o), w = PAPER.hole * L.ppi, slot = 0.30 * L.ppi, bridge = 0.035 * L.ppi, half = Math.max(3, bridge / 2), out = [];
  const add = (hole, a, b) => {
    const x = (MARGIN + (hole - 1) * PAPER.pitch) * L.ppi;
    if (o.style === 'slot' || b - a < slot * 1.5) { out.push({ x: o.mirror ? o.px - x : x, a, b }); return; }
    // Long notes are a row of slots with thin bridges, so the paper stays strong.
    const k = Math.round((b - a) / (slot + bridge)), s = (b - a + bridge) / k - bridge;
    for (let j = 0; j < k; j++) out.push({ x: o.mirror ? o.px - x : x, a: a + j * (s + bridge), b: a + j * (s + bridge) + s });
  };
  for (const n of holes) {
    let a = n.t0 * L.pps; const end = Math.max(a + w, n.t1 * L.pps), parts = [];
    for (let j = Math.floor((a - half) / o.tile + 1) * o.tile; j - half < end; j += o.tile) {   // each join this hole reaches
      if (j - half > a) parts.push({ a, b: Math.min(end, j - half), join: 1 });
      a = Math.max(a, j + half);
    }
    if (end > a) parts.push({ a, b: end, join: -1 });
    // A piece shorter than half a hole is dropped, and one shorter than a hole grows away from the join.
    let good = parts.filter(p => p.b - p.a >= w / 2);
    if (!good.length) good = [parts.sort((x, y) => (y.b - y.a) - (x.b - x.a))[0]];
    for (const p of good) {
      if (p.b - p.a < w) { if (p.join > 0) p.a = p.b - w; else p.b = p.a + w; }
      add(n.hole, p.a, p.b);
    }
  }
  return out;
}

// How much longer the blank start should be (0 to 1 second) so that the joins fall where the fewest holes are.
function quietJoins(holes, o) {
  const L = layout(Object.assign({ end: 1 }, o)), w = PAPER.hole * L.ppi, chain = 0.45 * L.ppi, half = 3;
  const spans = holes.map(n => [n.t0 * L.pps, Math.max(n.t0 * L.pps + w, n.t1 * L.pps)]);
  let best = 0, least = Infinity;
  for (let ms = 0; ms <= 1000; ms += 5) {
    const move = ms / 1000 * L.pps; let cost = ms / 1e5;
    for (const [s, e] of spans) {
      const a = s + move, b = e + move, j = Math.floor((a - half) / o.tile + 1) * o.tile;
      if (j - half >= b) continue;
      const small = Math.min(j - a, b - j) < 3 * w;   // leaves a stub at the join
      cost += small ? 3 : b - a < chain ? 1 : 0.2;    // in a long note the join looks like any other bridge
    }
    if (cost < least) { least = cost; best = ms; }
  }
  return best / 1000;
}

// ---------- The printed label at the start of the paper ----------
const LABEL_FONT = 'Georgia, "Times New Roman", serif', LABEL_START = 70, LABEL_END = 150, LABEL_LINE = 1.28, INK = '#3b2716';
// The organ's name is printed in the real Wurlitzer lettering, with the number behind it in the label's font. The line stays
// as tall as before, so songs keep their place on the paper.
const ORGAN = 'Wurlitzer 153', LETTERS = 0.76, LETTER_GAP = 0.28, NUMBER = 1;
function organLine(c, size) {   // sizes and places from the left edge of the line
  const height = Math.round(size * 1.28 * LETTERS), wide = root.Logos.wide('wurlitzer', height), number = size * NUMBER;
  c.font = `${number}px ${LABEL_FONT}`;
  const from = wide + size * LETTER_GAP;
  return { height, wide, number, from, all: from + c.measureText('153').width };
}
// lines: the first one is the song name. Returns the rows with their sizes, and the paper the label needs.
function labelRows(lines, px) {
  const c = document.createElement('canvas').getContext('2d'), wide = px * 0.86, rows = [];
  lines.forEach((text, i) => {
    // A second title in brackets gets a smaller line of its own.
    const both = !i && text.match(/^(.*\S)\s+(\([^()]+\))$/); let second = '';
    if (both) [, text, second] = both;
    let size = px * (i ? 0.043 : 0.098);
    const font = () => { c.font = `${i ? '' : 'bold '}${size}px ${LABEL_FONT}`; }, fits = t => c.measureText(t).width <= wide;
    let split = [text]; font();
    if (!fits(text)) {
      if (!i) { size *= 0.8; font(); }
      const words = text.split(/\s+/);
      const fill = room => { const out = []; let row = ''; for (const word of words) { const t = row ? row + ' ' + word : word; if (row && c.measureText(t).width > room) { out.push(row); row = word; } else row = t; } return [...out, row]; };
      split = fill(wide);
      // One word alone on the last line looks lost: share the words out evenly over the same number of lines.
      if (split.length > 1 && !split[split.length - 1].includes(' '))
        for (let room = wide * 0.98; room > wide * 0.3; room *= 0.98) { const next = fill(room); if (next.length > split.length) break; split = next; }
      while (!split.every(fits) && size > 8) { size *= 0.95; font(); }
    }
    split.forEach((t, k) => rows.push({ text: t, size, bold: !i, gap: k ? 0 : i === 1 ? px * 0.03 : 0, ...(i && text === ORGAN ? { organ: organLine(c, size) } : {}) }));
    if (second) {
      let small = px * 0.056;
      for (c.font = `bold ${small}px ${LABEL_FONT}`; !fits(second) && small > 8; c.font = `bold ${small}px ${LABEL_FONT}`) small *= 0.95;
      rows.push({ text: second, size: small, bold: true, gap: 0 });
    }
  });
  return { rows, height: rows.reduce((h, r) => h + r.size * LABEL_LINE + r.gap, 0) };
}
// Stamps go in the blank paper between the label and the first hole, so they never move the song:
// adding one changes the first picture only.
const STAMP = 150, STAMP_GAP = 20, STAMP_SHIFT = 44, STAMP_SPACE = 60;
const labelPixels = (lines, px) => lines.length ? Math.ceil(LABEL_START + labelRows(lines, px).height + LABEL_END) : 0;
function drawLabel(c, o) {
  const { rows, height } = labelRows(o.label, o.px);
  const stamps = o.stamps || [], edge = LABEL_START - (stamps.length ? STAMP_SHIFT : 0);
  let y = o.start === 'bottom' ? o.tile - edge - height : edge;
  c.fillStyle = INK;
  let x = (o.px - stamps.reduce((w, id) => w + root.Logos.wide(id, STAMP), STAMP_SPACE * (stamps.length - 1))) / 2;
  for (const id of stamps) {
    root.Logos.draw(c, id, x, o.start === 'bottom' ? y - STAMP_GAP - STAMP : y + height + STAMP_GAP, STAMP);
    x += root.Logos.wide(id, STAMP) + STAMP_SPACE;
  }
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const r of rows) {
    if (r.gap) { c.fillRect(o.px * 0.35, y + r.gap * 0.45, o.px * 0.3, 3); y += r.gap; }
    if (r.organ) {
      const w = r.organ, left = (o.px - w.all) / 2, top = y + (r.size * LABEL_LINE - w.height) / 2;
      root.Logos.draw(c, 'wurlitzer', left, top, w.height);
      c.font = `${w.number}px ${LABEL_FONT}`; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
      c.fillText('153', left + w.from, top + w.height);
      c.textAlign = 'center'; c.textBaseline = 'middle';
    } else {
      c.font = `${r.bold ? 'bold ' : ''}${r.size}px ${LABEL_FONT}`;
      c.fillText(r.text, o.px / 2, y + r.size * LABEL_LINE / 2);
    }
    y += r.size * LABEL_LINE;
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
  if (i === 0 && ((o.label && o.label.length) || (o.stamps && o.stamps.length))) drawLabel(c, o);
  if (o.holes === 'clear') c.globalCompositeOperation = 'destination-out';
  c.fillStyle = o.holes === 'clear' ? '#000' : '#17110b';
  c.beginPath();
  for (const h of o.cuts || cuts(holes, o)) {
    if (h.b < y0 || h.a > y1) continue;
    const top = o.start === 'bottom' ? o.tile - (h.b - y0) : h.a - y0;
    c.roundRect(h.x - w / 2, top, w, h.b - h.a, r);
  }
  c.fill();
  c.globalCompositeOperation = 'source-over';
}

// ---------- PNG ----------
// A canvas saves see-through pixels as black, and Roblox's smoothing then draws dark edges round the holes.
// So the PNG is written here, with the paper's color kept under the holes.
async function png(canvas, color) {
  const W = canvas.width, H = canvas.height;
  if (typeof CompressionStream === 'undefined') return new Promise(done => canvas.toBlob(done, 'image/png'));
  const px = canvas.getContext('2d').getImageData(0, 0, W, H).data, rgb = [1, 3, 5].map(k => parseInt(color.slice(k, k + 2), 16));
  const raw = new Uint8Array(H * (W * 4 + 1));
  for (let y = 0, p = 0, q = 0; y < H; y++) {
    q++;
    for (let x = 0; x < W; x++, p += 4, q += 4) {
      const a = px[p + 3], from = a < 255 ? rgb : null;
      raw[q] = from ? from[0] : px[p]; raw[q + 1] = from ? from[1] : px[p + 1]; raw[q + 2] = from ? from[2] : px[p + 2]; raw[q + 3] = a;
    }
  }
  const data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const chunk = (name, d) => {
    const c = new Uint8Array(d.length + 12), v = new DataView(c.buffer);
    v.setUint32(0, d.length); for (let k = 0; k < 4; k++) c[4 + k] = name.charCodeAt(k);
    c.set(d, 8); v.setUint32(d.length + 8, crc(c.subarray(4, d.length + 8))); return c;
  };
  const head = new Uint8Array(13), v = new DataView(head.buffer); v.setUint32(0, W); v.setUint32(4, H); head[8] = 8; head[9] = 6;
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', data), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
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
root.Render = { PAPER, cuts, quietJoins, labelRows, labelPixels, png, layout, drawTile, zip, save };
})(self);
