// збірка: сцени з scene-v9.js, розкладені на шари глибини + 3D-камера (gl10.js) + монтаж під ремікс (tl10.js)
const fs=require('fs'),S=f=>fs.readFileSync(f,'utf8'),W=(f,s)=>fs.writeFileSync(f,s);
let s=S('scene-v9.js');s=s.slice(0,s.indexOf('const O=(n,q=0)=>-.565'));
const R=(x,y,m)=>{const n=s.split(x).length-1;if(n!==(m||1))throw Error(n+'× '+x.slice(0,90));s=s.split(x).join(y)}
const P=(fn,prs)=>{const i=s.indexOf('function '+fn+'(');if(i<0)throw Error('нема '+fn);let j=s.slice(i+5).search(/\n(function |const |\/\/ ---)/);j=j<0?s.length:i+5+j;let b=s.slice(i,j);for(const[x,y]of prs){const n=b.split(x).length-1;if(n!==1)throw Error(fn+' '+n+'× '+x.slice(0,90));b=b.replace(x,()=>y)}s=s.slice(0,i)+b+s.slice(j)}
// полотна
R("X=cv.getContext('2d')","MX=cv.getContext('2d');let X=MX");
R('const L1=mk(W,H),L2=mk(W,H)','const L1=mk(W+1080,H+720),L2=mk(W+1080,H+720)');
P('rim',[['l1.clearRect(0,0,W,H)','l1.clearRect(0,0,L1.width,L1.height)'],['l2.clearRect(0,0,W,H)','l2.clearRect(0,0,L1.width,L1.height)'],['l2.fillRect(0,0,W,H)','l2.fillRect(0,0,L1.width,L1.height)']]);
R('X.fillRect(-200,-200,W+400,H+400)}','X.fillRect(-900,-900,W+1800,H+1800)}');
s=s.replace(/c\.fillRect\(-(200|300),(\d+),(1500|1800),(900|1000)\)/g,'c.fillRect(-1200,$2,3480,1600)');
R('const beat=()=>','const beat0=()=>');R('const BL=[[','const BL0=[[');R('const inBleep=()=>BL.some','const inBleep=()=>BL.some');
// пояснення про термінал — поверх камери
R('function note(t,a){X.save()','function note(t,a){HUD.push(()=>note_(t,a))}\nfunction note_(t,a){X.save()');
R('X.scale((o.k??1)*fit,(o.k??1)*fit)','{const z=Math.min((o.k??1)*fit,1030/tw);X.scale(z,z)}');
R("X.font='600 37px Inter';","X.fillStyle='rgba(4,8,16,.62)';rr(X,150,146,780,124,28);X.fill();X.font='600 37px Inter';");
// ---- шари ----
P('shopBack',[['X.save();X.globalAlpha=.5;','Z(1);X.save();X.globalAlpha=.5;'],['X.restore();fog(','X.restore();Z(2);fog(']]);
P('s1',[['const p={x:670','Z(3);const p={x:670'],['rim(c=>{c.fillStyle=BK;','Z(4);rim(c=>{c.fillStyle=BK;'],['fog(t,1290','Z(5);fog(t,1290']]);
P('s1b',[['fog(t,600','Z(1);fog(t,600'],['rim(c=>','Z(3);rim(c=>'],['for(const i of[0,1,2])fog','Z(4);for(const i of[0,1,2])fog'],['fog(t,1560','Z(5);fog(t,1560']]);
P('s1c',[['const ft=','Z(1);const ft='],['const p={','Z(3);const p={'],['fog(t,1500','Z(5);fog(t,1500']]);
P('s2a',[['X.save();X.shadowColor','Z(1);X.save();X.shadowColor'],['fog(t,900','Z(2);fog(t,900'],['const p={','Z(3);const p={'],['fog(t,1430','Z(4);fog(t,1430'],['fog(t,1700','Z(5);fog(t,1700']]);
P('s2b',[['X.save();X.shadowColor','Z(1);X.save();X.shadowColor'],['fog(t,820','Z(2);fog(t,820'],['const p={','Z(3);const p={'],['fog(t,1430','Z(4);fog(t,1430'],['fog(t,1700','Z(5);fog(t,1700']]);
P('s3',[['const p={x:540,y:1000','Z(2);const p={x:540,y:1000'],["X.save();X.strokeStyle='#fff';X.globalAlpha=cl(1-u*1.5)","Z(3);X.save();X.strokeStyle='#fff';X.globalAlpha=cl(1-u*1.5)"],['for(const s of[-1,1])fog','Z(4);for(const s of[-1,1])fog'],
 ['for(const s of SH){X.save()','for(const[si,s]of SH.entries()){Z(2+si%4);X.save()'],['for(let i=0;i<40;i++){const a','boom(t,u,ut);Z(4);for(let i=0;i<40;i++){const a'],["if(t<5.07){X.save();X.globalCompositeOperation='difference';X.fillStyle='#fff';X.fillRect(0,0,W,H);X.restore()}",''],
 ["X.save();X.shadowColor='#3a8dff';X.shadowBlur=160","Z(1);X.save();X.shadowColor='#3a8dff';X.shadowBlur=160"],['fog(t,900,1.3,.5-.3*v','Z(2);fog(t,900,1.3,.5-.3*v'],['const p={x:540,y:1120','Z(3);const p={x:540,y:1120'],['fog(t,1620','Z(5);fog(t,1620']]);
P('s4',[['fog(t,700','Z(1);fog(t,700'],['rim(c=>{c.fillStyle=BK;bars','Z(2);rim(c=>{c.fillStyle=BK;bars'],['const p={','Z(3);const p={'],['if(la){X.save()','Z(4);if(la){X.save()'],['fog(t,1620','Z(5);fog(t,1620'],
 ['fog(t,800','Z(1);fog(t,800'],['phone(540','Z(3);phone(540'],['const z=pr(','Z(4);const z=pr('],['fog(t,1600','Z(5);fog(t,1600']]);
