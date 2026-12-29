// Lets you hear the song. Uses Wurlitzer153.sf2 when you load it, and simple organ tones until then.
(function (root) {
'use strict';
const { RANKS, rankNotes, SNARE, DRUM } = root.Organ;
let ctx = null, font = null, master = null, timer = 0, live = new Set(), state = null;

// ---------- Soundfont reading: just what this organ's file needs ----------
function readFont(buf) {
  const v = new DataView(buf), id = p => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
  if (buf.byteLength < 12 || id(0) !== 'RIFF' || id(8) !== 'sfbk') throw new Error('This is not a soundfont (.sf2) file.');
  const ch = {};
  const walk = (p, end) => { while (p + 8 <= end) { const k = id(p), n = v.getUint32(p + 4, true); if (k === 'LIST') walk(p + 12, p + 8 + n); else ch[k] = { p: p + 8, n }; p += 8 + n + (n & 1); } };
  walk(12, buf.byteLength);
  for (const k of ['smpl', 'phdr', 'pbag', 'pgen', 'inst', 'ibag', 'igen', 'shdr']) if (!ch[k]) throw new Error('This soundfont is missing its “' + k + '” part.');
  const rows = (k, size, f) => Array.from({ length: Math.floor(ch[k].n / size) }, (_, i) => f(ch[k].p + i * size));
  const u16 = p => v.getUint16(p, true), u32 = p => v.getUint32(p, true);
  const gen = p => ({ op: u16(p), raw: u16(p + 2), val: v.getInt16(p + 2, true) });
  const phdr = rows('phdr', 38, p => ({ prog: u16(p + 20), bank: u16(p + 22), bag: u16(p + 24) }));
  const pbag = rows('pbag', 4, u16), pgen = rows('pgen', 4, gen);
  const inst = rows('inst', 22, p => u16(p + 20)), ibag = rows('ibag', 4, u16), igen = rows('igen', 4, gen);
  const shdr = rows('shdr', 46, p => ({ a: u32(p + 20), b: u32(p + 24), la: u32(p + 28), lb: u32(p + 32), rate: u32(p + 36), key: v.getUint8(p + 40), cents: v.getInt8(p + 41) }));
  const zones = (from, to, bag, gens, last) => {
    const out = []; let glob = {};
    for (let i = from; i < to; i++) {
      const g = Object.assign({}, glob);
      for (let j = bag[i]; j < bag[i + 1]; j++) g[gens[j].op] = gens[j].op === 43 || gens[j].op === 44 ? [gens[j].raw & 255, gens[j].raw >> 8] : gens[j].op === last ? gens[j].raw : gens[j].val;
      if (g[last] === undefined) { if (i === from) glob = g; } else out.push(g);
    }
    return out;
  };
  const presets = {};
  for (let i = 0; i < phdr.length - 1; i++) {
    const list = [];
    for (const pz of zones(phdr[i].bag, phdr[i + 1].bag, pbag, pgen, 41))
      for (const z of zones(inst[pz[41]], inst[pz[41] + 1], ibag, igen, 53)) list.push({ pz, z, s: shdr[z[53]] });
    presets[phdr[i].bank + ':' + phdr[i].prog] = list;
  }
  return { buf, smpl: ch.smpl.p, presets, cache: new Map() };
}
const inKeys = (g, k) => !g[43] || (k >= g[43][0] && k <= g[43][1]);
const inVel = g => !g[44] || (100 >= g[44][0] && 100 <= g[44][1]);
function sample(ac, s) {
  if (!font.cache.has(s)) {
    const n = Math.max(1, s.b - s.a), src = new Int16Array(font.buf.slice(font.smpl + s.a * 2, font.smpl + s.b * 2)), b = ac.createBuffer(1, n, s.rate), d = b.getChannelData(0);
    for (let i = 0; i < src.length; i++) d[i] = src[i] / 32768;
    font.cache.set(s, b);
  }
  return font.cache.get(s);
}
const tc = x => Math.pow(2, (x === undefined ? -12000 : x) / 1200);

function voice(ac, out, bank, prog, key, t0, t1, keep) {
  const zones = font && font.presets[bank + ':' + prog];
  const done = n => { if (keep) { keep.add(n); n.onended = () => keep.delete(n); } };
  if (zones) {
    for (const { pz, z, s } of zones) {
      if (!inKeys(pz, key) || !inKeys(z, key) || !inVel(z) || !inVel(pz)) continue;
      const g = o => (z[o] || 0) + (pz[o] || 0);
      const root = z[58] !== undefined && z[58] >= 0 ? z[58] : s.key, scale = z[56] === undefined ? 100 : z[56];
      const n = ac.createBufferSource(); n.buffer = sample(ac, s);
      n.playbackRate.value = Math.pow(2, ((key - root) * scale + s.cents + g(51) * 100 + g(52)) / 1200);
      const loop = z[54] === 1 || z[54] === 3;
      if (loop && s.lb > s.la) { n.loop = true; n.loopStart = (s.la - s.a + (z[2] || 0)) / s.rate; n.loopEnd = (s.lb - s.a + (z[3] || 0)) / s.rate; }
      const e = ac.createGain(), vol = Math.pow(10, -g(48) * 0.4 / 200), at = t0 + (z[33] === undefined ? 0 : tc(z[33]));
      const attack = Math.max(0.003, tc(z[34])), rel = Math.max(0.02, Math.min(4, tc(z[38])));
      e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime(vol, at + attack);
      const end = Math.max(t1, at + attack);
      e.gain.setValueAtTime(vol, end); e.gain.setTargetAtTime(0, end, rel / 6);
      n.connect(e); e.connect(out); n.start(at); n.stop(end + rel); done(n);
    }
    return;
  }
  if (bank === 128) {
    const roll = key === 38, len = roll ? Math.max(0.12, t1 - t0) : 0.25;
    const b = ac.createBuffer(1, Math.ceil(ac.sampleRate * len), ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) { const t = i / ac.sampleRate; d[i] = roll ? (Math.random() * 2 - 1) * Math.exp(-(t % 0.0625) * 40) * 0.35 : Math.sin(400 * (1 - Math.exp(-t * 18)) / 18 * 2) * Math.exp(-t * 14) + (Math.random() * 2 - 1) * 0.12 * Math.exp(-t * 9); }
    const n = ac.createBufferSource(), e = ac.createGain(); n.buffer = b; e.gain.value = 0.5; n.connect(e); e.connect(out); n.start(t0); done(n); return;
  }
  const n = ac.createOscillator(), e = ac.createGain(), bell = prog === 13;
  n.type = bell || [1, 4, 7, 8, 9, 12].includes(prog) ? 'triangle' : prog === 0 || prog === 10 ? 'square' : 'sawtooth';
  const vol = bell ? 0.35 : n.type === 'triangle' ? 0.16 : 0.05;
  n.frequency.value = 440 * Math.pow(2, (key + (bell || prog === 8 || prog === 9 || prog === 14 || prog === 15 ? 12 : 0) - 69) / 12);
  if (prog === 15) n.detune.value = 9;
  e.gain.setValueAtTime(0, t0); e.gain.linearRampToValueAtTime(vol, t0 + 0.008);
  if (bell) e.gain.setTargetAtTime(0, t0 + 0.01, 0.25); else { e.gain.setValueAtTime(vol, Math.max(t0 + 0.008, t1)); e.gain.setTargetAtTime(0, Math.max(t0 + 0.008, t1), 0.015); }
  n.connect(e); e.connect(out); n.start(t0); n.stop(t1 + (bell ? 1 : 0.1)); done(n);
}

function events(song) {
  const ev = [];
  for (const r of RANKS) for (const n of rankNotes(song, r)) ev.push({ t: n.t0, e: n.t1, k: n.key, b: 0, p: r.prog });
  for (const n of song.notes) if (n.hole === SNARE || n.hole === DRUM) ev.push({ t: n.t0, e: n.t1, k: n.hole === DRUM ? 35 : 38, b: 128, p: 0 });
  return ev.sort((a, b) => a.t - b.t);
}
function chain(ac) {
  const g = ac.createGain(), c = ac.createDynamicsCompressor(); g.gain.value = 0.35; g.connect(c); c.connect(ac.destination); return g;
}
function silence() { for (const n of live) { try { n.stop(); } catch (e) { /* already ended */ } } live.clear(); }

async function play(song, from, onEnd) {
  stop();
  if (!ctx) { ctx = new (root.AudioContext || root.webkitAudioContext)(); master = chain(ctx); }
  await ctx.resume();
  state = { song, from, at: ctx.currentTime + 0.1, ev: events(song), i: 0, onEnd };
  while (state.i < state.ev.length && state.ev[state.i].t < from) state.i++;
  timer = setInterval(pump, 40); pump();
}
function pump() {
  if (!state) return;
  const now = time();
  for (; state.i < state.ev.length && state.ev[state.i].t < now + 0.25; state.i++) { const e = state.ev[state.i], a = Math.max(ctx.currentTime, state.at + e.t - state.from); voice(ctx, master, e.b, e.p, e.k, a, a + e.e - e.t, live); }
  if (now > state.song.len + 1) { const f = state.onEnd; stop(); if (f) f(); }
}
// The stops changed while playing: carry on from here with the new ones.
function refresh(song) { if (!state) return; const t = Math.max(0, time()); state.song = song; state.ev = events(song); state.i = state.ev.findIndex(e => e.t >= t + 0.25); if (state.i < 0) state.i = state.ev.length; }
function stop() { clearInterval(timer); state = null; silence(); }
const time = () => state ? state.from + ctx.currentTime - state.at : 0;

async function test(song, from, secs) {   // used by the automatic test
  const ac = new OfflineAudioContext(1, 44100 * secs, 44100), out = chain(ac);
  for (const e of events(song)) if (e.t >= from && e.t < from + secs) voice(ac, out, e.b, e.p, e.k, e.t - from, e.e - from, null);
  const d = (await ac.startRendering()).getChannelData(0); if (font) font.cache.clear(); return d;
}
root.Sound = { play, stop, refresh, time, playing: () => !!state, load: b => { font = readFont(b); return Object.keys(font.presets).length; }, hasFont: () => !!font, test };
})(self);
