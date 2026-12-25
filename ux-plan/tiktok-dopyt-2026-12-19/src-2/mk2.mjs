// збирає scene2.js («Допит», сюжет 2: слідчий — це сама 1С) з рушія й персонажів scene.js
import { readFileSync, writeFileSync } from 'node:fs'
let s = readFileSync('scene.js', 'utf8')
const R = (a, b) => { const n = s.split(a).length - 1; if (n !== 1) throw Error(n + '× ' + a.slice(0, 90)); s = s.replace(a, () => b) }
const cut = (a, z, b = '') => { const i = s.indexOf(a), j = s.indexOf(z, i + 1); if (i < 0 || j < 0) throw Error('нема ' + a.slice(0, 50)); s = s.slice(0, i) + b + s.slice(j) }

// ---------- час: сцени пишемо в «сітковому» часі 120 уд/хв, справжній = сітковий × RT ----------
R("LEN=b(74)", "LEN=b(92)")
s = `// «Допит», сюжет 2. window.TEMPO задає tempo.js (варіант a — свій біт, b — Nightcrawler)\nconst TEMPO=window.TEMPO,RB=60/TEMPO.bpm,pw=(x,i,j)=>{const G=TEMPO.seg;let k=1;while(k<G.length-1&&x>G[k][i])k++;const a=G[k-1],z=G[k];return a[j]+(x-a[i])*(z[j]-a[j])/(z[i]-a[i])},M=x=>pw((x-5)/.5+8,0,1)*RB,MI=t=>5+(pw(t/RB,1,0)-8)*.5\n` + s

// ---------- спрайти ----------
R("const Zr=", `;[1,2].forEach(i=>spr('pl'+i,-80,-40,160,80,pl(i),10))
spr('tape',-60,-12,120,24,'<path d="M-56 -9 L54 -10 L57 -4 L53 1 L57 6 L54 10 L-55 9 L-58 3 L-54 -2 L-58 -6Z" fill="#b9bdc7" stroke="#6b707c" stroke-width="2"/><path d="M-50 -3 H50 M-48 4 H48" stroke="#9297a4" stroke-width="1.5"/>',5)
spr('cork',-520,-520,1500,1700,'<rect x="-520" y="-520" width="1500" height="1700" fill="#2a1d12"/>'+Array.from({length:700},(_,i)=>'<circle cx="'+(-520+h(i)*1500).toFixed(0)+'" cy="'+(-520+h(i+900)*1700).toFixed(0)+'" r="'+(1+h(i+50)*4).toFixed(1)+'" fill="'+(i%2?'#3b2a1a':'#1c130b')+'"/>').join(''),1)
spr('wUp3',-120,-44,240,100,'<g filter="url(#ds)"><rect x="-108" y="-34" width="216" height="70" rx="3" fill="#f6edc8" stroke="#7a5a10" stroke-width="2"/></g><rect x="-108" y="-34" width="216" height="22" fill="#e7b62c"/>'+TX(-100,-18,'Оновлення',12,'#3a2600','start')+'<rect x="-96" y="2" width="192" height="20" fill="#fffbe8" stroke="#7a5a10"/><rect x="-94" y="4" width="7" height="16" fill="#4b9b35"/>'+TX(0,17,'3 %',14),7)
spr('nahor',-70,-30,140,60,'<rect x="-64" y="-22" width="128" height="44" rx="4" fill="#f6edc8" stroke="#7a5a10" stroke-width="2"/>'+TX(0,-4,'Ви впевнені?',15)+TX(0,14,'Так / Ні',12,'#7a5a10'),6)
const Zr=`)

// ---------- слідчий: годинники в очах, ключ у капелюсі, смуга на обличчі ----------
R("if(!w){X.strokeStyle='#0b0c10';X.lineWidth=7;", `if(o.hg)for(const q of[-1,1]){X.fillStyle=o.y?'#94722a':'#353943';X.beginPath();X.arc(q*19,10,15,0,7);X.fill();sp('glass',q*19,10,.36,o.hg*180)}
 if(!w&&!o.hg){X.strokeStyle='#0b0c10';X.lineWidth=7;`)
R("X.strokeStyle='#0b0c10';X.lineWidth=10;X.lineCap='round';X.beginPath();X.moveTo(-27,35","if(o.real){X.fillStyle='#ffd23a';X.beginPath();for(let i=0;i<10;i++){const a=i*.6283-1.571,r=i%2?7:16;X.lineTo(-58+Math.cos(a)*r,150+Math.sin(a)*r)}X.fill()}X.strokeStyle=o.real?'#e6e8ee':'#0b0c10';X.lineWidth=10;X.lineCap='round';X.beginPath();X.moveTo(-27,35")
R("sp('hat',0,-14-(o.hy||0),.92,o.hr||0)})}", "if(!o.nohat)at(0,-14-(o.hy||0),1,o.hr||0,()=>{if(!o.real)sp('usb',46,-46,.62,28);sp('hat',0,0,.92)})})}")

