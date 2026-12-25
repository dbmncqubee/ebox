// «ТУМАН» — тёмный простой 2D: силуэты, туман, резкий монтаж под бит. Всё рисуется кодом.
const W=1080,H=1920,cv=document.getElementById('c'),MX=cv.getContext('2d');let X=MX
const BAR=2.4615,B=(n,q=0)=>.05+BAR*(n+q/4),TOTAL=.05+BAR*17;let G=0,TXT=null
const cl=(v,a=0,b=1)=>Math.max(a,Math.min(b,v)),lp=(a,b,k)=>a+(b-a)*k
const pr=(t,a,b)=>cl((t-a)/(b-a)),eo=k=>1-(1-k)**3,ei=k=>k**3,eio=k=>k<.5?4*k**3:1-(-2*k+2)**3/2,back=k=>1+2.7*(k-1)**3+1.7*(k-1)**2
let seed=1;const rs=s=>{seed=s},R=()=>((seed=(seed*16807)%2147483647)/2147483647)
const h=n=>{const s=Math.sin(n*127.1)*43758.5453;return s-Math.floor(s)}
const nz=(t,k=0)=>{const i=Math.floor(t),f=t-i,u=f*f*(3-2*f);return lp(h(i+k*31),h(i+1+k*31),u)*2-1}
const mk=(w,hh)=>{const c=document.createElement('canvas');c.width=w;c.height=hh;return c}
// ---------- туман: бесшовные текстуры ----------
const FOG=[0,1,2].map(n=>{const w=1600,hh=1000,c=mk(w,hh),g=c.getContext('2d');rs(77+n*13)
 for(let i=0;i<230;i++){const x=R()*w,y=hh*(.5+(R()-.5)*.62),r=70+R()*210,a=.03+R()*.07;for(const ox of[-w,0,w]){const q=g.createRadialGradient(x+ox,y,0,x+ox,y,r);q.addColorStop(0,`rgba(255,255,255,${a})`);q.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=q;g.fillRect(x+ox-r,y-r,2*r,2*r)}}return c})
const TF={},PT={};const tint=(n,col)=>{const k=n+col;if(TF[k])return TF[k];const c=mk(1600,1000),g=c.getContext('2d');g.drawImage(FOG[n],0,0);g.globalCompositeOperation='source-in';g.fillStyle=col;g.fillRect(0,0,1600,1000);return TF[k]=c}
function fog(t,y,sc,al,col='#9fb2c6',sp=60,n=0,ctx=X){const im=tint(n,col),w=1600*sc,hh=1000*sc;const o=-((((t+40)*sp+n*500)%w+w)%w),P=PT[n+col]||(PT[n+col]=X.createPattern(im,'repeat-x'));ctx.save();ctx.globalAlpha=cl(al);ctx.translate(o,y-hh/2);ctx.scale(sc,sc);ctx.fillStyle=P;ctx.fillRect((-o-1500)/sc,0,(W+3000)/sc,1000);ctx.restore()}
const GR=[0,1,2,3,4,5].map(n=>{const c=mk(360,640),g=c.getContext('2d'),d=g.createImageData(360,640);rs(900+n);for(let i=0;i<d.data.length;i+=4){const v=R()*255;d.data[i]=d.data[i+1]=d.data[i+2]=v;d.data[i+3]=26}g.putImageData(d,0,0);return c})
const glow=(x,y,r,col,a=1,ctx=X)=>{const q=ctx.createRadialGradient(x,y,0,x,y,r);q.addColorStop(0,col);q.addColorStop(1,'rgba(0,0,0,0)');ctx.save();ctx.globalAlpha=cl(a);ctx.globalCompositeOperation='screen';ctx.fillStyle=q;ctx.fillRect(x-r,y-r,2*r,2*r);ctx.restore()}
const bg=(a,b,c)=>{const q=X.createLinearGradient(0,0,0,H);q.addColorStop(0,a);q.addColorStop(.55,b);q.addColorStop(1,c||a);X.fillStyle=q;X.fillRect(-900,-900,W+1800,H+1800)}
const poly=(c,p)=>{c.beginPath();p.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath()}
const rr=(c,x,y,w,hh,r)=>{c.beginPath();c.roundRect(x,y,w,hh,r)}
// силуэт с контровым светом: сначала цвет света со сдвигом, сверху — чёрная фигура
const L1=mk(W+1080,H+720),L2=mk(W+1080,H+720),l1=L1.getContext('2d'),l2=L2.getContext('2d')
function rim(draw,dx,dy,col,bl=0){const M=X.getTransform()
 l1.setTransform(1,0,0,1,0,0);l1.clearRect(0,0,L1.width,L1.height);l1.setTransform(M);draw(l1);l1.setTransform(1,0,0,1,0,0)
 l2.globalCompositeOperation='source-over';l2.clearRect(0,0,L1.width,L1.height);l2.drawImage(L1,0,0);l2.globalCompositeOperation='source-in';l2.fillStyle=col;l2.fillRect(0,0,L1.width,L1.height);l2.globalCompositeOperation='source-over'
 X.save();X.setTransform(1,0,0,1,0,0);if(bl){X.filter=`blur(${bl}px)`;X.drawImage(L2,dx,dy);X.filter='none'}X.drawImage(L2,dx,dy);X.drawImage(L1,0,0);X.restore()}
const BK='#05070a'
// ---------- герой ----------
// x,y — таз; s — масштаб; lean — наклон; hl,hr — кисти (локальные); fl,fr — стопы (fl:null — без ног); hx,hy — сдвиг головы
function ik(a,b,A1,A2,bend){const dx=b[0]-a[0],dy=b[1]-a[1];let d=Math.hypot(dx,dy);d=Math.max(20,Math.min(d,A1+A2-.5));const A=Math.acos(cl((A1*A1+d*d-A2*A2)/(2*A1*d),-1,1)),q=Math.atan2(dy,dx)+A*bend;return[a[0]+Math.cos(q)*A1,a[1]+Math.sin(q)*A1]}
function man(c,p){c.save();c.translate(p.x,p.y);c.scale(p.s,p.s);c.lineCap='round';c.lineJoin='round';c.strokeStyle=c.fillStyle=BK
 const ln=p.lean||0,sh=[ln,-205],hd=[ln*1.25+(p.hx||0),-318+(p.hy||0)]
 const limb=(a,k,b,w1,w2)=>{c.lineWidth=w1;c.beginPath();c.moveTo(...a);c.lineTo(...k);c.stroke();c.lineWidth=w2;c.beginPath();c.moveTo(...k);c.lineTo(...b);c.stroke()}
 if(p.fl!==null)for(const[s,f,bd]of[[-28,p.fl||[-48,240],1],[28,p.fr||[48,240],-1]]){const a=[s,0],k=ik(a,f,125,125,p.kb||bd);limb(a,k,f,56,44);c.beginPath();c.ellipse(f[0]+(s<0?-12:12),f[1]+8,34,17,0,0,7);c.fill()}
 c.lineWidth=40;poly(c,[[sh[0]-64,sh[1]+6],[sh[0]+64,sh[1]+6],[46,-10],[-46,-10]]);c.fill();c.stroke()
 c.lineWidth=40;c.beginPath();c.moveTo(sh[0],sh[1]);c.lineTo(hd[0],hd[1]+30);c.stroke()
 for(const[s,hn,bd]of[[-74,p.hl||[-96,10],p.bl||1],[74,p.hr||[96,10],p.br||-1]]){const a=[sh[0]+s,sh[1]+10],k=ik(a,hn,112,108,bd);limb(a,k,hn,46,38);c.beginPath();c.arc(hn[0],hn[1],25,0,7);c.fill()}
 c.translate(...hd);c.rotate(p.tilt||0);c.beginPath();c.ellipse(0,0,60,70,0,0,7);c.fill()
 poly(c,[[-56,10],[-50,62],[-20,88],[0,94],[20,88],[50,62],[56,10]]);c.fill()
 poly(c,[[-62,-14],[-66,-58],[-40,-82],[-22,-74],[4,-104],[14,-82],[48,-92],[50,-66],[66,-50],[62,-14]]);c.fill()
 c.restore()}
function face(p,o={}){const ln=p.lean||0,hd=[ln*1.25+(p.hx||0),-318+(p.hy||0)];X.save();X.translate(p.x,p.y);X.scale(p.s,p.s);X.translate(...hd);X.rotate(p.tilt||0);X.translate(o.lx||0,o.ly||0)
 const col=o.col||'#fff',op=o.open??1;X.shadowColor=o.glow||col;X.shadowBlur=26*p.s;X.fillStyle=col
 for(const s of[-1,1]){X.save();X.translate(s*25,-6);X.scale(s,1);if(o.angry){poly(X,[[-14,4-2*op],[17,-14*op-1],[15,9*op],[-8,10*op]]);X.fill()}else{X.beginPath();X.ellipse(0,0,12,Math.max(1.5,9*op),0,0,7);X.fill()}X.restore()}
 if(o.mouth){const m=o.mouth;poly(X,[[-17,30],[-6,27],[6,27],[17,30],[30,40+24*m],[16,33+24*m],[8,40+30*m],[0,33+25*m],[-8,40+30*m],[-16,33+24*m],[-30,40+24*m]]);X.fill()}
 if(o.smirk){X.lineWidth=5;X.strokeStyle=col;X.lineCap='round';X.beginPath();X.moveTo(-14,42);X.quadraticCurveTo(8,48,24,32);X.stroke()}
 X.restore()}
// ---------- предметы ----------
function crt(c,x,y,s,o={}){c.save();c.translate(x,y);c.rotate(o.rot||0);c.scale(s,s);c.fillStyle=o.body||BK;rr(c,-210,-190,420,340,34);c.fill();poly(c,[[-70,140],[70,140],[110,196],[-110,196]]);c.fill();rr(c,-135,186,270,26,10);c.fill()
 if(o.screen!==false){const on=o.on??1;c.fillStyle=o.dead?'#0b0f14':`rgb(${lp(12,190,on)|0},${lp(16,212,on)|0},${lp(22,230,on)|0})`;rr(c,-170,-155,340,250,26);c.fill();if(o.draw){c.save();rr(c,-170,-155,340,250,26);c.clip();o.draw(c);c.restore()}}
 if(o.led!==false){c.fillStyle=o.ledc||'#ff3b3b';c.beginPath();c.arc(165,122,6,0,7);c.fill()}c.restore()}
function hour(c,x,y,s,a){c.save();c.translate(x,y);c.rotate(a);c.scale(s,s);c.fillStyle=BK;rr(c,-40,-58,80,12,4);c.fill();rr(c,-40,46,80,12,4);c.fill();c.lineWidth=8;c.strokeStyle=BK;c.lineJoin='round';poly(c,[[-30,-46],[30,-46],[6,0],[30,46],[-30,46],[-6,0]]);c.stroke();poly(c,[[-17,-24],[17,-24],[0,-3]]);c.fill();poly(c,[[-24,42],[24,42],[0,20]]);c.fill();c.restore()}
function shelf(c,y,x0,x1,sd){rs(sd);c.fillStyle=BK;c.fillRect(x0,y,x1-x0,14);let x=x0+12;while(x<x1-60){const w=34+R()*40,hh=50+R()*80,k=R();if(k<.35){rr(c,x,y-hh,w,hh,6);c.fill()}else if(k<.7){rr(c,x,y-hh*.7,w*.8,hh*.7,8);c.fill();c.fillRect(x+w*.25,y-hh,w*.3,hh*.4)}else{poly(c,[[x,y],[x+w,y],[x+w*.94,y-hh*.85],[x+w*.5,y-hh],[x+w*.06,y-hh*.85]]);c.fill()}x+=w+10+R()*22}}
function lamp(x,y,a,col='#cfdbe6',al=.9){X.save();X.translate(x,0);X.rotate(a);X.strokeStyle=BK;X.lineWidth=7;X.beginPath();X.moveTo(0,-60);X.lineTo(0,y);X.stroke();X.save();X.globalCompositeOperation='screen';const q=X.createLinearGradient(0,y,0,y+1150);q.addColorStop(0,col);q.addColorStop(1,'rgba(0,0,0,0)');X.globalAlpha=.3*al;X.fillStyle=q;poly(X,[[-50,y+46],[50,y+46],[430,y+1200],[-430,y+1200]]);X.fill();X.restore();X.fillStyle=BK;poly(X,[[-22,y-10],[22,y-10],[74,y+46],[-74,y+46]]);X.fill();X.fillStyle='#fff';X.shadowColor=col;X.shadowBlur=50;X.beginPath();X.ellipse(0,y+48,40,12,0,0,7);X.fill();X.restore()}
function phone(x,y,w,rot,img,o={}){const hh=w*1.957;X.save();X.translate(x,y);X.rotate(rot);X.shadowColor='rgba(150,200,255,.85)';X.shadowBlur=110;X.fillStyle='#0b0e13';rr(X,-w/2-16,-hh/2-16,w+32,hh+32,62);X.fill();X.shadowBlur=0;X.save();rr(X,-w/2,-hh/2,w,hh,48);X.clip();X.fillStyle='#fafafa';X.fillRect(-w/2,-hh/2,w,hh);const c=o.crop||[0,0,img.width,img.height],s=w/c[2];X.imageSmoothingQuality='high';X.drawImage(img,c[0],c[1],c[2],c[3],-w/2,-hh/2,w,c[3]*s);X.restore();X.strokeStyle='#2a3340';X.lineWidth=4;rr(X,-w/2-16,-hh/2-16,w+32,hh+32,62);X.stroke();X.restore()}
// ---------- титры ----------
const txt=()=>{};TXT=function(s,y,size,o={}){X.save();X.font=`900 ${size}px Inter`;X.textAlign='left';X.textBaseline='alphabetic';X.letterSpacing=(-size*.03)+'px'
 const parts=Array.isArray(s)?s:[s],gap=size*.27,ws=parts.map(p=>p.bar?p.bar*size:X.measureText(p.t||p).width),tw=ws.reduce((a,b)=>a+b,0)+gap*parts.filter((p,i)=>i&&!p.glue).length
 const fit=Math.min(1,960/tw);X.translate(W/2+(o.dx||0),y);X.rotate(o.rot||0);{const z=Math.min((o.k??1)*fit,1030/tw);X.scale(z,z)};let x=-tw/2;X.globalAlpha=o.a??1
 parts.forEach((p,i)=>{if(i&&!p.glue)x+=gap;if(p.vis!==false){if(p.bar){const j=p.j||0;X.fillStyle='#ff2d2d';X.fillRect(x,-size*.78+j,ws[i],size*.86);X.fillStyle='#000';X.fillRect(x+8,-size*.78+8+j,ws[i]-16,size*.86-16);X.fillStyle='#ff2d2d';X.font=`900 ${size*.42}px Inter`;X.textAlign='center';X.fillText('БІП',x+ws[i]/2,-size*.2+j);X.font=`900 ${size}px Inter`;X.textAlign='left'}
  else{X.shadowColor='rgba(0,0,0,.85)';X.shadowBlur=26;X.lineJoin='round';X.lineWidth=size*.1;X.strokeStyle='#000';X.strokeText(p.t||p,x,0);X.shadowBlur=0;X.fillStyle=p.c||o.c||'#fff';X.fillText(p.t||p,x,0)}}x+=ws[i]})
 X.restore()}