P('s5',[["X.save();X.shadowColor='#3a8dff';X.shadowBlur=150","Z(1);X.save();X.shadowColor='#3a8dff';X.shadowBlur=150"],['rim(c=>','Z(3);rim(c=>'],['if(fk<1)','Z(4);if(fk<1)'],['fog(t,1500','Z(5);fog(t,1500'],['fog(t,800','Z(1);fog(t,800'],['phone(540','Z(3);phone(540'],['fog(t,1600','Z(5);fog(t,1600']]);
P('s6',[['fog(t,900','Z(1);fog(t,900'],['REV.forEach','Z(2);REV.forEach'],['const p={','Z(3);const p={'],['fog(t,800','Z(1);fog(t,800'],['phone(540','Z(3);phone(540'],['fog(t,1600','Z(5);fog(t,1600']]);
P('sT1',[['fog(t,640','Z(1);fog(t,640'],['rim(c=>{c.fillStyle=BK;c.fillRect','Z(3);rim(c=>{c.fillStyle=BK;c.fillRect'],['const cab=','Z(4);const cab='],['fog(t,1380','Z(5);fog(t,1380']]);
P('sT2',[['rays(t,540','Z(1);rays(t,540'],['phone(540','Z(3);phone(540'],["if(t>13.6&&t<14.3){","Z(4);if(t>13.6&&t<14.3){"],['rim(c=>pos','Z(3);rim(c=>pos'],['if(fl>0&&fl<1)','Z(4);if(fl>0&&fl<1)'],['for(const q of[0,1])fog(t,1560','Z(5);for(const q of[0,1])fog(t,1560']]);
P('sT3',[['fog(t,760','Z(1);fog(t,760'],['const hop=','Z(3);const hop='],['const inn=','Z(4);const inn='],['fog(t,1560','Z(5);fog(t,1560']]);
P('s8',[['fog(t,760','Z(1);fog(t,760'],['X.save();X.translate(540,720)','Z(3);X.save();X.translate(540,720)'],['fog(t,1180','Z(2);fog(t,1180'],["TXT('ebox.org.ua'","HUD.push(()=>{TXT('ebox.org.ua'"],["'повністю не вийшла',540,1408);X.restore()}}","'повністю не вийшла',540,1408);X.restore()}})}"]]);
P('sX1',[['fog(t,740','Z(1);fog(t,740'],["X.save();X.strokeStyle='rgba(190","Z(2);X.save();X.strokeStyle='rgba(190"],['rim(c=>{c.fillStyle=c.strokeStyle=BK;for(let i=0;i<5;i++){','const ZP=[3,2,4,4,2];for(let i=0;i<5;i++){Z(ZP[i]);rim(c=>{c.fillStyle=c.strokeStyle=BK;'],["c.fillRect(124,-92,10,26)}c.restore()}},0,-4,'#e8f3ff',2)","c.fillRect(124,-92,10,26)}c.restore()},0,-4,'#e8f3ff',2)}Z(4)"],['const L=[[','Z(5);const L=[['],['fog(t,1340','fog(t,1340']]);
P('sX2',[['fog(t,700','Z(1);fog(t,700'],["X.save();X.shadowColor='#c8dcf0'","Z(2);X.save();X.shadowColor='#c8dcf0'"],['const p={','Z(3);const p={'],['fog(t,1400','Z(5);fog(t,1400']]);
P('sX3',[['fog(t,760','Z(1);fog(t,760'],['X.save();X.translate(540,760)','Z(3);X.save();X.translate(540,760)'],['for(let n=0;n<3;n++){','for(let n=0;n<3;n++){Z(4+n%2);'],['fog(t,1380','Z(5);fog(t,1380']]);
P('sX4',[['fog(t,700','Z(1);fog(t,700'],['const p={','Z(3);const p={'],['rim(c=>{c.fillStyle=BK;rr(c,230','Z(4);rim(c=>{c.fillStyle=BK;rr(c,230'],['fog(t,1480','Z(5);fog(t,1480']]);
P('sX5',[['for(let i=0;i<3;i++)fog','Z(1);for(let i=0;i<3;i++)fog'],['rim(c=>','Z(2);rim(c=>'],['X.save();X.translate(540,760)','Z(3);X.save();X.translate(540,760)'],['const lk=','Z(4);const lk='],['fog(t,1440','Z(5);fog(t,1440']]);
P('sA',[["X.fillStyle='#070b10';X.fillRect(-200,-100,300,2200);X.fillRect(1080,-100,400,2200)","Z(2);X.fillStyle='#070b10';X.fillRect(-1200,-900,1300,3600);X.fillRect(1080,-900,1300,3600);Z(0)"],['fog(t,700','Z(1);fog(t,700'],['const on=','Z(3);const on='],['const st=Math','Z(4);const st=Math'],['fog(t,1480','Z(5);fog(t,1480']]);
P('sF',[['fog(t,600','Z(1);fog(t,600'],['if(e>0)','Z(2);if(e>0)'],['const p={','Z(3);const p={'],['fog(t,1560','Z(5);fog(t,1560']]);
const tail=S('scene-v9.js');const li=tail.slice(tail.indexOf('const li=s=>new Promise'),tail.indexOf('window.TOTAL=TOTAL'));
W('scene.js',s+S('gl10.js')+'\n'+li+S('sc11.js')+'\n'+S('sc12.js')+'\n'+S('tl12.js'));console.log('scene.js готово');