// ---------- нові сцени ----------
const NEW = String.raw`
// тиша й зависання: усе стоїть, рухається лише камера
const stut=u=>Math.floor(u*16)%3===0?6:Math.floor(u*16)%3===1?-5:0
// підказка 1: завис на півслові
function c1(u,t){const fr=u>.06&&u<.52;cam(-20+(fr?stut(u):0),6,1.2+.18*eo5(u/.5),5,fly(u,[[0,-58,8,40],[.14,-14,-4,0],[1,-24,-6,-70]]));room(fr?t-u:t,{sw:8,lx:236});L(1,()=>{if(fr)for(const q of[-1,1]){X.save();X.globalAlpha*=.35;det(184+q*(8+stut(u)),176,1.34,0,{op:.6,hg:.01+Math.floor(u*8)*.5});X.restore()}det(184,176,1.34,0,{op:fr?.7:talk('det',t),hg:fr?.01+Math.floor(u*8)*.5:0,l:.4})})}
// підказка 2: загубив ключ, а той стирчить із капелюха
function c2(u,t){cam(kf(u,[[0,0],[.5,0],[.72,34,eo5],[1,38]]),kf(u,[[0,0],[.5,0],[.72,-92,eo5],[1,-96]]),kf(u,[[0,1.15],[.5,1.2],[.72,2.1,eo5],[1,2.25]])+pb(t)*.03,-4,fly(u,[[0,50,-14,40],[.16,10,0,0],[.5,14,2,0],[.72,-20,8,-20],[1,-26,10,-30]]));room(t,{sw:Math.sin(t*3)*8});const k=Math.sin(u*30)
 L(1,()=>det(180,176,1.3,k*2,{op:talk('det',t),w:1,l:k,ly:.5}));table(392);L(1.12,()=>{for(const q of[-1,1])sp('hand',180+q*(74+k*12*q),330+Math.sin(u*26+q)*26,[q*1.05,1.05],q*14)})
 if(u>.72)L(1.02,()=>rays(240,93,12,44,74,'#c79bff',4,hit(u,.72,.25)*1.6))}
// підказка 3: перепитує
const pong=(u,t,k)=>{const D=k%2===0;if(D){cam(k?10:-14,4,(k?1.5:1.25)+u*.12+pb(t)*.04,k?-5:4,fly(u,[[0,k?46:-46,8,40],[.14,k?10:-10,-2,0],[1.2,k?18:-18,-4,-40]]));room(t,{sw:5,lx:k?250:110});L(1,()=>det(180,176,1.3,0,{op:talk('det',t),w:0,l:0}));L(1.16,()=>at(k?126:234,296,bk(u/.16)*.84,k?-10:9,()=>sp('nahor')))}
 else{const A=k===3;cam((h(t*60|0)-.5)*(A?hit(u,.1,.3)*14:0),4,(A?1.25:1.05)+u*(A?.5:.1)+pb(t)*.04,A?5:-3,fly(u,[[0,A?-50:50,-8,40],[.14,A?-8:10,2,0],[1.5,A?14:16,6,A?-60:-20]]));room(t,{sw:-5});if(A)L(.7,()=>rays(180,230,28,120,210,'#ff4a57',6,.9*(.5+.5*pb(t+.1))));L(1,()=>{bok(180,232,1.35,A?Math.sin(u*50)*1.5:0,{op:talk('bok',t),m:A?-.6:-.1,br:A?1.2:.5,lid:A?0:.28,p:A?6:8,e:A?19:17});cuffs(180,372,1)});table(392)}}
// «оновлення»: він завмер. Камера обходить його, Боксик махає рукою перед очима
function c4(u,t){const Z=u>.08;cam(kf(u,[[0,0],[1.5,16],[2.7,-24],[3.3,-70,io],[4,-84]]),kf(u,[[0,0],[2.7,10],[3.3,50,io],[4,54]]),kf(u,[[0,1.1],[1.6,1.3],[2.7,1.12],[3.3,1.65,io],[4,1.75]]),kf(u,[[0,0],[2.7,-4],[4,3]]),drift(u,[[0,-34,8,20],[1.6,30,-6,-20],[2.7,-14,6,0],[3.3,12,2,0],[4,16,2,-20]]))
 room(t-u,{sw:7,li:u<.3?(h(u*40|0)>.4?1:.3):.75});L(.96,()=>{det(206,172,1.2,0,{op:u<.1?.2:.75,hg:u<.3?0:.01,l:0});});L(1.06,()=>on(seg(u,.35,.45),()=>at(206,196,lp(1.3,1,bk(seg(u,.35,.6))),-3,()=>{sp('wUp3');X.fillStyle='#4b9b35';X.fillRect(-94,4,7+1.5*Math.floor(u*2),16)})))
 table(372);const q=bk(seg(u,1.5,1.85)),lk=u>2.75;L(1.1,()=>{const bx=lp(-110,66,q),by=330;bok(bx,by,.86,lk?0:8,{lx:lk?0:.9,ly:lk?0:-.8,m:lk?-.15:.2,lid:lk?.3:0,br:lk?.5:0,op:talk('bok',t),blink:u>2.9&&u<3?1:0});if(!lk&&u>1.6){const w=Math.sin(u*17)*34;arm(bx+60,by-10,160,by-30,196+w,232+Math.abs(w)*.2,18)}})}
// дошка доказів: камера летить від фото до фото
const BP=[[20,40,-7],[392,10,6],[404,430,-5],[6,470,8]],BC=[204,246]
const card=(i,u)=>{const[x,y,r]=BP[i],on2=u-i;at(x,y,1,r,()=>{X.fillStyle='rgba(0,0,0,.5)';X.fillRect(-88,-96,188,214);X.fillStyle='#f1efe6';X.fillRect(-92,-104,184,212);X.save();X.beginPath();X.rect(-82,-94,164,164);X.clip();X.fillStyle='#171a21';X.fillRect(-82,-94,164,164);X.fillStyle='rgba(255,255,255,.1)';X.beginPath();X.moveTo(-20,-94);X.lineTo(20,-94);X.lineTo(80,70);X.lineTo(-80,70);X.fill()
 if(i===0)det(0,-18,.92,0,{op:.7,hg:.01});if(i===1)det(-18,36,1.25,0,{op:.6,w:1,l:1,ly:-1});if(i===2){det(-20,-14,.86,4,{op:.6});sp('nahor',34,40,.8,6)}if(i===3){det(0,-18,.92,0,{op:.75,hg:.01});sp('wUp3',0,10,.66,-4)}X.restore()
 X.fillStyle='#2b2110';X.font="800 17px 'Segoe UI'";X.textAlign='center';X.fillText(['Зависає','Шукає ключ','Перепитує','Оновлюється'][i],0,94);X.fillStyle='#e8142c';X.beginPath();X.arc(0,-98,7,0,7);X.fill()
 const k=seg(on2,.28,.62);if(k>0){X.strokeStyle='#e8142c';X.lineWidth=6;X.lineCap='round';X.beginPath();X.ellipse([0,34,34,0][i],[-9,-42,40,10][i],[42,30,60,78][i],[22,34,30,34][i],-.1,-1.9,-1.9+k*6.9);X.stroke()}})}
function c5(u,t){const at4=u>3.5;const K=BP.map((p,i)=>[p[0]+0,p[1]+0]),hop=(j)=>[[0,K[0][j]]].concat([1,2,3].flatMap(i=>[[i-.16,K[i-1][j]+(i%2?8:-8)],[i+.1,K[i][j],io]]),[[3.42,K[3][j]-6],[3.72,BC[j],io],[4,BC[j]]]);const cx=kf(u,hop(0)),cy=kf(u,hop(1)),mid=Math.max(...[1,2,3].map(i=>Math.exp(-(((u-i+.03)/.1)**2))))
 cam(cx-180,cy-250,kf(u,[[0,1.9],[.2,1.5,eo],[3.42,1.62],[3.72,.6,io],[4,.68]])*(1-mid*.3),kf(u,[[0,-12],[.2,-5,eo],[.9,-2],[1.1,6],[1.9,3],[2.1,-6],[2.9,-3],[3.1,7],[3.42,4],[3.72,0],[4,-2]]),drift(u,[[0,-40,10,0],[.3,-14,4,0],[.84,-18,6,0],[1,40,-16,60],[1.14,16,-6,0],[1.84,20,-8,0],[2,-10,44,60],[2.14,-12,10,0],[2.84,-16,12,0],[3,-44,-8,60],[3.14,12,-8,0],[3.42,16,-10,0],[3.72,0,0,40],[4,-8,4,-40]]))
 L(.9,()=>sp('cork',0,0));L(1,()=>{X.strokeStyle='#e8142c';X.lineWidth=4;X.lineCap='round';const ln=(a,z,k)=>{if(k<=0)return;X.beginPath();X.moveTo(...a);X.lineTo(lp(a[0],z[0],k),lp(a[1],z[1],k));X.stroke()},pin=i=>{const r=BP[i][2]*Math.PI/180;return[BP[i][0]+98*Math.sin(r),BP[i][1]-98*Math.cos(r)]};for(let i=0;i<4;i++)if(u>i-.3||at4)card(i,u);for(let i=0;i<3;i++)ln(pin(i),pin(i+1),eo(seg(u,i+.78,i+1.04)));for(let i=0;i<4;i++)ln(pin(i),BC,eo(seg(u,3.45,3.75)))
 const q=seg(u,3.6,3.78);if(q>0)at(BC[0],BC[1],lp(2.6,1,eo(q)),-4,()=>{X.globalAlpha=q;X.fillStyle='#f1efe6';X.fillRect(-104,-66,208,140);X.fillStyle='#3a0a10';X.fillRect(-96,-58,192,104);at(0,-6,.95,0,()=>{sp('pl1',-10,2,1,-9);sp('pl2',12,-2,1,8)});X.fillStyle='#2b2110';X.font="800 16px 'Segoe UI'";X.textAlign='center';X.fillText('Жертва?',0,65)})})
 const n=0;L(1.22,()=>{X.fillStyle='rgba(255,236,190,.10)';X.beginPath();X.arc(cx,cy,150,0,7);X.fill()})}
// зриває капелюх
function c6(u,t){cam(kf(u,[[0,20],[.6,0],[1,-6]]),kf(u,[[0,30],[.45,10],[.8,-40,ei],[1,-50]]),kf(u,[[0,1.25],[.5,1.12],[.85,1.5,ei],[1,1.7]]),kf(u,[[0,5],[1,-7]]),fly(u,[[0,40,10,30],[.2,14,4,0],[.6,10,4,0],[1,-24,-10,-80]]));room(0,{sw:4,li:.8});const y=ei(seg(u,.55,.95));L(1,()=>{det(206,172,1.25,0,{op:.75,hg:.01,hy:y*130,hr:y*-50})});table(380);L(1.08,()=>{bok(66,300,.95,-6-y*14,{op:talk('bok',t),br:1,lx:.9,ly:-.9,m:-.4});const g=eo5(seg(u,.12,.45));arm(120,270,150,lp(230,90,g),lp(140,178,g),lp(230,92,g)-y*150,22)})}
// ---------- 1С ----------
function tent(x,y,tx,ty,w,n,ph){X.strokeStyle='#1b1206';X.lineWidth=w;X.lineCap='round';X.beginPath();X.moveTo(x,y);X.quadraticCurveTo((x+tx)/2+Math.sin(ph)*60,(y+ty)/2+Math.cos(ph)*40,tx,ty);X.stroke();X.strokeStyle='#f0b92a';X.lineWidth=w*.35;X.stroke();sp('wP'+n,tx,ty,.52,Math.sin(ph*1.3)*14)}
function mon(x,y,s,r,o={}){at(x,y,s,r,()=>{const sp2=o.sp||0,op=o.op||0,one=sp2<.05;sp('glowy',0,0,1.1,0,.9);if(o.ten!==0)for(let i=0;i<6;i++){const a=i/6*6.283+.5,q=(o.ten??1);tent(0,0,Math.cos(a+Math.sin(T0*2+i)*.15)*190*q,Math.sin(a+Math.cos(T0*2.3+i)*.15)*210*q,15,i,T0*3+i)}
 if(one){X.fillStyle='#ff2a1a';X.beginPath();X.moveTo(-26,-64);X.lineTo(30,-66);X.lineTo(26,62);X.lineTo(-22,62);X.fill()
  const a=26+op*74,W2=104;X.save();X.beginPath();X.moveTo(-W2,46);X.quadraticCurveTo(0,74,W2,46);X.quadraticCurveTo(W2*.86,60+a*1.15,0,66+a);X.quadraticCurveTo(-W2*.86,60+a*1.15,-W2,46);X.closePath();X.fillStyle='#160304';X.fill();X.lineWidth=9;X.strokeStyle='#6b4300';X.stroke();X.clip();X.fillStyle='#a3111c';X.beginPath();X.ellipse(0,78+a,58,26+op*14,0,0,7);X.fill();X.fillStyle='#fff3c9';for(let i=-4;i<=4;i++){const tx=i*23,ty=60-Math.abs(i)**2*1.3;X.beginPath();X.moveTo(tx-12,ty-16);X.lineTo(tx+12,ty-16);X.lineTo(tx,ty+18+op*10);X.fill();const by=66+a-Math.abs(i)**2*(1.6+op*2.6);X.beginPath();X.moveTo(tx-1,by+14);X.lineTo(tx+23,by+14);X.lineTo(tx+11,by-12-op*8);X.fill()}X.restore()}
 for(const k of[1,2]){const q=k===1?-1:1;at(q*(6+sp2*70),sp2*sp2*(k===1?60:90)*.9,1.75,q*(5+sp2*46),()=>{sp('pl'+k);const ex=q*40;X.save();X.translate(ex,-40);
  X.fillStyle='#1b0604';X.beginPath();X.ellipse(0,0,24,17,0,0,7);X.fill();if(o.dead){X.strokeStyle='#ff2a1a';X.lineWidth=5;X.lineCap='round';X.beginPath();X.moveTo(-9,-8);X.lineTo(9,8);X.moveTo(9,-8);X.lineTo(-9,8);X.stroke()}
  else{X.save();X.beginPath();X.moveTo(-q*26,-2-op*2);X.lineTo(q*26,-19);X.lineTo(q*26,22);X.lineTo(-q*26,22);X.clip();X.fillStyle='#ff2a1a';X.beginPath();X.ellipse(0,1,19,13,0,0,7);X.fill();X.fillStyle='#ffe9a0';X.beginPath();X.ellipse((o.lx||0)*6-q*2,2,8,8,0,0,7);X.fill();X.fillStyle='#160304';X.beginPath();X.ellipse((o.lx||0)*6-q*2,2,2.4,8,0,0,7);X.fill();X.restore();X.strokeStyle='#160304';X.lineWidth=9;X.lineCap='round';X.beginPath();X.moveTo(-q*27,3-op*2);X.lineTo(q*25,-19-op*3);X.stroke()}X.restore()})}
 if(one)for(const[q,w]of[[-22,-16],[26,12]])sp('tape',0,q,.5,w)
 if(o.mu)at(0,40,1,o.mu*26,()=>{X.strokeStyle='#0b0c10';X.lineWidth=14;X.lineCap='round';X.beginPath();X.moveTo(-40,12);X.quadraticCurveTo(0,-10,40,12);X.stroke()})})}
const hell=(t,v=1)=>{L(.3,()=>{sp('yel');X.fillStyle='rgba(120,10,0,.34)';X.fillRect(-200,-300,900,1300);X.fillStyle='rgba(255,220,90,.17)';for(let i=0;i<18;i++){const a=i/18*6.283+t*.5*v;X.beginPath();X.moveTo(180,230);X.lineTo(180+Math.cos(a)*900,230+Math.sin(a)*900);X.lineTo(180+Math.cos(a+.15)*900,230+Math.sin(a+.15)*900);X.fill()}})}
const shake=(t,a)=>(h(t*60|0)-.5)*a
// поява
function f1(u,t){const g=kf(u,[[0,.4],[.18,1.02,eo],[.3,.86],[1.9,.92],[2.2,1.14,eo],[3,1.2]]);cam(shake(t,hit(u,0,.5)*22+hit(u,1,.3)*12+talk('mon',t)*9),shake(t+.5,hit(u,0,.5)*18),kf(u,[[0,1.3],[.25,1,eo],[3,1.12]])+pb(t)*.05,kf(u,[[0,-16],[.3,4,eo],[1.5,-4],[3,6]]),fly(u,[[0,-60,-26,160],[.3,-20,14,0],[.98,-26,16,0],[1.15,24,-12,0],[1.98,30,-14,0],[2.15,-14,18,-40],[3,-18,20,-80]]));hell(t);L(.8,()=>mon(172,196,g,Math.sin(t*5)*3,{op:Math.max(talk('mon',t),.12),ten:eo5(seg(u,.1,.5)),lx:Math.sin(t*3),mu:u<.9?.3:0}))
 L(1.25,()=>{const f=u*1.1;at(180+f*210,120-f*340+f*f*330,1.2+f,f*520,()=>sp('hat'));if(u>.9){const m=u-.9;at(180-m*160,260+m*m*420-m*130,1.2,m*-400,()=>{X.strokeStyle='#0b0c10';X.lineWidth=14;X.lineCap='round';X.beginPath();X.moveTo(-40,12);X.quadraticCurveTo(0,-10,40,12);X.stroke()})}})
 L(1.2,()=>bok(66,362,.62,-6,{e:20,p:5,m:-.9,ly:-1,lx:.5}))}
// розірвав кайданки
function f2(u,t){const B=TEMPO.B2;cam(shake(t,hit(u,B,.2)*16),kf(u,[[0,60],[B-.05,44],[B+.15,0,eo],[2,-10]]),kf(u,[[0,1.35],[B-.05,1.6],[B+.1,1.02,eo],[2,1.35]])+pb(t)*.04,kf(u,[[0,-6],[B,5],[2,-6]]),fly(u,[[0,56,-10,60],[.2,18,-4,0],[B-.05,22,-6,0],[B+.15,-22,10,0],[2,-10,12,-60]]));hell(t,-1);L(.5,()=>mon(250,120,.5,0,{op:.4}));const br=u>B;L(1,()=>{bok(180,240-(br?Math.abs(wob(u,B,.3,2))*14:0),1.3,br?0:Math.sin(u*50)*2,{op:talk('bok',t),br:1.1,lid:.2,m:br?.75:-.2,ly:-.1})
  if(!br)cuffs(180,378+Math.sin(u*60)*2,1);else{const f=u-B;for(const q of[-1,1]){arm(180+q*92,262,180+q*150,lp(300,250,eo(f*4)),180+q*118,lp(360,168,bk(f*3.5)),26);X.strokeStyle='#e6e9f0';X.lineWidth=6;at(180+q*(60+f*300),350-f*420+f*f*700,1.1,q*f*620,()=>{X.beginPath();X.arc(0,0,16,.5,5.9);X.stroke()})}rays(180,350,22,50+f*300,96+f*420,'#fff',6,hit(f,0,.2)*1.6)}})}
// телефон EBox: k — скільки товарів, ok — оплачено
const phone=(x,y,s,r,k,ok,pr=1)=>at(x,y,s,r,()=>{sp('pbase');for(let i=0;i<3;i++)if(k>i)sp('it'+i,0,-101+i*46);X.fillStyle='#131316';X.font="700 15px 'Segoe UI'";X.textAlign='left';X.fillText('Разом',-70,46);X.font="800 21px 'Segoe UI'";X.textAlign='right';X.fillText([0,420,485,533][Math.min(3,Math.floor(k))]+',00 ₴',72,47);at(0,83,pr,0,()=>{if(ok)X.fillStyle='#16a34a';else{const g=X.createLinearGradient(-74,0,74,0);g.addColorStop(0,'#3a8dff');g.addColorStop(1,'#2457e6');X.fillStyle=g}rr(-74,-21,148,42,14);X.fill();X.fillStyle='#fff';X.font="800 16px 'Segoe UI'";X.textAlign='center';X.fillText(ok?'Оплачено':'Сплатити',0,6)});if(ok){X.fillStyle='#16a34a';X.beginPath();X.arc(0,138,21,0,7);X.fill();X.strokeStyle='#fff';X.lineWidth=5;X.lineCap=X.lineJoin='round';X.beginPath();X.moveTo(-10,138);X.lineTo(-3,146);X.lineTo(11,130);X.stroke()}})
// «Одне вікно»: сім вікон розбиваються об телефон
function f3(u,t){const n=Math.floor(u/.25),H2=hit(u,n*.25,.08);cam(shake(t,H2*10),kf(u,[[0,10],[2,-6]]),kf(u,[[0,1.25],[.2,1,eo],[2,1.16]])+H2*.04,kf(u,[[0,12],[.2,-4,eo],[2,5]]),fly(u,[[0,-56,20,80],[.22,-26,8,0],[.98,-20,4,0],[1.16,28,-10,0],[2,18,-12,-60]]));hell(t,2);L(.45,()=>mon(180,130,.95,Math.sin(t*6)*4,{op:.8,ten:.8}))
 for(let i=0;i<8;i++){const a=u-i*.25,sx=180+(h(i+3)-.5)*560,sy=-60+h(i+9)*240,tx=180+(h(i+21)-.5)*90,ty=170+(h(i+31)-.5)*80;if(a<-.3)continue;if(a<0){const q=ei((a+.3)/.3);L(lp(.5,1.02,q),()=>at(lp(sx,tx,q),lp(sy,ty,q),lp(.5,.95,q),(i%2?1:-1)*(1-q)*80,()=>sp('wP'+i%7)))}else if(a<.7)L(1.15,()=>{for(let j=0;j<7;j++){const g=j/7*6.283+i,v=160+h(i*9+j)*300;at(tx+Math.cos(g)*v*a,ty+Math.sin(g)*v*a+300*a*a,1,a*700*(j%2?1:-1),()=>{X.globalAlpha*=cl(1.4-a*2);X.fillStyle=j%3?'#f6edc8':'#e7b62c';X.beginPath();X.moveTo(-20,-12);X.lineTo(18,-16);X.lineTo(6,18);X.fill()})}})}
 L(1.08,()=>{sp('glowb',180,250,1.25+H2*.2,0,.85);phone(180,256,.92+H2*.04,-3+H2*2,1+Math.floor(u/.7),0);rays(180,190,20,110,150+(1-H2)*70,'#9fd0ff',5,H2*1.5)});L(1.14,()=>{bok(54,436,.6,10,{br:1,lx:.7,ly:-.8,m:.4,op:talk('bok',t)});arm(92,420,110,400,104,360,20);arm(60,470,260,480,262,360,20)})}
// «Секунда»: усе завмерло, рухається лише Боксик
function f4(u,t){cam(0,kf(u,[[0,0],[1,14]]),kf(u,[[0,1.2],[.2,1.02,eo],[.45,1.1],[.6,1.22,eo],[1,1.3]]),kf(u,[[0,-8],[1,4]]),drift(u,[[0,50,-14,30],[.5,-6,6,0],[1,-40,12,-30]]));L(.3,()=>{sp('wall');sp('glowb',180,200,3.2,0,.8)});L(.5,()=>mon(180,120,.9,6,{op:.9,ten:.85}));for(let i=0;i<5;i++)L([.6,.7,.84,1.18,1.3][i],()=>at([30,330,70,350,10][i],[190,120,400,330,60][i],.85,[-30,24,14,-22,40][i],()=>sp('wP'+i)));X.fillStyle='rgba(40,90,200,.28)';X.fillRect(0,0,W,H)
 const ok=u>.5;L(1.06,()=>{sp('glowb',180,260,1.3,0,.9);phone(180,250,1,-4,3,ok,u>.42&&u<.56?.93:1);rays(176,333,22,86,120+(u-.5)*200,'#16e06a',6,hit(u,.5,.25)*1.6)});L(1.2,()=>{const p2=u<.5?ei(seg(u,.2,.5)):1-eo(seg(u,.5,.8));arm(-40,470,40,470,lp(10,132,p2),lp(440,344,p2),24)})}
// «ЧЕК!»: чек розрубує 1С навпіл
function f5(u,t){const v=kf(u,[[0,0],[.12,.28,eo],[1,.46],[1.1,.6],[3,1.3]],x=>x);cam(shake(t,hit(u,0,.35)*22+hit(u,1,.4)*20),kf(u,[[0,0],[1,10],[3,30]]),kf(u,[[0,1.45],[.2,1.06,eo],[.95,1.18],[1.1,1,eo],[3,1.2]])+(u>1?pb(t)*.03:0),kf(u,[[0,-18],[.2,5,eo],[1,9],[1.1,-3],[3,-8]]),fly(u,[[0,-70,10,100],[.25,-22,6,0],[.95,30,-8,-10],[1.15,-26,12,0],[3,24,-10,-50]],io));hell(t,.4);L(.55,()=>rays(180,180,30,70+v*200,130+v*330,'#fff',7,cl(1.3-v)));L(.7,()=>{for(let i=0;i<12;i++){const g=i/12*6.283,w=v*(150+h(i)*260);at(180+Math.cos(g)*w,190+Math.sin(g)*w+v*v*90,.3+h(i+4)*.22,v*500*(i%2?1:-1),()=>sp(i%4===0?'wP'+i%7:'tape'))}});L(.82,()=>mon(180,196+v*v*70,1.15,0,{sp:v,ten:cl(1-v*.9),op:0,dead:u>1?1:0,lx:0}))
 L(1.1,()=>{const k=eo5(seg(u,0,.16)),o=1-seg(u,1.9,2.4)*.0;X.lineCap='butt';for(const[w,c]of[[46,'rgba(0,0,0,.35)'],[40,'#fff']]){X.strokeStyle=c;X.lineWidth=w;X.beginPath();for(let i=0;i<=30*k;i++){const q=i/30,x=lp(70,400,q),y=lp(392,-40,q)+Math.sin(q*9+u*2.4)*18*(1+v)+v*q*60+(w>44?5:0);i?X.lineTo(x,y):X.moveTo(x,y)}X.stroke()}X.fillStyle='#111';for(let i=1;i<26*k;i++){const q=i/30,x=lp(70,400,q),y=lp(392,-40,q)+Math.sin(q*9+u*2.4)*18*(1+v)+v*q*60;at(x,y,1,-52,()=>X.fillRect(-13+h(i)*4,-2,20+h(i+2)*8,i%5===0?5:2.4))}})
 L(1.16,()=>{bok(84,424,.82,-10+v*6,{br:1,lx:.8,ly:-.9,m:u>1.4?1:.2,op:talk('bok',t)});arm(132,400,130,360,lp(96,112,v),lp(380,346,v),24);if(u>1.5)sp('chk',250,lp(760,330,bk(seg(u,1.5,1.85))),.92,7)})}
// двері: справжня поліція
function f6(u,t){const op=eo5(seg(u,0,.14)),lk=u>1.45;cam(kf(u,[[0,30],[1.3,20],[1.6,-40,io],[3,-48]]),kf(u,[[0,-20],[1.3,-10],[1.6,20,io],[3,26]]),kf(u,[[0,1.5],[.2,1.08,eo],[1.3,1.14],[1.6,1.32,io],[3,1.48]])+pb(t)*.03,kf(u,[[0,4],[1.4,-2],[3,3]]),fly(u,[[0,-50,10,80],[.22,-16,4,0],[1.3,-22,6,0],[1.62,18,-4,0],[3,24,-8,-40]],io));room(t,{sw:wob(t,b(80),1.2,1)*10});L(.6,()=>{X.fillStyle='#fff3cf';X.fillRect(212,40,130*op,330);X.fillStyle='rgba(255,243,207,.16)';X.beginPath();X.moveTo(212,40);X.lineTo(212+130*op,40);X.lineTo(212+330*op,620);X.lineTo(60,620);X.fill()})
 L(.72,()=>{man(300,250,1.25,0,{c:'#15171c',ev:0});X.save();det(256,170,.78,0,{real:1,op:talk('det',t),w:1,l:-1,ly:.6,hy:Math.abs(wob(u,.15,.3,2))*14});X.restore()});table(330)
 L(1.02,()=>{at(252,356,1,-8,()=>{sp('pl1',-42,2,.82,-24);sp('pl2',44,8,.82,26)});for(let i=0;i<3;i++){X.fillStyle='rgba(220,222,230,.22)';const q=(t*.5+i*.33)%1;X.beginPath();X.arc(236+Math.sin(t*2+i)*14,350-q*110,10+q*20,0,7);X.fill()}})
 L(1.08,()=>{bok(94,286,.98,0,{m:lk?.75:.5,lx:lk?0:.9,ly:lk?0:-.5,op:talk('bok',t),wink:u>2.45?1:0,blink:u>.7&&u<.8?1:0});arm(30,330,30,380,70,384,20);arm(158,330,160,380,122,384,20)})}
`
R("// ---------- монтаж: [початок, сцена, перехід, тривалість] ----------", NEW + "\n// ---------- монтаж ----------")