;const pop=(t,a)=>{const k=pr(t,a,a+.13);return k<=0?0:lp(1.45,1,eo(k))}
const CAP=1440
const K0=5.0 // дроп; сильная доля каждую секунду, малый барабан — посередине
const beat0=()=>{const t=G;const p=((t-(t<B(2)?O(0):.05))/BAR%1)*BAR,e=q=>p>=q*BAR/16?Math.exp(-(p-q*BAR/16)*9):0;return Math.min(1,e(0)+.8*e(10)+.4*e(4))}
const cam=(x,y,k,r=0)=>{X.translate(W/2,H/2);X.scale(k,k);X.rotate(r);X.translate(-W/2+x,-H/2+y)}
const shake=(t,a)=>[nz(t*23,1)*a,nz(t*23,2)*a]
let IM={}
// ---------- сцены ----------
const BL0=[[-.385,.045],[.415,.615],[1.61,1.85],[B(15,1)+.72,B(15,1)+1.12]] // запикивание
const inBleep=()=>BL.some(([a,b])=>G>=a&&G<b)
function shopBack(t,red){bg(red?'#3a0d10':'#0c1118',red?'#a3262b':'#4d5f70',red?'#1c0507':'#0a0e13');glow(560,820,820,red?'#ff5a4d':'#b9cbdc',.55)
 Z(1);X.save();X.globalAlpha=.5;for(let i=0;i<4;i++){shelf(X,330+i*210,-40,330,5+i);shelf(X,330+i*210,770,1130,25+i)}X.restore();Z(2);fog(t,900,1.3,.5,red?'#ff9a8a':'#a9bccd',50,0)}
function s1(t){ // удар кулаками
 const red=inBleep(t),hit=[.32,.78].reduce((m,a)=>t>=a?Math.max(m,Math.exp(-(t-a)*9)):m,0),[sx,sy]=shake(t,10+46*hit)
 X.save();cam(sx,sy,1.02+.1*t/1.25+.05*hit,nz(t*9,4)*.012*(1+hit*2));shopBack(t,red);lamp(700,330,.1*Math.sin(t*5)+.1*hit,red?'#ff9a8a':'#dfe9f2')
 const up=t<.32?1-pr(t,.12,.32):t<.78?Math.sin(pr(t,.38,.78)*Math.PI):0
 Z(3);const p={x:670,y:1200,s:1.5,lean:-34-12*hit,hx:-16,hy:10*hit,tilt:-.08,hl:[-150,lp(-18,-250,up)],hr:[96,lp(-18,-250,up)],fl:null}
 rim(c=>man(c,p),-7,-5,red?'#ffb0a5':'#dbe8f4',3);face(p,{angry:1,mouth:.75+.35*nz(t*18,7),lx:-12,col:red?'#ff2d2d':'#fff'})
 Z(4);rim(c=>{c.fillStyle=BK;c.fillRect(-1200,1215,3480,1600);crt(c,255,1000-34*hit,1.02,{rot:-.02-.05*hit,screen:false,led:false})},0,-5,red?'#ff8a7d':'#8fa6ba')
 glow(440,930,430,red?'#ff5a4d':'#c8dcf0',.65);Z(5);fog(t,1290,1.25,.75,red?'#ff8f80':'#b4c6d6',-130,1);fog(t,1640,1.6,.45,red?'#c74a42':'#6f8496',90,2);X.restore()
 txt([{t:'ТА',vis:t>.05},{t:'БЛ',vis:t>.3},{bar:1.75,glue:1,vis:t>.44,j:red?nz(t*40)*6:0}],CAP+60,190,{k:pop(t,t>.44?.44:t>.3?.3:.05),rot:-.03})}
function frozen(t){return g=>{g.fillStyle='#c4d4e2';g.fillRect(-170,-155,340,250);g.fillStyle='#8ea3b6';g.fillRect(-170,-155,340,36);g.fillStyle='#05070a';g.font='700 21px Inter';g.textAlign='left';g.fillText('Каса (не відповідає)',-156,-130);g.fillStyle='#a9bccc';for(let i=0;i<4;i++)g.fillRect(-150,-98+i*34,190-((i*47)%70),18);hour(g,105,-10,.72,t<1.75?Math.floor(t*5)*.4:.55)
  for(let i=0;i<5;i++){const q=h(Math.floor(t*14)+i*9);if(q>.55){g.fillStyle=i%2?'rgba(5,7,10,.55)':'rgba(255,255,255,.6)';g.fillRect(-170,-155+250*h(i+Math.floor(t*14)),340,4+12*q)}}}}
function s1b(t){ // крупно зависший экран
 const red=inBleep(t),[sx,sy]=shake(t,red?20:7);X.save();cam(sx,sy,1.02+.14*pr(t,1.25,2.5));bg(red?'#24070a':'#080b10',red?'#7e1b20':'#2c3947','#06080b');glow(540,760,900,red?'#ff5a4d':'#a9c0d6',.6);Z(1);fog(t,600,1.5,.5,red?'#ff8f80':'#9fb2c6',80,0)
 Z(3);rim(c=>{c.fillStyle=BK;c.fillRect(-1200,1190,3480,1600);crt(c,540,780,1.95,{screen:false,led:false})},0,-7,red?'#ff9d92':'#9db4c8',2);crt(X,540,780,1.95,{draw:frozen(t)})
 glow(540,730,620,red?'#ff5a4d':'#d7e6f4',.3);Z(4);for(const i of[0,1,2])fog(t+i*7,1230+i*25,.9,.55,red?'#ff8f80':'#c4d4e2',(i-1)*120+30,i);Z(5);fog(t,1560,1.6,.7,'#8fa4b7',-70,2);X.restore()
 txt([{t:'ЦЯ',vis:t>1.44},{bar:2.6,vis:t>1.62,j:red?nz(t*40)*6:0}],CAP,180,{k:pop(t,t>1.62?1.62:1.44),rot:.02});if(t>2.14)txt('ЗНОВУ',CAP+185,190,{k:pop(t,2.14),rot:-.01})}
function s1c(t){ // лицо крупно
 const u=t-2.5,[sx,sy]=shake(t,26*(1-pr(t,2.5,3.3))+6);X.save();cam(sx,sy,1.05+.16*u,-.02+nz(t*8)*.01);bg('#300a0d','#b3282c','#150405');glow(540,700,900,'#ff6a5a',.7);Z(1);const ft=Math.floor(t*12);for(let i=0;i<26;i++){X.save();X.translate(540,740);X.rotate(i/26*6.283+.1*h(i+ft));X.fillStyle='rgba(5,7,10,.5)';poly(X,[[470+120*h(i*3+ft),-3],[1500,-34],[1500,34]]);X.fill();X.restore()}
 Z(3);const p={x:560,y:2040,s:4.1,lean:0,hl:[-200,40],hr:[200,40],fl:null,tilt:.04*nz(t*14,3)};rim(c=>man(c,p),-10,-8,'#ffd0c8',4);face(p,{angry:1,mouth:1.05+.35*nz(t*22,5),open:1.1});Z(5);fog(t,1500,1.5,.5,'#ff8f80',150,1);X.restore()
 txt('ЗАВИСЛА!',CAP+60,215,{k:pop(t,2.56),rot:-.04,dx:nz(t*30,9)*10})}
function s2a(t){ // «Усе.» — спиной, голова опущена, экран-стена
 X.save();cam(0,0,1.0+.05*pr(t,3.35,4.15));bg('#05070a','#151d26','#040507');const f=.75+.25*h(Math.floor(t*11));Z(1);X.save();X.shadowColor='#c8dcf0';X.shadowBlur=140;X.fillStyle=`rgba(190,210,228,${f})`;rr(X,300,520,480,620,26);X.fill();X.restore();Z(2);fog(t,900,1.4,.7,'#a9bccd',30,0)
 Z(3);const p={x:540,y:1140+Math.sin(t*3)*4,s:1.3,lean:0,hy:34,hl:[-104,40],hr:[104,40],fl:[-50,250],fr:[50,250]};rim(c=>man(c,p),0,-5,'#dbe8f4',3);Z(4);fog(t,1430,1.5,.9,'#8fa4b7',60,1);Z(5);fog(t,1700,1.7,.6,'#5b6f82',-40,2);X.restore();txt('УСЕ.',CAP+90,160,{a:pr(t,3.46,3.6)})}
function s2b(t){ // «Досить.» — поднял и швырнул
 const u=pr(t,4.15,5),th=ei(pr(t,4.74,5)),lift=eo(pr(t,4.15,4.5));X.save();const[sx,sy]=shake(t,10*th+3);cam(sx,sy,1.0+.1*u+.2*th,.03*th);bg('#05070a','#1d2833','#040507');Z(1);X.save();X.shadowColor='#e8f1fa';X.shadowBlur=180;X.fillStyle='#dfe9f3';X.beginPath();X.arc(540,740,400,0,7);X.fill();X.restore();Z(2);fog(t,820,1.4,.55,'#7f95aa',120,0)
 Z(3);const p={x:540,y:1140,s:1.25,lean:lp(-14,40,th),hl:[-110+190*th,lp(-60,-430,lift)+250*th],hr:[110+110*th,lp(-60,-430,lift)+250*th],hy:lp(20,0,lift),fl:[-90,245],fr:[90,245]}
 const mx=540+240*th,my=lp(1040,462,lift)+620*th;rim(c=>{man(c,p);crt(c,mx,my,lp(.62,1.9,th),{rot:lp(.05,.9,th),screen:false,led:false})},0,-5,'#fff',3);if(th<.5)face(p,{angry:1,open:lp(.2,1.15,lift)})
 Z(4);fog(t,1430,1.5,.95,'#8fa4b7',200,1);Z(5);fog(t,1700,1.7,.6,'#5b6f82',-90,2);X.restore();txt('ДОСИТЬ.',CAP+90,185,{k:pop(t,4.2)})}
const SH=Array.from({length:46},(_,i)=>{const a=-Math.PI*h(i+3),v=500+1500*h(i+51);return{vx:Math.cos(a)*v,vy:Math.sin(a)*v*1.05,r:18+70*h(i+9)**2,w:(h(i+77)-.5)*22,q:[0,1,2,3].map(k=>[Math.cos(k*1.57+h(i*5+k))*(.5+h(i+k)),Math.sin(k*1.57+h(i*7+k))*(.5+h(i*3+k))])}})
function rays(t,x,y,col,a,n=14){X.save();X.translate(x,y);X.globalCompositeOperation='screen';for(let i=0;i<n;i++){X.save();X.rotate(i/n*6.283+t*.12);const q=X.createLinearGradient(0,0,1500,0);q.addColorStop(0,col);q.addColorStop(1,'rgba(0,0,0,0)');X.globalAlpha=cl(a*(.35+.65*h(i)));X.fillStyle=q;poly(X,[[0,-4],[1500,-130*h(i+2)-30],[1500,130*h(i+4)+30],[0,4]]);X.fill();X.restore()}X.restore()}
function s3(t){const u=t-5;if(t<5.95){ // разлёт осколков
  const im=Math.exp(-u*5),[sx,sy]=shake(t,80*im),c1=eo(cl(u));X.save();cam(sx,sy,1.02+.16*im,.03*im);bg('#05070a','#3b4b5a','#050709');glow(540,1250,1000,'#e4effa',.9*im+.35);rays(t,540,1280,'#cfe0f0',.5*im+.2)
  Z(2);const p={x:540,y:1000,s:.95,hl:[-118,30],hr:[118,30],fl:[-66,245],fr:[66,245]};rim(c=>{man(c,p);c.fillStyle=BK;c.fillRect(-1200,1250,3480,1600)},0,-5,'#fff',3);face(p,{angry:1})
  Z(3);X.save();X.strokeStyle='#fff';X.globalAlpha=cl(1-u*1.5);X.lineWidth=26*(1-cl(u))+1;X.beginPath();X.ellipse(540,1380,60+1500*c1,18+330*c1,0,0,7);X.stroke();X.restore()
  Z(4);for(const s of[-1,1])fog(t,1330-120*u,1.2,.95-u*.7,'#dbe8f4',s*700,s>0?1:2)
  const ut=u*.55+.25*eo(cl(u*2));for(const[si,s]of SH.entries()){Z(2+si%4);X.save();X.translate(540+s.vx*ut,1360+s.vy*ut+1500*ut*ut);X.rotate(s.w*ut);X.scale(s.r,s.r);X.fillStyle=BK;poly(X,s.q);X.fill();X.lineWidth=.07;X.strokeStyle='#dbe8f4';X.stroke();X.restore()}
  boom(t,u,ut);Z(4);for(let i=0;i<40;i++){const a=-3.14*h(i+200),v=600+1700*h(i+300),k=ut*1.2,x=540+Math.cos(a)*v*k,y=1360+Math.sin(a)*v*k+1300*k*k;X.save();X.globalAlpha=cl(1-u);X.strokeStyle=i%3?'#fff':'#7fc4ff';X.lineWidth=5;X.beginPath();X.moveTo(x,y);X.lineTo(x-Math.cos(a)*46,y-Math.sin(a)*46-30*k);X.stroke();X.restore()}
  X.restore();}
 else{ // герой один, ветер уносит туман, глаза синие
  const v=t-5.95,b=beat(t);X.save();cam(0,0,1.18-.1*v+.035*b);bg('#04060a','#12263f','#030508');Z(1);X.save();X.shadowColor='#3a8dff';X.shadowBlur=160;X.fillStyle='#dfeeff';X.beginPath();X.arc(540,740,300,0,7);X.fill();X.restore();rays(t,540,740,'#3a8dff',.35+.25*b);Z(2);fog(t,900,1.3,.5-.3*v,'#7fb0f0',700,0)
  Z(3);const p={x:540,y:1120,s:1.12,hl:[-128,20],hr:[128,20],fl:[-84,235],fr:[84,235]};rim(c=>{rs(8);const pts=[[-200,2200],[-200,1560]];for(let x=-100;x<=1200;x+=80)pts.push([x,1560-Math.max(0,180-Math.abs(x-540)*.5)-R()*36]);pts.push([1300,1560],[1300,2200]);c.fillStyle=BK;poly(c,pts);c.fill();crt(c,250,1480,.5,{rot:-.7,screen:false,led:false});man(c,p)
   c.strokeStyle=BK;c.lineCap='round';for(let i=0;i<2;i++)for(let k=0;k<16;k++){const q=j=>[575+j*17,1060+i*10+j*(1.5+i*3.2)+j*2.1*Math.sin(t*13-j*.55+i*1.4)];c.lineWidth=17-k*.6;c.beginPath();c.moveTo(...q(k));c.lineTo(...q(k+1));c.stroke()}},0,-6,'#8cc4ff',4);face(p,{angry:1,open:1.1,col:'#bfe0ff',glow:'#3a8dff'});Z(5);fog(t,1620,1.5,.8-.4*v,'#4d86d6',900,1);X.restore()}}
