const fs=require('fs'),vm=require('vm'); let NOW=1e12; const el=()=>({classList:{toggle(){}},set onclick(v){},set onchange(v){},hidden:true,textContent:'',clientWidth:0});
const els={}; const src=fs.readFileSync('alert.js','utf8').replace('const Alert = window.Alert','globalThis.Alert = window.Alert');
const R=Math.PI/180, app=fs.readFileSync('app.js','utf8'), cut=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
const g={devicePixelRatio:1,console,Math,Object,Map,Set,R,clamp:(x,a,b)=>Math.max(a,Math.min(b,x)),store:{get(){},set(){}},$:i=>els[i]??=el(),document:{addEventListener(){}},navigator:{},setInterval(){return 1},clearInterval(){},setTimeout(){},clearTimeout(){},addEventListener(){},Date:{now:()=>NOW},SpeechSynthesisUtterance:class{}};
g.window=g; g.globalThis=g; g.Extra={state:{on:{traf:true}},moved(){}}; vm.createContext(g); vm.runInContext(cut('function dist(a, b)','function makePath'),g); vm.runInContext(src,g); const A=g.Alert;
const X={fix:null,chart:{ad:{features:[{geometry:{coordinates:[2,47]},properties:{e:400}}]}},close(){}}; A.ready(X);
const gs=()=>{let u=0;for(let i=0;i<6;i++)u+=Math.random();return (u-3)/.707}; // ~N(0,1)
const k=Math.cos(48*R), ll=(x,y)=>({lat:48+y/60,lon:2+x/60/k});
function run(o){ // o: own {gs,trk,alt,vs}, int {g,d,h,v, at cpa: miss vector (mx,my), tc}, self echo?
  A.state.mine.clear();A.state.curl.clear(); A.state.shots.clear(); A.state.quiet.clear(); A.state.hist.length=0; if(A.state.scene) {NOW+=1e5;}
  const t0=NOW, posO=t=>({x:o.gs*Math.sin(o.trk*R)*t/3600,y:o.gs*Math.cos(o.trk*R)*t/3600,h:o.alt+o.vs*t/60}), c=posO(o.tc), posI=t=>({x:c.x+o.mx+o.g*Math.sin(o.d*R)*(t-o.tc)/3600,y:c.y+o.my+o.g*Math.cos(o.d*R)*(t-o.tc)/3600,h:c.h+o.mh+o.v*(t-o.tc)/60});
  let feed=[],got=0,first={2:null,3:null},minsep=9,selfA=0,lastOn=-99; const lat=2+Math.random()*4;
  for(let t=0;t<o.tc+(o.after||40);t++){ NOW=t0+t*1000; const P=posO(t), Q=posI(t), q=ll(P.x+gs()*.003,P.y+gs()*.003);
    X.fix={t:NOW,lat:q.lat,lon:q.lon,alt:P.h+gs()*25,gs:o.gs+gs()*1.5,trk:(o.trk+gs()*1.5+360)%360}; A.fix(X.fix);
    const d=Math.hypot(P.x-Q.x,P.y-Q.y); if(Math.abs(P.h-Q.h)<500) minsep=Math.min(minsep,d);
    if(t%4===0){ const tm=Math.max(0,Math.floor((t-lat)/o.beat)*o.beat-0), mk=(p,x,g_,d_,v_)=>{const z=ll(p.x+gs()*.005,p.y+gs()*.005);return{x,y:z.lat,z:z.lon,h:Math.round(p.h+gs()*40),g:Math.round(g_+gs()*2),d:Math.round((d_+gs()*2+360)%360),v:v_,c:'',k:8,o:'OGN',s:t-tm}}; feed=o.noInt?[]:[mk(posI(tm),'INT',o.g,o.d,o.v)]; if(o.echo) feed.push(mk(posO(tm),'ME',o.gs,o.trk,o.vs)); got=NOW;  }
    const age=a=>a.s+(NOW-got)/1000, at=a=>{const s=Math.min(45,age(a)),dd=a.g*s/3600/60,r=a.d*R;return[a.z+dd*Math.sin(r)/Math.cos(a.y*R),a.y+dd*Math.cos(r)]};
    const L=A.look(feed,at,age,got); if(A.state.scene) lastOn=t-o.tc; const lv=L.get('INT')||0; for(const n of[2,3]) if(lv>=n&&first[n]==null) first[n]=o.tc-t; if((L.get('ME')||0)>1) selfA++; }
  return {first,minsep,selfA,lastOn}; }