// ---------- монтаж ----------
cut("// [початок, сцена, перехід, тривалість, рух", "window.CUTS=", `// [початок, сцена, перехід, тривалість, рух: поворот, нахил, крен, наїзд]
const CU=[[0,s1],[2.25,s2,'dark',.05],[b(7),(u,t)=>dq(u,t,{x:20,r:-5,np:1,l:-.4}),'hard',.1,[0,0,0,-260]],[b(8),m1,'eye',.18,[0,0,0,-420]],[b(14),c1,'hard',.1,[80,0,8,0]],[b(16),m2,'tear',.18,[0,0,-10,-120]],[b(20),c2,'hard',.1,[0,70,0,0]],[b(22),m3,'hard',.12,[0,0,50,-460]],
[b(28),(u,t)=>pong(u,t,0),'hard',.1,[70,0,-12,0]],[b(30),(u,t)=>pong(u,t,1),'hard',.08,[-70,0,0,0]],[b(31),(u,t)=>pong(u,t,2),'hard',.08,[70,0,0,0]],[b(33.5),(u,t)=>pong(u,t,3),'hard',.1,[0,0,-30,-380]],[b(36),m4,'close',.14,[0,0,0,-160]],[b(40),c4,'cut'],[b(48),c5,'dark',.08],[b(56),c6,'hard',.1,[0,0,24,-420]],
[b(58),f1,'shat',.55],[b(64),f2,'hard',.1,[-80,0,0,0]],[b(68),f3,'hard',.1,[0,0,-40,-420]],[b(72),f4,'hard',.16,[70,0,0,0]],[b(74),f5,'slash',.5],[b(80),f6,'hard',.1,[0,0,0,-420]],[b(86),s12,'iris',.2,[0,0,30,-300]]]
`)
R("window.CUTS=CU.map(c=>c[0])", "window.CUTS=CU.map(c=>M(c[0]))")
R("else if(x==='crush')", `else if(x==='shat'){B();for(let i=0;i<5;i++)for(let j=0;j<8;j++)for(const q of[0,1]){const x0=i*72,y0=j*80,cx=x0+(q?48:24),cy=y0+(q?54:27),dx=cx-180,dy=cy-230,r=Math.hypot(dx,dy)+30,g=eo(k)*(260+h(i*9+j*3+q)*380);const a=1-k*k;X.save();X.globalAlpha=a;X.translate(cx+dx/r*g,cy+dy/r*g+k*k*260);X.rotate((h(i+j*7+q)-.5)*k*9);const z=1+k*(h(i*3+j+q*5)*1.5-.3);X.scale(z,z);X.translate(-cx,-cy);X.beginPath();if(q){X.moveTo(x0+72.5,y0-.5);X.lineTo(x0+72.5,y0+80.5);X.lineTo(x0-.5,y0+80.5)}else{X.moveTo(x0-.5,y0-.5);X.lineTo(x0+73,y0-.5);X.lineTo(x0-.5,y0+81)}X.closePath();X.clip();A();X.restore()}on((1-k*3),()=>{X.fillStyle='#fff';X.fillRect(0,0,W,H)})}
 else if(x==='crush')`)
