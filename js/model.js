// The paper roll as a Roblox model: a real-looking roll that carries one or more songs, in its cardboard box if you like.
// It holds only data, no scripts.
(function (root) {
'use strict';
const TAG = 'Wurlitzer153Roll', BOX_TAG = 'Wurlitzer153RollBox', MOST_SONGS = 20, FOOT = 1 / 12;   // 1 stud = 1 foot
// How much a roll holds: the one in the video is 3.7 inches across, which is about 27 minutes of paper.
const MOST_SECONDS = 30 * 60;
// Inches. Tube: Mechanical Music Digest, "Identifying Music Rolls". Paper thickness: measured from a video of an original
// roll (the take-up spool grows from 2.9 to 3.1 inches in four minutes), so about 0.0025, give or take 0.0005.
const SIZE = { width: 7, inside: 2, tube: 2.25, thick: 0.0025 };

// How far across the wound roll is, in inches: the paper's edge covers thickness x length around the tube.
const across = inches => Math.sqrt(SIZE.tube * SIZE.tube + 4 * inches * SIZE.thick / Math.PI);

// The colors on that original roll, darkened because pale surfaces glare in the game.
const COLOR = { end: [112, 116, 114], tube: [146, 146, 138], hole: [44, 44, 41], back: [124, 28, 40], leader: [168, 126, 96], label: { tan: [186, 174, 148], green: [168, 178, 146], white: [186, 183, 174] }, ink: [44, 36, 28] };
// The leader's outline: inches from the roll, half the width. From the video; the very end is hidden by a hand, so a guess.
const LEADER = [[0, 3.5], [2.6, 3.5], [3.4, 3.2], [4.2, 2.6], [5, 1.95], [5.8, 1.6], [7, 1.4], [8.6, 1.2], [9, 0.9]];
const LABEL = { from: 0.45, width: 4.2, stamp: 170 };
// The box, in inches: black, with the label on its end, like the original box on top of the organ in the same video.
// The label's place and layout are from there. How the lid fits, the wall thickness and the exact size are guesses.
const BOX = { side: 4.3, long: 7.5, wall: 0.07, label: 3, color: [36, 35, 42] };

// ---------- Values as Roblox writes them ----------
const bytes = s => new TextEncoder().encode(s);
const base64 = b => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
function attributes(list) {   // text and numbers
  const out = [], u32 = n => out.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24), text = s => { const b = bytes(s); u32(b.length); for (const x of b) out.push(x); };
  const all = Object.entries(list);
  u32(all.length);
  for (const [k, v] of all) {
    text(k);
    if (typeof v === 'number') { out.push(6); out.push(...new Uint8Array(new Float64Array([v]).buffer)); }
    else { out.push(2); text(String(v)); }
  }
  return base64(out);
}
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const num = x => String(+x.toFixed(6));
const P = {
  string: (n, v) => `<string name="${n}">${esc(v)}</string>`, bool: (n, v) => `<bool name="${n}">${v}</bool>`,
  token: (n, v) => `<token name="${n}">${v}</token>`, float: (n, v) => `<float name="${n}">${num(v)}</float>`,
  binary: (n, v) => `<BinaryString name="${n}">${v}</BinaryString>`, ref: (n, v) => `<Ref name="${n}">${v}</Ref>`,
  v3: (n, v) => `<Vector3 name="${n}"><X>${num(v[0])}</X><Y>${num(v[1])}</Y><Z>${num(v[2])}</Z></Vector3>`,
  color: (n, v) => `<Color3 name="${n}"><R>${num(v[0] / 255)}</R><G>${num(v[1] / 255)}</G><B>${num(v[2] / 255)}</B></Color3>`,
  color8: (n, v) => `<Color3uint8 name="${n}">${(0xff000000 + v[0] * 65536 + v[1] * 256 + v[2]) >>> 0}</Color3uint8>`,
  udim2: (n, v) => `<UDim2 name="${n}"><XS>${num(v[0])}</XS><XO>0</XO><YS>${num(v[1])}</YS><YO>0</YO></UDim2>`,
  pixels: (n, v) => `<UDim2 name="${n}"><XS>0</XS><XO>${v[0]}</XO><YS>0</YS><YO>${v[1]}</YO></UDim2>`,
  cframe: (n, p, r) => `<CoordinateFrame name="${n}"><X>${num(p[0])}</X><Y>${num(p[1])}</Y><Z>${num(p[2])}</Z>${r.map((x, i) => `<R${Math.floor(i / 3)}${i % 3}>${x}</R${Math.floor(i / 3)}${i % 3}>`).join('')}</CoordinateFrame>`
};
const STRAIGHT = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// roll: { title, number, studsPerSecond, paper: 'tan' | 'green' | 'white', color: [r, g, b], stamps: [logos.js],
//         letters: height => the Wurlitzer lettering as boxes, lettering: its picture (logos.js), labelRows: {rows, height, px} for a roll with one song, songs: [song, ...] }
// song: { title, composer, arranger, label: [lines], length, leader (seconds), tileStuds, notes (the song string), pictures: [ids], paper }

// What is printed on a label: { px, tall, rows: [{ text, size, bold, gap, left, organ }], first: y of the first row, stampTop }
// A row with "letters" is the Wurlitzer lettering. A row with "organ" (render.js) is the lettering with the number 153 behind it.
function smallLabel(roll) {   // one song: the same lines as at the start of the paper
  const first = 25 + (roll.stamps.length ? LABEL.stamp + 25 : 0);
  return { px: roll.labelRows.px, tall: first + roll.labelRows.height + 45, rows: roll.labelRows.rows, first, stampTop: 25 };
}
// The arranger's line on every label. Type "unknown" when nobody knows who it was.
const arranged = name => /^unknown$/i.test(name) ? 'Arranger unknown' : 'Arranged by ' + name;
function listLabel(roll) {   // laid out like the original label: the maker, the organ, the roll, then the songs in order
  const px = 1024, tall = 1195, room = tall - 90 - (roll.stamps.length ? LABEL.stamp + 40 : 0), rows = [], add = (text, size, o) => text && rows.push({ text, size, gap: 0, ...o });
  add('Wurlitzer', 120, { bold: true, letters: true });
  add('Military Band Organ', 66, { bold: true });
  add('Style 153', 40);
  add(roll.number && 'Roll No. ' + roll.number, 40);
  if (roll.songs.length > 1) {
    add(roll.title, 58, { bold: true, gap: 14 });
    // One composer for all the songs is printed once, above the list.
    const by = roll.songs[0].composer, once = by && roll.songs.every(s => s.composer === by);
    if (once) add('Music by ' + by, 50, { gap: 4 });
    roll.songs.forEach((s, i) => add(`${i + 1}. ${s.title}${s.composer && !once ? ', ' + s.composer : ''}`, 50, { left: true, gap: i ? 6 : 18 }));
  } else {
    const s = roll.songs[0], year = s.label.length ? s.label[s.label.length - 1] : '';
    const both = s.title.match(/^(.*\S)\s+(\([^()]+\))$/) || [0, s.title];   // a second title in brackets, smaller
    add(both[1], 104, { bold: true, gap: 50 }); add(both[2], 60, { bold: true });
    // Long credits take two lines, broken near the middle, or they would be printed very small.
    const credit = (text, gap) => {
      const cut = text.length > 42 ? [...text.matchAll(/ /g)].map(m => m.index).sort((a, b) => Math.abs(a - text.length / 2) - Math.abs(b - text.length / 2))[0] : 0;
      if (cut) { add(text.slice(0, cut), 50, { gap }); add(text.slice(cut + 1), 50); } else add(text, 50, { gap });
    };
    if (s.composer) credit('Music by ' + s.composer, 14);
    if (s.arranger) credit(arranged(s.arranger), 0);
    if (/^[\d:]|·/.test(year)) add(year.replace(/^Roll No\. .*?(  ·  |$)/, ''), 44);
  }
  const height = () => rows.reduce((h, r) => h + r.gap + r.size * 1.28, 0), k = Math.min(1, room / height());
  for (const r of rows) { r.size *= k; r.gap *= k; }
  return { px, tall, rows, first: 45, stampTop: tall - LABEL.stamp - 45 };
}

// The parts, for the file and for drawing a preview. As few as possible, because many rolls in one game make it slow.
// boxed: the roll lies in a closed box where nobody sees it, so it is one part.
function parts(roll, boxed) {
  const length = roll.songs.reduce((t, s) => t + s.length, 0);
  const inches = length * roll.studsPerSecond * 12, D = across(inches) * FOOT, W = SIZE.width * FOOT, R = D / 2;
  const up = boxed ? 0.007 : 0.005, y = R + up, list = [];   // the roll lies on its own leader
  const round = (name, wide, across, color, off = 0, solid = false) => list.push({ name, shape: 'cylinder', size: [wide, across, across], at: [0, y - off, -off], turn: STRAIGHT, color, solid });
  round('Paper', W, D, roll.color, 0, !boxed);   // what you click and bump into
  if (!boxed) {
    // The ends, each a little longer than the one before: the edge of the paper, the tube, the dark hole in it.
    round('PaperEdge', W + 0.006, D - 0.0015, COLOR.end);
    round('Tube', W + 0.012, SIZE.tube * FOOT, COLOR.tube);
    round('TubeInside', W + 0.018, SIZE.inside * FOOT, COLOR.hole);
    // The leader comes round the back of the roll, red outside, and lies open in front with its brown side up.
    round('LeaderBack', W - 0.002, D, COLOR.back, 0.0035);
    const color = COLOR.leader, height = 0.003;
    for (let i = 1; i < LEADER.length; i++) {
      const [z0, w0, z1, w1] = [...LEADER[i - 1], ...LEADER[i]].map(v => v * FOOT), z = (z0 + z1) / 2, long = z1 - z0;
      list.push({ name: 'Leader', shape: 'block', size: [w1 * 2, 0.002, long], at: [0, height, z], turn: STRAIGHT, color });
      if (w0 - w1 > 1e-6) for (const s of [1, -1]) list.push({ name: 'Leader', shape: 'wedge', size: [0.002, long, w0 - w1], at: [s * (w0 + w1) / 2, height, z], turn: [0, 0, -s, -s, 0, 0, 0, 1, 0], color });
    }
    const one = roll.songs.length === 1, label = one ? smallLabel(roll) : listLabel(roll), wide = (one ? LABEL.width : BOX.label) * FOOT, high = wide * label.tall / label.px;
    if (label.rows.length || roll.stamps.length) list.push({ name: 'Label', shape: 'block', size: [wide, high, 0.002], at: [0, 0.005, LABEL.from * FOOT + R * 0.35 + high / 2], turn: [-1, 0, 0, 0, 0, -1, 0, -1, 0], color: COLOR.label[roll.paper], label });
  }
  return { list, diameter: D, inches, length, height: y + R };
}

// The closed box: one block, as big as the lid over its bottom, with the label on its end.
function boxParts(roll, across) {
  const t = BOX.wall * FOOT, side = Math.max(BOX.side, across / FOOT + 0.45) * FOOT, long = BOX.long * FOOT, gap = 0.02 * FOOT, wide = long + 2 * (t + gap);
  const label = listLabel(roll), broad = BOX.label * FOOT, high = broad * label.tall / label.px;
  return { floor: t, list: [
    { name: 'Box', shape: 'block', size: [wide, side, side + 2 * (t + gap)], at: [0, side / 2, 0], turn: STRAIGHT, color: BOX.color, solid: true },
    { name: 'Label', shape: 'block', size: [broad, high, 0.002], at: [wide / 2 + 0.001, side / 2, 0], turn: [0, 0, -1, 0, 1, 0, 1, 0, 0], color: COLOR.label.tan, label }] };
}

// A logo on a label: one picture, in the ink of the label. The pictures are white and have an empty edge, so the picture is a bit bigger than
// the room of the drawing. (Before, a logo was built from small frames, up to 1,800 on one label, and that slows a game with many rolls down.)
function inked(item, logo, { columns, rows }, x, y, { px, tall }) {
  const { id, ink: [x0, y0, x1, y1], size: [w, h] } = logo.picture, wide = columns * w / (x1 - x0), high = rows * h / (y1 - y0);
  return item('ImageLabel', P.string('Name', logo.name) + P.float('BackgroundTransparency', 1) + `<int name="BorderSizePixel">0</int>` + P.token('ScaleType', 0) + P.color('ImageColor3', COLOR.ink)
    + `<Content name="Image"><url>rbxassetid://${id}</url></Content>` + P.udim2('Size', [wide / px, high / Math.round(tall)]) + P.udim2('Position', [(x - wide * x0 / w) / px, (y - high * y0 / h) / Math.round(tall)]));
}

const textLine = (item, name, text, size, place, bold, left) => item('TextLabel', P.string('Name', name) + P.string('Text', text) + P.udim2('Size', size) + P.udim2('Position', place) + P.float('BackgroundTransparency', 1) + P.token('BorderMode', 0) + (left ? P.token('TextXAlignment', 0) : '')
  + `<Font name="FontFace"><Family><url>rbxasset://fonts/families/Merriweather.json</url></Family><Weight>${bold ? 700 : 400}</Weight><Style>Normal</Style></Font>` + P.color('TextColor3', COLOR.ink) + P.bool('TextScaled', true));

// The line with the organ's name, in the place of the line of text that starts at y. It is as tall as that line was.
function lettering(item, r, y, label, roll, name) {
  const { px, tall } = label, h = r.size * 1.28, w = r.organ, boxes = roll.letters(w ? w.height : Math.round(r.size * 0.92));
  const x = Math.round((px - (w ? w.all : boxes.columns)) / 2), top = Math.round(y + (h - boxes.rows) / 2);
  const kids = [inked(item, roll.lettering, boxes, x, top, label)];
  if (w) kids.push(textLine(item, 'Number', '153', [(px - x - w.from) / px, h / tall], [(x + w.from) / px, y / tall], false, true));
  return item('Frame', P.string('Name', name) + P.float('BackgroundTransparency', 1) + P.udim2('Size', [1, 1]) + P.udim2('Position', [0, 0]), kids);
}

// boxed: put the roll in its cardboard box, with the lid on.
function rbxmx(roll, boxed) {
  let ref = 0;
  const item = (cls, props, kids) => { const id = 'RBX' + ref++; return { id, xml: `<Item class="${cls}" referent="${id}"><Properties>${props}</Properties>${(kids || []).map(k => k.xml).join('')}</Item>` }; };
  const print = label => {
    let y = label.first; const { px, tall } = label;
    const lines = label.rows.map((r, i) => {
      y += r.gap; const h = r.size * 1.28;
      if (r.letters || r.organ) { const l = lettering(item, r, y, label, roll, 'Line' + (i + 1)); y += h; return l; }
      const l = textLine(item, 'Line' + (i + 1), r.text, [0.9, h / tall], [0.05, y / tall], r.bold, r.left);
      y += h; return l;
    });
    let x = Math.round((px - roll.stamps.reduce((w, s) => w + s.boxes.columns, 50 * (roll.stamps.length - 1))) / 2);
    for (const s of roll.stamps) {
      const { columns } = s.boxes;
      lines.push(inked(item, s, s.boxes, x, Math.round(label.stampTop), label));
      x += columns + 50;
    }
    return item('SurfaceGui', P.string('Name', 'Label') + P.token('Face', 5) + P.token('SizingMode', 0) + `<Vector2 name="CanvasSize"><X>${px}</X><Y>${Math.round(tall)}</Y></Vector2>` + P.float('LightInfluence', 1) + P.float('MaxDistance', 40), lines);
  };
  const part = up => p => item(p.shape === 'wedge' ? 'WedgePart' : 'Part', P.string('Name', p.name) + P.bool('Anchored', true) + P.bool('CastShadow', !!p.solid) + P.bool('CanCollide', !!p.solid) + P.bool('CanQuery', !!p.solid) + P.bool('CanTouch', !!p.solid) + P.float('Transparency', 0)
    + P.cframe('CFrame', [p.at[0], p.at[1] + up, p.at[2]], p.turn) + P.color8('Color3uint8', p.color) + P.token('Material', 272) + P.token('TopSurface', 0) + P.token('BottomSurface', 0) + P.v3('size', p.size) + (p.shape === 'wedge' ? '' : P.token('shape', p.shape === 'cylinder' ? 2 : 1)), p.label ? [print(p.label)] : []);
  const model = (name, tag, info, first, kids) => item('Model', P.string('Name', name) + P.ref('PrimaryPart', first.id) + (tag ? P.binary('Tags', base64(bytes(tag))) : '') + (info ? P.binary('AttributesSerialize', attributes(info)) : ''), kids);

  const shape = parts(roll, boxed), one = roll.songs.length === 1, box = boxed && boxParts(roll, shape.diameter);
  const about = s => ({ Title: s.title, Composer: s.composer || '', ArrangedBy: s.arranger || '', Label: s.label.join('\n'), Length: +s.length.toFixed(3), Leader: +s.leader.toFixed(3), PictureStuds: +s.tileStuds.toFixed(6), PaperColor: s.paper, DecalIds: s.pictures.join(', ') });
  const notes = s => item('StringValue', P.string('Name', 'Notes') + P.string('Value', s.notes));
  const whole = { PaperSpeed: +roll.studsPerSecond.toFixed(6), PaperFeet: +(shape.inches / 12).toFixed(2), Stamps: roll.stamps.map(s => s.name).join(', ') };
  const body = shape.list.map(part(box ? box.floor : 0));
  const paper = model('Paper Roll - ' + roll.title, TAG,
    one ? { RollFormat: 1, ...about(roll.songs[0]), ...whole } : { RollFormat: 2, Title: roll.title, RollNumber: roll.number || '', Length: +shape.length.toFixed(3), PaperColor: roll.paper, ...whole },
    body[0], [...body, one ? notes(roll.songs[0]) : item('Folder', P.string('Name', 'Songs'), roll.songs.map((s, i) => item('Folder', P.string('Name', 'Song' + String(i + 1).padStart(2, '0')) + P.binary('AttributesSerialize', attributes(about(s))), [notes(s)])))]);
  let all = paper;
  if (box) {
    const list = box.list.map(part(0));
    all = model('Roll Box - ' + roll.title, BOX_TAG, { Title: roll.title }, list[0], [...list, paper]);
  }
  return '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="4">' + all.xml + '</roblox>';
}

// ---------- Reading a paper roll file back ----------
// The file can come from anybody, so everything is checked, and only the songs are taken out of it.
function readAttributes(text) {
  const b = Uint8Array.from(atob(text.replace(/\s+/g, '')), c => c.charCodeAt(0)), v = new DataView(b.buffer), out = {}; let i = 4;
  const word = () => { const n = v.getUint32(i, true); i += 4; if (n > b.length - i) throw new Error(); i += n; return new TextDecoder().decode(b.subarray(i - n, i)); };
  for (let n = v.getUint32(0, true); n > 0; n--) { const k = word(), type = b[i++]; if (type === 2) out[k] = word(); else if (type === 6) { out[k] = v.getFloat64(i, true); i += 8; } else if (type === 3) out[k] = !!b[i++]; else throw new Error(); }
  return out;
}
function readFile(xml, check) {   // check(notes) throws when the song string is wrong
  const wrong = () => new Error("This isn't a paper roll file from this page (.rbxmx).");
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (doc.querySelector('parsererror')) throw wrong();
  const prop = (item, name) => { const p = [...item.children].find(c => c.tagName === 'Properties'), e = p && [...p.children].find(c => c.getAttribute('name') === name); return e ? e.textContent : ''; };
  const kids = (item, name) => [...item.children].filter(c => c.tagName === 'Item' && prop(c, 'Name') === name);
  const about = item => { try { return readAttributes(prop(item, 'AttributesSerialize')); } catch (err) { return {}; } };
  const songs = [];
  for (const model of doc.querySelectorAll('Item[class="Model"]')) {
    const info = about(model); if (info.RollFormat !== 1 && info.RollFormat !== 2) continue;
    const folder = kids(model, 'Songs')[0], sources = info.RollFormat === 1 ? [model] : folder ? [...folder.children].filter(c => c.tagName === 'Item') : [];
    for (const s of sources) {
      const a = s === model ? info : about(s), value = kids(s, 'Notes')[0], notes = value ? prop(value, 'Value').trim() : '', text = (k, most) => typeof a[k] === 'string' ? a[k].slice(0, most) : '';
      const ok = (n, least, most) => typeof n === 'number' && n >= least && n <= most;
      if (!notes || !ok(a.Length, 0.1, 36000) || !ok(a.PictureStuds, 0.01, 100) || !ok(info.PaperSpeed, 0.001, 10)) throw wrong();
      check(notes);
      songs.push({ title: text('Title', 100) || 'Untitled', composer: text('Composer', 100), arranger: text('ArrangedBy', 100), label: text('Label', 1000).split('\n').filter(Boolean).slice(0, 12), length: a.Length, leader: ok(a.Leader, 0, a.Length) ? a.Leader : 0,
        tileStuds: a.PictureStuds, notes, pictures: readIds(text('DecalIds', 2000)), paper: COLOR.label[a.PaperColor] ? a.PaperColor : 'tan', studsPerSecond: info.PaperSpeed });
    }
  }
  if (!songs.length) throw wrong();
  return songs;
}

// Asset ids from anything pasted: plain numbers, rbxassetid:// addresses or web links, one per line or with commas.
function readIds(text) {
  return String(text).split(/[\s,;]+/).map(s => (s.match(/\d{6,}/) || [])[0]).filter(Boolean);
}

const api = { arranged, lettering, STAMP_ROWS: LABEL.stamp, TAG, BOX_TAG, MOST_SONGS, MOST_SECONDS, SIZE, COLOR, across, parts, rbxmx, readIds, readFile };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RollModel = api;
})(typeof self !== 'undefined' ? self : this);
