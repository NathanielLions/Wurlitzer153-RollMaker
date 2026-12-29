// Wurlitzer 153 roll maker: the organ, MIDI files, stops, holes and the song string.
// Nothing in this file touches the page, so it can also be run and tested with Node.
(function (root) {
'use strict';

// ---------- The organ ----------
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = m => NOTES[m % 12] + (Math.floor(m / 12) - 1);

// Sections of the 54-hole Style 150 roll. "keys" are MIDI notes in hole order.
const SECTIONS = {
  Trombone: { first: 7, keys: [43, 36, 38], label: 'Trombones' },
  Bass: { first: 10, keys: [43, 36, 38], label: 'Bass' },
  Accomp: { first: 13, keys: [55, 57, 59, 60, 62, 64, 65, 66, 67], label: 'Accompaniment' },
  Melody: { first: 22, keys: [67, 69, 71, 72, 73, 74, 76, 77, 78, 79, 81, 83, 84, 85, 86, 88], label: 'Melody' },
  Counter: { first: 38, keys: [60, 62, 64, 65, 66, 67, 69, 71, 72, 73, 74, 76, 77, 78, 79], label: 'Counter-melody' }
};
const SNARE = 6, DRUM = 53, REWIND = 54, CANCEL = 4;

const HOLES = [null,
  { name: 'Shutters, cellos, flutes on', stop: 1 }, { name: 'Bells on', stop: 2 },
  { name: 'Open flutes, flageolets, celestes on', stop: 3 }, { name: 'All stops off' },
  { name: 'Coin trip' }, { name: 'Snare drum', section: 'Snare' }];
for (const s of ['Trombone', 'Bass', 'Accomp', 'Melody', 'Counter'])
  SECTIONS[s].keys.forEach(k => HOLES.push({ name: SECTIONS[s].label + ' ' + noteName(k), section: s, key: k }));
HOLES.push({ name: 'Bass drum and cymbal', section: 'Drum' }, { name: 'Rewind' });

// Every rank: the section that plays it, the stop hole it needs (0 = always on),
// and where it lives in Wurlitzer153.sf2 and in the project's MIDI files.
const RANKS = [
  { id: 'Trombone', track: 'Bass Trombones', section: 'Trombone', stop: 0, ch: 0, prog: 0 },
  { id: 'Bass8', track: 'Bass Stopped 8ft', section: 'Bass', stop: 0, ch: 1, prog: 1 },
  { id: 'Bass4', track: 'Bass Open 4ft', section: 'Bass', stop: 0, ch: 2, prog: 2 },
  { id: 'Bass2', track: 'Bass Stopped 2ft', section: 'Bass', stop: 0, ch: 3, prog: 3 },
  { id: 'AccompFlute', track: 'Accomp Stop Flute', section: 'Accomp', stop: 0, ch: 4, prog: 4 },
  { id: 'AccompViolin', track: 'Accomp Violins', section: 'Accomp', stop: 0, ch: 5, prog: 14 },
  { id: 'AccompCeleste', track: 'Accomp Violin Celeste', section: 'Accomp', stop: 3, ch: 15, prog: 15 },
  { id: 'MelodyViolin', track: 'Melody Violins', section: 'Melody', stop: 0, ch: 6, prog: 6 },
  { id: 'MelodyFlute', track: 'Melody Stop Flute', section: 'Melody', stop: 0, ch: 7, prog: 7 },
  { id: 'OpenFlute', track: 'Melody Open Flute', section: 'Melody', stop: 3, ch: 8, prog: 8 },
  { id: 'Flageolet', track: 'Melody Flageolet', section: 'Melody', stop: 3, ch: 10, prog: 9 },
  { id: 'Trumpet', track: 'Counter Trumpet', section: 'Counter', stop: 0, ch: 11, prog: 10 },
  { id: 'Cello', track: 'Counter Cello', section: 'Counter', stop: 1, ch: 12, prog: 11 },
  { id: 'CounterFlute', track: 'Counter Stop Flute', section: 'Counter', stop: 1, ch: 13, prog: 12 },
  { id: 'Bells', track: 'Bells', section: 'Melody', stop: 2, ch: 14, prog: 13 }
];
const STOPS = {
  1: { name: 'Shutters, cellos and flutes', short: 'Shutters + cellos', who: 'Opens the swell shutters and adds the 15 cellos and 15 stopped flutes to the counter-melody.' },
  2: { name: 'Bells', short: 'Bells', who: 'The 16 bells play along with the melody.' },
  3: { name: 'Open flutes, flageolets and celestes', short: 'Flutes + flageolets', who: 'Adds the 16 open flutes and 16 flageolets to the melody, and 9 violin celestes to the accompaniment.' }
};

const holeFor = (section, key) => {
  const i = SECTIONS[section].keys.indexOf(key);
  return i < 0 ? 0 : SECTIONS[section].first + i;
};

// ---------- MIDI reading ----------
function parseMidi(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const u32 = p => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
  const u16 = p => (b[p] << 8) | b[p + 1];
  if (b.length < 14 || u32(0) !== 0x4d546864) throw new Error('This is not a MIDI file.');
  const div = u16(12);
  if (div & 0x8000) throw new Error('This MIDI uses film (SMPTE) timing, which this app can’t read.');
  const dec = new TextDecoder();
  const parts = new Map(), tempos = [], metas = [];
  let title = '', p = 8 + u32(4), trackNo = 0, endTick = 0;
  while (p + 8 <= b.length) {
    const id = u32(p), len = u32(p + 4), end = Math.min(b.length, p + 8 + len);
    let q = p + 8; p = end;
    if (id !== 0x4d54726b) continue;
    let t = 0, rs = 0, name = '';
    const open = {}, mine = [];
    const vlq = () => { let v = 0, c; do { c = b[q++]; v = v * 128 + (c & 127); } while (c & 128 && q < end); return v; };
    const part = ch => {
      const k = trackNo + ':' + ch;
      if (!parts.has(k)) { const o = { track: trackNo, ch, name: '', prog: 0, notes: [], ccs: [] }; parts.set(k, o); mine.push(o); }
      return parts.get(k);
    };
    while (q < end) {
      t += vlq();
      let s = b[q];
      if (s & 128) q++; else s = rs;
      if (s === 0xff) {
        const ty = b[q++], l = vlq(), d = b.subarray(q, q + l); q += l;
        if (ty === 0x03) { name = dec.decode(d).trim(); if (trackNo === 0) title = name; }
        else if (ty === 0x51) tempos.push({ tick: t, us: (d[0] << 16) | (d[1] << 8) | d[2] });
        else if (ty === 0x58 || ty === 0x59 || ty === 0x06) metas.push({ tick: t, ty, d: Array.from(d) });
        else if (ty === 0x2f) break;
      } else if (s >= 0xf0) { q += vlq(); }
      else if (s & 128) {
        rs = s;
        const h = s >> 4, ch = s & 15, a = b[q++], v = (h === 12 || h === 13) ? 0 : b[q++];
        if (h === 9 && v) { const n = { key: a, a: t, b: -1 }; part(ch).notes.push(n); (open[ch + ':' + a] = open[ch + ':' + a] || []).push(n); }
        else if (h === 8 || h === 9) { const o = open[ch + ':' + a]; if (o && o.length) o.shift().b = t; }
        else if (h === 12) part(ch).prog = a;
        else if (h === 11) part(ch).ccs.push({ tick: t, cc: a, v });
      } else throw new Error('This MIDI file is damaged.');
    }
    for (const o of mine) { o.name = name; for (const n of o.notes) if (n.b < 0) n.b = t; }
    endTick = Math.max(endTick, t);
    trackNo++;
  }
  const map = tempoMap(div, tempos);
  const out = [...parts.values()];
  for (const o of out) for (const n of o.notes) { n.t0 = map.sec(n.a); n.t1 = map.sec(n.b); }
  if (out.length && out[0].track === 0 && title === out[0].name && trackNo === 1) title = title || '';
  return { title, map, metas, parts: out };
}

function tempoMap(div, tempos) {
  const list = tempos.slice().sort((a, b) => a.tick - b.tick);
  if (!list.length || list[0].tick > 0) list.unshift({ tick: 0, us: 500000 });
  let s = 0;
  list.forEach((e, i) => { if (i) s += (e.tick - list[i - 1].tick) * list[i - 1].us / div / 1e6; e.s = s; });
  const at = (k, v) => { let lo = 0, hi = list.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (list[m][k] <= v) lo = m; else hi = m - 1; } return list[lo]; };
  return {
    div, list,
    sec: t => { const e = at('tick', t); return e.s + (t - e.tick) * e.us / div / 1e6; },
    tick: x => { const e = at('s', x); return Math.max(0, Math.round(e.tick + (x - e.s) * 1e6 * div / e.us)); }
  };
}

// ---------- Which track plays what ----------
const ROLES = [['', 'Leave out'], ['Melody', 'Melody'], ['Counter', 'Counter-melody'], ['Accomp', 'Accompaniment'],
  ['Bass', 'Bass'], ['Trombone', 'Trombones'], ['BassTrombone', 'Bass + trombones'], ['Bells', 'Bells + melody'], ['Split', 'Piano: split by pitch'], ['Drums', 'Drums']]
  .concat(RANKS.filter(r => r.id !== 'Bells' && r.id !== 'Trombone').map(r => ['rank:' + r.id, 'Rank: ' + r.track]));

function guessRoles(midi) {
  const roles = midi.parts.map(p => {
    if (!p.notes.length) return '';
    const n = p.name.toLowerCase();
    const rank = RANKS.find(r => r.track.toLowerCase() === n || (r.id === 'Flageolet' && n === 'melody octave violin'));
    if (rank) return rank.id === 'Bells' || rank.id === 'Trombone' ? rank.id : 'rank:' + rank.id;
    if (p.ch === 9 || /drum|perc/.test(n)) return 'Drums';
    if (/trombone/.test(n)) return 'Trombone';
    if (/bell|glock/.test(n)) return 'Bells';
    if (/counter|trumpet/.test(n)) return 'Counter';
    if (/accomp|chord/.test(n)) return 'Accomp';
    if (/melody|lead|treble/.test(n)) return 'Melody';
    if (/bass/.test(n)) return 'Bass';
    return null;
  });
  // Anything still unknown is placed by how high it plays.
  midi.parts.forEach((p, i) => {
    if (roles[i] !== null) return;
    const ks = p.notes.map(x => x.key).sort((a, b) => a - b);
    if (ks[Math.floor(ks.length * 0.95)] - ks[Math.floor(ks.length * 0.05)] > 26) { roles[i] = 'Split'; return; }
    const avg = p.notes.reduce((s, x) => s + x.key, 0) / p.notes.length;
    roles[i] = avg < 50 ? 'Bass' : avg < 63 ? 'Accomp' : avg < 71 && !roles.includes('Counter') ? 'Counter' : 'Melody';
  });
  return roles;
}

// A piano part covers the whole organ: low notes to the bass, middle to the accompaniment, high to the melody.
const sectionsOf = (role, key) => {
  if (role === 'Split') return [key < 52 ? 'Bass' : key < 67 ? 'Accomp' : 'Melody'];
  if (!role || role === 'Drums') return [];
  if (role === 'BassTrombone') return ['Bass', 'Trombone'];
  if (role === 'Bells') return ['Melody'];
  if (role.startsWith('rank:')) return [RANKS.find(r => r.id === role.slice(5)).section];
  return [role];
};

// Find the organ note for a MIDI note: move by octaves into range, then apply the "missing note" choice.
function placeKey(section, key, missing) {
  const keys = SECTIONS[section].keys, lo = Math.min(...keys), hi = Math.max(...keys);
  let k = key, moved = false;
  if (section === 'Bass' || section === 'Trombone') {
    // Only G, C and D exist: use the nearest of them in pitch class.
    if (keys.includes(k)) return { key: k, moved: false, sub: false };
    let best = keys[0], bd = 99;
    for (const c of keys) { const d = Math.abs(((k - c) % 12 + 18) % 12 - 6); if (d < bd) { bd = d; best = c; } }
    return { key: best, moved: bd === 0, sub: bd > 0 };
  }
  while (k < lo) { k += 12; moved = true; }
  while (k > hi) { k -= 12; moved = true; }
  if (k < lo) return { key: 0 };
  if (keys.includes(k)) return { key: k, moved, sub: false };
  if (missing === 'near') {
    const near = keys.slice().sort((a, b) => Math.abs(a - k) - Math.abs(b - k) || a - b)[0];
    return { key: near, moved, sub: true };
  }
  return { key: 0 };
}

function bestShift(midi, roles) {
  let best = 0, bs = -1;
  for (const s of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
    let ok = 0;
    midi.parts.forEach((p, i) => { for (const n of p.notes) for (const sec of sectionsOf(roles[i], n.key + s)) {
      const r = placeKey(sec, n.key + s, 'skip'); if (r.key && !r.sub) ok++;
    } });
    if (ok > bs) { bs = ok; best = s; }
  }
  return best;
}

// ---------- MIDI -> song ----------
// song = { title, map, metas, notes:[{hole,t0,t1}], stops:{1:[[on,off]..],2:..,3:..}, len, report:[..] }
const GAP = 0.045;          // paper left between two holes in one lane, in seconds
const SAME = 0.02;          // starts this close together are one note
function buildSong(midi, roles, opt) {
  opt = Object.assign({ shift: 0, missing: 'skip' }, opt);
  const lanes = {}, ccs = {}, count = { moved: 0, sub: 0, out: 0, drumOut: 0 };
  const seen = new Set();
  const add = (hole, n, rank) => (lanes[hole] = lanes[hole] || []).push({ hole, t0: n.t0, t1: n.t1, ranks: rank ? [rank] : [] });
  let saved = null;
  // This app's own MIDIs carry the stops, so the ranks that depend on a stop don't need to be read.
  const own = midi.parts.some(p => p.name === STOP_TRACK && p.ccs.length);
  midi.parts.forEach((p, i) => {
    const role = roles[i];
    const mark = p.ccs.filter(c => c.cc === 80 || c.cc === 81);
    if (p.name === STOP_TRACK && mark.length) { saved = mark.map(c => ({ t: midi.map.sec(c.tick), stop: c.v, on: c.cc === 81 })); return; }
    if (!role) return;
    if (role === 'Drums') {
      for (const n of p.notes) {
        if ([35, 36, 41, 49, 57].includes(n.key)) add(DRUM, { t0: n.t0, t1: n.t0 + Math.min(0.15, Math.max(0.1, n.t1 - n.t0)) });
        else if ([37, 38, 39, 40].includes(n.key)) add(SNARE, { t0: n.t0, t1: Math.max(n.t1, n.t0 + 0.06) });
        else count.drumOut++;
      }
      ccs.Drums = p.ccs; return;
    }
    const rank = role.startsWith('rank:') ? role.slice(5) : role === 'Bells' ? 'Bells' : role === 'Trombone' ? 'Trombone' : '';
    if (rank) { seen.add(rank); ccs[rank] = p.ccs; }
    if (own && rank && RANKS.find(r => r.id === rank).stop) return;
    for (const n of p.notes) for (const sec of sectionsOf(role, n.key + opt.shift)) {
      const r = placeKey(sec, n.key + opt.shift, opt.missing);
      if (!r.key) { count.out++; continue; }
      if (r.moved) count.moved++;
      if (r.sub) count.sub++;
      add(holeFor(sec, r.key), n, rank);
    }
  });
  // One lane = one hole in the paper: join doubled notes, keep a bit of paper between repeats.
  const notes = [];
  for (const h in lanes) {
    const out = [];
    for (const n of lanes[h].sort((a, b) => a.t0 - b.t0 || b.t1 - a.t1)) {
      const l = out[out.length - 1];
      if (l && n.t0 - l.t0 < SAME) { l.t1 = Math.max(l.t1, n.t1); l.ranks.push(...n.ranks); continue; }
      if (l && l.t1 > n.t0 - GAP) l.t1 = Math.max(l.t0 + Math.min(0.03, (n.t0 - l.t0) / 2), n.t0 - GAP);
      out.push(n);
    }
    notes.push(...out);
  }
  notes.sort((a, b) => a.t0 - b.t0 || a.hole - b.hole);
  const len = notes.reduce((m, n) => Math.max(m, n.t1), 0);
  const report = [];
  const song = { title: midi.title || '', map: midi.map, metas: midi.metas, notes, len, ccs, report, stops: { 1: [], 2: [], 3: [] } };
  if (saved) { song.stops = stopsFromMarks(saved, len); report.push({ ok: true, text: 'Stops were read from this app’s own stop track.' }); }
  else inferStops(song, seen);

  if (count.out) report.push({ text: `${count.out} notes were left out because the organ has no pipe for them.` });
  if (count.sub) report.push({ text: `${count.sub} notes use the nearest pipe instead, because the organ doesn’t have theirs.` });
  if (count.moved) report.push({ text: `${count.moved} notes were moved by an octave to fit the organ.` });
  if (count.drumOut) report.push({ text: `${count.drumOut} drum hits were left out. The organ only has a snare and a bass drum with cymbal.` });
  // Ranks with no stop can never be silent while their section plays.
  for (const r of RANKS) {
    if (r.stop || !seen.has(r.id)) continue;
    const lone = notes.filter(n => HOLES[n.hole].section === r.section && n.ranks.length && !n.ranks.includes(r.id));
    if (lone.length) report.push({ text: `${lone.length} ${SECTIONS[r.section].label.toLowerCase()} notes don’t use “${r.track}” in the MIDI. On the real organ that rank has no off switch, so it will play them too.`, at: lone[0].t0 });
  }
  for (const n of notes) delete n.ranks;
  return song;
}

function stopsFromMarks(marks, len) {
  const s = { 1: [], 2: [], 3: [] }, open = {};
  for (const m of marks.sort((a, b) => a.t - b.t)) {
    if (!s[m.stop]) continue;
    if (m.on && open[m.stop] === undefined) open[m.stop] = m.t;
    if (!m.on && open[m.stop] !== undefined) { s[m.stop].push([open[m.stop], m.t]); delete open[m.stop]; }
  }
  for (const k in open) s[k].push([open[k], len]);
  return s;
}

// A MIDI with one track per rank says which ranks sound on each note. Turn that back into stops.
function inferStops(song, seen) {
  for (const stop of [1, 2, 3]) {
    const ranks = RANKS.filter(r => r.stop === stop && seen.has(r.id));
    if (!ranks.length) continue;
    const secs = new Set(ranks.map(r => r.section));
    const votes = [];
    for (const n of song.notes) {
      const sec = HOLES[n.hole].section;
      if (!secs.has(sec) || !n.ranks.length) continue;
      const want = ranks.some(r => r.section === sec && n.ranks.includes(r.id));
      const l = votes[votes.length - 1];
      if (l && n.t0 - l.t < SAME) { l.v += want ? 1 : -1; l.n++; if (want) l.on++; } else votes.push({ t: n.t0, v: want ? 1 : -1, n: 1, on: want ? 1 : 0 });
    }
    // Runs shorter than this are not worth throwing a stop for.
    const runs = [];
    for (const v of votes) { const on = v.v > 0 || (v.v === 0 && runs.length > 0 && runs[runs.length - 1].on); const l = runs[runs.length - 1]; if (l && l.on === on) { l.n += v.n; l.b = v.t; } else runs.push({ on, t: v.t, b: v.t, n: v.n }); }
    for (let i = 1; i < runs.length; i++) runs[i - 1].end = runs[i].t;
    if (runs.length) runs[runs.length - 1].end = song.len;
    const merged = [];
    for (const r of runs) {
      const l = merged[merged.length - 1];
      if (l && (r.on === l.on || r.end - r.t < 0.5)) l.end = r.end; else merged.push(Object.assign({}, r));
    }
    song.stops[stop] = merged.filter(r => r.on).map(r => [r.t, r.end]);
    let off = 0, first = null;
    for (const v of votes) { const on = song.stops[stop].some(s => v.t >= s[0] - 1e-6 && v.t < s[1] - 1e-6 || v.t === s[1] && s[1] === song.len); const bad = on ? v.n - v.on : v.on; if (bad) { off += bad; if (first === null) first = v.t; } }
    if (off) song.report.push({ text: `${off} notes don’t match the “${STOPS[stop].short}” stop. One stop works for the whole section, so it can’t switch for single notes.`, at: first });
  }
}

// ---------- Stops ----------
function tidyStops(spans, len) {
  const s = spans.map(x => [Math.max(0, Math.min(x[0], x[1])), Math.min(len, Math.max(x[0], x[1]))]).filter(x => x[1] - x[0] > 0.05).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1] + 0.05) l[1] = Math.max(l[1], x[1]); else out.push(x); }
  return out;
}
// Paint a stretch on or off.
function paintStop(spans, a, b, on, len) {
  if (a > b) [a, b] = [b, a];
  if (on) return tidyStops(spans.concat([[a, b]]), len);
  const out = [];
  for (const s of spans) { if (s[1] <= a || s[0] >= b) out.push(s.slice()); else { if (s[0] < a) out.push([s[0], a]); if (s[1] > b) out.push([b, s[1]]); } }
  return tidyStops(out, len);
}