// кадр «до» в тривалих склейках завмирає, а не грає далі
R("into(XA,()=>run(i-1,t))", "into(XA,()=>run(i-1,x==='shat'||x==='slash'?Math.min(t,a-.004):t))")
R("if(k<.5){X.strokeStyle='#fff';X.lineWidth=7*(1-k*2)", "on((.25-k)*3,()=>{X.fillStyle='#fff';X.fillRect(0,0,W,H)});if(k<.5){X.strokeStyle='#fff';X.lineWidth=14*(1-k*2)")
// фінал: напис і капелюх прив’язані до b(86)
R("b(70)&&t<LEN-.28){on(seg(t,b(70),b(70)+.15)", "b(88)&&t<LEN-.28){on(seg(t,b(88),b(88)+.15)")

// ---------- голос: старт у сітковому часі, зсуви слів — справжні ----------
cut("window.VOICES=[", "const BL=", `const VO={
 who:V('det',.03,2.3,.04,1.5,{mutes:[[1.85,2.13]]}),ya:V('bok',.56,1.12,2.4,9),raz:V('bok',1.96,3.46,2.91,9.5),mot:V('det',2.96,3.54,b(7),3.3),des:V('bok',4.0,6.12,b(8)+.1,3),
 d1:V('det',4.2,4.37,b(14)+.08,1.6),d2:V('det',4.2,4.37,b(14)+.3,1.6),dali:V('det',4.2,4.72,b(14)+.52,1.6),shch:V('bok',6.48,7.96,b(16)+.06,2.2,{mutes:[[1.08,1.36]]}),
 key:V('det2',.0,1.0,b(20)+.04,1.7),sim:V('bok',8.22,10.1,b(22)+.08,2.8),vy1:V('det2',1.9,2.96,b(28)+.05,2.6),tak:V('bok2',.0,.42,b(30)+.06,4),vy2:V('det2',3.5,4.66,b(31)+.04,1.6),tak2:V('bok2',1.0,1.86,b(33.5)+.06,2.5,{mutes:[[.46,.68]]}),
 ser:V('bok',10.34,12.0,b(36)+.1,2.6),upd:V('det2',5.2,8.5,b(40)+.12,2.2),stop:V('bok2',2.78,3.12,b(47)-.12,13),zav:V('bok2',3.9,4.74,b(48)+.12,14),shuk:V('bok2',5.48,6.4,b(50)+.06,11),per:V('bok2',6.97,7.76,b(52)+.08,8),onv:V('bok2',8.22,9.22,b(54)+.06,3),ty:V('bok2',9.56,10.48,b(56)+.04,3),
 mon:V('det2',8.82,11.0,b(58)+.16,1.7,{who:'mon',rate:.9}),mon2:V('det2',8.82,11.0,b(58)+.16,1.1,{who:'x',rate:.72,dur:2.18/.72}),nu:V('bok2',10.94,12.14,b(64)+.04,10,{mutes:[[.7,1.08]]}),rnd:V('bok2',12.62,13.58,b(64)+1.16,4.2),
 odne:V('bok2',14.1,15.1,b(68)+.04,2.4),sek:V('bok2',15.55,16.36,b(72)+.04,2.6),chek:V('bok2',16.74,17.3,b(74)-.04,2.3),shcho:V('det2',14.0,15.34,b(80)+.1,2.4),kaz:V('bok2',17.73,18.5,b(80)+1.52,7),raz2:V('bok2',18.82,19.26,b(80)+2.42,12)}
for(const[k,v]of Object.entries(VO)){const o=TEMPO.vo[k];v.start=o?M(b(o[0]))+o[1]:M(v.start)};VO.raz.start=Math.max(VO.raz.start,VO.ya.start+.5);VO.rnd.start=VO.nu.start+1.13;VO.mon.dur=2.18/.9;VO.mon2.dur=Math.min(VO.mon2.dur,VO.nu.start-VO.mon2.start-.02)
for(const[a,z]of[['raz2',['kaz',.9]],['kaz',['shcho',1.42]]])VO[a].start=Math.max(VO[a].start,VO[z[0]].start+z[1]);window.VOICES=Object.values(VO)
`)
cut("const BL=window.BL=", ",ENV={}", "const BL=window.BL=VOICES.flatMap(v=>(v.mutes||[]).map(([a,z])=>[v.start+a,v.start+z]))")
R("for(const f of['det','bok'])", "for(const f of['det','bok','det2','bok2'])")
R("const talk=(who,t)=>{for(const v of VOICES)if(v.who===who&&t>=v.start&&t<v.start+v.dur){const E=ENV[who];if(!E)return 0;const i=(v.off+t-v.start)*50|0", "const talk=(who,t0)=>{const t=M(t0);for(const v of VOICES)if((v.who===who||v.who===who+'2')&&t>=v.start&&t<v.start+v.dur){const E=ENV[v.file.slice(0,-4)];if(!E)return 0;const i=(v.off+(t-v.start)*(v.rate||1))*50|0")

