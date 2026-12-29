// node test/roll.js path/to/luau : checks the moving paper and the spools in real Luau.
const L = require('../js/luau.js'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'roll-'));
fs.writeFileSync(d + '/R.luau', L.ROLL.replace(/Enum\.NormalId\b(?=[,)])/g, 'any'));
fs.writeFileSync(d + '/t.luau', `local R=require("./R") local bad=0 local n=0
local T,B=2.3333,0.33
local function want(y,run) local below=B+run-y return math.ceil(below/T-1e-6), 1-((below/T)%1) end
for run=0,60,0.0137 do for _,s in {{0,0.2465},{0.2465,0.0069},{0.2534,0.0409},{0,6}} do
 local y=0 for _,p in R.Pieces(s[1],s[2],T,B,run) do n+=1
  if math.abs(p[1]-y)>1e-9 or p[2]<=0 then bad+=1 end
  for f=0.05,0.95,0.3 do local k,v=want(s[1]+p[1]+p[2]*f,run) local got=(p[2]*f-p[4])/T if k~=p[3] or math.abs(got-v)>1e-4 then bad+=1 end end
  y+=p[2] end if math.abs(y-s[2])>1e-6 then bad+=1 end end end
print("pieces",n,"wrong",bad)
local roll={StudsPerSecond=8.3/60,TakeUpRadius=.125,CoreRadius=.09375,PaperStuds=.00025}
local len=287.2 local function rpm(t) local a,b=R.Spools(roll,t,len) local c,e=R.Spools(roll,t+.01,len) return (c-a)/.01*60/2/math.pi,(e-b)/.01*60/2/math.pi end
for _,t in {0,len/2,len-.02} do local a,b=rpm(t) local _,_,r1,r2=R.Spools(roll,t,len) print(string.format("%.0f s: take-up %.2f rpm, %.2f in; supply %.2f rpm, %.2f in",t,a,r1*24,b,r2*24)) end`);
const o = execFileSync(process.argv[2], ['t.luau'], { cwd: d }).toString(); console.log(o); if (!/wrong\t0\b/.test(o)) process.exitCode = 1;