// Turn the stops into real punches. Holes 1-3 switch a stop on and it stays on. The only way to
// switch one off is hole 4, which switches ALL of them off, so the ones that stay on are punched again.
const CANCEL_DELAY = 0.2;   // a stop drops this long after hole 4 opens, unless punched again
const PUNCH = 0.1;
function stopPunches(stops) {
  const ch = [];
  for (const k of [1, 2, 3]) for (const [a, b] of stops[k]) ch.push({ t: a, k, on: true }, { t: b, k, on: false });
  ch.sort((a, b) => a.t - b.t);
  const groups = [{ t: 0, list: [] }];
  for (const c of ch) { const g = groups[groups.length - 1]; if (c.t - g.t < 0.25) g.list.push(c); else groups.push({ t: c.t, list: [c] }); }
  const state = {}, out = [];
  groups.forEach((g, i) => {
    const before = Object.assign({}, state);
    for (const c of g.list) state[c.k] = c.on;
    const drop = i === 0 || [1, 2, 3].some(k => before[k] && !state[k]);   // the song before may have left stops on
    if (drop) out.push({ hole: CANCEL, t0: g.t - CANCEL_DELAY, t1: g.t - CANCEL_DELAY + PUNCH });
    for (const k of [1, 2, 3]) {
      if (!state[k]) continue;
      if (!before[k]) out.push({ hole: k, t0: g.t - 0.02, t1: g.t - 0.02 + PUNCH });
      else if (drop) out.push({ hole: k, t0: g.t - 0.08, t1: g.t - 0.08 + PUNCH });
    }
  });
  return out;
}