// ---------- підписи: слово = [репліка, секунда у файлі, текст, колір] ----------
cut("// [кінець, рядки:", "function words(t)", `const w=(v,o,s,c)=>[VO[v].start+(o-VO[v].off)/(VO[v].rate||1)-.02,s,c],m=n=>M(b(n))
const C=[[M(2.25),[[w('who',.08,'ХТО'),w('who',.48,'ВБИВ'),w('who',.88,'1С,')],[w('who',1.76,'С#?!')]]],[m(7),[[w('ya',.6,'Я.')],[w('raz',2.0,'І',BLU),w('raz',2.2,'ВБИВ',BLU),w('raz',2.64,'БИ',BLU)],[w('raz',2.88,'ЩЕ',BLU),w('raz',3.12,'РАЗ.',BLU)]]],[m(8),[[w('mot',3.0,'МОТИВ?')]]],
[m(14),[[w('des',4.02,'ДЕСЯТЬ'),w('des',4.48,'ЛЮДЕЙ!')],[w('des',5.16,'А',Y),w('des',5.28,'ВОНА',Y),w('des',5.6,'ДУМАЄ!',Y)]]],[m(16),[[w('d1',4.2,'ДА-'),w('d2',4.2,'ДА-'),w('dali',4.2,'ДАЛІ…')]]],[m(20),[[w('shch',6.52,'ЩОРАНКУ,')],[w('shch',7.47,'БЛ#!',Y)]]],[m(22),[[w('key',.08,'ДЕ'),w('key',.34,'МІЙ'),w('key',.54,'КЛЮЧ?!')]]],
[m(28),[[w('sim',8.26,'СІМ'),w('sim',8.6,'ВІКОН!')],[w('sim',9.18,'НА',Y),w('sim',9.34,'ОДНУ',Y),w('sim',9.66,'КАВУ!',Y)]]],[m(30),[[w('vy1',1.98,'ВИ'),w('vy1',2.3,'ВПЕВНЕНІ?')]]],[m(31),[[w('tak',.06,'ТАК.',BLU)]]],[m(33.5),[[w('vy2',3.56,'ТОЧНО')],[w('vy2',3.98,'ВПЕВНЕНІ?')]]],[m(36),[[w('tak2',1.04,'ТАК,',BLU)],[w('tak2',1.36,'БЛ#!',BLU)]]],
[m(40),[[w('ser',10.45,'СЕРЕД'),w('ser',10.75,'ДНЯ')],[w('ser',11.02,'ВИГНАЛА',Y),w('ser',11.5,'ВСІХ!',Y)]]],[m(47)-.15,[[w('upd',5.28,'ЗАВЕРШІТЬ'),w('upd',5.9,'РОБОТУ.')],[w('upd',6.72,'ОНОВЛЕННЯ.',Y)],[w('upd',7.66,'ТРИ',Y),w('upd',7.84,'ВІДСОТКИ.',Y)]]],[m(48),[[w('stop',2.82,'СТОП.',BLU)]]],
[m(50),[[w('zav',3.96,'ЗАВИСАЄ…')]]],[m(52),[[w('shuk',5.54,'ШУКАЄ'),w('shuk',5.98,'КЛЮЧ…')]]],[m(54),[[w('per',7.02,'ПЕРЕПИТУЄ…')]]],[m(56),[[w('onv',8.28,'ОНОВЛЮЄТЬСЯ!',Y)]]],[m(58),[[w('ty',9.6,'ТАК'),w('ty',9.82,'ЦЕ'),w('ty',9.98,'Ж')],[w('ty',10.14,'ТИ!',RD)]]],
[m(64),[[w('mon',8.9,'Я!',RD)],[w('mon',9.84,'ОНОВИЛАСЯ!',RD)]]],[m(68),[[w('nu',10.98,'НУ,'),w('nu',11.56,'С#.')],[w('rnd',12.68,'ДРУГИЙ',BLU),w('rnd',13.16,'РАУНД.',BLU)]]],[m(72),[[w('odne',14.16,'ОДНЕ',BLU),w('odne',14.54,'ВІКНО!',BLU)]]],[m(74)-.04,[[w('sek',15.6,'СЕКУНДА!',BLU)]]],[m(80),[[w('chek',16.8,'ЧЕК!',BLU)]]],
[VO.kaz.start-.06,[[w('shcho',14.08,'ЩО'),w('shcho',14.42,'ТУТ')],[w('shcho',14.74,'СТАЛОСЯ?!')]]],[m(86),[[w('kaz',17.8,'Я'),w('kaz',17.95,'Ж'),w('kaz',18.14,'КАЗАВ.')],[w('raz2',18.88,'ЩЕ',BLU),w('raz2',19.06,'РАЗ.',BLU)]]],[M(LEN)-M(.28),[[[m(87),'ebox.org.ua']]]]]
`)
R("function words(t){let a=0;", "function words(t0){const t=M(t0);let a=0;")
R("if(t>b(88)&&t<LEN-.28)", "if(t0>b(88)&&t0<LEN-.28)"); R("on(seg(t,b(88),b(88)+.15)", "on(seg(t0,b(88),b(88)+.15)")