const rnd=(a,b)=>a+Math.random()*(b-a), base=()=>({gs:rnd(60,140),trk:rnd(0,360),alt:rnd(1500,5000),vs:rnd(-300,300),g:rnd(50,150),d:rnd(0,360),v:rnd(-300,300),tc:90,mx:0,my:0,mh:0,beat:rnd(1,10)});
const med=a=>{a=a.filter(x=>x!=null).sort((x,y)=>x-y);return a.length?`median ${a[a.length>>1].toFixed(0)} s, worst 5% ${a[Math.floor(a.length*.05)].toFixed(0)} s`:'none'};
function batch(name,n,f){const r=[];for(let i=0;i<n;i++)r.push(run(f(base())));console.log(name,`n=${n} amber ${(100*r.filter(x=>x.first[2]!=null).length/n).toFixed(1)}%`,med(r.map(x=>x.first[2])),`| red ${(100*r.filter(x=>x.first[3]!=null).length/n).toFixed(1)}%`,med(r.map(x=>x.first[3])),'| self alarms',r.filter(x=>x.selfA).length);return r}
batch('collision course        ',600,b=>({...b,mx:rnd(-.05,.05),my:rnd(-.05,.05),mh:rnd(-100,100)}));
batch('same, own echo in feed  ',600,b=>({...b,mx:rnd(-.05,.05),my:rnd(-.05,.05),mh:rnd(-100,100),echo:1}));
batch('slow overtaking         ',300,b=>({...b,d:b.trk+rnd(-10,10),g:b.gs+rnd(20,35),mx:.03,mh:50}));
batch('passes at 1.5 nm        ',300,b=>{const r=Math.atan2(b.g*Math.sin(b.d*R)-b.gs*Math.sin(b.trk*R),b.g*Math.cos(b.d*R)-b.gs*Math.cos(b.trk*R))+Math.PI/2;return{...b,mx:1.5*Math.sin(r),my:1.5*Math.cos(r)}});
batch('crosses 1500 ft above   ',300,b=>({...b,mh:1500,v:0,vs:0}));
batch('only my own echo        ',300,b=>({...b,noInt:1,echo:1}));
{ // my own echo while I circle, and a glider circling 1 to 3 nm away
  let bad=0,amb=0,N=300; for(let i=0;i<N;i++){ A.state.mine.clear();A.state.curl.clear();A.state.shots.clear();A.state.quiet.clear();A.state.hist.length=0;NOW+=2e5; const t0=NOW,rate=rnd(3,6)*(Math.random()<.5?-1:1),v=rnd(60,110),late=rnd(1,8),beat=rnd(1,10),r0=rnd(1.2,3),b=rnd(0,6.28); const P=[];let x=0,y=0,tr=rnd(0,360);for(let t=0;t<200;t++){P.push([x,y,tr]);if(t>20&&t<140)tr=(tr+rate+360)%360;x+=v*Math.sin(tr*R)/3600;y+=v*Math.cos(tr*R)/3600;}
    let feed=[],got=0,al=0,am=0;for(let t=0;t<200;t++){NOW=t0+t*1000;const p=P[t],q=ll(p[0],p[1]);X.fix={t:NOW,lat:q.lat,lon:q.lon,alt:3000+gs()*25,gs:v+gs()*1.5,trk:(p[2]+gs()*1.5+360)%360};A.fix(X.fix);
      if(t%4===0){const tm=Math.max(0,Math.floor((t-late)/beat)*beat|0),e=P[tm],z=ll(e[0]+gs()*.005,e[1]+gs()*.005),w=tm*15*R,c=ll(r0*Math.sin(b)+.07*Math.cos(w),r0*Math.cos(b)-.07*Math.sin(w));feed=[{x:'ME',y:z.lat,z:z.lon,h:3000+gs()*40,g:v,d:e[2],v:0,k:8,s:t-tm,o:'OGN'},{x:'GL',y:c.lat,z:c.lon,h:3100,g:48,d:(270-tm*15%360+720)%360,v:200,k:1,s:t-tm,o:'OGN'}];got=NOW;}
      const age=a=>a.s+(NOW-got)/1000,at=a=>{const s=Math.min(45,age(a)),dd=a.g*s/3600/60,r=a.d*R;return[a.z+dd*Math.sin(r)/Math.cos(a.y*R),a.y+dd*Math.cos(r)]};const L=A.look(feed,at,age,got);if((L.get('ME')||0)>1)al++;if((L.get('GL')||0)>1)am++;}
    if(al)bad++; if(am)amb++; } console.log('circling: self alarms',bad,'of',N,'| glider circling 1.2-3 nm away gives amber in',amb); }

{const r=[];for(let i=0;i<300;i++){const b=base();const x=run({...b,mx:rnd(-.05,.05),my:.03,mh:0,after:120,d:(b.trk+rnd(60,300))%360});r.push(x.lastOn)}r.sort((a,b)=>a-b);console.log('screen closes after the closest point: median',r[150],'s, 90%',r[270],'s, longest',r[299],'s')}