// Everything that is punched, in roll time (song time + the blank start).
function rollHoles(song, opt) {
  opt = Object.assign({ lead: 0.5, rewind: false }, opt);
  const h = song.notes.concat(stopPunches(song.stops)).map(n => ({ hole: n.hole, t0: n.t0 + opt.lead, t1: n.t1 + opt.lead }));
  if (opt.rewind) h.push({ hole: REWIND, t0: song.len + opt.lead + 2, t1: song.len + opt.lead + 3.5 });
  return h.sort((a, b) => a.t0 - b.t0 || a.hole - b.hole);
}

// The notes each rank really plays, for listening and for the MIDI file.
function rankNotes(song, rank) {
  const out = [];
  for (const n of song.notes) {
    const h = HOLES[n.hole];
    if (h.section !== rank.section) continue;
    if (!rank.stop) { out.push({ key: h.key, t0: n.t0, t1: n.t1 }); continue; }
    for (const s of song.stops[rank.stop]) {
      const a = Math.max(n.t0, s[0]), b = Math.min(n.t1, s[1]);
      if (b - a > 0.015) out.push({ key: h.key, t0: a, t1: b });
    }
  }
  return out;
}

// ---------- Song string ----------
// "ms since the last event,numbers|..." where +hole opens a hole and -hole closes it.
function encodeString(holes) {
  const ev = new Map();
  const at = t => { const k = Math.max(0, Math.round(t * 1000)); if (!ev.has(k)) ev.set(k, { off: [], on: [] }); return ev.get(k); };
  for (const h of holes) { const a = Math.max(0, Math.round(h.t0 * 1000)), b = Math.max(a + 1, Math.round(h.t1 * 1000)); at(a / 1000).on.push(h.hole); at(b / 1000).off.push(-h.hole); }
  let last = 0; const out = [];
  for (const k of [...ev.keys()].sort((a, b) => a - b)) {
    const e = ev.get(k);
    out.push([k - last, ...e.off.sort((a, b) => b - a), ...e.on.sort((a, b) => a - b)].join(','));
    last = k;
  }
  return out.join('|');
}