function bars(c,x0,w,y0,y1){rs(42);let x=x0;while(x<x0+w){const a=10+Math.floor(R()*4)*13;c.fillRect(x,y0,a,y1-y0);x+=a+12+Math.floor(R()*3)*12}}
function s4(t){const b=beat(t);if(t<7.9){ // штрих-код — столбы в тумане, между ними герой со сканером
  const lx=lp(-60,1140,eio(pr(t,6.78,7.12))),la=t>6.78?cl(1.4-(t-7.12)*2):0;X.save();cam(0,0,1.02+.07*(t-6.7)+.03*b);bg('#04060a','#33465c','#040609');glow(540,800,900,'#a9cdf5',.6);Z(1);fog(t,700,1.4,.5,'#9fbfe4',70,0);Z(2);rim(c=>{c.fillStyle=BK;bars(c,70,930,260,1250)},-4,0,'#9fc4ee')
  fog(t,1200,1.2,.8,'#7f9fc4',-90,1);Z(3);const p={x:540,y:1110,s:.72,hl:[-84,20],hr:[96,-415],br:-1,fl:[-60,240],fr:[60,240]};glow(540,1010,420,'#cfe4ff',1);glow(540,1010,300,'#cfe4ff',.8);rim(c=>{man(c,p);c.save();c.fillStyle=BK;c.translate(p.x+96*.72,p.y-415*.72);rr(c,-13,-40,26,80,10);c.fill();poly(c,[[-20,-34],[20,-34],[46,-66],[40,-86],[-40,-86],[-46,-66]]);c.fill();c.restore()},0,-4,'#fff',2);face(p,{angry:1,col:'#bfe0ff',glow:'#3a8dff'})
  Z(4);if(la){X.save();X.globalCompositeOperation='screen';X.globalAlpha=.55*la;const q=X.createLinearGradient(0,730,0,620);q.addColorStop(0,'#ff6a5a');q.addColorStop(1,'rgba(255,30,30,.15)');X.fillStyle=q;poly(X,[[580,726],[638,726],[lx+30,620],[lx-260,620]]);X.fill();X.restore()}X.save();X.shadowColor='#ff1f1f';X.shadowBlur=60;X.fillStyle='#ff3b3b';X.globalAlpha=la;X.fillRect(-60,615,Math.max(0,lx+60),10);X.restore();if(la)glow(cl(lx,0,1080),620,420,'#ff2d2d',.9*la);Z(5);fog(t,1620,1.6,.7,'#4d6a8c',120,2);X.restore();txt('ПІКНУВ',CAP+10,180,{k:pop(t,6.78)});if(t>7.1)txt('ТОВАР',CAP+175,180,{k:pop(t,7.1),c:'#ff5a4d'})}
 else{t-=.45;const k=eo(pr(t,7.55,7.8));X.save();cam(0,0,1+.03*b+.04*(t-7.55));bg('#03050a','#0f2340','#03050a');rays(t,540,700,'#3a8dff',.35+.2*b);Z(1);fog(t,800,1.4,.45,'#5b95e6',110,0);Z(3);phone(540,lp(1700,740,k),530,lp(.25,-.035,k),IM.receipt)
  Z(4);const z=pr(t,8.5,8.62);if(z>0){X.save();X.translate(800,1030);X.rotate(-.16);const s=lp(2.2,1,eo(z));X.scale(s,s);X.globalAlpha=z;X.shadowColor='rgba(0,0,0,.6)';X.shadowBlur=30;X.fillStyle='#2457e6';X.beginPath();X.arc(0,0,104,0,7);X.fill();X.shadowBlur=0;X.strokeStyle='#fff';X.lineWidth=20;X.lineCap='round';X.lineJoin='round';X.beginPath();X.moveTo(-44,4);X.lineTo(-12,38);X.lineTo(48,-34);X.stroke();X.restore()}
  Z(5);fog(t,1600,1.6,.8,'#1d3a63',-120,1);X.restore();txt('ЧЕК',CAP+10,160,{k:pop(t,7.5)});if(t>8.1)txt('У ПОДАТКОВІЙ',CAP+160,150,{k:pop(t,8.1),c:'#6db3ff'})}}
function bag(c,x,y,k){c.save();c.translate(x,y);c.fillStyle=BK;if(k%4===0){poly(c,[[-52,0],[52,0],[48,-128],[30,-150],[-30,-150],[-48,-128]]);c.fill()}else if(k%4===1){rr(c,-30,-112,60,112,12);c.fill();c.fillRect(-13,-160,26,60)}else if(k%4===2){rr(c,-56,-96,112,96,8);c.fill()}else{rr(c,-44,-120,88,120,18);c.fill();rr(c,-50,-134,100,24,8);c.fill()}c.restore()}
function s5(t){const b=beat(t);if(t<9.86){ // файл летит в свет, товары встают на полки
  const fk=pr(t,8.8,9.35);X.save();cam(0,0,1.03+.03*b);bg('#03050a','#102a4d','#03050a');Z(1);X.save();X.shadowColor='#3a8dff';X.shadowBlur=150;X.fillStyle='#cfe5ff';rr(X,130,290,820,930,30);X.fill();X.restore();fog(t,760,1.3,.35,'#3a6fc0',60,0)
  Z(3);rim(c=>{c.fillStyle=BK;c.fillRect(110,270,24,960);c.fillRect(946,270,24,960);for(let r=0;r<4;r++)c.fillRect(110,520+r*228,860,22);for(let i=0;i<20;i++){const a=9.39+Math.floor(i/5)*.12+(i%5)*.006,k=pr(t,a,a+.076);if(k<=0)continue;const r=Math.floor(i/5),q=i%5;bag(c,215+q*163,520+r*228-260*(1-ei(k)),i*7+r)}},0,-4,'#fff')
  Z(4);if(fk<1){const s=lp(1.7,.5,ei(fk));X.save();X.translate(lp(200,540,eo(fk)),lp(1500,760,eo(fk)));X.rotate(lp(-.5,.15,fk));X.scale(s,s);X.shadowColor='#2fd27a';X.shadowBlur=70;X.fillStyle='#1c9c57';poly(X,[[-110,-140],[50,-140],[110,-80],[110,140],[-110,140]]);X.fill();X.shadowBlur=0;X.fillStyle='#8ff0b9';poly(X,[[50,-140],[110,-80],[50,-80]]);X.fill();X.fillStyle='#fff';X.font='900 78px Inter';X.textAlign='center';X.fillText('XLS',0,60);X.restore()}
  else glow(540,760,900,'#dff0ff',.9*(1-pr(t,9.35,9.7)));Z(5);fog(t,1500,1.6,.9,'#1d3a63',140,1);X.restore();txt('ПЕРЕТЯГНУВ',CAP+10,160,{k:pop(t,8.82)});if(t>9.32)txt('ФАЙЛ —',CAP+160,160,{k:pop(t,9.32),c:'#4fe39a'})}
 else{const k=eo(pr(t,9.86,10.06));X.save();cam(0,0,1+.03*b+.04*(t-10));bg('#03050a','#0f2340','#03050a');rays(t,540,700,'#3a8dff',.35+.2*b);Z(1);fog(t,800,1.4,.45,'#5b95e6',-110,0);Z(3);phone(540,lp(1600,740,k),530,lp(-.25,.035,k),IM.products);Z(5);fog(t,1600,1.6,.8,'#1d3a63',120,2);X.restore();txt('ТОВАРИ',CAP+10,160,{k:pop(t,9.86)});if(t>10.28)txt('НА МІСЦІ',CAP+160,160,{k:pop(t,10.28),c:'#6db3ff'})}}
const REV=[.3,.42,.36,.55,.5,.7,.64,.86,1]
function s6(t){const b=beat(t),u=t-11.1;if(t<11.8){ // ночной город = график выторга
  X.save();cam(0,lp(60,0,eo(cl(u))),1.1-.08*u+.025*b);bg('#03050a','#16365f','#03050a');X.save();X.shadowColor='#8cc4ff';X.shadowBlur=120;X.fillStyle='#e6f2ff';X.beginPath();X.arc(250,420,120,0,7);X.fill();X.restore();Z(1);fog(t,900,1.4,.5,'#5b95e6',60,0)
  Z(2);REV.forEach((v,i)=>{const k=eo(pr(t,11.08+i*.04,11.36+i*.04)),hh=v*820*k,x=30+i*115,y=1250-hh,last=i===8;X.save();if(last){X.shadowColor='#3a8dff';X.shadowBlur=70}X.fillStyle=last?'#3a8dff':'#0a1526';X.fillRect(x,y,98,hh+300);X.restore();X.fillStyle=last?'#dff0ff':'#8cc4ff';for(let r=0;r<hh/46-1;r++)for(let q=0;q<3;q++)if(h(i*50+r*3+q)>.42){X.globalAlpha=.35+.65*h(i+r*9+q);X.fillRect(x+15+q*26,y+20+r*46,14,22)}X.globalAlpha=1})
  fog(t,1180,1.4,.8,'#4d86d6',90,1);Z(3);const p={x:300,y:1220,s:.85,lean:8,hl:[60,-120],bl:-1,hr:[120,-120],br:1,fl:[64,140],fr:[120,140],kb:-1,hy:8,tilt:.12};rim(c=>{c.fillStyle=BK;c.fillRect(-200,1252,620,1000);man(c,p)},0,-4,'#bfe0ff',3);glow(398,1100,260,'#d7eaff',.9);X.save();X.fillStyle='#eaf4ff';X.translate(p.x+92,p.y-118);X.rotate(.25);rr(X,-20,-40,40,76,8);X.fill();X.restore();face(p,{lx:12,ly:10,col:'#dff0ff',glow:'#3a8dff',open:.7,smirk:1});X.restore();txt('ВИТОРГ —',CAP+60,180,{k:pop(t,11.12)})}
 else{const k=eo(pr(t,11.8,12.0));X.save();cam(0,0,1+.03*b+.05*(t-12));bg('#03050a','#0f2340','#03050a');rays(t,540,700,'#3a8dff',.4+.2*b);Z(1);fog(t,800,1.4,.45,'#5b95e6',110,0);Z(3);phone(540,lp(1600,740,k),530,lp(.25,-.03,k),IM.report,{crop:[32,904,429,840]});Z(5);fog(t,1600,1.6,.8,'#1d3a63',-120,1);X.restore();txt('У ТЕЛЕФОНІ',CAP+90,160,{k:pop(t,11.8),c:'#6db3ff'})}}
function pos(c,x,y,s,o={}){c.save();c.translate(x,y);c.rotate(o.rot||0);c.scale(s,s);c.fillStyle=BK;rr(c,-92,-250,184,60,16);c.fill();poly(c,[[-130,-215],[130,-215],[138,40],[118,262],[-118,262],[-138,40]]);c.lineJoin='round';c.lineWidth=26;c.strokeStyle=BK;c.fill();c.stroke()
 if(o.top!==false){const a=o.on??1;c.fillStyle=`rgb(${lp(14,o.ok?46:214,a)|0},${lp(20,o.ok?204:230,a)|0},${lp(28,o.ok?113:246,a)|0})`;if(a>.5){c.save();c.shadowColor=o.ok?'#2ecc71':'#8cc4ff';c.shadowBlur=50;rr(c,-112,-196,224,186,14);c.fill();c.restore()}else{rr(c,-112,-196,224,186,14);c.fill()}if(o.draw&&a>.5){c.save();rr(c,-112,-196,224,186,14);c.clip();o.draw(c);c.restore()}
  for(let i=0;i<12;i++){c.fillStyle='#1b2735';rr(c,-104+(i%3)*74,12+Math.floor(i/3)*44,60,34,9);c.fill()}['#d64545','#d9a52b','#2ea866'].forEach((q,i)=>{c.fillStyle=q;rr(c,-104+i*74,194,60,36,9);c.fill()})}c.restore()}
const amount=(sub)=>c=>{c.fillStyle='#0a1422';c.textAlign='center';c.font='900 43px Inter';c.fillText('933,00 ₴',0,-92);c.font='700 19px Inter';c.fillText(sub,0,-52)}
const tick=(k)=>c=>{c.strokeStyle='#fff';c.lineWidth=17;c.lineCap='round';c.lineJoin='round';c.setLineDash([200]);c.lineDashOffset=200*(1-k);c.beginPath();c.moveTo(-42,-104);c.lineTo(-10,-70);c.lineTo(48,-138);c.stroke()}
function note(t,a){HUD.push(()=>note_(t,a))}
function note_(t,a){X.save();X.globalAlpha=.95*pr(t,a,a+.2);X.fillStyle='rgba(4,8,16,.62)';rr(X,150,146,780,124,28);X.fill();X.font='600 37px Inter';X.textAlign='center';X.fillStyle='#b9cbe0';X.shadowColor='#000';X.shadowBlur=14;X.fillText('Термінали ПриватБанку. На комп’ютері каси',540,196);X.fillText('має бути відкрита програма EBox',540,244);X.restore()}
const cub=(a,b,c,d,k)=>{const q=1-k;return[q*q*q*a[0]+3*q*q*k*b[0]+3*q*k*k*c[0]+k*k*k*d[0],q*q*q*a[1]+3*q*q*k*b[1]+3*q*k*k*c[1]+k*k*k*d[1]]}
function sT1(t){ // термінал під'єднують до каси: дві вилки, іскра, струм біжить кабелем
 const b=beat(),SN=10.6,u=pr(t,9.5,SN),on=t>SN,v=t-SN,im=on?Math.exp(-v*7):0,[sx,sy]=shake(t,4+34*im);X.save();cam(sx,sy,1.02+.05*(t-9.5)/2.5+.03*b+.05*im);bg('#04060a',on?'#123055':'#26333f','#030508');glow(540,760,900,on?'#3a8dff':'#a9c0d6',on?.55+.35*im:.35);if(on)rays(t,540,960,'#3a8dff',.3+.5*im);Z(1);fog(t,640,1.4,.5,on?'#5b95e6':'#9fb2c6',60,0)
 const g=lp(150,0,ei(u)),pl=[540-g,960+20*Math.sin(t*3)*(1-u)],pq=[540+g,960-20*Math.sin(t*3)*(1-u)]
 // монітор каси з живим екраном EBox і термінал
 Z(3);rim(c=>{c.fillStyle=BK;c.fillRect(-1200,1240,3480,1600);rr(c,40,500,590,400,24);c.fill();c.fillRect(305,880,60,340);rr(c,200,1205,270,40,12);c.fill();pos(c,850,985,.98,{top:false})},0,-5,on?'#8cc4ff':'#b9cbdc',2)
 X.save();rr(X,58,518,554,364,12);X.clip();X.fillStyle='#fafafa';X.fillRect(58,518,554,364);X.drawImage(IM.pc,58,518,554,346);X.fillStyle='rgba(4,8,16,'+(on?.05:.42)+')';X.fillRect(58,518,554,364);X.restore()
 const tk=pr(t,SN+.22,SN+.42);pos(X,850,985,.98,{on:on&&v>.2?1:.05,draw:c=>{c.save();c.translate(0,-8);c.fillStyle='#16a34a';c.beginPath();c.arc(-78,-92,9,0,7);c.fill();c.fillStyle='#0a1422';c.font='800 27px Inter';c.textAlign='left';c.fillText('На зв’язку',-60,-82);c.restore()}})
 Z(4);const cab=[[[335,1090],[335,1010],[pl[0]-150,pl[1]+70],[pl[0]-52,pl[1]]],[[850,1240],[760,1330],[pq[0]+190,pq[1]+60],[pq[0]+52,pq[1]]]]
 rim(c=>{c.strokeStyle=BK;c.lineWidth=20;c.lineCap='round';for(const q of cab){c.beginPath();c.moveTo(...q[0]);c.bezierCurveTo(...q[1],...q[2],...q[3]);c.stroke()}c.fillStyle=BK;rr(c,pl[0]-76,pl[1]-34,72,68,14);c.fill();c.fillRect(pl[0]-8,pl[1]-20,26,11);c.fillRect(pl[0]-8,pl[1]+9,26,11);rr(c,pq[0]+4,pq[1]-34,72,68,14);c.fill()},0,-4,'#fff')
 if(on){X.save();X.globalCompositeOperation='screen';X.shadowColor='#3a8dff';X.shadowBlur=40;X.strokeStyle='#7fc0ff';X.lineWidth=9;X.lineCap='round';for(const q of cab){const k=eo(cl(v/.32));X.globalAlpha=.9;X.beginPath();for(let i=0;i<=24;i++){const p=cub(...q,1-k*i/24);i?X.lineTo(...p):X.moveTo(...p)}X.stroke();const z=(v*1.4)%1,p=cub(...q,1-z);X.fillStyle='#fff';X.beginPath();X.arc(p[0],p[1],13,0,7);X.fill()}X.restore()
  X.save();X.strokeStyle='#dff0ff';X.lineWidth=6;X.lineCap='round';X.globalAlpha=cl(1-v*2.4);for(let i=0;i<18;i++){const a=i/18*6.283+h(i),l=60+300*eo(cl(v*2.2))*(.4+h(i+9));X.beginPath();X.moveTo(540+Math.cos(a)*l*.55,960+Math.sin(a)*l*.55);X.lineTo(540+Math.cos(a)*l,960+Math.sin(a)*l);X.stroke()}X.restore();glow(540,960,520,'#dff0ff',im)}
 Z(5);fog(t,1380,1.5,.75,on?'#2b5a9c':'#6f8496',-80,1);X.restore();note(t,9.7)
 if(t<10.45){txt('ПІДКЛЮЧИВ',CAP+10,160,{k:pop(t,9.62)});if(t>10.1)txt('ТЕРМІНАЛ',CAP+165,165,{k:pop(t,10.1),c:'#6db3ff'})}else{txt('ТЕРМІНАЛ',CAP+10,165,{c:'#6db3ff'});txt('ДО КАСИ',CAP+175,175,{k:pop(t,10.46)})}}
