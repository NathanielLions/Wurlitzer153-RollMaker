(function () {
'use strict';
const O = Organ, R = Render, $ = id => document.getElementById(id);
let midi = null, roles = null, song = null, fileName = 'song', undo = [], playhead = 0, raf = 0, holesCache = null;
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const mmss = t => { t = Math.max(0, t); const m = Math.floor(t / 60), s = (t - m * 60).toFixed(1); return s === '60.0' ? (m + 1) + ':00.0' : m + ':' + s.padStart(4, '0'); };
const num = (id, lo, hi, def) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def; };
const say = (t, bad) => { $('msg').textContent = t; $('msg').className = 'msg' + (bad ? ' bad' : ''); };
const safe = s => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'song';
const name = () => safe($('title').value || fileName);
const copy = async (text, btn) => {
  const was = btn.dataset.was || (btn.dataset.was = btn.textContent);
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
  catch (e) { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); btn.textContent = document.execCommand('copy') ? 'Copied' : 'Copy didn’t work'; t.remove(); }
  setTimeout(() => { btn.textContent = was; }, 1500);
};

// ---------- Opening a song ----------
async function openFile(f) {
  if (!f) return;
  try {
    const m = O.parseMidi(await f.arrayBuffer());
    if (!m.parts.some(p => p.notes.length)) throw new Error('There are no notes in this MIDI file.');
    midi = m; roles = O.guessRoles(m); fileName = f.name.replace(/\.midi?$/i, '');
    $('title').value = (/^(untitled|control track)?$/i.test(m.title) ? '' : m.title) || fileName.replace(/_/g, ' ');
    $('shift').value = 0;
    $('parts').open = !roles.some(r => r && r.startsWith('rank:'));
    showParts(); rebuild(); say('Opened ' + f.name + '.');
  } catch (e) { say(e.message, true); }
}
function rebuild() {
  const s = O.buildSong(midi, roles, { shift: Math.round(num('shift', -24, 24, 0)), missing: $('missing').value });
  if (!s.notes.length) { say('No notes are left. Choose what each track plays under “Which track plays what”.', true); $('songbox').hidden = false; for (const id of ['s-stops', 's-paper', 's-roblox']) $(id).hidden = true; Sound.stop(); song = null; return; }
  setSong(s);
}
function setSong(s) {
  Sound.stop(); song = s; undo = []; playhead = 0; $('undo').disabled = true;
  for (const id of ['songbox', 's-stops', 's-paper', 's-roblox']) $(id).hidden = false;
  $('parts').hidden = !midi;
  report(); $('view').scrollLeft = 0; changed();
}
function showParts() {
  const tb = $('partrows'); tb.textContent = '';
  midi.parts.forEach((p, i) => {
    if (!p.notes.length) return;
    const lo = Math.min(...p.notes.map(n => n.key)), hi = Math.max(...p.notes.map(n => n.key)), tr = tb.insertRow();
    tr.insertCell().textContent = (p.name || 'Track ' + (p.track + 1)) + ' (channel ' + (p.ch + 1) + ')';
    tr.insertCell().textContent = p.notes.length;
    tr.insertCell().textContent = p.ch === 9 ? '' : O.noteName(lo) + ' to ' + O.noteName(hi);
    const sel = document.createElement('select'); sel.setAttribute('aria-label', 'What this track plays');
    for (const [v, t] of O.ROLES) sel.add(new Option(t, v));
    sel.value = roles[i]; sel.onchange = () => { roles[i] = sel.value; rebuild(); };
    tr.insertCell().appendChild(sel);
  });
}
function report() {
  const box = $('report'); box.textContent = '';
  const add = (t, items) => { if (!items.length) return; const p = document.createElement('p'); p.textContent = t; const ul = document.createElement('ul'); for (const x of items) { const li = document.createElement('li'); li.textContent = x.text + ' '; if (x.at !== undefined && x.at !== null) { const b = document.createElement('button'); b.textContent = 'First at ' + mmss(x.at); b.onclick = () => { seek(x.at); $('s-stops').scrollIntoView({ behavior: 'smooth' }); }; li.appendChild(b); } ul.appendChild(li); } box.append(p, ul); };
  add('What the real organ can’t do like the MIDI:', song.report.filter(r => !r.ok));
  if (midi && !song.report.some(r => !r.ok)) { const p = document.createElement('p'); p.textContent = 'Everything in this MIDI fits on a real 153 roll.'; box.appendChild(p); }
}

