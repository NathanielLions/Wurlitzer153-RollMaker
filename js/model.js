// The paper roll as a Roblox model: a real-looking roll that carries one song. It holds only data, no scripts.
(function (root) {
'use strict';
const TAG = 'Wurlitzer153Roll', FORMAT = 1, FOOT = 1 / 12;   // 1 stud = 1 foot
// Inches. Tube: Mechanical Music Digest, "Identifying Music Rolls". Paper thickness: measured from a video of an original
// roll (the take-up spool grows from 2.9 to 3.1 inches in four minutes), so about 0.0025, give or take 0.0005.
const SIZE = { width: 7, inside: 2, tube: 2.25, thick: 0.0025 };

// How far across the wound roll is, in inches: the paper's edge covers thickness x length around the tube.
const across = inches => Math.sqrt(SIZE.tube * SIZE.tube + 4 * inches * SIZE.thick / Math.PI);

// The colors on that original roll, darkened because pale surfaces glare in the game.
const COLOR = { end: [112, 116, 114], tube: [146, 146, 138], inside: [104, 104, 98], back: [124, 28, 40], leader: [168, 126, 96], label: { tan: [186, 174, 148], green: [168, 178, 146], white: [186, 183, 174] }, ink: [44, 36, 28] };
// The leader's outline: inches from the roll, half the width. From the video; the very end is hidden by a hand, so a guess.
const LEADER = [[0, 3.5], [2.6, 3.5], [3.4, 3.2], [4.2, 2.6], [5, 1.95], [5.8, 1.6], [7, 1.4], [8.6, 1.2], [9, 0.9]];
const LABEL = { from: 0.45, width: 4.2, stamp: 150 };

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
  cframe: (n, p, r) => `<CoordinateFrame name="${n}"><X>${num(p[0])}</X><Y>${num(p[1])}</Y><Z>${num(p[2])}</Z>${r.map((x, i) => `<R${Math.floor(i / 3)}${i % 3}>${x}</R${Math.floor(i / 3)}${i % 3}>`).join('')}</CoordinateFrame>`
};
const STRAIGHT = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// roll: { title, composer, arranger, label: [lines], labelRows: {rows, height, px}, length, leader (seconds), studsPerSecond,
//         tileStuds, notes (the song string), pictures: [ids], paper: 'tan' | 'green' | 'white', stamps: [logos.js], color: [r, g, b] }
// The parts, for the file and for drawing a preview.
function parts(roll) {
  const inches = roll.length * roll.studsPerSecond * 12, D = across(inches) * FOOT, W = SIZE.width * FOOT, R = D / 2;
  const up = 0.005, y = R + up, list = [];   // the roll lies on its own leader
  list.push({ name: 'Paper', shape: 'cylinder', size: [W, D, D], at: [0, y, 0], turn: STRAIGHT, color: roll.color, hidden: true });   // what you click and bump into
  // Walls around the hollow middle: flat strips side by side.
  const wall = (name, inner, outer, width, count, color, from = 0, to = count) => {
    for (let i = from; i < to; i++) {
      const a = 2 * Math.PI * (i + 0.5) / count, c = Math.cos(a), s = Math.sin(a), mid = (inner + outer) / 2;   // a = 0 is the bottom, then up the back
      list.push({ name, shape: 'block', size: [width, outer - inner, 2 * outer * Math.tan(Math.PI / count)], at: [0, y - mid * c, -mid * s], turn: [1, 0, 0, 0, -c, s, 0, -s, -c], color });
    }
  };
  const tube = SIZE.tube * FOOT / 2, bore = SIZE.inside * FOOT / 2, skin = 0.0015, STRIPS = 32;
  wall('PaperOutside', R - skin, R, W, 48, roll.color);
  wall('PaperEdge', tube - 0.002, (R - skin * 0.5) * Math.cos(Math.PI / STRIPS), W + 0.002, STRIPS, COLOR.end);
  wall('Tube', bore + 0.002, tube, W + 0.004, 16, COLOR.tube);
  wall('TubeInside', bore, bore + 0.003, W + 0.003, 16, COLOR.inside);
  // The leader: red outside, brown inside. It comes round the back of the roll and lies open in front.
  wall('LeaderBack', R, R + 0.002, W, STRIPS, COLOR.back, 0, 11);
  for (const [name, height, color] of [['LeaderBack', 0.001, COLOR.back], ['Leader', 0.003, COLOR.leader]]) for (let i = 1; i < LEADER.length; i++) {
    const [z0, w0, z1, w1] = [...LEADER[i - 1], ...LEADER[i]].map(v => v * FOOT), z = (z0 + z1) / 2, long = z1 - z0;
    list.push({ name, shape: 'block', size: [w1 * 2, 0.002, long], at: [0, height, z], turn: STRAIGHT, color });
    if (w0 - w1 > 1e-6) for (const s of [1, -1]) list.push({ name, shape: 'wedge', size: [0.002, long, w0 - w1], at: [s * (w0 + w1) / 2, height, z], turn: [0, 0, -s, -s, 0, 0, 0, 1, 0], color });
  }
  const shown = roll.stamps, text = 25 + (shown.length ? LABEL.stamp + 25 : 0);
  const scale = LABEL.width * FOOT / roll.labelRows.px, tall = text + roll.labelRows.height + 45, high = tall * scale;
  list.push({ name: 'Label', shape: 'block', size: [LABEL.width * FOOT, high, 0.002], at: [0, 0.005, LABEL.from * FOOT + R * 0.35 + high / 2], turn: [-1, 0, 0, 0, 0, -1, 0, -1, 0], color: COLOR.label[roll.paper], label: true });
  return { list, diameter: D, inches, tall, text, shown };
}

function rbxmx(roll) {
  let ref = 0;
  const item = (cls, props, kids) => { const id = 'RBX' + ref++; return { id, xml: `<Item class="${cls}" referent="${id}"><Properties>${props}</Properties>${(kids || []).map(k => k.xml).join('')}</Item>` }; };
  const shape = parts(roll);
  const items = shape.list.map(p => {
    let kids = [];
    if (p.label && (roll.labelRows.rows.length || shape.shown.length)) {
      // The same lines as on the pictures, from the top down, near the loose end.
      const tall = shape.tall; let y = shape.text;
      const lines = roll.labelRows.rows.map((r, i) => {
        y += r.gap; const h = r.size * 1.28;
        const l = item('TextLabel', P.string('Name', 'Line' + (i + 1)) + P.string('Text', r.text) + P.udim2('Size', [0.9, h / tall]) + P.udim2('Position', [0.05, y / tall]) + P.float('BackgroundTransparency', 1) + P.token('BorderMode', 0)
          + `<Font name="FontFace"><Family><url>rbxasset://fonts/families/Merriweather.json</url></Family><Weight>${r.bold ? 700 : 400}</Weight><Style>Normal</Style></Font>` + P.color('TextColor3', COLOR.ink) + P.bool('TextScaled', true));
        y += h; return l;
      });
      const wide = s => s.width / s.height * LABEL.stamp, px = roll.labelRows.px;
      let x = (px - shape.shown.reduce((w, s) => w + wide(s), 50 * (shape.shown.length - 1))) / 2;
      for (const s of shape.shown) {
        const { columns, rows, list } = s.boxes;
        lines.push(item('Frame', P.string('Name', s.name) + P.float('BackgroundTransparency', 1) + P.udim2('Size', [wide(s) / px, LABEL.stamp / tall]) + P.udim2('Position', [x / px, 25 / tall]),
          list.map(b => item('Frame', P.string('Name', 'Ink') + P.color('BackgroundColor3', COLOR.ink) + P.token('BorderMode', 0) + `<int name="BorderSizePixel">0</int>` + P.udim2('Size', [(b[2] + 0.1) / columns, (b[3] + 0.1) / rows]) + P.udim2('Position', [b[0] / columns, b[1] / rows])))));
        x += wide(s) + 50;
      }
      kids = [item('SurfaceGui', P.string('Name', 'Label') + P.token('Face', 5) + P.token('SizingMode', 0) + `<Vector2 name="CanvasSize"><X>${roll.labelRows.px}</X><Y>${Math.round(tall)}</Y></Vector2>` + P.float('LightInfluence', 1) + P.float('MaxDistance', 40), lines)];
    }
    return item(p.shape === 'wedge' ? 'WedgePart' : 'Part', P.string('Name', p.name) + P.bool('Anchored', true) + P.bool('CanCollide', !!p.hidden) + P.bool('CanQuery', !!p.hidden) + P.bool('CanTouch', !!p.hidden) + P.float('Transparency', p.hidden ? 1 : 0) + P.cframe('CFrame', p.at, p.turn) + P.color8('Color3uint8', p.color) + P.token('Material', 272)
      + P.token('TopSurface', 0) + P.token('BottomSurface', 0) + P.v3('size', p.size) + (p.shape === 'wedge' ? '' : P.token('shape', p.shape === 'cylinder' ? 2 : 1)), kids);
  });
  const notes = item('StringValue', P.string('Name', 'Notes') + P.string('Value', roll.notes));
  const info = {
    RollFormat: FORMAT, Title: roll.title, Composer: roll.composer || '', ArrangedBy: roll.arranger || '', Label: roll.label.join('\n'),
    Length: +roll.length.toFixed(3), Leader: +roll.leader.toFixed(3), PaperSpeed: +roll.studsPerSecond.toFixed(6), PaperFeet: +(shape.inches / 12).toFixed(2), PictureStuds: +roll.tileStuds.toFixed(6),
    PaperColor: roll.paper, Stamps: roll.stamps.map(s => s.name).join(', '), DecalIds: roll.pictures.join(', ')
  };
  const model = item('Model', P.string('Name', 'Paper Roll - ' + roll.title) + P.ref('PrimaryPart', items[0].id) + P.binary('Tags', base64(bytes(TAG))) + P.binary('AttributesSerialize', attributes(info)), [...items, notes]);
  return '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="4">' + model.xml + '</roblox>';
}

// Asset ids from anything pasted: plain numbers, rbxassetid:// addresses or web links, one per line or with commas.
function readIds(text) {
  return String(text).split(/[\s,;]+/).map(s => (s.match(/\d{6,}/) || [])[0]).filter(Boolean);
}

const api = { TAG, FORMAT, SIZE, COLOR, across, parts, rbxmx, readIds };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RollModel = api;
})(typeof self !== 'undefined' ? self : this);
