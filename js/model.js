// The paper roll as a Roblox model: a real-looking roll that carries one song. It holds only data, no scripts.
(function (root) {
'use strict';
const TAG = 'Wurlitzer153Roll', FORMAT = 1, FOOT = 1 / 12;   // 1 stud = 1 foot
// Inches. Tube: Mechanical Music Digest, "Identifying Music Rolls". Paper thickness: a guess, no source found.
const SIZE = { width: 7, inside: 2, tube: 2.25, thick: 0.003 };

// How far across the wound roll is, in inches: the paper's edge covers thickness x length around the tube.
const across = inches => Math.sqrt(SIZE.tube * SIZE.tube + 4 * inches * SIZE.thick / Math.PI);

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
//         tileStuds, notes (the song string), pictures: [ids], audio: id, color: [r, g, b] }
// The parts, for the file and for drawing a preview.
function parts(roll) {
  const inches = roll.length * roll.studsPerSecond * 12, D = across(inches) * FOOT, W = SIZE.width * FOOT, y = D / 2, c = roll.color;
  const shade = k => c.map(x => Math.round(x * k));
  const cylinder = (name, d, extra, color, material) => ({ name, shape: 'cylinder', size: [W + extra, d, d], at: [0, y, 0], turn: STRAIGHT, color, material });
  const list = [cylinder('Paper', D, 0, c, 272)];
  // Darker and lighter rings on the ends, so you see the paper is wound up.
  const tube = SIZE.tube * FOOT, rings = Math.max(2, Math.min(8, Math.round((D - tube) / 2 / (0.018 * FOOT))));
  for (let i = 1; i < rings; i++) list.push(cylinder('PaperEdge', D - (D - tube) * i / rings, 0.003 * i, shade(i % 2 ? 0.86 : 0.98), 272));
  list.push(cylinder('Tube', tube, 0.003 * rings, [150, 116, 78], 272), cylinder('TubeInside', SIZE.inside * FOOT, 0.003 * (rings + 1), [38, 30, 22], 272));
  // The loose start of the paper lies in front of the roll, with the printed label on it.
  const scale = W / roll.labelRows.px, long = D / 2 + Math.max(0.12, roll.labelRows.height * scale + 0.06);
  list.push({ name: 'PaperStart', shape: 'block', size: [W, long, 0.002], at: [0, 0.001, long / 2], turn: [-1, 0, 0, 0, 0, -1, 0, -1, 0], color: c, material: 272, label: true });
  return { list, diameter: D, inches, long, scale };
}

function rbxmx(roll) {
  let ref = 0;
  const item = (cls, props, kids) => { const id = 'RBX' + ref++; return { id, xml: `<Item class="${cls}" referent="${id}"><Properties>${props}</Properties>${(kids || []).map(k => k.xml).join('')}</Item>` }; };
  const shape = parts(roll);
  const items = shape.list.map(p => {
    let kids = [];
    if (p.label && roll.labelRows.rows.length) {
      // The same lines as on the pictures, from the top down, near the loose end.
      const tall = shape.long / shape.scale, top = tall - roll.labelRows.height - 40; let y = top;
      const lines = roll.labelRows.rows.map((r, i) => {
        y += r.gap; const h = r.size * 1.28;
        const l = item('TextLabel', P.string('Name', 'Line' + (i + 1)) + P.string('Text', r.text) + P.udim2('Size', [0.9, h / tall]) + P.udim2('Position', [0.05, y / tall]) + P.float('BackgroundTransparency', 1) + P.token('BorderMode', 0)
          + `<Font name="FontFace"><Family><url>rbxasset://fonts/families/Merriweather.json</url></Family><Weight>${r.bold ? 700 : 400}</Weight><Style>Normal</Style></Font>` + P.color('TextColor3', [59, 39, 22]) + P.bool('TextScaled', true));
        y += h; return l;
      });
      kids = [item('SurfaceGui', P.string('Name', 'Label') + P.token('Face', 5) + P.token('SizingMode', 0) + `<Vector2 name="CanvasSize"><X>${roll.labelRows.px}</X><Y>${Math.round(tall)}</Y></Vector2>` + P.float('LightInfluence', 1) + P.float('MaxDistance', 40), lines)];
    }
    return item('Part', P.string('Name', p.name) + P.bool('Anchored', true) + P.bool('CanCollide', p.name === 'Paper') + P.cframe('CFrame', p.at, p.turn) + P.color8('Color3uint8', p.color) + P.token('Material', p.material)
      + P.token('TopSurface', 0) + P.token('BottomSurface', 0) + P.v3('size', p.size) + P.token('shape', p.shape === 'cylinder' ? 2 : 1), kids);
  });
  const notes = item('StringValue', P.string('Name', 'Notes') + P.string('Value', roll.notes));
  const info = {
    RollFormat: FORMAT, Title: roll.title, Composer: roll.composer || '', ArrangedBy: roll.arranger || '', Label: roll.label.join('\n'),
    Length: +roll.length.toFixed(3), Leader: +roll.leader.toFixed(3), PaperSpeed: +roll.studsPerSecond.toFixed(6), PaperFeet: +(shape.inches / 12).toFixed(2), PictureStuds: +roll.tileStuds.toFixed(6),
    DecalIds: roll.pictures.join(', '), AudioId: roll.audio || ''
  };
  const model = item('Model', P.string('Name', 'Paper Roll - ' + roll.title) + P.ref('PrimaryPart', items[0].id) + P.binary('Tags', base64(bytes(TAG))) + P.binary('AttributesSerialize', attributes(info)), [...items, notes]);
  return '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="4">' + model.xml + '</roblox>';
}

// Asset ids from anything pasted: plain numbers, rbxassetid:// addresses or web links, one per line or with commas.
function readIds(text) {
  return String(text).split(/[\s,;]+/).map(s => (s.match(/\d{6,}/) || [])[0]).filter(Boolean);
}

const api = { TAG, FORMAT, SIZE, across, parts, rbxmx, readIds };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RollModel = api;
})(typeof self !== 'undefined' ? self : this);