function sT2(t){ // сума летить з телефона на термінал крізь туман; камера — за нею
 const b=beat(),P0=13.95,P1=14.72,fl=pr(t,P0,P1),fk=eio(fl),cx=lp(0,1080,fk),hit=t>P1?Math.exp(-(t-P1)*8):0,pk=eo(pr(t,12.98,13.2)),[sx,sy]=shake(t,3+40*hit);X.save();bg('#03050a','#10264a','#03050a');cam(sx-cx,sy,1.02+.03*b+.06*Math.sin(fk*3.14)*-1+.05*hit);Z(1);rays(t,540,700,'#3a8dff',.3+.2*b);rays(t,1620,760,'#3a8dff',.3+.5*hit);for(const q of[0,1])fog(t,780+q*90,1.4,.45,'#5b95e6',100+q*60,q)
 Z(3);phone(540,lp(1650,740,pk),530,lp(-.22,.03,pk),IM.pay);const pr2=t>13.72&&t<P0+.1?1:0
 Z(4);if(t>13.6&&t<14.3){const tp=pr(t,13.78,13.95),x=lp(820,600,eo(pr(t,13.6,13.8))),y=lp(1420,1195,eo(pr(t,13.6,13.8)));X.save();X.globalAlpha=.9*(1-pr(t,14.1,14.3));X.strokeStyle='#fff';X.lineWidth=8*(1-tp)+1;X.beginPath();X.arc(540,1192,30+150*tp,0,7);X.stroke();X.fillStyle='rgba(255,255,255,.85)';X.shadowColor='#000';X.shadowBlur=20;X.beginPath();X.arc(x-50,y,34-8*pr2,0,7);X.fill();X.restore()}
 Z(3);rim(c=>pos(c,1620,800,1.75,{top:false}),0,-6,'#8cc4ff',3);const lit=t>P1;pos(X,1620,800,1.75,{on:lit?1:.04,draw:amount('Прикладіть картку')})
 Z(4);if(fl>0&&fl<1){const at=k=>[lp(540,1620,eio(k)),lp(1190,620,k)-330*Math.sin(k*3.14)];X.save();X.globalCompositeOperation='screen';for(let i=14;i>0;i--){const p=at(Math.max(0,fl-i*.018));X.globalAlpha=.5*(1-i/15);X.fillStyle='#3a8dff';X.beginPath();X.ellipse(p[0],p[1],190*(1-i/20),52*(1-i/20),0,0,7);X.fill()}X.restore();const p=at(fl);X.save();X.translate(...p);const z=lp(1,.75,fl)*back(cl(fl*6));X.scale(z,z);X.shadowColor='#3a8dff';X.shadowBlur=90;X.fillStyle='#2f78ff';rr(X,-215,-64,430,128,64);X.fill();X.shadowBlur=0;X.fillStyle='#fff';X.font='900 78px Inter';X.textAlign='center';X.fillText('933,00 ₴',0,28);X.restore()}
 if(hit>.02)glow(1620,620,900,'#cfe5ff',hit);Z(5);for(const q of[0,1])fog(t,1560,1.6,.5,'#1d3a63',-140+q*200,q+1);X.restore();note(t,14.75)
 if(t<14.16){txt('СУМА',CAP+10,180,{k:pop(t,13.1)});if(t>13.4)txt('З ТЕЛЕФОНА —',CAP+165,165,{k:pop(t,13.4)})}else{txt('ОДРАЗУ',CAP+10,170,{k:pop(t,14.16)});if(t>14.7)txt('НА ТЕРМІНАЛІ!',CAP+165,165,{k:pop(t,14.7),c:'#6db3ff'})}}
function sT3(t){ // картку приклали — оплачено
 const b=beat(),TP=16.3,OK=17.0,ok=t>=OK,v=t-OK,im=ok?Math.exp(-v*6):0,[sx,sy]=shake(t,3+36*im);X.save();cam(sx,sy,1.02+.04*pr(t,15.8,OK)+.03*b+.07*im);bg('#03050a',ok?'#0f3d33':'#10264a','#03050a');rays(t,540,700,ok?'#2ecc71':'#3a8dff',.3+.2*b+.5*im,18);Z(1);fog(t,760,1.4,.45,ok?'#4fc08d':'#5b95e6',90,0)
 Z(3);const hop=t>TP&&t<TP+.2?-14*Math.sin(pr(t,TP,TP+.2)*3.14):0;rim(c=>pos(c,540,900-hop,1.75,{top:false}),0,-6,ok?'#a6f5cb':'#8cc4ff',3);pos(X,540,900-hop,1.75,{ok,draw:ok?tick(eo(pr(t,OK,OK+.2))):amount('Прикладіть картку')})
 // хвилі безконтактної оплати
 if(t>TP&&!ok)for(let i=0;i<3;i++){const k=((t-TP)*1.6+i/3)%1;X.save();X.globalAlpha=.8*(1-k);X.strokeStyle='#bfe0ff';X.lineWidth=9;X.beginPath();X.arc(540,470,60+230*k,Math.PI*1.18,Math.PI*1.82);X.stroke();X.restore()}
 Z(4);const inn=eo(pr(t,15.82,TP)),out=ei(pr(t,OK+.1,OK+.5)),x=lp(1250,600,inn)+out*700,y=lp(120,390,inn)-out*260;glow(x+330,y-60,520,ok?'#5fe0a0':'#6db3ff',.8);rim(c=>{c.save();c.translate(x,y);c.rotate(-.22+.1*out);c.fillStyle=BK;c.strokeStyle=BK;c.lineCap='round';c.lineWidth=120;c.beginPath();c.moveTo(250,-10);c.lineTo(900,-330);c.stroke();c.lineWidth=62;for(const q of[[-40,-74],[-12,-10],[10,52]]){c.beginPath();c.moveTo(270,q[1]*.7);c.lineTo(150+q[0]*.4,q[1]);c.stroke()}c.restore()},-3,-5,'#dff0ff',2)
 X.save();X.translate(x,y);X.rotate(-.22+.1*out);X.shadowColor='#3a8dff';X.shadowBlur=60;const q=X.createLinearGradient(-230,-140,200,140);q.addColorStop(0,'#e8f1fb');q.addColorStop(1,'#9fb9d6');X.fillStyle=q;rr(X,-250,-140,440,280,28);X.fill();X.shadowBlur=0;X.fillStyle='#0b1a3a';X.fillRect(-250,-96,440,50);X.fillStyle='#d9a52b';rr(X,-205,-14,74,56,10);X.fill();X.fillStyle='#4d627c';for(let i=0;i<4;i++){rr(X,-205+i*84,72,66,18,6);X.fill()}X.restore()
 // великий палець поверх картки
 rim(c=>{c.save();c.translate(x,y);c.rotate(-.22+.1*out);c.strokeStyle=BK;c.lineCap='round';c.lineJoin='round';c.lineWidth=70;c.beginPath();c.moveTo(380,0);c.lineTo(250,66);c.lineTo(138,34);c.stroke();c.restore()},-3,-5,ok?'#a6f5cb':'#9fd0ff',2)
 if(ok){X.save();X.strokeStyle='#a6f5cb';X.globalAlpha=cl(1-v*1.6);X.lineWidth=24*(1-cl(v))+1;X.beginPath();X.arc(540,720,200+1100*eo(cl(v)),0,7);X.stroke();X.restore()}
 Z(5);fog(t,1560,1.6,.8,ok?'#1c5a44':'#1d3a63',-120,1);X.restore();if(!ok){txt('КАРТКУ',CAP+10,175,{k:pop(t,15.86)});if(t>16.18)txt('ПРИКЛАВ —',CAP+175,170,{k:pop(t,16.18)})}else txt('ОПЛАЧЕНО!',CAP+90,200,{k:pop(t,OK-.02),c:'#4fe39a',rot:-.03})}
function eyes(x,y,s,o){X.save();X.translate(x,y);X.scale(s,s);X.shadowColor='#3a8dff';X.shadowBlur=90;X.fillStyle='#fff';for(const q of[-17,17]){X.beginPath();X.ellipse(q,0,11,14*Math.max(.04,o),0,0,7);X.fill()}X.restore()}
function s7(t){ // тихий переулок: старая касса ожила, а за ней загораются глаза
 const u=t-13,off=pr(t,15.86,16.0),ey=pr(t,14.35,14.5),bl=t>15.0&&t<15.12?0:1,grow=eio(pr(t,14.35,16.1));X.save();const[sx,sy]=shake(t,t>15.62&&t<16.1?8:2);cam(sx,sy,1+.05*u/3);bg('#030508','#101a26','#030406')
 X.fillStyle='#070b10';X.fillRect(-100,-100,330,2200);X.fillRect(850,-100,400,2200);fog(t,700,1.4,.55,'#51677e',30,0);if(ey>0){glow(540,600,lp(300,900,grow),'#2f7bff',.75*ey);X.save();X.globalAlpha=ey;eyes(540,560,lp(2.2,5.2,grow),bl*ey*1.05);X.restore()}fog(t,860,1.3,.5,'#51677e',-40,2)
 const on=off>0?0:u<.15?0:h(Math.floor(t*16))>.25||u>.7?1:.15,rb=t>15&&off<1?nz(t*30,3)*.03:0
 rim(c=>{c.fillStyle=BK;c.fillRect(-1200,1500,3480,1600);poly(c,[[230,1120],[850,1120],[815,1560],[265,1560]]);c.fill();c.fillRect(205,1105,670,34);for(let i=0;i<7;i++){c.beginPath();c.arc(290+i*84,1116,50+20*h(i),0,7);c.fill()}crt(c,540,950,1.12,{rot:.1+rb,screen:false,led:false})},0,-5,ey>.5?'#5aa0ff':'#7f95aa',2)
 crt(X,540,950,1.12,{rot:.1+rb,on,dead:on<.1,ledc:on?'#ff3b3b':'#300',draw:c=>{if(on>.5){c.fillStyle='#0a0f15';c.font='900 45px Inter';c.textAlign='center';c.fillText(t<14.75?'Повернись…':'ой',0,-12);c.strokeStyle='#0a0f15';c.lineWidth=3;c.beginPath();c.moveTo(60,-155);c.lineTo(96,-110);c.lineTo(84,-84);c.lineTo(170,-66);c.stroke()}if(off>0&&off<1){c.fillStyle='#fff';c.fillRect(-170*(1-off),-34,340*(1-off),5)}}})
 if(on>.5)glow(540,940,460,'#c8dcf0',.3);fog(t,1420,1.5,.5,'#6b8199',50,1);fog(t,1760,1.6,.5,'#3a4b5e',-60,2);X.restore()
 if(t>14.4)txt([{t:'ТА'},{t:'НУ',vis:t>14.64},{t:'НА…',vis:t>14.88}],CAP+10,140,{c:'#dfe9f3'});if(t>15.62)txt([{t:'ХР'},{bar:2,glue:1,j:t<16.1?nz(t*40)*6:0}],CAP+160,150,{k:pop(t,15.62)})}
function s8(t){const u=t-16.5,b=beat(),k=back(pr(t,16.5,16.8)),[sx,sy]=shake(t,50*Math.exp(-u*7));X.save();cam(sx,sy,1+.025*b);bg('#03050a','#0f2a52','#03050a');rays(t,540,720,'#3a8dff',.35+.25*b);Z(1);fog(t,760,1.4,.5,'#5b95e6',160,0)
 Z(3);X.save();X.translate(540,720);X.rotate(.03*Math.sin(u*2.552));const s=lp(.3,1,k)*(1+.03*b);X.scale(s,s);X.shadowColor='#3a8dff';X.shadowBlur=130;X.drawImage(u>1.2&&u<1.32?IM.petL:IM.pet,-260,-260,520,520);X.restore();Z(2);fog(t,1180,1.4,.7,'#1d3a63',-120,1);X.restore()
 HUD.push(()=>{TXT('ebox.org.ua',1240,150,{k:pop(t,16.75)});if(t>17.0){X.save();X.globalAlpha=pr(t,17,17.2);X.font='700 48px Inter';X.textAlign='center';X.fillStyle='#cfe2f8';X.fillText('Безкоштовно, поки програма',540,1345);X.fillText('повністю не вийшла',540,1408);X.restore()}})}
const lab=(s,x,y,o={})=>{X.save();X.font=`800 ${o.size||40}px Inter`;X.textAlign='center';X.textBaseline='middle';const w=X.measureText(s).width+44,hh=(o.size||40)*1.75;X.globalAlpha=o.a??1;X.translate(x,y);X.scale(o.k??1,o.k??1);X.fillStyle=o.bg||'#0a1422';rr(X,-w/2,-hh/2,w,hh,hh/2);X.fill();X.lineWidth=3;X.strokeStyle=o.bd||'#8cc4ff';X.stroke();X.fillStyle=o.c||'#eaf4ff';X.fillText(s,0,2);X.restore()}
const web=(x,y,r,a0,a1)=>{X.save();X.strokeStyle='rgba(235,245,255,.75)';X.lineWidth=2.5;const n=6;for(let i=0;i<=n;i++){const a=lp(a0,a1,i/n);X.beginPath();X.moveTo(x,y);X.lineTo(x+Math.cos(a)*r,y+Math.sin(a)*r);X.stroke()}for(let k=1;k<=5;k++){X.beginPath();for(let i=0;i<=n;i++){const a=lp(a0,a1,i/n),q=r*k/5.4*(i%2?.93:1);i?X.lineTo(x+Math.cos(a)*q,y+Math.sin(a)*q):X.moveTo(x+Math.cos(a)*q,y+Math.sin(a)*q)}X.stroke()}X.restore()}
// ---------- «Розбираємо»: каса повисла в повітрі, розібрана на частини ----------
function sX1(t){const b=beat(),a=B(2,2),k=eo(pr(t,a-.05,a+.55)),w=t-a;X.save();cam(0,0,1.2-.06*k+.02*b,.015*Math.sin(t*2));bg('#04060a','#2b3b4c','#040609');glow(540,740,900,'#a9cdf5',.5);rays(t,540,740,'#8fb4dc',.14);Z(1);fog(t,740,1.4,.45,'#9fb2c6',60,0)
 const P=[[540,740,0,0],[235,470,-.18,0],[840,480,.2,1],[250,1010,.16,2],[835,1010,-.15,3]],at=i=>{const[x,y]=P[i];return[lp(540,x,k),lp(1300,y,k)+10*Math.sin(t*2.4+i*2)]}
 Z(2);X.save();X.strokeStyle='rgba(190,220,250,.5)';X.lineWidth=3;X.setLineDash([10,12]);const c0=at(0);for(let i=1;i<5;i++){const q=at(i);X.beginPath();X.moveTo(...c0);X.lineTo(...q);X.stroke()}X.beginPath();X.arc(540,740,250*k,0,7);X.stroke();X.restore()
 const ZP=[3,2,4,4,2];for(let i=0;i<5;i++){Z(ZP[i]);rim(c=>{c.fillStyle=c.strokeStyle=BK;const[x,y]=at(i);c.save();c.translate(x,y);c.rotate((P[i][2]+Math.sin(t*1.6+i)*.05)*k+ (1-k)*2*(i%2?1:-1));
  if(i===0){c.lineWidth=40;rr(c,-165,-140,330,270,34);c.stroke();poly(c,[[-60,140],[60,140],[95,185],[-95,185]]);c.fill()}
  if(i===1){poly(c,[[-120,-90],[60,-110],[130,-20],[90,90],[-40,60],[-130,80]]);c.fill()}
  if(i===2){rr(c,-120,-90,240,180,10);c.fill()}
  if(i===3){c.lineWidth=20;for(let r=0;r<5;r++){c.beginPath();c.ellipse(-70+r*34,0,32,78,0,0,7);c.stroke()}}
  if(i===4){c.lineWidth=22;c.lineCap='round';c.beginPath();c.moveTo(-120,30);c.bezierCurveTo(-60,-120,20,130,110,-30);c.stroke();rr(c,86,-72,64,54,10);c.fill();c.fillRect(100,-92,10,26);c.fillRect(124,-92,10,26)}c.restore()},0,-4,'#e8f3ff',2)}Z(4)
 {const[x,y]=at(2);X.save();X.translate(x,y);X.rotate((P[2][2]+Math.sin(t*1.6+2)*.05)*k+(1-k)*-2);X.strokeStyle='#2f6d53';X.lineWidth=6;for(let i=0;i<5;i++){X.beginPath();X.moveTo(-100,-60+i*30);X.lineTo(-30+i*12,-60+i*30);X.lineTo(0+i*12,-30+i*18);X.lineTo(100,-30+i*18);X.stroke()}X.fillStyle='#5f7f95';rr(X,-40,-34,66,60,6);X.fill();X.restore()}
 Z(5);const L=[['ПЛАТА · 2004',1,2,0,-140],['ПИЛ · 2 КГ',2,1,0,-150],['НЕРВИ КАСИРА',3,3,30,150],['«ПЕРЕЗАПУСТИ»',4,4,-40,140]];for(const[s,n,i,dx,dy]of L){const q=at(i),z=a+.42+n*.09,kk=pr(t,z,z+.12);if(kk>0)lab(s,cl(q[0]+dx,235,845),q[1]+dy,{size:40,k:back(kk),a:kk})}
 fog(t,1340,1.5,.6,'#6f8496',-80,1);X.restore()}