// ---------- Anything changed: redraw what depends on it ----------
let later = 0;
function changed() {
  holesCache = null; stopList(); draw(); Sound.refresh(song);
  clearTimeout(later); later = setTimeout(outputs, 150);
}
const opt = () => {
  const own = $('size').value === 'own', [w, h] = own ? [Math.round(num('pw', 256, 7999, 1024)), Math.round(num('ph', 256, 7999, 4096))] : $('size').value.split('x').map(Number);
  const holes = getHoles();
  return { px: w, tile: h, speed: num('speed', 2, 150, R.REAL_SPEED), end: Math.max(...holes.map(x => x.t1)) + 0.5, color: $('color').value, holes: $('holes').value, style: $('style').value, start: $('start').value, mirror: $('mirror').checked, lines: $('lines').checked };
};
const lead = () => num('lead', 0.3, 30, 0.5);
const getHoles = () => holesCache || (holesCache = O.rollHoles(song, { lead: lead(), rewind: $('rewind').checked }));
const getString = () => O.encodeString(getHoles());
const getModules = () => { const o = opt(); return Luau.songModules($('title').value || fileName, o.end, getString(), R.layout(o)); };

function outputs() {
  if (!song) return;
  $('facts').textContent = `${mmss(song.len)} long, ${song.notes.length.toLocaleString()} notes`;
  const o = opt(), L = R.layout(o);
  $('own').hidden = $('size').value !== 'own';
  $('paperinfo').textContent = `${L.tiles} picture${L.tiles === 1 ? '' : 's'}, ${(L.total / L.ppi / 12).toFixed(1)} feet of paper. Each picture covers ${(o.tile / L.pps).toFixed(1)} seconds.`;
  if (document.activeElement !== $('pxs')) $('pxs').value = +L.pps.toFixed(1);
  const sp = R.spools(o), r1 = x => x.toFixed(1);
  $('spininfo').textContent = `Take-up spool: ${r1(sp.takeUp[0])} turns a minute at the start, ${r1(sp.takeUp[1])} at the end. Supply roll: ${r1(sp.supply[0])} at the start, ${r1(sp.supply[1])} at the end.`;
  const big = Math.max(o.px, o.tile), w = $('sizewarn');
  w.hidden = big <= 4096;
  w.textContent = `Roblox takes pictures under 8000 pixels, but shows them at 4096 at most, so these will be shrunk to about ${Math.round(o.px * 4096 / big)} × ${Math.round(o.tile * 4096 / big)}.`;
  const box = $('tiles'); box.textContent = '';
  const scale = Math.min(1, 480 * Math.min(2, devicePixelRatio || 1) / o.tile, 400 / o.px);
  let i = 0; const token = outputs.token = {};
  (function some() {   // a few previews at a time, so long songs don't freeze the page
    if (outputs.token !== token) return;
    for (let n = 0; n < 4 && i < L.tiles; n++, i++) {
      const k = i, fig = document.createElement('figure'), c = document.createElement('canvas'), cap = document.createElement('figcaption');
      R.drawTile(c, getHoles(), o, k, scale); c.title = 'Save picture ' + (k + 1);
      c.onclick = async () => R.save(await tileBlob(o, k), tileName(k, L.tiles));
      cap.textContent = `${k + 1}: from ${mmss(k * o.tile / L.pps - lead())}`; fig.append(c, cap); box.appendChild(fig);
    }
    if (i < L.tiles) setTimeout(some, 0);
  })();
  const s = getString(); $('outstr').value = s;
  $('strinfo').textContent = `${s.length.toLocaleString()} characters.` + (s.length > Luau.LIMIT ? ' That is more than one Roblox script can hold, so the Roblox file splits it.' : '');
}
const tileName = (k, n) => `${name()}_roll_${String(k + 1).padStart(String(n).length, '0')}.png`;
const tileBlob = (o, k) => new Promise((ok, no) => { const c = document.createElement('canvas'); R.drawTile(c, getHoles(), o, k); c.toBlob(b => { c.width = 0; b ? ok(b) : no(new Error('The browser couldn’t make a picture this big.')); }, 'image/png'); });

