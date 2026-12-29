// node test/ui.js libs original outfolder song.mid '{"composer":"..."}' : drives this page and MIDIMapper166 side by side in a browser.
// libs = a folder with spessa.js (spessasynth_lib bundled as a module) and node_modules (@tonejs/midi, spessasynth_lib).
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const [lib, original, out, song] = process.argv.slice(2);
const C = require('../js/core.js');
const serve = dir => new Promise(ok => { const s = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]), f = u.startsWith('/lib/') ? lib + u.slice(4) : path.join(dir, u === '/' ? 'index.html' : u); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'application/octet-stream' }); if (/main\.js$/.test(f)) return r.end(fs.readFileSync(f, 'utf8').replace(/"https:.*esm"/, '"/lib/spessa.js"').replace(/"https:.*processor.min.js"/, '"/lib/node_modules/spessasynth_lib/dist/spessasynth_processor.min.js"')); fs.createReadStream(f).pipe(r); }).listen(0, () => ok('http://localhost:' + s.address().port)); });
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const js = f => ({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(f) });
  const open = async (url, name) => {
    const x = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }), p = await x.newPage(); p.errs = []; p.setDefaultTimeout(8000);
    p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => m.type() === 'error' && p.errs.push(m.text())); p.on('dialog', d => { p.errs.push('dialog ' + d.message()); d.accept(); });
    await x.route(/unpkg|jsdelivr/, r => { const u = r.request().url(); r.fulfill(/tonejs/.test(u) ? js(lib + '/node_modules/@tonejs/midi/build/Midi.js') : /processor/.test(u) ? js(lib + '/node_modules/spessasynth_lib/dist/spessasynth_processor.min.js') : /tinysynth/.test(u) ? js(lib + '/node_modules/webaudio-tinysynth/webaudio-tinysynth.js') : js(lib + '/spessa.js')); });
    await p.addInitScript(() => { const C = AudioNode.prototype.connect; AudioNode.prototype.connect = function (d, ...r) { if (d === this.context.destination) { const a = this.context.createAnalyser(); a.fftSize = 32768; C.call(this, a); window.__peak = () => { const f = new Float32Array(32768); a.getFloatTimeDomainData(f); return Math.max(...f.map(Math.abs)); }; } return C.call(this, d, ...r); }; });
    await p.goto(url); await p.waitForTimeout(300);
    const shot = n => p.screenshot({ path: `${out}/${name}-${n}.png`, fullPage: true });
    await shot('1-import'); await p.setInputFiles('#midi-upload', song); await p.waitForTimeout(500);
    if (await p.locator('#import-modal').isVisible()) { await shot('1b-modal'); await p.click('text=Modify Existing'); }
    await shot('1c-routing'); await p.click('text=Confirm Routing'); await p.waitForTimeout(500);
    await p.waitForFunction(() => /Ready|failed/.test(document.getElementById('audio-status').innerText), null, { timeout: 60000 });
    await shot('2-editor'); await p.click('#tab-export'); await p.waitForTimeout(400); await shot('3-export'); await p.click('#tab-settings'); await p.waitForTimeout(400); await shot('4-settings');
    p.shot = shot; return p;
  };
  const [a, n] = await Promise.all([open(await serve(original), 'old'), open(await serve(path.join(__dirname, '..')), 'new')]);
  console.log('original errors', a.errs, '\nnew errors', n.errs);
  const save = async (sel, f) => { const [d] = await Promise.all([n.waitForEvent('download', { timeout: 60000 }), n.click(sel)]); await d.saveAs(out + '/' + f); return d.suggestedFilename(); };
  await n.click('#tab-export'); await n.waitForTimeout(500); await n.shot('5-roll');
  console.log(await n.innerText('#roll-info')); console.log(await n.innerText('#string-info'));
  const label = JSON.parse(process.argv[6] || '{}'); for (const k in label) { await n.fill('#label-' + k, label[k]); await n.locator('#label-' + k).blur(); }
  console.log('label', await n.evaluate(() => ['title', 'composer', 'arranger', 'number', 'year', 'extra'].map(k => document.getElementById('label-' + k).value)));
  await n.waitForTimeout(300); await n.shot('5-roll'); const str = await n.inputValue('#string-out');
  const m = C.parseMidi(fs.readFileSync(song)), want = C.encodeString(C.rollHoles(C.buildSong(m, C.guessRoles(m), {}), {}));
  const same = (x, y, w) => { const f = s => { const h = C.decodeString(s), l = C.leadOf(h); return h.map(q => ({ hole: q.hole, t0: q.t0 - l, t1: q.t1 - l })).sort((a, b) => a.hole - b.hole || a.t0 - b.t0); }, A = f(x), B = f(y); let bad = 0, max = 0; A.forEach((h, i) => { const g = B[i]; if (!g || g.hole !== h.hole) bad++; else max = Math.max(max, Math.abs(g.t0 - h.t0), Math.abs(g.t1 - h.t1)); }); console.log(w, A.length, B.length, 'wrong hole', bad, 'largest time difference', max.toFixed(3)); };
  same(want, str, 'page string vs MIDI:');
  console.log(await save('#roll-btn', 'roll.zip'), await save('text=Download String', 's.txt'), await save('text=Download Roblox Song', 's.rbxmx'), await save('text=Download Roblox Decoder', 'd.rbxmx'));
  // every join between two pictures must be plain paper, and every hole must still be there within 11 pixels
  console.log('joins', JSON.stringify(await n.evaluate(() => {
    const T = 4096, r = { pictures: 0, dirtyRows: 0, holesAtJoins: 0, holes: 0, missing: 0, furthest: 0 };
    for (const speed of [243, 97, 1024]) for (const start of ['bottom', 'top']) {
      const holes = Organ.decodeString(document.getElementById('string-out').value), o = { px: 1024, tile: T, speed: speed / (1024 / 7) * 5, end: Math.max(...holes.map(h => h.t1)) + .5, color: '#dcbc7c', style: 'chain', holes: 'clear', start };
      const L = Render.layout(o), cut = o.cuts = Render.cuts(holes, o), by = {}; for (const c of cut) (by[Math.round(c.x)] = by[Math.round(c.x)] || []).push(c);
      for (const h of holes) { r.holes++; if (speed === 243 && start === 'bottom' && Math.floor(h.t0 * L.pps / T) !== Math.floor(h.t1 * L.pps / T)) r.holesAtJoins++; const x = Math.round(((7 - 53 * .1227) / 2 + (h.hole - 1) * .1227) * 1024 / 7), d = Math.min(...(by[x] || []).filter(c => c.b > h.t0 * L.pps - 12 && c.a < h.t1 * L.pps + 11).map(c => Math.abs(c.a - h.t0 * L.pps))); if (d > 11.2) r.missing++; else r.furthest = Math.max(r.furthest, d); }
      if (speed > 1000) { for (const c of cut) if (Math.abs(Math.round(c.a / T) * T - c.a) < 2.4 || Math.floor(c.a / T) !== Math.floor(c.b / T)) r.dirtyRows++; continue; }
      for (let i = 0; i < L.tiles; i++) { const v = document.createElement('canvas'); Render.drawTile(v, holes, o, i); r.pictures++; for (const y of [0, 1, T - 2, T - 1]) { const d = v.getContext('2d').getImageData(0, y, 1024, 1).data; for (let k = 0; k < d.length; k += 4) if (d[k + 3] !== 255 || d[k] !== 220 || d[k + 1] !== 188 || d[k + 2] !== 124) { r.dirtyRows++; break; } } v.width = 0; }
    }
    return r; })));
  // play, and check that sound comes out
  await n.click('#tab-editor'); await n.click('#play-btn'); await n.waitForTimeout(4000); await n.shot('2b-playing');
  console.log('loudest sample', await n.evaluate(() => window.__peak ? window.__peak() : 'not measured')); console.log('slider after 4 s', await n.inputValue('#tick-slider')); await n.click('text=■ Stop');
  // stops: register switch, piston, saving and opening again
  const at = async t => { await n.evaluate(t => { const s = document.getElementById('tick-slider'); s.value = t; s.dispatchEvent(new Event('input')); }, t); };
  const max = +await n.getAttribute('#tick-slider', 'max');
  const on = () => n.evaluate(() => [...document.querySelectorAll('#page-editor input[type=checkbox]')].filter(x => x.checked).map(x => x.id.replace('coupled-register-', '')).join(', '));
  await at(Math.round(max / 3)); console.log('on:', await on());
  await n.locator('[id="coupled-register-Bell Register"]').evaluate(x => x.click()); console.log('bells flipped:', await on());
  await at(Math.round(max / 3) + 20); await n.click('text=Forte'); console.log('Forte:', await on()); await n.shot('2c-forte');
  await at(Math.round(max / 2)); await n.click('text=General Cancel'); console.log('General Cancel:', await on());
  await n.click('#tab-export'); const s1 = await n.inputValue('#string-out'); console.log(await n.innerText('#roll-info'));
  await n.click('#tab-export'); console.log(await save('#export-btn', 'again.mid'));
  await n.click('#tab-import'); await n.setInputFiles('#midi-upload', []); await n.reload(); await n.setInputFiles('#midi-upload', out + '/again.mid'); await n.waitForTimeout(500);
  await n.click('text=Modify Existing'); console.log('remap shown', await n.locator('#remap-modal').count()); await n.click('text=Confirm Routing'); await n.click('#tab-export'); await n.waitForTimeout(300);
  same(s1, await n.inputValue('#string-out'), 'saved MIDI opened again:');
  console.log('label again', await n.evaluate(() => ['title', 'composer', 'arranger', 'number', 'year', 'extra'].map(k => document.getElementById('label-' + k).value)));
  await n.fill('#string-in', s1); await n.click('text=Decode & Open'); await n.waitForTimeout(500); await n.click('#tab-export'); await n.waitForTimeout(300);
  same(s1, await n.inputValue('#string-out'), 'string opened again:');
  await n.fill('#string-in', 'hello'); await n.click('text=Decode & Open');
  // settings
  await n.click('#tab-settings'); await n.locator('#dark-mode-toggle').evaluate(x => x.click()); await n.locator('#show-midi-toggle').evaluate(x => x.click()); await n.selectOption('#missing-notes', 'near'); await n.selectOption('#time-format-select', 'time'); await n.shot('4b-dark');
  await n.click('#page-settings >> text=Forte'); await n.click('text=Reset to Default'); await n.locator('#coupled-registers-switch').evaluate(x => x.click()); await n.click('#tab-editor'); await n.shot('2d-dark'); await n.setViewportSize({ width: 390, height: 844 }); await n.shot('2e-phone');
  await n.locator('#stop-44').evaluate(x => x.click()); await n.click('#tab-export'); console.log(await n.innerText('#roll-info')); await n.shot('5b-phone');
  console.log('new errors at the end', n.errs); await b.close(); process.exit();
})();