function decodeString(text) {
  const holes = [], open = {}; let t = 0;
  const parts = String(text).trim().split('|').filter(x => x.trim());
  if (!parts.length) throw new Error('The string is empty.');
  parts.forEach((p, i) => {
    const v = p.split(',').map(x => x.trim() === '' ? NaN : Number(x));
    if (v.some(x => !Number.isInteger(x)) || v[0] < 0) throw new Error(`Event ${i + 1} of the string can’t be read: “${p.slice(0, 40)}”`);
    t += v[0];
    for (const n of v.slice(1)) {
      const h = Math.abs(n);
      if (h < 1 || h > 54) throw new Error(`Event ${i + 1} uses hole ${h}. This organ only has holes 1 to 54, so the string may be for another organ.`);
      if (n > 0) { if (open[h] === undefined) open[h] = t; }
      else if (open[h] !== undefined) { holes.push({ hole: h, t0: open[h] / 1000, t1: t / 1000 }); delete open[h]; }
    }
  });
  for (const h in open) holes.push({ hole: +h, t0: open[h] / 1000, t1: Math.max(t, open[h] + 10) / 1000 });
  return holes.sort((a, b) => a.t0 - b.t0 || a.hole - b.hole);
}

function songFromHoles(holes, lead) {
  const notes = holes.filter(h => h.hole > CANCEL && h.hole !== REWIND).map(h => ({ hole: h.hole, t0: Math.max(0, h.t0 - lead), t1: h.t1 - lead })).filter(n => n.t1 > n.t0);
  if (!notes.length) throw new Error('There are no notes in this string.');
  const len = notes.reduce((m, n) => Math.max(m, n.t1), 0);
  const stops = { 1: [], 2: [], 3: [] }, on = {}, off = {};
  const drop = t => { for (const k in off) if (off[k] <= t) { stops[k].push([on[k], off[k]]); delete on[k]; delete off[k]; } };
  for (const h of holes) {
    const t = h.t0 - lead; drop(t);
    if (h.hole === CANCEL) { for (const k in on) if (off[k] === undefined) off[k] = t + CANCEL_DELAY; }
    else if (h.hole < CANCEL) { delete off[h.hole]; if (on[h.hole] === undefined) on[h.hole] = Math.max(0, t + 0.02); }
  }
  drop(Infinity);
  for (const k in on) stops[k].push([on[k], len]);
  for (const k of [1, 2, 3]) stops[k] = tidyStops(stops[k], len);
  return { title: '', map: tempoMap(480, []), metas: [], notes, len, stops, ccs: {}, report: [] };
}