// ---------- The stop editor ----------
const view = $('view'), cv = $('roll'), ROW = 30, LANE = 5, TOP = 22, NOTES_Y = TOP + ROW * 3 + 8, HEIGHT = NOTES_Y + LANE * 49 + 6;
const pps = () => { const fit = Math.max(1, view.clientWidth - 10) / (song.len + 1); return fit * Math.pow(Math.max(2, 200 / fit), $('zoom').value / 100); };
let drag = null;
function draw() {
  if (!song || $('s-stops').hidden) return;
  const p = pps(), W = view.clientWidth, d = devicePixelRatio || 1;
  $('wide').style.width = Math.max(W, (song.len + 1) * p) + 'px'; $('wide').style.height = HEIGHT + 'px';
  if (cv.width !== Math.round(W * d) || cv.height !== Math.round(HEIGHT * d)) { cv.width = Math.round(W * d); cv.height = Math.round(HEIGHT * d); cv.style.width = W + 'px'; cv.style.height = HEIGHT + 'px'; }
  const c = cv.getContext('2d'), x0 = view.scrollLeft, X = t => t * p - x0, ink = css('--ink'), soft = css('--soft'), cols = [0, css('--s1'), css('--s2'), css('--s3')];
  c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, HEIGHT);
  c.font = '12px system-ui,sans-serif'; c.textBaseline = 'middle';
  const step = [1, 2, 5, 10, 15, 30, 60].find(s => s * p > 60) || 120;
  for (let t = Math.floor(x0 / p / step) * step; X(t) < W; t += step) { c.fillStyle = css('--line'); c.fillRect(X(t), TOP, 1, HEIGHT); c.fillStyle = soft; c.fillText(mmss(t).slice(0, -2), X(t) + 3, 11); }
  for (const k of [1, 2, 3]) {
    const y = TOP + (k - 1) * ROW; c.fillStyle = css('--lane'); c.fillRect(0, y + 2, W, ROW - 4);
    c.fillStyle = cols[k]; for (const s of shown(k)) c.fillRect(X(s[0]), y + 2, Math.max(2, (s[1] - s[0]) * p), ROW - 4);
    c.font = '600 13px system-ui,sans-serif'; const tw = c.measureText(O.STOPS[k].short).width; c.fillStyle = css('--card'); c.fillRect(6, y + 6, tw + 12, ROW - 12); c.fillStyle = ink; c.fillText(O.STOPS[k].short, 12, y + ROW / 2);
  }
  // Notes, highest at the top. Their color shows which stop is adding pipes.
  for (const n of song.notes) {
    const a = X(n.t0), b = X(n.t1); if (b < 0) continue; if (a > W) break;
    const sec = O.HOLES[n.hole].section, on = k => shown(k).some(s => n.t0 >= s[0] - 0.02 && n.t0 < s[1] - 0.02);
    c.fillStyle = sec === 'Counter' && on(1) ? cols[1] : sec === 'Melody' && on(2) ? cols[2] : (sec === 'Melody' || sec === 'Accomp') && on(3) ? cols[3] : ink;
    c.fillRect(a, laneY(n.hole), Math.max(1.5, b - a), LANE - 1);
  }
  c.fillStyle = css('--warn'); c.fillRect(X(playhead), 0, 2, HEIGHT);
}
// Order of the lanes on screen: melody, counter-melody, accompaniment, bass, trombones, drums.
const LANES = []; for (const s of ['Melody', 'Counter', 'Accomp', 'Bass', 'Trombone']) O.SECTIONS[s].keys.map((k, i) => [k, O.SECTIONS[s].first + i]).sort((a, b) => b[0] - a[0]).forEach(x => LANES.push(x[1])); LANES.push(O.SNARE, O.DRUM);
const laneIndex = {}; LANES.forEach((h, i) => { laneIndex[h] = i; });
const laneY = h => NOTES_Y + (laneIndex[h] || 0) * LANE;
const shown = k => drag && drag.k === k ? O.paintStop(song.stops[k], drag.a, drag.b, drag.on, song.len) : song.stops[k];

