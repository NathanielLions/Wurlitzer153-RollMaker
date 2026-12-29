// node test/model.js path/to/luau roll.rbxmx... : reads the paper roll models back and runs RollReader on them.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), M = require('../js/model.js');
const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const read = b64 => { const b = Buffer.from(b64, 'base64'), o = {}; let i = 4; const text = () => { const n = b.readUInt32LE(i); i += 4 + n; return b.toString('utf8', i - n, i); };
  for (let n = b.readUInt32LE(0); n--;) { const k = text(), t = b[i++]; if (t === 2) o[k] = text(); else if (t === 6) { o[k] = b.readDoubleLE(i); i += 8; } else throw Error('type ' + t); } if (i !== b.length) throw Error('left over bytes'); return o; };
const q = v => typeof v === 'number' ? String(v) : '"' + [...Buffer.from(v)].map(x => '\\' + String(x).padStart(3, '0')).join('') + '"';
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'model-')); fs.copyFileSync(path.join(__dirname, '../roblox/RollReader.lua'), d + '/R.luau');
let t = 'local R=require("./R") local bad=0\nlocal function model(a,notes,cls) return {GetAttribute=function(_,k) return a[k] end,FindFirstChild=function(_,n) return if n=="Notes" and notes then {Value=notes,IsA=function(_,c) return c==(cls or "StringValue") end} else nil end} end\nlocal function no(name,a,n,c) local s,why=R.Read(model(a,n,c)) if s then bad+=1 print("ACCEPTED",name) else print("refused:",name,"-",why) end end\n';
for (const f of process.argv.slice(3)) {
  const x = fs.readFileSync(f, 'utf8'); execFileSync('python3', ['-I', '-c', 'import sys,xml.etree.ElementTree as e;e.parse(sys.argv[1])', f]);
  const a = read(x.match(/AttributesSerialize">([^<]*)/)[1]), notes = un(x.match(/<string name="Name">Notes<\/string><string name="Value">([^<]*)/)[1]);
  const tag = Buffer.from(x.match(/name="Tags">([^<]*)/)[1], 'base64').toString(), classes = [...new Set([...x.matchAll(/class="(\w+)"/g)].map(m => m[1]))];
  if (tag !== M.TAG || classes.some(c => /Script/.test(c)) || !x.includes(`<Ref name="PrimaryPart">RBX0</Ref>`)) throw Error('tag, script or main part');
  const ms = notes.split('|').reduce((s, e) => s + +e.split(',')[0], 0); if (ms / 1000 > a.Length + .01) throw Error('notes after the end');
  console.log(path.basename(f), classes.join(' '), JSON.stringify({ ...a, Label: a.Label.split('\n').length + ' lines', DecalIds: a.DecalIds.split(',').filter(Boolean).length }));
  t += `do local s,why=R.Read(model({${Object.entries(a).map(([k, v]) => k + '=' + q(v)).join(',')}},${q(notes)})) assert(s,why) assert(s.Title==${q(a.Title)} and s.Length==${a.Length} and #s.Roll.Images==${a.DecalIds.split(',').filter(Boolean).length} and #s.Data==${Buffer.byteLength(notes)}) print("read",s.Title,#s.Label,s.AudioId,string.format("%.3f in",R.Across(s,s.Length)*12)) end\n`;
}
const good = 'RollFormat=1,Length=10,PaperSpeed=.138';
t += `no("other format",{RollFormat=2,Length=10,PaperSpeed=.1},"1,+5") no("no notes",{${good}}) no("notes is a script",{${good}},"1,+5","ModuleScript") no("too long",{${good}},string.rep("1",190001)) no("nan length",{RollFormat=1,Length=0/0,PaperSpeed=.1},"1") no("endless",{RollFormat=1,Length=math.huge,PaperSpeed=.1},"1") no("text speed",{RollFormat=1,Length=5,PaperSpeed="x"},"1")
local s=R.Read(model({${good},DecalIds="1, 99999999999999999999999",Title=5,Label=string.rep("a\\n",400)},"1,+5")) assert(#s.Roll.Images==0 and s.Title=="Untitled roll" and #s.Label==12)
print("bad",bad)`;
fs.writeFileSync(d + '/t.luau', t); const o = execFileSync(process.argv[2], ['t.luau'], { cwd: d }).toString(); console.log(o); if (!/bad\t0\b/.test(o)) process.exitCode = 1;
