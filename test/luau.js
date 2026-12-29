// node test/luau.js <luau binary> song.mid... : runs the real Luau decoder on each song and compares it with the app's own answer.
const C = require('../js/core.js'), L = require('../js/luau.js'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const [bin, ...files] = process.argv.slice(2), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luau-'));
fs.writeFileSync(dir + '/OrganPlayer.luau', L.PLAYER);
for (const f of files) {
  const m = C.parseMidi(fs.readFileSync(f)), s = C.buildSong(m, C.guessRoles(m), {}), str = C.encodeString(C.rollHoles(s, { lead: 0.5 }));
  fs.writeFileSync(dir + '/Song.luau', L.songModules(s.title, s.len + 0.5, str, { widthStuds: 1, tileStuds: 1, studsPerSecond: 1 })[0].source);
  fs.writeFileSync(dir + '/t.luau', `local P=require("./OrganPlayer") local s=require("./Song") local p=P.new(s) local open,n={},0
p.PipeChanged=function(r,h,on) n+=1 print((on and "+" or "-")..r.." "..h.." "..math.round(p._ms or 0)) end
local evs=p.Events for i=0,math.ceil(s.Length*1000)+500 do p._ms=i p:Step(i/1000+1e-7) end print("events",#evs)`);
  const out = execFileSync(bin, ['t.luau'], { cwd: dir, maxBuffer: 1 << 28 }).toString().trim().split('\n');
  const got = {}, open = {}; let extra = 0;
  for (const l of out) { const x = /^([+-])(\w+) (\d+) (\d+)$/.exec(l); if (!x) continue; const k = x[2] + ' ' + x[3]; if (x[1] === '+') { if (open[k] !== undefined) extra++; open[k] = +x[4]; } else { (got[k] = got[k] || []).push([open[k], +x[4]]); delete open[k]; } }
  let want = 0, near = 0;
  for (const r of C.RANKS) for (const n of C.rankNotes(s, r)) { want++; const h = C.SECTIONS[r.section].first + C.SECTIONS[r.section].keys.indexOf(n.key); const g = (got[r.id + ' ' + h] || []).find(x => Math.abs(x[0] - (n.t0 + .5) * 1000) < 25 && Math.abs(x[1] - (n.t1 + .5) * 1000) < 25); if (g) near++; }
  console.log(path.basename(f), 'pipe notes wanted', want, 'played by Luau', near, 'left open', Object.keys(open).length, 'doubled', extra, out[out.length - 1]);
  if (near !== want || Object.keys(open).length || extra) process.exitCode = 1;
}
// The page's "Copy Picture Script" button must copy exactly roblox/FixRollPictures.lua.
if (L.FIX_PICTURES !== fs.readFileSync(path.join(__dirname, '../roblox/FixRollPictures.lua'), 'utf8')) { console.log('the picture script differs from roblox/FixRollPictures.lua'); process.exitCode = 1; }
