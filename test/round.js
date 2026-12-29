// node test/round.js song.mid... : a saved MIDI and a string must both open again as the same roll.
const C=require('../js/core.js'),fs=require('fs');
const key=h=>h.map(x=>[x.hole,Math.round(x.t0*1000),Math.round(x.t1*1000)]);
const cmp=(n,a,b)=>{let bad=a.length===b.length?0:1,ex='';const s=x=>key(x).sort((p,q)=>p[0]-q[0]||p[1]-q[1]);const A=s(a),B=s(b);for(let i=0;i<Math.min(A.length,B.length);i++)if(A[i][0]!==B[i][0]||Math.abs(A[i][1]-B[i][1])>3||Math.abs(A[i][2]-B[i][2])>3){bad++;if(!ex)ex=A[i]+' / '+B[i];}console.log(n,A.length,B.length,bad?'DIFFERENT '+bad+' '+ex:'same');if(bad)process.exitCode=1;};
for(const f of process.argv.slice(2)){const m=C.parseMidi(fs.readFileSync(f)),s=C.buildSong(m,C.guessRoles(m),{}),h=C.rollHoles(s,{});
s.stops[1]=C.paintStop(s.stops[1],20,30,false,s.len);const h2=C.rollHoles(s,{});
const m2=C.parseMidi(C.writeMidi(s)),s2=C.buildSong(m2,C.guessRoles(m2),{});cmp('midi  ',h2,C.rollHoles(s2,{}));
const s3=C.songFromHoles(C.decodeString(C.encodeString(h)),0.5);cmp('string',h,C.rollHoles(s3,{}));}

{const f=process.argv[2],m=C.parseMidi(fs.readFileSync(f)),s=C.buildSong(m,C.guessRoles(m),{}),a=C.encodeString(C.rollHoles(s,{})),b=C.encodeString(C.rollHoles(C.songFromHoles(C.decodeString(a),0.5),{}));
const A=a.split('|'),B=b.split('|');console.log('string exact',a===b,A.length,B.length,A.map((x,i)=>x===B[i]?'':i+': '+x+' vs '+B[i]).filter(Boolean).slice(0,4));}
