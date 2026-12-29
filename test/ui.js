// node test/ui.js song.mid font.sf2 outdir : drives the page in a real browser.
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const [mid, font, out] = process.argv.slice(2);
const diff = (a, b) => { a = a.split('|'); b = b.split('|'); const i = a.findIndex((x, k) => x !== b[k]); return i < 0 && a.length === b.length ? 'same' : ['differs', a.length, b.length, i, a.slice(i, i + 3), b.slice(i, i + 3)]; };
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1200, height: 900 }, acceptDownloads: true }), errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto('file://' + path.resolve(__dirname, '../index.html'));
  const grab = async sel => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.click(sel)]); const f = path.join(out, d.suggestedFilename()); await d.saveAs(f); return f; };
  await p.setInputFiles('#file', mid); await p.waitForTimeout(1500);
  await p.screenshot({ path: out + '/a.png', fullPage: true });
  console.log(await p.textContent('#facts'), '|', await p.textContent('#paperinfo'), '|', await p.textContent('#strinfo'));
  const before = await p.inputValue('#outstr');
  // drag a stop off, look at the change, undo it
  const box = await p.locator('#roll').boundingBox();
  await p.mouse.move(box.x + 300, box.y + 37); await p.mouse.down(); await p.mouse.move(box.x + 420, box.y + 37, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(600);
  console.log('stops after drag', await p.evaluate(() => document.querySelectorAll('.stop')[0].querySelectorAll('.span').length));
  const mid2 = await grab('#savemid'), edited = await p.inputValue('#outstr');
  console.log('string changed', edited !== before); await p.click('#undo'); await p.waitForTimeout(500);
  console.log('undo restores', diff(before, await p.inputValue('#outstr')));
  await p.setInputFiles('#file', mid2); await p.waitForTimeout(800);
  console.log('saved MIDI reopens to the same roll', diff(edited, await p.inputValue('#outstr')));
  await p.fill('#instr', before, { force: true }).catch(async () => { await p.click('#paste summary'); await p.fill('#instr', before); });
  await p.evaluate(() => { document.getElementById('paste').open = true; }); await p.click('#readstr'); await p.waitForTimeout(800);
  console.log('string reopens to the same roll', diff(before, await p.inputValue('#outstr')));
  await p.setInputFiles('#file', mid); await p.waitForTimeout(800);
  console.log(await grab('#savezip'), await grab('#saverbx'));
  await p.setInputFiles('#font', font); await p.waitForTimeout(1500); console.log(await p.textContent('#fontname'));
  await p.evaluate(b => { window.__b = b; }, [...fs.readFileSync(mid)]);
  console.log('sound level', await p.evaluate(async () => { const m = Organ.parseMidi(new Uint8Array(window.__b)), s = Organ.buildSong(m, Organ.guessRoles(m), {}); const d = await Sound.test(s, 60, 8); let e = 0, k = 0; for (const x of d) { e += x * x; k = Math.max(k, Math.abs(x)); } return [Math.sqrt(e / d.length).toFixed(3), k.toFixed(2)]; }));
  await p.click('#play'); await p.waitForTimeout(1500); console.log('clock while playing', await p.textContent('#clock')); await p.click('#play');
  await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(400); await p.screenshot({ path: out + '/m.png' });
  console.log('sideways scroll on phone', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), 'errors', errs);
  await b.close();
})();