function where(e) { const r = cv.getBoundingClientRect(); return { t: Math.max(0, Math.min(song.len, (e.clientX - r.left + view.scrollLeft) / pps())), y: e.clientY - r.top }; }
function snap(t) {   // to the nearest note start within 8 pixels
  const reach = 8 / pps(); let best = t, d = reach;
  for (const n of song.notes) { const x = Math.abs(n.t0 - t); if (x < d) { d = x; best = n.t0; } if (n.t0 > t + reach) break; }
  if (t < reach) return 0; if (song.len - t < reach) return song.len;
  return best;
}
cv.addEventListener('pointerdown', e => {
  if (!song || e.button) return;
  const p = where(e), k = Math.floor((p.y - TOP) / ROW) + 1;
  if (k < 1 || k > 3 || p.y < TOP) { seek(p.t, true); return; }
  drag = { k, a: snap(p.t), b: snap(p.t), on: !song.stops[k].some(s => p.t >= s[0] && p.t < s[1]) };
  cv.setPointerCapture(e.pointerId); e.preventDefault();
});
cv.addEventListener('pointermove', e => { if (!drag) return; drag.b = snap(where(e).t); draw(); });
cv.addEventListener('pointerup', () => { if (!drag) return; const g = drag; drag = null; if (Math.abs(g.a - g.b) > 0.05) edit(g.k, O.paintStop(song.stops[g.k], g.a, g.b, g.on, song.len)); else draw(); });
cv.addEventListener('pointercancel', () => { drag = null; draw(); });
view.addEventListener('scroll', draw);
addEventListener('resize', draw);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);
$('zoom').oninput = () => { const w = view.clientWidth; draw(); view.scrollLeft = playhead * pps() - w / 2; draw(); };

function edit(k, spans) {
  undo.push(JSON.stringify(song.stops)); if (undo.length > 100) undo.shift(); $('undo').disabled = false;
  song.stops[k] = O.tidyStops(spans, song.len); changed();
}
$('undo').onclick = () => { if (!undo.length) return; song.stops = JSON.parse(undo.pop()); $('undo').disabled = !undo.length; changed(); };

function readTime(s) { const m = /^\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*$/.exec(s); return m ? (m[1] ? +m[1] * 60 : 0) + +m[2] : null; }
function stopList() {
  const box = $('stoplist'); box.textContent = '';
  for (const k of [1, 2, 3]) {
    const el = document.createElement('div'); el.className = 'stop';
    el.innerHTML = `<div><h3><span class="dot" style="background:var(--s${k})"></span>${O.STOPS[k].name}</h3><p>${O.STOPS[k].who} Roll hole ${k}.</p><div class="mini"><button>All on</button><button>All off</button></div></div><div class="spans"></div>`;
    const [on, off] = el.querySelectorAll('.mini button'), list = el.querySelector('.spans');
    on.onclick = () => edit(k, [[0, song.len]]); off.onclick = () => edit(k, []);
    if (!song.stops[k].length) list.innerHTML = '<small>Off for the whole song</small>';
    song.stops[k].forEach((s, i) => {
      const d = document.createElement('span'); d.className = 'span';
      [0, 1].forEach(j => {
        const inp = document.createElement('input'); inp.type = 'text'; inp.value = mmss(s[j]); inp.setAttribute('aria-label', (j ? 'Off at' : 'On at'));
        inp.onchange = () => { const t = readTime(inp.value); if (t === null || (j ? t <= s[0] : t >= s[1])) { inp.value = mmss(s[j]); return; } const c = song.stops[k].map(x => x.slice()); c[i][j] = t; edit(k, c); };
        d.append(j ? ' to ' : 'On ', inp);
      });
      const x = document.createElement('button'); x.textContent = '×'; x.setAttribute('aria-label', 'Remove this stretch'); x.onclick = () => edit(k, song.stops[k].filter((_, n) => n !== i));
      d.appendChild(x); list.appendChild(d);
    });
    box.appendChild(el);
  }
}