// ---------- «Оновлення — на три години»: у касира росте борода ----------
function sX2(t){const b=beat(),a=B(3),u=pr(t,a,a+1.75);X.save();cam(0,0,1.02+.05*u+.015*b);bg('#04060a','#26333f','#030508');Z(1);fog(t,700,1.4,.45,'#9fb2c6',40,0);Z(2);X.save();X.shadowColor='#c8dcf0';X.shadowBlur=120;X.fillStyle='#c4d4e2';rr(X,150,270,780,440,30);X.fill();X.shadowBlur=0;X.fillStyle='#8ea3b6';rr(X,150,270,780,70,[30,30,0,0]);X.fill();X.fillStyle='#0a1422';X.font='800 40px Inter';X.textAlign='left';X.fillText('Оновлення…',186,320);X.font='900 120px Inter';X.textAlign='center';X.fillText(u<.55?'3%':'4%',540,490);X.fillStyle='#93a7b9';rr(X,210,540,660,40,20);X.fill();X.fillStyle='#2457e6';rr(X,210,540,u<.55?28:40,40,14);X.fill();X.fillStyle='#0a1422';X.font='700 42px Inter';X.fillText('Лишилося: 3 години',540,650);X.restore()
 const wb=eo(pr(u,.05,.8));web(930,270,60+230*wb,Math.PI*.5,Math.PI);web(150,710,40+170*wb,-Math.PI*.5,0);{const sy=lp(270,610,eio(cl(u*1.1)));X.save();X.strokeStyle='rgba(235,245,255,.8)';X.lineWidth=3;X.beginPath();X.moveTo(800,270);X.lineTo(800,sy);X.stroke();X.strokeStyle=X.fillStyle=BK;X.lineWidth=5;for(const s of[-1,1])for(let i=0;i<4;i++){X.beginPath();X.moveTo(800,sy+10);X.lineTo(800+s*30,sy-14+i*13);X.lineTo(800+s*42,sy+8+i*13+4*Math.sin(t*14+i));X.stroke()}X.beginPath();X.ellipse(800,sy+14,17,21,0,0,7);X.fill();X.restore()}
 Z(3);const p={x:540,y:1330,s:1.2,hl:[-60,-40],hr:[60,-40],fl:null,tilt:.05*Math.sin(t*1.5),hy:26*u},cy=1330-292*1.2+p.hy*1.2,bl=lp(0,330,eio(u));rim(c=>{man(c,p);c.fillStyle=BK;if(bl>4)poly(c,[[488,cy-6],[592,cy-6],[612,cy+bl*.45],[575,cy+bl*.8],[540,cy+bl*1.06],[508,cy+bl*.78],[468,cy+bl*.45]]);c.fill();c.fillRect(-1200,1290,3480,1600)},0,-6,'#e6f1fb',3);face(p,{open:lp(1,.28,u),ly:4});X.save();X.strokeStyle='rgba(210,228,245,.6)';X.lineWidth=4;X.lineCap='round';if(bl>60)for(let i=-2;i<3;i++){X.beginPath();X.moveTo(540+i*18,cy+30);X.quadraticCurveTo(540+i*26,cy+bl*.45,540+i*9,cy+bl*.86);X.stroke()}X.restore()
 Z(5);fog(t,1400,1.5,.6,'#6f8496',-60,1);X.restore()}
// ---------- «Майстер — у четвер» ----------
function sX3(t){const a=B(3,3),b=beat(),D=['ПН','ВТ','СР','ЧТ'],ts=[a,a+.2,a+.4,B(4)-.62+.62],i=t<a+.2?0:t<a+.4?1:t<a+.66?2:3,th=a+.66,im=i===3?Math.exp(-(t-th)*8):0,[sx,sy]=shake(t,30*im);X.save();cam(sx,sy,1.02+.06*im+.02*b);bg('#04060a','#2b3744','#040609');glow(540,740,900,'#b9cbdc',.5);Z(1);fog(t,760,1.4,.5,'#9fb2c6',80,0)
 Z(3);X.save();X.translate(540,760);X.rotate(-.035+.04*im);X.shadowColor='#000';X.shadowBlur=60;X.fillStyle='#93a7b9';rr(X,-292,-330,600,680,26);X.fill();X.shadowBlur=0;X.fillStyle='#e4edf6';rr(X,-300,-340,600,680,26);X.fill();X.fillStyle=i===3?'#d62828':'#52677b';rr(X,-300,-340,600,150,[26,26,0,0]);X.fill();X.fillStyle='#fff';X.font='900 78px Inter';X.textAlign='center';X.fillText('МАЙСТЕР',0,-236);X.fillStyle=i===3?'#d62828':'#1b2735';X.font='900 300px Inter';X.fillText(D[i],0,120);X.fillStyle='#1b2735';X.font='800 58px Inter';if(i===3)X.fillText('з 9:00 до 18:00',0,250);else X.fillText('не приїде',0,250);X.fillStyle=BK;for(const q of[-170,170]){rr(X,q-16,-384,32,84,16);X.fill()}X.restore()
 for(let n=0;n<3;n++){Z(4+n%2);const s=[a+.2,a+.4,a+.66][n],k=(t-s)/.4;if(k<0||k>1.4)continue;X.save();X.translate(540+(n%2?-1:1)*760*k,700-420*k+900*k*k);X.rotate((n%2?-1:1)*2.2*k);X.globalAlpha=cl(1.3-k);X.fillStyle='#d3dfeb';rr(X,-290,-230,580,500,20);X.fill();X.fillStyle='#1b2735';X.font='900 280px Inter';X.textAlign='center';X.fillText(D[n],0,130);X.restore()}
 Z(5);fog(t,1380,1.5,.55,'#6f8496',-90,1);X.restore()}
// ---------- «А всередині…»: кришка відчиняється, звідти тепле світло ----------
function sX4(t){const a=B(4,1),z=B(5),u=pr(t,a,z),op=eio(pr(t,a+.25,z-.1));X.save();const[sx,sy]=shake(t,3+9*op);cam(sx*.6,sy*.6-40*u,1+.2*eio(u));bg('#030405','#17120e','#020203');Z(1);fog(t,700,1.4,.3,'#8a7358',30,0)
 Z(3);const p={x:540,y:1040,s:1.25,hl:[-185,-40],hr:[185,-40],bl:1,br:-1,fl:null,hy:30+10*op,tilt:.06*Math.sin(t*2)};glow(540,900,lp(200,900,op),'#ffb35a',.25+.65*op);rim(c=>man(c,p),0,lp(-3,6,op),op>.15?'#ffc98a':'#7f95aa',4);face(p,{open:lp(.5,1.5,op),col:'#fff0d8',glow:'#ffb35a',ly:8})
 X.save();X.globalCompositeOperation='screen';const q=X.createLinearGradient(0,1010,0,150);q.addColorStop(0,`rgba(255,196,110,${.85*op})`);q.addColorStop(1,'rgba(255,170,80,0)');X.fillStyle=q;poly(X,[[300,1010],[780,1010],[780+420*op,100],[300-420*op,100]]);X.fill();X.restore()
 Z(4);rim(c=>{c.fillStyle=BK;rr(c,230,1000,620,330,36);c.fill();rr(c,170,1300,740,900,20);c.fill();c.save();c.translate(236,1012);c.rotate(-1.25*op);rr(c,-6,-46,628,52,18);c.fill();c.restore()},0,-6,op>.1?'#ffcf8f':'#8fa6ba',3)
 for(let i=0;i<26;i++){const k=(h(i)+t*.35*(1+h(i+5)))%1;X.globalAlpha=op*(1-k)*.9;X.fillStyle='#ffdca8';X.beginPath();X.arc(540+(h(i+31)-.5)*560,1000-620*k,3+4*h(i+7),0,7);X.fill()}X.globalAlpha=1;Z(5);fog(t,1480,1.5,.4,'#6b5237',-60,1);X.restore()}
// ---------- усередині каси — стара рахівниця, сама клацає ----------
function sX5(t){const a=B(5),u=t-a,z=13.95,im=Math.exp(-u*7)+(t>z?.7*Math.exp(-(t-z)*8):0),[sx,sy]=shake(t,24*im);X.save();cam(sx,sy,1.16-.12*eo(cl(u/.5))+.04*im+.016*u);bg('#0b0603','#6d3f16','#080402');glow(540,740,980,'#ffb860',.8);Z(1);for(let i=0;i<3;i++)fog(t,600+i*220,1.4,.18,'#ffcf95',30+i*20,i)
 Z(2);rim(c=>{c.strokeStyle=c.fillStyle=BK;c.lineCap='round';c.lineWidth=14;for(let i=0;i<4;i++){c.beginPath();c.moveTo(60+i*40,-40);c.bezierCurveTo(40+i*60,90,150+i*30,110,110+i*46,190+i*26);c.stroke();c.beginPath();c.moveTo(1020-i*44,-40);c.bezierCurveTo(1060-i*50,70,920-i*20,120,970-i*50,180+i*22);c.stroke()}c.fillRect(-1200,1290,3480,1600)},0,-5,'#ffdca8',3)
 Z(3);X.save();X.translate(540,760);X.rotate(-.03+.012*Math.sin(t*2));X.shadowColor='#000';X.shadowBlur=60;X.shadowOffsetY=20;const wd=X.createLinearGradient(0,-480,0,520);wd.addColorStop(0,'#8c5427');wd.addColorStop(.5,'#5d3314');wd.addColorStop(1,'#3a1f0b');X.strokeStyle=wd;X.lineWidth=58;X.lineJoin='round';X.strokeRect(-340,-440,680,920);X.shadowBlur=0;X.shadowOffsetY=0;X.strokeStyle='rgba(255,222,170,.35)';X.lineWidth=4;X.strokeRect(-366,-466,732,972);X.strokeStyle='rgba(0,0,0,.45)';X.strokeRect(-310,-410,620,860)
 const st=.1538;for(let r=0;r<9;r++){const y=-352+r*94,four=r===6,n=four?4:10,q=(t+r*.05)/(st*2),i0=Math.floor(q),f=eo(cl((q-i0)/.4)),cnt=i=>Math.floor(h(i*7+r*13)*(n+1)),A=cnt(i0-1),C=cnt(i0);X.strokeStyle='#d9c3a0';X.lineWidth=6;X.beginPath();X.moveTo(-310,y);X.quadraticCurveTo(0,y-16,310,y);X.stroke();const W0=44,x0=-284,gap=568-W0*(n-1);for(let k=0;k<n;k++){const L=j=>x0+k*W0+(k<j?0:gap),x=lp(L(A),L(C),f),dark=four?k===1||k===2:k===4||k===5,yy=y-13*(1-(x/310)**2);const g=X.createRadialGradient(x-5,yy-14,3,x,yy,40);g.addColorStop(0,dark?'#7a4a2a':'#ffd79a');g.addColorStop(.5,dark?'#2c1608':'#d98a35');g.addColorStop(1,dark?'#120803':'#7d430f');X.fillStyle=g;X.beginPath();X.ellipse(x,yy,20,37,0,0,7);X.fill()}}X.restore()
 web(208,300,250,0,Math.PI*.5);web(872,1240,170,Math.PI,Math.PI*1.5);Z(4);const lk=pr(t,a+.75,a+.9);if(lk>0)lab('ПРОЦЕСОР',760,250,{size:54,k:back(lk),bg:'#1a0d05',bd:'#ffcf8f',c:'#ffe9cb'});const yk=pr(t,z,z+.12);if(yk>0){X.save();X.translate(560,850);X.rotate(-.2);const k=lp(2.4,1,eo(yk));X.scale(k,k);X.globalAlpha=yk;X.fillStyle='rgba(20,8,3,.72)';rr(X,-270,-120,540,240,26);X.fill();X.strokeStyle='#ff4a3d';X.lineWidth=14;X.stroke();X.fillStyle='#ff4a3d';X.font='900 190px Inter';X.textAlign='center';X.fillText('1993',0,68);X.restore()}
 Z(5);fog(t,1440,1.5,.4,'#8a5a2c',-70,1);X.restore()}
// ---------- провулок: касу викинули — і тут приходить той самий майстер ----------
function sA(t){const a=B(13),u=t-a,M0=32.75,w=eo(pr(t,M0,M0+.6)),im=t>M0+.6?Math.exp(-(t-M0-.6)*9):0,talk=(t>33.08&&t<34.4)||(t>34.5&&t<36)?Math.abs(Math.sin(t*15)):0;X.save();const[sx,sy]=shake(t,2+8*im);cam(sx+lp(0,-60,w),sy,1.02+.05*u/4);bg('#030508','#182636','#030406')
 Z(2);X.fillStyle='#070b10';X.fillRect(-1200,-900,1300,3600);X.fillRect(1080,-900,1300,3600);Z(0);glow(800,820,820,'#8fb0d2',.35+.35*w);X.fillStyle='#e8f1fa';X.globalAlpha=.8;X.beginPath();X.arc(820,360,110,0,7);X.fill();X.globalAlpha=1;Z(1);fog(t,700,1.4,.5,'#51677e',30,0)
 Z(3);const on=u<.12?0:h(Math.floor(t*16))>.16?1:.2;rim(c=>{c.fillStyle=BK;c.fillRect(-1200,1500,3480,1600);c.save();c.translate(-190,0);poly(c,[[230,1120],[850,1120],[815,1560],[265,1560]]);c.fill();c.fillRect(205,1105,670,34);for(let i=0;i<7;i++){c.beginPath();c.arc(290+i*84,1116,50+20*h(i),0,7);c.fill()}c.restore();crt(c,350,950,1.12,{rot:-.08,screen:false,led:false})},0,-5,'#8fa6ba',2)
 crt(X,350,950,1.12,{rot:-.08,on,dead:on<.1,draw:c=>{if(on>.5){c.fillStyle='#0a0f15';c.font='900 45px Inter';c.textAlign='center';c.fillText(t<M0+.5?'Повернись…':'Рятуй!',0,-12);c.strokeStyle='#0a0f15';c.lineWidth=3;c.beginPath();c.moveTo(60,-155);c.lineTo(96,-110);c.lineTo(84,-84);c.lineTo(170,-66);c.stroke()}}});if(on>.5)glow(350,940,420,'#c8dcf0',.22)
 // майстер: кепка, скринька з інструментом, сонні очі
 Z(4);const st=Math.sin(u*16)*(1-w),p={x:lp(1420,840,w),y:1205+8*Math.abs(st),s:1.12,lean:-8,hl:[-120,-60-10*talk],bl:1,hr:[104,60],br:-1,fl:[-52+40*st,250],fr:[52-40*st,250],tilt:-.06+.03*Math.sin(t*3)};rim(c=>{man(c,p);c.save();c.translate(p.x,p.y);c.scale(p.s,p.s);c.translate(-10,-318);c.rotate(p.tilt);c.fillStyle=BK;c.beginPath();c.ellipse(0,-48,78,60,0,Math.PI,0);c.fill();rr(c,-78,-62,156,30,10);c.fill();rr(c,-142,-48,90,18,9);c.fill();c.restore();c.save();c.translate(p.x+104*p.s,p.y+66*p.s);c.rotate(.05*st);rr(c,-95,34,190,112,12);c.fill();c.lineWidth=16;c.strokeStyle=BK;c.strokeRect(-38,0,76,44);c.restore()},-4,-5,'#dbe8f4',3)
 X.save();X.fillStyle='#d62828';rr(X,p.x+104*p.s-82,p.y+66*p.s+74,164,16,5);X.fill();X.restore();face(p,{open:t>33.7&&t<33.82?.08:.42,lx:-14,ly:2});if(talk>.05){X.save();X.translate(p.x-24,p.y-282*p.s);X.fillStyle='#fff';X.shadowColor='#fff';X.shadowBlur=18;X.beginPath();X.ellipse(0,0,15,3+13*talk,0,0,7);X.fill();X.restore()}
 Z(5);fog(t,1480,1.5,.5,'#6b8199',50,1);fog(t,1760,1.6,.5,'#3a4b5e',-60,2);X.restore()}