R("const pb=(t,n=1)=>{const q=((t-D0)/BT)%n;return Math.exp(-(((q+n)%n)*BT)/.1)}","const pb=(t,n=1)=>{const q=((M(t)-M(D0))/RB)%n;return Math.exp(-(((q+n)%n)*RB)/.1)}")
// ---------- рендер одного кадру: назовні — справжній час ----------
R("window.setTime=t=>{", "window.setTime=tr=>{const t=MI(tr);")
R("base(Math.max(0,t-m/NS*.5/30))", "base(Math.max(0,MI(Math.max(0,tr-m/NS*.5/30))))")
R("const n=Math.floor(t*30)", "const n=Math.floor(tr*30)")

// ---------- звуки ----------
cut("window.SFX=[", "const SG=", `const FX=[['slam',.07,1],['boom',.07,.8],['creak',.5,.5],['slam',1.82,.8],['flash',2.33,.6],['heart',2.6,.9],['heart',3.5,1],['whoosh',b(7)-.12,.8],['whoosh',b(8)-.15,.9],['slam',b(8)+.18,.5],['err',b(8)+.2,.5],['whoosh',b(14)-.1,.6],
['err',b(14)+.08,.4],['err',b(14)+.3,.4],['poweroff',b(14)+.1,.3],['scratch',b(16),1],...[0,1,2,3].map(i=>['err',b(16+i)+.02,.45]),['whoosh',b(20)-.1,.6],['rustle',b(20)+.1,.7,1],['ding',b(21)+.2,.8],['whoosh',b(22)-.12,.8],...[0,.25,.5,.75,1,1.5].map((d,i)=>['pop',b(22)+d,.8+i*.1,.8]),['err',b(26),.6],['click',b(26)+.25,1],['click',b(27)+.25,1],
['whoosh',b(28)-.1,.6],['err',b(28)+.04,.4],['whoosh',b(30)-.06,.6],['whoosh',b(31)-.06,.6],['err',b(31)+.04,.5],['slam',b(33.5),1],['boom',b(33.5),.6],['boom',b(37),.8],['whoosh',b(37),.8],['whoosh',b(38),.5],['whoosh',b(39),.5],['poweroff',b(40),1.2],['flash',b(40)+.1,.5],...[2,3,4,5,6,7].map(i=>['tick',b(40+i),.9,1]),['creak',b(43),.7],['swish',b(43)+.1,.8],['swish',b(44),.6],['swish',b(44)+.35,.6],
...[0,1,2,3].flatMap(i=>[['flash',b(48+i*2)+.02,.9],['scratch',b(48+i*2)+.3,.7],['heart',b(49+i*2),1.1]]),...[1,2,3].map(i=>['whoosh',b(48+i*2)-.14,.9]),['whoosh',b(55)-.06,1],['slam',b(55)+.3,.9],['whoosh',b(56)-.1,.8],['swish',b(57)+.2,1.2],
['slam',b(58),1],['boom',b(58),1.2],['thunder',b(58),.8],['growl',b(58)+.2,1],['whoosh',b(64)-.1,.8],['creak',b(64)+.2,1],['clink',b(64)+TEMPO.B2,1.6],['slam',b(64)+TEMPO.B2,1],['clink',b(64)+1.1,.9],['whoosh',b(68)-.12,.9],...[0,1,2,3,4,5,6,7].flatMap(i=>[['slam',b(68)+i*.25,.55],['clink',b(68)+i*.25+.01,.9]]),['poweroff',b(72)-.02,.8],['tick',b(72)+.25,1,1],['click',b(73),1.6],['success',b(73)+.03,1.1],
['swish',b(74)-.06,1.8],['stab',b(74),1.2],['boom',b(74),1],['slam',b(76),1],['boom',b(76),1.2],['page',b(77)+.05,1],['kaching',b(77)+.2,.5],['doorShut',b(80),1.3],['slam',b(80),.8],['steps',b(80)+.3,.6,2],['ding',b(80)+2.48,.9],['swish',b(86)-.03,1.5],['slam',b(86)+.2,.5],['coin',b(89),1,.7],['click',b(86)+2.72,2],['poweroff',b(86)+2.72,.4]]
window.SFX=[...BL.map(([a,z])=>['bleep',a,z-a]),...FX.map(([k,t,...r])=>[k,M(t),...r])]
window.TL={CU,b,M}
`)
cut("const SG=", "window.LEN=LEN;", "window.SONGCFG=TEMPO.songs(n=>M(b(n)));"); R("window.LEN=LEN;", "window.LEN=M(LEN);")
R("window.D0=D0", "window.D0=M(D0)")
for (const f of ['function m5', 'function s8', 'function s9', 'function s10', 'function s11']) { const i = s.indexOf('\n' + f); let j = s.indexOf('\n// ', i); const k = s.lastIndexOf('\n', i - 1); s = s.slice(0, s.slice(k + 1).startsWith('//') ? k : i) + s.slice(j) }
writeFileSync('scene2.js', s)
