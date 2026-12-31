// node test/fewer.js <luau binary> out.json roll.rbxmx... : runs roblox/FewerRollParts.lua on a pretend place with these rolls in it, twice.
// Every box is also turned and moved first. Writes the parts that are left to out.json. BLOCKED=1: the place may not show the logos.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), [bin, out, ...files] = process.argv.slice(2);
const TREE = `import sys,json,base64,xml.etree.ElementTree as e
def v(x):
 if x.tag=='Content': return ''.join(c.text or '' for c in x)
 return [float(c.text) for c in x] if len(x) and x.tag not in('Font','Content') else (x.text or '')
def f(i):
 return {'class':i.get('class'),'id':i.get('referent'),'p':{x.get('name'):v(x) for x in i.find('Properties')},'kids':[f(k) for k in i.findall('Item')]}
print(json.dumps([f(i) for a in sys.argv[1:] for i in e.parse(a).getroot().findall('Item')]))`;
const tops = JSON.parse(execFileSync('python3', ['-I', '-c', TREE, ...files], { maxBuffer: 1e9 })), q = s => '"' + [...Buffer.from(String(s))].map(x => '\\' + String(x).padStart(3, '0')).join('') + '"';
const lua = n => { const p = n.p, c = p.Color3uint8 && +p.Color3uint8, b = p.BackgroundColor3;
  return `make(${q(n.class)},{Name=${q(p.Name)},id=${q(n.id)},tag=${q(Buffer.from(p.Tags || '', 'base64'))},main=${q(p.PrimaryPart || '')},data=${q((p.AttributesSerialize || '') + (n.class === 'StringValue' ? p.Value : ''))},${p.CFrame ? `CFrame=CF(${p.CFrame}),Size=V(${p.size}),Color={${c >> 16 & 255},${c >> 8 & 255},${c & 255}},Shape=${p.shape || 0},Anchored=${p.Anchored !== 'false'},Transparency=${p.Transparency},` : ''}${p.Image ? `Image=${q(p.Image)},` : ''}${b ? `BackgroundColor3={${b}},` : ''}${n.class === 'Frame' ? `Size={X={Offset=${p.Size[1]}},Y={Offset=${p.Size[3]}}},` : ''}},{${n.kids.map(lua).join(',')}})`; };