// ---------- «Пізно, …!»: герой крупно, за спиною відкриваються очі Боксика ----------
function sF(t){const a=B(14,3),u=t-a,E0=B(15),e=pr(t,E0,E0+.14),bl=t>E0+.62&&t<E0+.74?0:1,[sx,sy]=shake(t,inBleep()?16:5);X.save();cam(sx,sy,1.02+.07*u);bg('#03060c','#133058','#03050a');glow(540,700,900,'#3a8dff',.35+.5*e);rays(t,540,560,'#3a8dff',.2+.35*e,16);Z(1);fog(t,600,1.4,.4,'#5b95e6',90,0);Z(2);if(e>0){X.save();X.globalAlpha=e;eyes(540,330,lp(5.2,6.8,eo(cl((t-E0)/1.2))),bl*e);X.restore()}
 Z(3);const p={x:540,y:1990,s:3.1,hl:[-200,40],hr:[200,40],fl:null,tilt:-.05+.02*nz(t*6,3)};rim(c=>man(c,p),0,-9,'#9fd0ff',4);face(p,{angry:1,open:.85,smirk:1,col:'#eaf5ff',glow:'#3a8dff'});Z(5);fog(t,1560,1.5,.55,'#2b5a9c',150,1);X.restore()}
// ---------- сітка треку: 97,5 уд/хв, перша доля 0,05 с ----------
// ---------- 3D: шари сцени стоять на різній глибині, між ними літає камера ----------
const OX=540,OY=360,LW=W+2*OX,LH=H+2*OY,DD=1500,F0=[540,700]
const LZ=[-1500,-760,-320,0,230,480],LR=[.4,.5,.7,1,1,.4]
const LC=LZ.map((z,i)=>mk(Math.round(LW*LR[i]),Math.round(LH*LR[i])).getContext('2d'));let LI=3,HUD=[]
function Z(j){const M=X.getTransform(),k=LR[j]/LR[LI];LI=j;X=LC[j];X.setTransform(M.a*k,M.b*k,M.c*k,M.d*k,M.e*k,M.f*k)}
const gc=document.createElement('canvas');gc.width=W;gc.height=H;const gl=gc.getContext('webgl2',{alpha:false,antialias:true,preserveDrawingBuffer:true,powerPreference:'high-performance'})
if(!gl.getExtension('EXT_color_buffer_float')&&!gl.getExtension('EXT_color_buffer_half_float'))throw Error('нема float FBO')
const prog=(v,f)=>{const p=gl.createProgram();for(const[t,c]of[[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){const s=gl.createShader(t);gl.shaderSource(s,'#version 300 es\nprecision highp float;'+c);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(p,s)}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));const u={};for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){const n=gl.getActiveUniform(p,i).name;u[n]=gl.getUniformLocation(p,n)}return{p,u}}
// камера: поворот навколо точки в кадрі, наїзд, нахил
const CAMG=`uniform mat3 R;uniform vec2 F;uniform float M;uniform vec2 S;const float D=1500.;out float dst;
vec4 cam3(vec3 w){w.xy-=F-vec2(540.,700.);w=R*w;float d=D/M-w.z;dst=d;return vec4((S.x/540.-1.)*d+w.x*D/540.,-((S.y/960.-1.)*d+w.y*D/960.),d-40.,d);}`
const PL=prog(CAMG+`in vec2 a;uniform float z;uniform vec4 box;uniform float ext;out vec2 uv;void main(){vec2 q=(a-.5)*ext+.5;uv=q;vec2 p=box.xy+q*box.zw;gl_Position=cam3(vec3((p-vec2(540.,700.))*(D-z)/D,z));}`,
 `in vec2 uv;in float dst;uniform sampler2D T;uniform float al;uniform float clampE;out vec4 o;void main(){vec2 q=clamp(uv,0.002,.998);if(clampE<.5&&(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.))discard;o=texture(T,q)*al*smoothstep(90.,430.,dst);}`)
const PT3=prog(CAMG+`in vec4 a;uniform float t;uniform float zs;out float br;void main(){vec3 w=a.xyz;w.x+=40.*sin(t*.6+a.w*40.);w.y=mod(w.y-t*(30.+60.*a.w)+1700.,3400.)-1700.;br=(.35+.65*a.w)*step(0.,zs*w.z);gl_Position=cam3(w);gl_PointSize=clamp((5.+9.*a.w)*D/max(dst,60.),1.5,46.);}`,
 `in float br;in float dst;uniform vec3 col;out vec4 o;void main(){float r=length(gl_PointCoord-.5)*2.;float k=smoothstep(1.,.1,r)*br*smoothstep(60.,300.,dst)*smoothstep(3200.,1200.,dst);o=vec4(col*k,0.);}`)
const FN=prog(`in vec2 a;out vec2 uv;void main(){uv=a;gl_Position=vec4(a*2.-1.,0.,1.);}`,
 `in vec2 uv;uniform sampler2D T;uniform float ca;uniform float inv;uniform float ex;out vec4 o;void main(){vec2 c=uv-vec2(.5,.62);vec3 k=vec3(texture(T,uv-c*ca).r,texture(T,uv).g,texture(T,uv+c*ca).b);k*=ex;k=mix(k,1.-k,inv);o=vec4(k,1.);}`)
const qb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,qb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,0,1,0,0,1,1,1]),gl.STATIC_DRAW)
const NP=420,pb=gl.createBuffer();{rs(4242);const d=[];for(let i=0;i<NP;i++)d.push((R()-.5)*3800,(R()-.5)*3400,-1400+2500*R(),R());gl.bindBuffer(gl.ARRAY_BUFFER,pb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(d),gl.STATIC_DRAW)}
const tex=()=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);return t}
const up=(t,c)=>{gl.bindTexture(gl.TEXTURE_2D,t);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c)}
const LT=LZ.map(tex),AT=tex();gl.bindTexture(gl.TEXTURE_2D,AT);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,W,H,0,gl.RGBA,gl.HALF_FLOAT,null)
const AF=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,AF);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,AT,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('FBO')
const OT=tex();gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,null);const OF=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,OF);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,OT,0)
const rotM=p=>{const[y,x,r]=[p.yaw,p.pitch,p.roll].map(a=>a*Math.PI/180),cy=Math.cos(y),sy=Math.sin(y),cx=Math.cos(x),sx=Math.sin(x),cr=Math.cos(r),sr=Math.sin(r)
 // стовпці R = Rz*Rx*Ry
 const c=(X0,Y0,Z0)=>{let a=[cy*X0+sy*Z0,Y0,-sy*X0+cy*Z0];a=[a[0],cx*a[1]-sx*a[2],sx*a[1]+cx*a[2]];return[cr*a[0]-sr*a[1],sr*a[0]+cr*a[1],a[2]]};return new Float32Array([...c(1,0,0),...c(0,1,0),...c(0,0,1)])}
const setCam=(q,p)=>{gl.uniformMatrix3fv(q.u.R,false,rotM(p));gl.uniform2f(q.u.F,p.x,p.y);gl.uniform1f(q.u.M,Math.exp(p.lm));gl.uniform2f(q.u.S,540+(p.sx||0),700+(p.sy||0))}
const attr=(q,b,n)=>{gl.bindBuffer(gl.ARRAY_BUFFER,b);const l=gl.getAttribLocation(q.p,'a');gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,n,gl.FLOAT,false,0,0)}
// передній план — темні силуети перед самим об’єктивом: стелажі, дроти, цінники, труби
const NEAR={};function nearTex(k){if(NEAR[k])return NEAR[k];const r=.45,c=mk(LW*r,LH*r),g=c.getContext('2d'),d=mk(LW*r,LH*r),e=d.getContext('2d');g.setTransform(r,0,0,r,OX*r,OY*r);g.fillStyle=g.strokeStyle=BK;g.lineCap='round'
 const col={shop:'#8ea6bd',red:'#ff7d70',warm:'#ffc27a',tags:'#4f8fe6',alley:'#5f7a96'}[k]
 if(k==='shop'||k==='red'){for(const[x0,x1]of[[-540,-30],[1110,1620]]){for(let i=0;i<9;i++)shelf(g,-120+i*260,x0,x1,40+i+(x0>0?9:0));g.fillRect(x0<0?-58:1110,-360,34,2640)}g.fillRect(-540,-330,2160,60)}
 if(k==='warm'){g.lineWidth=26;for(let i=0;i<7;i++){const x=-420+i*70;g.beginPath();g.moveTo(x,-360);g.bezierCurveTo(x+240-i*30,300,x-200,900,x+60-i*30,2280);g.stroke();g.beginPath();g.moveTo(1500-i*66,-360);g.bezierCurveTo(1260+i*10,400,1700-i*60,1000,1400-i*30+80,2280);g.stroke()}}
 if(k==='tags'){rs(31);for(let i=0;i<12;i++){const L=i%2,x=L?1080+60+R()*420:-60-R()*420,y=-200+i*190+R()*80,a=(R()-.5)*.7,w=150+R()*70;g.lineWidth=5;g.beginPath();g.moveTo(x,-360);g.lineTo(x,y);g.stroke();g.save();g.translate(x,y);g.rotate(a);poly(g,[[0,-10],[w*.5,50],[w*.5,w*1.5],[-w*.5,w*1.5],[-w*.5,50]]);g.fill();g.globalCompositeOperation='destination-out';g.beginPath();g.arc(0,34,13,0,7);g.fill();rs(60+i);for(let b=-w*.36;b<w*.34;){const q=5+R()*13;g.globalAlpha=.55;g.fillRect(b,w*.85,q*.6,w*.45);b+=q+6}g.restore();rs(131+i*7)}}
 if(k==='alley'){for(const x of[-420,-250,-90,1130,1290,1480]){g.fillRect(x,-360,70,2640);for(let i=0;i<7;i++)g.fillRect(x-14,-200+i*370+x%90,98,40)}g.lineWidth=12;for(let i=0;i<4;i++){g.beginPath();g.moveTo(-540,-200+i*60);g.quadraticCurveTo(540,120+i*110,1620,-240+i*50);g.stroke()}}
 e.filter='blur(5px)';e.drawImage(c,0,0);e.globalCompositeOperation='source-in';e.filter='none';e.fillStyle=col;e.fillRect(0,0,d.width,d.height);const o=mk(d.width,d.height),q=o.getContext('2d');q.globalAlpha=.75;q.drawImage(d,0,-4);q.globalAlpha=1;q.filter='blur(3px)';q.drawImage(c,0,0);const t=tex();up(t,o);return NEAR[k]=t}
const plane=(t,z,al,box,ext,ce)=>{gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1f(PL.u.z,z);gl.uniform1f(PL.u.al,al);gl.uniform4f(PL.u.box,...box);gl.uniform1f(PL.u.ext,ext);gl.uniform1f(PL.u.clampE,ce);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)}
const BOX=[-OX,-OY,LW,LH]
function dust(p,t,zs,col,al){gl.useProgram(PT3.p);setCam(PT3,p);gl.uniform1f(PT3.u.t,t);gl.uniform1f(PT3.u.zs,zs);gl.uniform3f(PT3.u.col,...col.map(v=>v*al));attr(PT3,pb,4);gl.drawArrays(gl.POINTS,0,NP)}
// poses — положення камери протягом відкритого затвора
function shoot(poses,t,o){LC.forEach((c,i)=>up(LT[i],c.canvas));const n=poses.length,nt=o.near?nearTex(o.near):null;gl.bindFramebuffer(gl.FRAMEBUFFER,AF);gl.viewport(0,0,W,H);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT)
 for(const p of poses){gl.bindFramebuffer(gl.FRAMEBUFFER,OF);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
  const pl=a=>{gl.useProgram(PL.p);setCam(PL,p);attr(PL,qb,2);a()};pl(()=>{for(let i=0;i<3;i++)plane(LT[i],LZ[i],1,BOX,4,1)});dust(p,t,-1,o.dust,.8);pl(()=>{for(let i=3;i<6;i++)plane(LT[i],LZ[i],1,BOX,4,1)});if(nt)pl(()=>plane(nt,700,o.nearA??1,BOX,1,0));dust(p,t,1,o.dust,1)
  gl.bindFramebuffer(gl.FRAMEBUFFER,AF);gl.blendFunc(gl.ONE,gl.ONE);gl.useProgram(FN.p);gl.bindTexture(gl.TEXTURE_2D,OT);gl.uniform1f(FN.u.ca,0);gl.uniform1f(FN.u.inv,0);gl.uniform1f(FN.u.ex,1/n);attr(FN,qb,2);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)}
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.disable(gl.BLEND);gl.bindTexture(gl.TEXTURE_2D,AT);gl.uniform1f(FN.u.ca,o.ca||0);gl.uniform1f(FN.u.inv,o.inv||0);gl.uniform1f(FN.u.ex,o.ex||1);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)}

// розбитий комп’ютер: монітор розколюється навпіл, клавіші летять в об’єктив
const KEYS=Array.from({length:16},(_,i)=>({c:'ПРОДАЖ1С9F0ESC7'.split('')[i%10]||'0',vx:(i%2?1:-1)*(330+900*h(i+400)),vy:-500-1100*h(i+420),w:(h(i+440)-.5)*14,s:46+44*h(i+460),l:3+i%3}))
KEYS.forEach((k,i)=>k.c=['К','А','С','А','7','Esc','F5','0','Н','Enter','3','Щ','Del','9','И','8'][i])
function boom(t,u,ut){const zig=[[12,-210],[-26,-120],[30,-60],[-18,10],[26,70],[-8,130],[14,215]]
 for(const s of[-1,1]){Z(4);X.save();X.translate(540+s*(26+620*ut),1150-430*ut+1150*ut*ut);X.rotate(s*(.10+1.5*ut));X.scale(1.16,1.16);poly(X,[...zig,[s*300,215],[s*300,-210]]);X.save();X.clip();crt(X,0,0,1,{led:false,draw:g=>{frozen(2.2)(g);g.strokeStyle='#05070a';g.lineWidth=4;for(let i=0;i<9;i++){const a=i*.7+.3;g.beginPath();g.moveTo(0,-30);let x=0,y=-30;for(let k=1;k<5;k++){x=Math.cos(a+.25*(h(i*9+k)-.5))*k*52;y=-30+Math.sin(a+.25*(h(i*9+k)-.5))*k*52;g.lineTo(x,y)}g.stroke()}}});X.restore();X.lineWidth=5;X.strokeStyle='#f2f8ff';X.beginPath();zig.forEach(([x,y],i)=>i?X.lineTo(x,y):X.moveTo(x,y));X.stroke();X.restore()}
 for(const k of KEYS){Z(k.l);X.save();X.translate(540+k.vx*ut,1260+k.vy*ut*1.25+1250*ut*ut);X.rotate(k.w*ut);const z=k.s/50;X.scale(z,z);X.fillStyle='#0a0e14';rr(X,-50,-46,100,92,16);X.fill();X.fillStyle='#e8f1fa';rr(X,-42,-42,84,74,12);X.fill();X.fillStyle='#0a1422';X.font='900 '+(k.c.length>1?28:50)+'px Inter';X.textAlign='center';X.textBaseline='middle';X.fillText(k.c,0,-3);X.restore()}}

