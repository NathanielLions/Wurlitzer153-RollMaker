// node test/model.js path/to/luau roll.rbxmx... : reads the paper roll models back and runs RollReader on them.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), M = require('../js/model.js');
const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const read = b64 => { const b = Buffer.from(b64, 'base64'), o = {}; let i = 4; const text = () => { const n = b.readUInt32LE(i); i += 4 + n; return b.toString('utf8', i - n, i); };
  for (let n = b.readUInt32LE(0); n--;) { const k = text(), t = b[i++]; if (t === 2) o[k] = text(); else if (t === 6) { o[k] = b.readDoubleLE(i); i += 8; } else throw Error('type ' + t); } if (i !== b.length) throw Error('left over bytes'); return o; };
const q = v => typeof v === 'number' ? String(v) : '"' + [...Buffer.from(v)].map(x => '\\' + String(x).padStart(3, '0')).join('') + '"';
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'model-')); fs.copyFileSync(path.join(__dirname, '../roblox/RollReader.lua'), d + '/R.luau');
const TREE = `import sys,json,xml.etree.ElementTree as e
def f(i):
 p=i.find('Properties');return {'class':i.get('class'),'id':i.get('referent'),'props':{x.get('name'):(x.text or '') for x in p},'kids':[f(k) for k in i.findall('Item')]}
print(json.dumps([f(i) for i in e.parse(sys.argv[1]).getroot().findall('Item')]))`;
let t = `local R=require("./R") local bad=0
local function node(a,kids,cls,value) return {GetAttribute=function(_,k) return a[k] end,FindFirstChild=function(_,n) return kids and kids[n] end,IsA=function(_,c) return c==cls end,Value=value} end
local function model(a,notes,cls) return node(a,{Notes=if notes then node({},nil,cls or "StringValue",notes) else nil},"Model") end
local function no(name,a,n,c) local s,why=R.Read(model(a,n,c)) if s then bad+=1 print("ACCEPTED",name) else print("refused:",name,"-",why) end end
local function noAll(name,m) local s,why=R.ReadAll(m) if s then bad+=1 print("ACCEPTED",name) else print("refused:",name,"-",why) end end\n`;
const lua = a => `{${Object.entries(a).map(([k, v]) => k + '=' + q(v)).join(',')}}`, count = s => s.split(',').filter(Boolean).length;
for (const f of process.argv.slice(3)) {
  const [top, ...more] = JSON.parse(execFileSync('python3', ['-I', '-c', TREE, f], { maxBuffer: 1e9 })), all = []; (function go(n) { all.push(n); n.kids.forEach(go); })(top);
  const tag = n => Buffer.from(n.props.Tags || '', 'base64').toString(), info = n => n.props.AttributesSerialize ? read(n.props.AttributesSerialize) : {}, kid = (n, name) => n.kids.find(k => k.props.Name === name);
  if (more.length || all.some(n => /Script/.test(n.class))) throw Error('more than one model, or a script');
  for (const n of all) if (n.class === 'Model') { const p = n.kids.flatMap(k => [k, ...k.kids]).find(k => k.id === n.props.PrimaryPart); if (!p || p.class !== 'Part') throw Error('main part'); }
  const rolls = all.filter(n => tag(n) === M.TAG); if (rolls.length !== 1) throw Error('tag');
  const box = tag(top) === M.BOX_TAG, m = rolls[0], a = info(m), songs = a.RollFormat === 2 ? kid(m, 'Songs').kids : [m];
  const solid = all.filter(n => /Part$/.test(n.class)).length; if (box && !(kid(top, 'Box') && kid(top, 'Label') && solid === 3)) throw Error('box');
  const list = songs.map(s => ({ a: info(s), notes: kid(s, 'Notes').props.Value }));
  for (const s of list) { const ms = s.notes.split('|').reduce((n, e) => n + +e.split(',')[0], 0); if (ms / 1000 > s.a.Length + .01) throw Error('notes after the end'); }
  console.log(path.basename(f), box ? 'in a box' : 'loose', solid + ' parts', all.length + ' things', 'format ' + a.RollFormat, a.PaperFeet + ' ft', a.PaperColor, a.Stamps, list.map(s => s.a.Title + ' ' + count(s.a.DecalIds)).join(' | '));
  const node = a.RollFormat === 1 ? `model(${lua(a)},${q(list[0].notes)})` : `node(${lua(a)},{Songs=node({},{${list.map((s, i) => `Song${String(i + 1).padStart(2, '0')}=model(${lua(s.a)},${q(s.notes)})`).join(',')}},"Folder")},"Model")`;
  t += `do local m=${node} local r,why=R.ReadAll(m) assert(r,why) assert(#r.Songs==${list.length} and r.Title==${q(a.Title)} and r.PaperColor==${q(a.PaperColor)}) assert(math.abs(r.Length-${a.Length})<.02)
${list.map((s, i) => `do local s=r.Songs[${i + 1}] assert(s.Title==${q(s.a.Title)} and s.Length==${s.a.Length} and #s.Roll.Images==${count(s.a.DecalIds)} and s.Data==${q(s.notes)} and s.Roll.TileStuds>0) assert(math.abs(s.Start-${list.slice(0, i).reduce((n, x) => n + x.a.Length, 0)})<.01) end`).join('\n')}
local one=R.Read(m) assert((one~=nil)==(#r.Songs==1)) print("read",r.Title,#r.Songs,string.format("%.0f s",r.Length)) end\n`;
}
const good = 'RollFormat=1,Length=10,PaperSpeed=.138';
t += `no("other format",{RollFormat=2,Length=10,PaperSpeed=.1},"1,+5") no("no notes",{${good}}) no("notes is a script",{${good}},"1,+5","ModuleScript") no("too long",{${good}},string.rep("1",190001)) no("nan length",{RollFormat=1,Length=0/0,PaperSpeed=.1},"1") no("endless",{RollFormat=1,Length=math.huge,PaperSpeed=.1},"1") no("text speed",{RollFormat=1,Length=5,PaperSpeed="x"},"1")
local s=R.Read(model({${good},DecalIds="1, 99999999999999999999999",Title=5,Label=string.rep("a\\n",400)},"1,+5")) assert(#s.Roll.Images==0 and s.Title=="Untitled roll" and #s.Label==12)
local g={Length=5} local ok={RollFormat=2,PaperSpeed=.1}
local function many(n) local k={} for i=1,n do k[string.format("Song%02d",i)]=model(g,"1,+5") end return node(ok,{Songs=node({},k,"Folder")},"Model") end
noAll("no songs folder",node(ok,{},"Model")) noAll("empty songs folder",many(0)) noAll("21 songs",many(21)) assert(#R.ReadAll(many(20)).Songs==20)
do local k={} for i=1,4 do k[string.format("Song%02d",i)]=model({Length=480},"1,+5") end noAll("32 minutes",node(ok,{Songs=node({},k,"Folder")},"Model")) k.Song04=nil assert(R.ReadAll(node(ok,{Songs=node({},k,"Folder")},"Model")).Length==1440) end
noAll("one broken song",node(ok,{Songs=node({},{Song01=model(g,"1,+5"),Song02=model({Length=9999},"1,+5")},"Folder")},"Model")) noAll("no speed",node({RollFormat=2},{Songs=node({},{Song01=model(g,"1,+5")},"Folder")},"Model"))
print("bad",bad)`;
fs.writeFileSync(d + '/t.luau', t); const o = execFileSync(process.argv[2], ['t.luau'], { cwd: d }).toString(); console.log(o); if (!/bad\t0\b/.test(o)) process.exitCode = 1;