const code = `
local V3={} V3.__index=function(s,k) if k=="Magnitude" then return math.sqrt(s.X^2+s.Y^2+s.Z^2) end return V3[k] end
local function V(x,y,z) return setmetatable({X=x,Y=y,Z=z},V3) end
local function each(f) return function(a,b) if type(a)=="number" then a=V(a,a,a) end if type(b)=="number" then b=V(b,b,b) end return V(f(a.X,b.X),f(a.Y,b.Y),f(a.Z,b.Z)) end end
V3.__add,V3.__sub,V3.__mul,V3.__div,V3.Min,V3.Max=each(function(a,b) return a+b end),each(function(a,b) return a-b end),each(function(a,b) return a*b end),each(function(a,b) return a/b end),each(math.min),each(math.max)
local C={} local function CF(...) local a={...} if #a==0 then a={0,0,0} end if #a==3 then a={a[1],a[2],a[3],1,0,0,0,1,0,0,0,1} end return setmetatable({a=a},C) end
C.__index=function(s,k) local a=s.a if k=="Position" then return V(a[1],a[2],a[3]) elseif k=="RightVector" then return V(a[4],a[7],a[10]) elseif k=="UpVector" then return V(a[5],a[8],a[11]) elseif k=="LookVector" then return V(-a[6],-a[9],-a[12]) end return C[k] end
C.__mul=function(s,t) local a,b,o=s.a,t.a,{} for i=0,2 do o[i+1]=a[4+i*3]*b[1]+a[5+i*3]*b[2]+a[6+i*3]*b[3]+a[i+1] for j=0,2 do o[4+i*3+j]=a[4+i*3]*b[4+j]+a[5+i*3]*b[7+j]+a[6+i*3]*b[10+j] end end return CF(table.unpack(o)) end
function C:Inverse() local a=self.a local r=CF(0,0,0,a[4],a[7],a[10],a[5],a[8],a[11],a[6],a[9],a[12]) return r*CF(-a[1],-a[2],-a[3]) end
function C:ToObjectSpace(b) return self:Inverse()*b end
local I={} local make
I.__index=function(s,k) local v=rawget(s,"_")[k] if v~=nil then return v end if I[k] then return I[k] end if k=="PrimaryPart" or k=="Parent" then return nil end if k=="PivotOffset" then return CF() end error("no "..k.." in "..s.ClassName) end
I.__newindex=function(s,k,v) local d=rawget(s,"_") assert(not d.dead,"destroyed") if k=="Parent" then if d.Parent then table.remove(d.Parent.kids,table.find(d.Parent.kids,s)) end if v then table.insert(v.kids,s) end end d[k]=v end
make=function(c,p,kids) p=p or {} p.ClassName=c p.kids={} p.attr={} p.Name=p.Name or c p.tag=p.tag or "" p.Material=272 p.id=p.id or "" local s=setmetatable({_=p},I) for _,k in kids or {} do k.Parent=s end return s end
function I:IsA(c) return c==self.ClassName or (c=="BasePart" and (self.ClassName=="Part" or self.ClassName=="WedgePart")) end
function I:GetChildren() return table.clone(self.kids) end
function I:GetDescendants() local o={} local function w(x) for _,c in x.kids do table.insert(o,c) w(c) end end w(self) return o end
function I:FindFirstChild(n) for _,c in self.kids do if c.Name==n then return c end end return nil end
function I:SetAttribute(k,v) self.attr[k]=v end function I:GetFullName() return self.Name end
function I:Destroy() if self.PrimaryPart then self.PrimaryPart=nil end self.Parent=nil rawget(self,"_").dead=true end function I:ClearAllChildren() for _,c in self:GetChildren() do c:Destroy() end end
function I:Clone() local p=table.clone(rawget(self,"_")) p.Parent=nil return make(p.ClassName,p) end
function I:GetPivot() local p=self.PrimaryPart return p.CFrame*p.PivotOffset end
local place=make("Workspace") local tops={${tops.map(lua).join(',\n')}}
for _,t in tops do t.Parent=place local all=t:GetDescendants() table.insert(all,t) for _,m in all do if m.ClassName=="Model" then for _,p in m:GetDescendants() do if p.id==m.main then m.PrimaryPart=p end end end end end
local turn=CF(12,3,-40,0.6,0,0.8,0,1,0,-0.8,0,0.6) for _,p in place:GetDescendants() do if p:IsA("BasePart") then p.CFrame=turn*p.CFrame end end
local pivots={} for _,t in tops do pivots[t]=t:GetPivot() end
local data={} for _,d in place:GetDescendants() do if d.ClassName=="StringValue" or d.ClassName=="Model" and d.tag=="Wurlitzer153Roll" then data[d]=d.data end end
local S={RunService={IsRunning=function() return false end},ChangeHistoryService={TryBeginRecording=function() return "r" end,FinishRecording=function() end},
CollectionService={GetTagged=function(_,t) local o={} for _,d in place:GetDescendants() do if d.ClassName=="ImageLabel" then print("picture",d.Name,d.Parent.Name,d.Image) end if d.tag==t then table.insert(o,d) end end return o end,HasTag=function(_,d,t) return d.tag==t end},
MarketplaceService={GetProductInfo=function(_,id) coroutine.yield() return {AssetTypeId=if id==123229672062406 or id>85000000000000 and id<102000000000000 then 1 else 13} end},InsertService={},
ContentProvider={PreloadAsync=function(_,l,f) coroutine.yield() f(l[1].Image,${process.env.BLOCKED ? '"Failure"' : '"Success"'}) end}}
local game={GetService=function(_,n) return S[n] end,GetObjects=function(_,u) coroutine.yield() return {make("Decal",{Texture="http://x/?id="..string.format("%d",tonumber(string.match(u,"%d+$"))+7)})} end}
local any=setmetatable({},{__index=function(_,k) return k end}) local Enum=setmetatable({PartType={Cylinder=2}},{__index=function() return any end})
local Vector3={one=V(1,1,1),new=V} local CFrame={new=function(x,...) if type(x)=="table" then return CF(x.X,x.Y,x.Z) end return CF(x,...) end,identity=CF()}
local Color3={fromRGB=function(...) return {...} end} local UDim2={fromScale=function(x,y) return {x,y} end} local Instance={new=function(c) return make(c,{Transparency=0,Shape=0}) end}
local warn=function(...) print("WARN",...) end
local function script() ${fs.readFileSync(path.join(__dirname, '../roblox/FewerRollParts.lua'), 'utf8')}
end
for i=1,2 do local co=coroutine.create(script) repeat local ok,e=coroutine.resume(co) assert(ok,e) until coroutine.status(co)=="dead" end
for t,p in pivots do local n=t:GetPivot() for i=1,12 do assert(math.abs(n.a[i]-p.a[i])<1e-6,"the pivot moved") end end
for d,s in data do assert(d.data==s and d.Parent,"data") end
for _,d in place:GetDescendants() do if d.tag=="Wurlitzer153Roll" then assert(d.PrimaryPart and d.PrimaryPart.Name=="Paper") end end
local back=turn:Inverse() local function j(t) return "["..table.concat(t,",").."]" end
for _,t in tops do local l={} for _,p in t:GetDescendants() do if p:IsA("BasePart") then table.insert(l,string.format('{"name":"%s","shape":%d,"wedge":%s,"size":[%.6f,%.6f,%.6f],"at":%s,"color":%s}',p.Name,p.Shape,tostring(p.ClassName=="WedgePart"),p.Size.X,p.Size.Y,p.Size.Z,j((back*p.CFrame).a),j(p.Color))) end end print("@"..t.Name.."@"..#t:GetDescendants().."@["..table.concat(l,",").."]") end`;
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fewer-')); fs.writeFileSync(d + '/t.luau', code);
const said = execFileSync(bin, ['t.luau'], { cwd: d, maxBuffer: 1e9 }).toString().split('\n');
const left = said.filter(l => l[0] === '@').map(l => { const [, name, things, parts] = l.split('@'); return { name, things: +things, parts: JSON.parse(parts) }; });
fs.writeFileSync(out, JSON.stringify(left)); console.log(said.filter(l => l && l[0] !== '@').join('\n'));
for (const l of left) console.log(l.name, l.parts.length + ' parts,', l.things + ' things');