const li=s=>new Promise((r,j)=>{const i=new Image();i.onload=()=>r(i);i.onerror=()=>j(new Error(s.slice(0,60)));i.src=s})
const petSvg=ids=>{const d=document.createElement('div');d.innerHTML=PET('z');const s=d.querySelector('svg');s.setAttribute('xmlns','http://www.w3.org/2000/svg');s.removeAttribute('style');s.setAttribute('width','1040');s.setAttribute('height','1040');for(const e of[...s.querySelectorAll('[id^=z]')]){const n=e.id.slice(1);if(n==='g'||/^T\d/.test(n))continue;if(!ids.includes(n))e.remove()}return'data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(new XMLSerializer().serializeToString(s))))}
window.ready=(async()=>{await document.fonts.load('900 100px Inter','ЇaЯ₴');await document.fonts.load('700 40px Inter','ЇaЯ₴');const rc=await li('img/08p6-receipt.png'),RC=mk(rc.width,rc.height),rg=RC.getContext('2d');rg.drawImage(rc,0,0);rg.fillStyle='#fff';rg.fillRect(84,1620,190,50);rg.fillStyle='#000';rg.font='400 44px "Cascadia Mono", "JetBrains Mono", Consolas, monospace';rg.textBaseline='alphabetic';rg.fillText('КАРТКА',90,1660);IM={receipt:RC,products:await li('img/04c-products.png'),pay:await li('img/08p4-pay.png'),pc:await li('img/08e2-pc-done.png'),report:await li('img/07-grafik-v-otchetah.png'),pet:await li(petSvg(['N','NP','M'])),petL:await li(petSvg(['H','M']))}})()
// ---------- сітка треку: ремікс N0ID, 87,75 уд/хв; дроп у файлі на 32,958 с ----------
const BR=2.73504,ST=BR/16,D0=3*BR,T=(n,q=0)=>D0+BR*(n+q/16),Bn=(k,q=0)=>T(k-2,4*q),DROP=32.958,LEN=T(15)
const BL=[[.18,.61],[.98,1.18],[2.175,2.415],[Bn(15,1)+.72,Bn(15,1)+1.13]]
// удари такту: 0 — бочка з басом, 9 — хлопок, 10 — бас, решта — тарілки; 14–15 — бас зникає
const HW=[[0,1],[3,.3],[4,.55],[6,.35],[9,.6],[10,1],[12,.4],[13,.5]]
function beat(){const t=G;if(t<D0)return .25*Math.exp(-((t/BR*2)%1)*3);const p=(t-D0)%BR/ST;let m=0;for(const[q,w]of HW)if(p>=q)m=Math.max(m,w*Math.exp(-(p-q)*ST*9));return Math.min(1,m)}
const punch=t=>{if(t<D0||t>LEN)return 0;const p=(t-D0)%BR/ST;let m=0;for(const[q,w]of HW)if(p>=q)m+=w*Math.exp(-(p-q)*ST*11);return Math.min(1.2,m)}
const warp=(w,q)=>{for(let i=1;i<w.length;i++)if(q<=w[i][0]||i===w.length-1){const[a,x]=w[i-1],[b,y]=w[i];return x+cl((q-a)/(b-a))*(y-x)}}
// ---- монтаж: [початок, кінець, сцена, місцевий час від, до, {w — розгін/сповільнення, c — ключі камери [крок 1/16, положення], d — повільний рух, i/o — вліт і виліт, n — передній план}]
// положення: y — обліт (°), p — нахил (°), r — крен (°), m — наближення, fx, fy — куди дивимось
const PH={n:'tags',u:[90,150,255]},CU=[
 [0,.74,s1c,2.55,3.2,{n:'red',c:[[0,{m:1.75,y:-26,r:-7,fy:640}],[0,{m:1.0,y:12,r:2},.7,1]],o:'R'}],
 [.74,1.54,s1,.2,.92,{n:'red',c:[[0,{y:-30,p:6,m:1.05,r:3}],[0,{y:16,p:-3,m:1.2},.8,1]],i:'R',o:'in'}],
 [1.54,2.6,s1b,1.25,2.2,{n:'red',c:[[0,{y:24,p:-8,m:.95,r:-4}],[0,{y:-8,p:2,m:1.5,r:2},1.05,1]],i:'in',o:'L'}],
 [2.6,3.5,s1c,2.55,3.2,{n:'red',c:[[0,{y:30,m:1.1,r:6}],[0,{y:-12,m:1.4,r:-3},.9,1]],i:'L',o:'D'}],
 [3.5,5.0,s1b,2.0,2.5,{n:'shop',c:[[0,{y:-34,p:10,m:.8}],[0,{y:6,p:0,m:1.75,fy:745,fx:560},1.5,1]],i:'D',o:'thru'}],
 [5.0,6.84,s2a,3.5,4.15,{n:'shop',c:[[0,{y:26,p:-6,m:.72}],[0,{y:-14,p:5,m:1.28,fy:760},1.84,1]],i:'thru',o:'orbR'}],
 [6.84,D0,s2b,4.15,5,{n:'shop',w:[[0,4.15],[3,4.5],[6.2,4.68],[8,5]],c:[[0,{y:-38,p:16,m:1,fy:800}],[0,{y:4,p:-12,m:1.12,fy:680},1.0,1],[6,{y:10,p:-16,m:1.9,fy:640},.34,2]],i:'orbR'}],
 [D0,T(0,10),s3,5,5.95,{n:null,u:[220,235,255],w:[[0,5.0],[2,5.26],[4,5.42],[10,5.94]],c:[[0,{y:-30,p:-10,m:1.25,r:-9,fy:1000}],[0,{y:20,p:4,m:.94,r:4,fy:780},1.4],[6,{y:34,p:-6,m:1.16,fy:820,r:2},.7]],o:'thru1'}],
 [T(0,10),T(1,4),sX1,6.204,7.74,{n:'shop',c:[[0,{y:-34,p:10,m:.9}],[3,{y:-10,p:0,m:1.06},.5],[6,{y:30,p:-8,m:1.4,fx:760,fy:820,r:-4},.5],[8,{y:-22,p:8,m:1.4,fx:330,fy:860,r:4},.5]],d:{y:5},i:'in',o:'L1'}],
 [T(1,4),T(2),sX2,7.4345,9.28,{n:'shop',c:[[0,{y:22,p:-6,m:1.0}],[5,{y:-20,p:5,m:1.45,fy:930},.5],[6,{y:-26,p:8,m:1.6,fy:980},.4],[9,{y:14,p:-4,m:1.12},.45]],d:{y:-6},i:'L',o:'U'}],
 [T(2),T(2,10),sX3,9.28,10.82,{n:'shop',w:[[0,9.28],[2,9.477],[3,9.677],[4,9.937],[10,10.82]],c:[[0,{y:30,p:10,m:.95,r:4}],[2,{y:-18,m:1.05},.3],[3,{y:20,p:-6,m:1.1,r:-3},.3],[4,{y:0,m:1.3,r:0},.3],[6,{y:-24,p:4,m:1.12},.6]],d:{y:4},i:'U',o:'in1'}],
 [T(2,10),T(3),sX4,10.75,12.3,{n:'warm',u:[255,190,110],c:[[0,{y:-30,p:-10,m:.95}],[2,{y:14,p:-4,m:1.1},.6],[3,{y:-6,p:8,m:1.22,fy:800},.45]],d:{y:5},o:'dive',i:'in'}],
 [T(3),T(3,10),sX5,12.36,13.9,{n:'warm',u:[255,190,110],c:[[0,{y:34,p:-12,m:1.1,r:-6}],[4,{y:-28,p:8,m:1.5,fy:470,fx:640,r:4},.5],[6,{y:-34,p:-4,m:1.7,fy:900,fx:400,r:-3},.5],[9,{y:8,m:1.05},.4]],d:{y:-8},i:'dive',o:'in1'}],
 [T(3,10),T(4),sX5,13.95,14.87,{n:'warm',u:[255,190,110],c:[[0,{y:26,p:6,m:1.75,fy:850,r:9}],[2,{y:-14,p:-4,m:1.15,fy:800,r:-3},.6]],d:{y:-6},i:'in',o:'thru'}],
 [T(4),T(4,10),s3,5.95,6.95,{n:null,...{u:[90,150,255]},c:[[0,{y:-36,p:20,m:1.5,fy:820}],[0,{y:26,p:-8,m:.95,fy:760},1.7,3]],i:'thru',o:'L1'}],
 [T(4,10),T(4,11),s5,10.6,10.75,{...PH,c:[[0,{y:34,p:8,m:1.2,r:6}]],d:{y:-60},i:'L'}],[T(4,11),T(4,12),sT1,10.65,10.8,{...PH,c:[[0,{y:-30,p:-10,m:1.35,fy:900}]],d:{y:70}}],[T(4,12),T(4,13),s4,7.3,7.45,{...PH,c:[[0,{y:28,p:14,m:1.15,r:-7}]],d:{y:-70}}],[T(4,13),T(4,14),sT2,13.9,14.1,{...PH,c:[[0,{y:-32,m:1.2,r:6}]],d:{y:70}}],[T(4,14),T(4,15),sT3,17.3,17.45,{...PH,c:[[0,{y:26,p:-12,m:1.2}]],d:{y:-70}}],[T(4,15),T(5),s6,12.3,12.45,{...PH,c:[[0,{y:-26,p:8,m:1.15,r:-5}]],d:{y:70},o:'thru1'}],
 [T(5),T(5,10),s5,8.75,9.86,{...PH,w:[[0,8.75],[4,9.36],[6,9.49],[7,9.61],[8,9.73],[9,9.85],[10,9.855]],c:[[0,{y:-34,p:8,m:1.25,fy:900}],[3,{y:-12,p:0,m:.98},.5],[6,{y:22,p:-8,m:1.12,fy:620},.5],[9,{y:8,m:1.35,fy:900},.4]],d:{y:5},i:'thru',o:'in1'}],
 [T(5,10),T(6),s5,9.86,11.1,{...PH,c:[[0,{y:34,p:-8,m:1.25,r:-5}],[2,{y:-20,p:3,m:1.06},.5],[3,{y:-26,p:5,m:1.2,fy:660},.6]],d:{y:8},i:'in',o:'R'}],
 [T(6),T(6,10),sT1,9.5,10.6,{...PH,w:[[0,9.5],[4,10.12],[10,10.6]],c:[[0,{y:-36,p:6,m:1.05,r:4}],[4,{y:22,p:-4,m:1.12,fy:820},.6],[8,{y:6,p:0,m:1.65,fy:950},.45]],d:{y:5},i:'R',o:'dive1'}],
 [T(6,10),T(7),sT1,10.6,11.5,{...PH,c:[[0,{y:6,p:0,m:1.65,fy:950}],[0,{y:-10,p:4,m:1.45,fy:940},.5],[3,{y:24,p:-4,m:1.35,fx:800,fy:880},.45]],d:{y:-5},o:'U'}],
 [T(7),T(7,10),s4,6.76,7.89,{...PH,w:[[0,6.76],[4,7.12],[10,7.89]],c:[[0,{y:30,p:16,m:1.0}],[3,{y:-24,p:-4,m:1.5,fy:820},.45],[6,{y:-34,p:8,m:1.2},.6],[9,{y:6,m:1.5,fy:780},.4]],d:{y:-5},i:'U',o:'in1'}],
 [T(7,10),T(8),sT2,13,14.719,{...PH,n:null,w:[[0,13],[2,13.6],[3,13.93],[4,14.05],[6,14.719]],c:[[0,{y:-18,p:4,m:1.1,r:3}],[2,{y:10,p:-3,m:1.18,fy:850},.5],[3.4,{y:-30,p:3,m:.95,r:-4},.5]],d:{y:4},i:'in'}],
 [T(8),T(8,10),sT2,14.721,15.3,{...PH,c:[[0,{y:34,p:-8,m:1.35,r:6}],[0,{y:-14,p:3,m:1.05},.5],[4,{y:-30,p:8,m:1.35,fy:640},.5],[9,{y:12,m:1.1},.4]],d:{y:7},o:'in1'}],
 [T(8,10),T(9),sT2,15.3,15.5,{...PH,c:[[0,{y:36,p:-10,m:1.2,r:-5}],[2,{y:-6,p:3,m:1.5,fy:640},.5]],d:{y:-8},i:'in',o:'L'}],
 [T(9),T(9,10),sT3,15.8,17,{...PH,w:[[0,15.8],[4,16.3],[10,16.999]],c:[[0,{y:32,p:-10,m:1.0,r:-5}],[4,{y:-26,p:4,m:1.2,fy:660},.45],[6,{y:-34,p:10,m:1.35,fy:600},.5],[9,{y:0,m:1.5,fy:720},.35]],d:{y:5},i:'L'}],
 [T(9,10),T(10),sT3,17,18.1,{...PH,u:[90,230,160],c:[[0,{y:0,m:1.6,r:-8,fy:720}],[0,{y:20,m:1.0,r:2},.5],[3,{y:-26,p:-6,m:1.15},.6]],d:{y:6},o:'thru'}],
 [T(10),T(10,10),s4,8,9.83,{...PH,w:[[0,8],[2,8.25],[3.2,8.95],[4,9.07],[10,9.83]],c:[[0,{y:-34,p:-8,m:.95}],[4,{y:16,m:1.3,fx:640,fy:860,r:-3},.4],[6,{y:30,p:8,m:1.12},.6]],d:{y:-6},i:'thru',o:'U1'}],
 [T(10,10),T(11),s6,11.08,11.79,{...PH,c:[[0,{y:30,p:14,m:1.3,fy:900}],[0,{y:-14,p:-2,m:1.02},.8],[3,{y:-16,p:4,m:1.12,fx:640,fy:680},.5]],d:{y:-4},i:'U',o:'R'}],
 [T(11),T(11,10),s6,11.8,13,{...PH,c:[[0,{y:-36,p:8,m:1.1,r:4}],[4,{y:24,p:-6,m:1.2,fy:620},.5],[6,{y:30,p:4,m:1.38,fy:850},.5],[9,{y:-6,m:1.05},.4]],d:{y:5},i:'R',o:'D1'}],
 [T(11,10),T(12),sA,32.05,32.72,{n:'alley',u:[150,180,215],c:[[0,{y:34,p:12,m:1.1}],[0,{y:-8,p:0,m:1.4,fx:380,fy:940},.9]],d:{y:-5},i:'D',o:'R'}],
 [T(12),T(12,10),sA,32.93,34.46,{n:'alley',u:[150,180,215],c:[[0,{y:-34,p:8,m:1.0}],[4,{y:20,p:-4,m:1.55,fx:800,fy:880},.5],[9,{y:28,p:4,m:1.75,fx:820,fy:860},.4]],d:{y:-5},i:'R'}],
 [T(12,10),T(13,4),sA,34.48,36,{n:'alley',u:[150,180,215],c:[[0,{y:-24,p:8,m:1.5,fx:360,fy:930}],[4,{y:26,p:-4,m:1.6,fx:820,fy:860},.45],[6,{y:30,p:2,m:1.85,fx:820,fy:850},.5]],d:{y:4},o:'L1'}],
 [T(13,4),T(14),sF,36.36,37.9,{...PH,c:[[0,{y:30,p:6,m:1.0,r:4}],[2,{y:-16,p:-4,m:1.2},.5],[6,{y:-26,p:12,m:.95,fy:640},.6]],d:{y:5},i:'L',o:'thru'}],
 [T(14),99,s8,16.5,16.5+99-T(14),{...PH,c:[[0,{y:-40,p:8,m:.9,r:-8}],[0,{y:0,m:1},.9],[4,{y:14,p:-3,m:1.06},.6],[9,{y:-12,p:2,m:1},.6],[12,{y:8,m:1.05},.5]],i:'thru'}]]
// вліт / виліт: наскрізь (thru), наїзд (in), пірнання (dive), різкий обліт (L, R), підйом (U) і спуск (D); «1» — коротший
const TRD={thru:{o:{m:2.5,r:26},i:{m:-1.15,r:-20}},in:{o:{m:1.1,y:14},i:{m:-.75,y:-20}},dive:{o:{m:2.0,p:34,r:20},i:{m:-1.1,p:-26,r:-30}},L:{o:{y:-62,m:.25},i:{y:58,m:-.25}},R:{o:{y:62,m:.25},i:{y:-58,m:-.25}},U:{o:{p:-46,sy:900,m:.2},i:{p:40,sy:-900,m:-.2}},D:{o:{p:46,sy:-900,m:.2},i:{p:-40,sy:900,m:-.2}},orbR:{o:{y:50,m:-.1},i:{y:-40,m:.2}}}
const P0=p=>({yaw:p.y||0,pitch:p.p||0,roll:p.r||0,lm:Math.log(p.m||1),x:p.fx??540,y:p.fy??700,sx:0,sy:0})
const xo=k=>k>=1?1:(1-2**(-9*k))/(1-2**-9),so=k=>k*k*(3-2*k)
function pose(c,t){const o=c[5],u=t-c[0],q=u/ST,ks=o.c;let p=P0(ks[0][1]);for(let i=1;i<ks.length;i++){const[s,k,d=.45,e=0]=ks[i],v=(u-s*ST)/d;if(v<=0)continue;const f=e===1?lp(so(cl(v)),cl(v),.45):e===2?cl(v)**2.4:e===3?1-(1-cl(v))**1.8:xo(cl(v)),b=P0(k);for(const n in p)p[n]=lp(p[n],b[n],f)}
 if(o.d){p.yaw+=(o.d.y||0)*Math.max(0,u)*1.4}
 const len=c[1]-c[0],ad=(k,d)=>{p.yaw+=(d.y||0)*k;p.pitch+=(d.p||0)*k;p.roll+=(d.r||0)*k;p.lm+=(d.m||0)*k;p.sx+=(d.sx||0)*k;p.sy+=(d.sy||0)*k}
 if(o.o){const s=/1$/.test(o.o),L=Math.min(len*.5,s?ST*1.2:ST*2),k=cl((t-c[1]+L)/L);if(k>0)ad(k**2.6*(s?.6:1),TRD[o.o.replace('1','')].o)}
 if(o.i){const L=Math.min(.5,len*.8),k=1-xo(cl(u/L));if(k>0)ad(k,TRD[o.i].i)}
 const b=punch(t),n=Math.floor((t-D0)/ST);if(c[0]>=D0-.01){p.lm+=.055*b;p.roll+=(h(n+7)-.5)*2.2*b*Math.exp(-((t-D0)%ST)*8);const sh=(t-D0)<1.2?42*Math.exp(-(t-D0)*4):0,bs=c[0]>=T(14)?2:5;p.sx+=nz(t*27,1)*(bs*b+sh);p.sy+=nz(t*27,2)*(bs*b+sh)}else{const a=3+5*cl(t/D0);p.sx+=nz(t*1.3,5)*14;p.sy+=nz(t*1.1,6)*14;p.roll+=nz(t*.9,7)*1.2;if(inBleep()){p.sx+=nz(t*40,1)*9;p.sy+=nz(t*40,2)*9}}
 return p}
const dist=(a,b)=>Math.abs(a.yaw-b.yaw)*22+Math.abs(a.pitch-b.pitch)*22+Math.abs(a.roll-b.roll)*14+Math.abs(a.lm-b.lm)*900+Math.hypot(a.x-b.x,a.y-b.y)+Math.hypot(a.sx-b.sx,a.sy-b.sy)
const C1=CAP+10,C2=CAP+170,BLU='#6db3ff',GRN='#4fe39a',RED='#ff5a4d',AMB='#ffc46b'
const CAPS=[
 [0,.735,[[[{t:'ЗА',at:0},{bar:1.9,glue:1,at:.18,j:1},{t:'ЛА',glue:1,at:.565}],CAP+70,225,0,{rot:-.04}]]],
 [.735,1.5,[['ЦЯ',C1-20,175],[[{t:'Х',at:.895},{bar:1.9,glue:1,at:.98,j:1},{t:'НЯ!',glue:1,at:1.18}],C2+10,195,.895]]],
 [1.5,2.58,[['ЗНОВУ,',C1,180],[[{t:'БЛ',at:2.065},{bar:1.9,glue:1,at:2.175,j:1}],C2+10,185,2.065]]],[2.58,3.6,[['ЗАВИСЛА!',CAP+70,220,null,{c:'#fff',rot:.03}]]],
 [5.6,6.6,[['УСЕ.',CAP+90,200]]],[6.84,7.95,[['ДОСИТЬ.',CAP+90,190]]],[Bn(2,2.5),Bn(3,1),[['РОЗБИРАЄМО',CAP+80,165]]],
 [Bn(3,1),Bn(4),[['ОНОВЛЕННЯ —',C1,155],['НА 3 ГОДИНИ',C2,165,Bn(3,1)+.76,{c:RED}]]],[Bn(4),Bn(4,2.5),[['МАЙСТЕР —',C1,165],['У ЧЕТВЕР',C2,180,Bn(4,1),{c:RED}]]],
 [Bn(4,2.5),Bn(5),[['А ВСЕРЕДИНІ…',CAP+80,155]]],[Bn(5),Bn(5,2.5),[['РАХІВНИЦЯ.',CAP+80,180,null,{c:AMB}]]],[Bn(5,2.5),Bn(6),[['З ДЕВ’ЯНОСТИХ.',CAP+80,160,null,{c:AMB}]]],
 [Bn(6),Bn(6,2.5),[['ТЕПЕР —',C1,170],['ЯК ТРЕБА',C2,185,Bn(6,1),{c:BLU}]]],
 [Bn(7),Bn(7,2.5),[['ПЕРЕТЯГНУВ',C1,160],['ФАЙЛ —',C2,170,Bn(7)+.57,{c:GRN}]]],[Bn(7,2.5),Bn(8),[['ТОВАРИ',C1,170],['НА МІСЦІ!',C2,175,Bn(7,2.5)+.4,{c:BLU}]]],
 [Bn(8),Bn(8)+1,[['ПІДКЛЮЧИВ',C1,160],['ТЕРМІНАЛ',C2,170,Bn(8)+.5,{c:BLU}]]],[Bn(8)+1,Bn(9),[['ТЕРМІНАЛ',C1,170,-9,{c:BLU}],['ДО КАСИ',C2,180,Bn(8)+1]]],
 [Bn(9),Bn(9,2.5),[['ПІКНУВ',C1,180],['ТОВАР',C2,185,Bn(9)+.37,{c:RED}]]],
 [Bn(9,2.5),Bn(10),[['СУМА',C1,185],['З ТЕЛЕФОНА —',C2,165,Bn(9,2.5)+ST*2]]],[Bn(10),Bn(11),[['ОДРАЗУ',C1,175],['НА ТЕРМІНАЛІ!',C2,165,Bn(10,1),{c:BLU}]]],
 [Bn(11),Bn(11,2.5),[['КАРТКУ',C1,175],['ПРИКЛАВ —',C2,170,Bn(11)+.4]]],[Bn(11,2.5),Bn(12),[['ОПЛАЧЕНО!',CAP+90,200,null,{c:GRN,rot:-.03}]]],
 [Bn(12),Bn(12,2.5),[['ЧЕК —',C1,175],['У ПОДАТКОВІЙ',C2,160,Bn(12)+.55,{c:BLU}]]],[Bn(12,2.5),Bn(13),[['ВИТОРГ —',CAP+80,180]]],[Bn(13),Bn(13,2.5),[['У ТЕЛЕФОНІ',CAP+90,165,null,{c:BLU}]]],
 [Bn(14)+.1,Bn(14,2.5),[['ДОБРОГО ДНЯ.',CAP+60,145]]],[Bn(14,2.5),Bn(15,1),[['ЩО ТУТ У ВАС',C1,140],['ЗАВИСЛО?',C2,170,Bn(14,2.5)+.74]]],
 [Bn(15,1),Bn(16),[['ПІЗНО,',C1+20,190,null,{c:BLU}],[[{t:'БЛ',at:Bn(15,1)+.62},{bar:2.1,glue:1,at:Bn(15,1)+.72,j:1},{t:'!',glue:1,at:Bn(15,1)+1.12}],C2+35,195,Bn(15,1)+.62]]]]
function caps(t){for(const[a,z,L]of CAPS){if(t<a||t>=z)continue;for(const[s,y,size,at,o]of L){let t0=at??a;if(!Array.isArray(s)&&a>=D0)t0=D0+Math.round((t0-D0)/ST)*ST;if(t<t0)continue;const seg=Array.isArray(s)?s.map(p=>({...p,vis:t>=p.at,j:p.j&&inBleep()?nz(t*40)*6:0})):s,last=Array.isArray(s)?Math.max(...s.filter(p=>t>=p.at).map(p=>p.at)):t0;TXT(seg,y,size,{...o,k:pop(t,last)*(1+.035*(t>D0?punch(t):0))})}}}
const SHUT=.8/30
window.setTime=t0=>{const t=Math.min(LEN+1,t0+.012);G=t;HUD=[];LC.forEach((c,i)=>{c.reset();c.setTransform(LR[i],0,0,LR[i],OX*LR[i],OY*LR[i])});LI=0;X=LC[0]
 const c=CU.find(c=>t<c[1]),[a,z,fn,l0,l1,o]=c;fn(o.w?warp(o.w,(t-a)/ST):l0+(t-a)*(l1-l0)/(z-a))
 const p0=pose(c,t),p1=pose(c,Math.max(a,t-SHUT)),N=Math.max(1,Math.min(26,Math.ceil(dist(p0,p1)/16))),ps=[];for(let i=0;i<N;i++)ps.push(N<2?p0:pose(c,Math.max(a,t-SHUT*i/(N-1))))
 const red=t<3.5,hit=a>=D0-.01?punch(t):0,u0=t-D0,mv=cl(dist(p0,p1)/400)
 shoot(ps,t,{near:o.n,nearA:t<D0?1:Math.max(1-pr(t,a+.2,a+.36),z<90&&o.o?pr(t,z-.3,z-.12):0),dust:(o.u||(red?[255,130,110]:[190,210,235])).map(v=>v/255*(t<D0?.35:.5)),ca:.004*hit+.03*mv+(u0>=0&&u0<.5?.05*Math.exp(-u0*9):0),inv:u0>=0&&u0<.05?1:0,ex:(t<D0?.96:1)+.22*hit*(a>=T(4)?1:.8)})
 X=MX;X.setTransform(1,0,0,1,0,0);X.globalAlpha=1;X.globalCompositeOperation='source-over';X.filter='none';X.shadowBlur=0;X.drawImage(gc,0,0)
 const q=X.createRadialGradient(540,900,520,540,960,1240);q.addColorStop(0,'rgba(0,0,0,0)');q.addColorStop(1,'rgba(0,0,0,.82)');X.fillStyle=q;X.fillRect(0,0,W,H)
 for(const f of HUD){X.save();f();X.restore()}caps(t)
 X.save();X.globalCompositeOperation='overlay';X.imageSmoothingEnabled=false;X.drawImage(GR[(Math.floor(t*15)+90)%6],0,0,W,H);X.restore()
 if(t>LEN-.12){X.fillStyle=`rgba(0,0,0,${pr(t,LEN-.12,LEN-.03)})`;X.fillRect(0,0,W,H)}}
window.LEN=LEN
// ---------- звук ----------
const vo=(file,off,dur,start,gain,o)=>({file,off,dur,start,gain,...o})
window.VOICES=[vo('u2.mp3',.22,1.46,0.001,2.9,{mutes:[[.18,.61],[.98,1.18]]}),vo('u2.mp3',1.98,1.68,1.465,4.2,{mutes:[[.71,.95]]}),vo('u2.mp3',4.32,.48,5.6,3.6),vo('u2.mp3',5.26,.62,6.845,4.4),
 ...[[.08,.84,Bn(2,2.5),4.7],[1.46,.76,Bn(3,1),3.5],[2.4,.88,Bn(3,1)+.75,5],[3.74,.62,Bn(4),5.3],[4.56,.6,Bn(4,1)-.03,10.5],[5.62,.94,Bn(4,2.5)-.03,6.4],[6.98,.76,Bn(5),4.6],[8.06,.82,Bn(5,2.5),4.8],[9.32,.5,Bn(6),5.6],[9.98,.78,Bn(6,1),7.2],[11.18,1.06,Bn(7),3.7],[12.54,.96,Bn(7,2.5)-.02,3.7],[13.9,1.56,Bn(8)-.02,3.8],[15.8,.72,Bn(9),4.5],[16.84,1.06,Bn(9,2)+.04,3.5],[18.1,1.24,Bn(10),3.7],[19.7,.92,Bn(11),3.8],[20.86,.64,Bn(11,2.5),10],[21.84,.4,Bn(12),4],[22.42,.76,Bn(12)+.53,4.2],[23.5,.6,Bn(12,2.5),4],[24.34,.7,Bn(13),5]].map(([o,d,t,g])=>vo('q1.mp3',o,d,t,g)),
 vo('mai.mp3',.05,1.4,Bn(14)+.1,3.6),vo('mai.mp3',1.92,1.55,Bn(14,2.5)+.02,5),vo('q1.mp3',25.74,1.12,Bn(15,1),6,{mutes:[[.72,1.13]]}),vo('smash.mp3',0,2.2,D0-.02,.95,{raw:1})]
window.SFX=[...BL.map(([a,b])=>['bleep',a,b-a]),['err',1.62,.6],['err',2.62,.6],['err',3.95,.35],['err',4.55,.35],['slam',D0,.5],['whoosh',D0-.28,.7],['err',Bn(3,1)+.97,.5],['page',T(2,2),1.2],['page',T(2,3),1.2],['page',T(2,4),1.4],['creak',Bn(4,2.5)+.1,1,1],['pop',Bn(5)+.75,.7],
 ['ding',Bn(7,2.5)+.2,.7],['click',Bn(8,2.5),1.4],['ding',Bn(8,2.5)+.2,.9],['ding',Bn(9,1),1],['click',T(7,13),1.3],['coin',Bn(10),1,1.2],['coin',Bn(11,1),1.2,1],['kaching',Bn(11,2.5),1.3],['ding',Bn(12,1),.9],['buzz',Bn(13,2.5)+.05,.8],['steps',Bn(14)-.3,3,.2,1],['clink',Bn(14)+.3,1],['heart',Bn(15,2.5),.8]]
for(let i=0;i<4;i++)SFX.push(['pop',T(0,13)+i*.09,.7]);for(let i=0;i<6;i++)SFX.push(['tick',T(4,10+i),1]);for(const q of[6,7,8,9])SFX.push(['soft',T(5,q),.5]);for(let i=0;i<10;i++)SFX.push(['tick',T(3,i),.8])
// політ камери чути: свист на кожному переході
for(const c of CU)if(c[5].o&&c[1]<90&&c[1]!==D0)SFX.push(['whoosh',c[1]-.17,/1$/.test(c[5].o)?.35:c[1]<D0?.4:.55])
window.CUTS=CU.map(c=>c[0]);window.SONGCFG={at:0,off:DROP-D0,drop:D0,pre:1.32,level:.95,duck:.8,shelf:-6}