// ---------- MIDI writing ----------
const STOP_TRACK = 'Stops (roll holes 1-3)';
function writeMidi(song) {
  const map = song.map, enc = new TextEncoder();
  const vlq = n => { const o = [n & 127]; while ((n = Math.floor(n / 128))) o.unshift((n & 127) | 128); return o; };
  const track = (name, ev) => {
    const nb = enc.encode(name), o = [0, 0xff, 3, ...vlq(nb.length), ...nb]; let t = 0;
    ev.map((e, i) => [e, i]).sort((x, y) => x[0].t - y[0].t || x[0].o - y[0].o || x[1] - y[1]).forEach(([e]) => { for (const c of vlq(e.t - t)) o.push(c); for (const c of e.d) o.push(c); t = e.t; });
    o.push(0, 0xff, 0x2f, 0);
    const n = o.length;
    return [0x4d, 0x54, 0x72, 0x6b, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255].concat(o);
  };
  const noteEv = (ch, list) => {
    const ev = [];
    for (const n of list) { const a = map.tick(n.t0), b = Math.max(a + 1, map.tick(n.t1)); ev.push({ t: a, o: 3, d: [0x90 | ch, n.key, 100] }, { t: b, o: 2, d: [0x80 | ch, n.key, 0] }); }
    return ev;
  };
  // Loud and soft from the original file are kept.
  const ccEv = (ch, id) => (song.ccs[id] || []).filter(c => c.cc !== 80 && c.cc !== 81).map(c => ({ t: c.tick, o: 1, d: [0xb0 | ch, c.cc, c.v] }));
  const tracks = [track(song.title || 'Wurlitzer 153', map.list.map(e => ({ t: e.tick, o: 0, d: [0xff, 0x51, 3, e.us >> 16, (e.us >> 8) & 255, e.us & 255] }))
    .concat(song.metas.map(m => ({ t: m.tick, o: 0, d: [0xff, m.ty, ...vlq(m.d.length), ...m.d] }))))];
  for (const r of RANKS) tracks.push(track(r.track, [{ t: 0, o: 0, d: [0xc0 | r.ch, r.prog] }, ...ccEv(r.ch, r.id), ...noteEv(r.ch, rankNotes(song, r))]));
  tracks.push(track('Drums', [{ t: 0, o: 0, d: [0xc9, 0] }, ...ccEv(9, 'Drums'), ...noteEv(9, song.notes.filter(n => n.hole === SNARE || n.hole === DRUM).map(n => ({ key: n.hole === DRUM ? 35 : 38, t0: n.t0, t1: n.t1 })))]));
  const marks = [];
  for (const k of [1, 2, 3]) for (const [a, b] of song.stops[k]) marks.push({ t: map.tick(a), o: 1, d: [0xb9, 81, k] }, { t: map.tick(b), o: 0, d: [0xb9, 80, k] });
  if (!marks.length) marks.push({ t: 0, o: 0, d: [0xb9, 80, 1] });
  tracks.push(track(STOP_TRACK, marks));
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, map.div >> 8, map.div & 255];
  const total = tracks.reduce((s, t) => s + t.length, head.length), out = new Uint8Array(total);
  let p = head.length; out.set(head); for (const t of tracks) { out.set(t, p); p += t.length; }
  return out;
}

const api = { NOTES, noteName, SECTIONS, HOLES, RANKS, STOPS, ROLES, SNARE, DRUM, CANCEL, REWIND, CANCEL_DELAY, parseMidi, tempoMap, guessRoles, bestShift, buildSong, tidyStops, paintStop, stopPunches, rollHoles, rankNotes, encodeString, decodeString, songFromHoles, writeMidi };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Organ = api;
})(typeof self !== 'undefined' ? self : this);