// ---------- Playing ----------
function seek(t, keep) { const was = Sound.playing(); playhead = t; $('clock').textContent = mmss(t); if (!keep) view.scrollLeft = t * pps() - view.clientWidth / 3; draw(); if (was) start(); }
async function start() {
  await Sound.play(song, playhead, () => { playhead = 0; idle(); });
  $('play').textContent = 'Stop'; cancelAnimationFrame(raf);
  (function tick() {
    if (!Sound.playing()) return idle();
    playhead = Math.max(0, Sound.time()); $('clock').textContent = mmss(playhead);
    const x = playhead * pps() - view.scrollLeft; if (!drag && (x > view.clientWidth * 0.9 || x < 0)) view.scrollLeft = playhead * pps() - view.clientWidth * 0.1;
    draw(); raf = requestAnimationFrame(tick);
  })();
}
function idle() { cancelAnimationFrame(raf); $('play').textContent = 'Play'; $('clock').textContent = mmss(playhead); if (song) draw(); }
$('play').onclick = () => { if (Sound.playing()) { Sound.stop(); idle(); } else start(); };
view.addEventListener('keydown', e => { if (e.key === ' ') { e.preventDefault(); $('play').click(); } });
$('fontbtn').onclick = () => $('font').click();
$('font').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { Sound.load(await f.arrayBuffer()); $('fontname').textContent = 'Using ' + f.name; } catch (x) { $('fontname').textContent = x.message; }
};

// ---------- Buttons ----------
$('pick').onclick = () => $('file').click();
$('file').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('over'); openFile(e.dataTransfer.files[0]); });
$('readstr').onclick = () => {
  try { const s = O.songFromHoles(O.decodeString($('instr').value), lead()); midi = null; fileName = 'song'; $('title').value = 'Song from a string'; setSong(s); say('Read the string.'); }
  catch (e) { say(e.message, true); }
};
$('shift').onchange = $('missing').onchange = () => midi && rebuild();
$('best').onclick = () => { if (!midi) return; $('shift').value = O.bestShift(midi, roles); rebuild(); };
for (const id of ['size', 'pw', 'ph', 'holes', 'style', 'color', 'speed', 'lead', 'start', 'mirror', 'lines', 'rewind']) $(id).addEventListener('change', () => { holesCache = null; outputs(); });
$('pxs').addEventListener('change', () => { const o = opt(); $('speed').value = +(num('pxs', 20, 8000, 243) / (o.px / R.PAPER.width) * 5).toFixed(4); $('pxs').blur(); outputs(); });
$('realspeed').onclick = () => { $('speed').value = R.REAL_SPEED; outputs(); };
$('savetest').onclick = () => { const o = opt(), c = document.createElement('canvas'); R.drawTest(c, o.px, o.tile); c.toBlob(b => R.save(b, `sharpness_test_${o.px}x${o.tile}.png`), 'image/png'); };
$('savemid').onclick = () => { song.title = $('title').value; R.save(new Blob([O.writeMidi(song)], { type: 'audio/midi' }), name().replace(/_?(Wurlitzer_?)?153$/i, '') + '_Wurlitzer153.mid'); };
$('savezip').onclick = async e => {
  const o = opt(), n = R.layout(o).tiles, files = []; e.target.disabled = true;
  try {
    for (let k = 0; k < n; k++) { $('zipmsg').textContent = `Drawing ${k + 1} of ${n}…`; files.push({ name: tileName(k, n), data: new Uint8Array(await (await tileBlob(o, k)).arrayBuffer()) }); }
    R.save(R.zip(files), name() + '_roll.zip'); $('zipmsg').textContent = `Saved ${n} pictures.`;
  } catch (x) { $('zipmsg').textContent = x.message; }
  e.target.disabled = false;
};
$('copy').onclick = e => copy(getString(), e.target);
$('saverbx').onclick = () => {
  R.save(new Blob([Luau.rbxmx('Song ' + ($('title').value || fileName), getModules())], { type: 'application/xml' }), name() + '_roblox.rbxmx');
};
document.querySelectorAll('[data-src]').forEach(b => { b.onclick = () => copy(b.dataset.src === 'SONG' ? getModules()[0].source : Luau[b.dataset.src], b); });
})();
