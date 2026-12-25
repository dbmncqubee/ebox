// збирає scene3.js («Що в багажнику?»): рушій і герої зі scene2.js + нові сцени scenes3.js; трек Fam0Uz Nightcrawler, 124 уд/хв
import{readFileSync,writeFileSync}from'node:fs'
let s=readFileSync('scene2.js','utf8');const R=(a,b)=>{const n=s.split(a).length-1;if(n!==1)throw Error(n+'× '+a.slice(0,90));s=s.replace(a,()=>b)},cut=(a,z,b='')=>{const i=s.indexOf(a),j=s.indexOf(z,i+1);if(i<0||j<0)throw Error('нема '+a.slice(0,60)+' … '+z.slice(0,40));s=s.slice(0,i)+b+s.slice(j)}
cut('const TEMPO=','// «Допит» — сцени','const BPM=124,RB=60/BPM,TEMPO={B2:.75,file:"fam.mp3"},M=x=>x,MI=x=>x\n')
R('BT=.5,D0=5,b=n=>D0+(n-8)*BT,LEN=b(92)','BT=RB,D0=16*RB,b=n=>n*RB,LEN=b(82)')
R("spr('nahor',",`spr('wZb',-130,-60,260,124,'<g filter="url(#ds)"><rect x="-120" y="-50" width="240" height="100" rx="3" fill="#f6edc8" stroke="#7a5a10" stroke-width="2"/></g><rect x="-120" y="-50" width="240" height="22" fill="#e7b62c"/>'+TX(-112,-34,'1С',12,'#3a2600','start')+TX(0,0,'Зберегти зміни?',19)+btn(-78,28,'Так')+btn(0,28,'Ні')+btn(78,28,'Скасувати'),6)
spr('wVid',-110,-46,220,96,'<g filter="url(#ds)"><rect x="-100" y="-38" width="200" height="76" rx="3" fill="#f6edc8" stroke="#7a5a10" stroke-width="2"/></g><rect x="-100" y="-38" width="200" height="20" fill="#e7b62c"/>'+TX(0,4,'Відновити сеанс?',18)+btn(-44,22,'Так')+btn(44,22,'Так'),6)
spr('nahor',`)
{const i=s.indexOf("spr('glowy'"),j=s.indexOf(',2)',i);s=s.slice(0,i)+`spr('glowy',-260,-260,520,520,'<defs><radialGradient id="gy"><stop offset="0" stop-color="#ffc93a" stop-opacity=".5"/><stop offset=".5" stop-color="#ffc93a" stop-opacity=".2"/><stop offset="1" stop-color="#ffc93a" stop-opacity="0"/></radialGradient></defs><circle r="255" fill="url(#gy)"/>'`+s.slice(j)}
// голос
cut('const VO={','const BL=window.BL',`const VO={
 sho:V('cop',.0,1.3,.08,1.35),nic:V('bk',.08,.92,b(3),5),vy:V('one',.16,1.2,b(6.5),4.2,{muf:1}),hto:V('cop',2.1,2.9,b(9)+.02,4),rad:V('bk',1.56,2.24,b(10.5)+.02,7.5),vy2:V('one',2.06,3.52,b(12),4,{muf:1}),vid:V('cop',3.54,4.22,b(14.5)+.02,1.9),
 zav:V('one',4.46,6.72,b(16)+.22,3),tvoyu:V('cop',4.86,6.34,b(21)+.02,11,{mutes:[[.95,1.47]]}),taka:V('cop',6.98,8.86,b(24)+.02,1.7),lop:V('cop',9.38,10.3,b(28)+.04,5.4),dvi:V('bk',4.05,4.64,b(30.5)+.03,22),
 cher:V('bk',5.48,6.44,b(32)+.02,3.6),klu:V('cop',10.76,11.72,b(36)+.02,1.5),sim:V('bk',6.88,8.66,b(40)+.02,4.2,{mutes:[[1.28,1.72]]}),onv:V('cop',12.0,13.84,b(44)+.02,1.4,{mutes:[[1.32,1.75]]}),
 zbe:V('one',7.5,8.56,b(48)+.06,1.9),ni1:V('bk',8.9,9.46,b(50.5),2.6),ni2:V('cop',14.0,14.62,b(50.5),1.2),chim:V('cop',15.04,16.78,b(52)+.16,2.6),odne:V('bk',9.84,10.76,b(56)+.03,6.5),tov:V('bk',11.15,11.66,b(58)+.03,5.8),opl:V('bk',12.0,12.72,b(60)+.03,5.4),chek:V('bk',12.9,13.5,b(62)+.0,4.4),
 beru:V('cop',17.08,17.84,b(64)+.04,1.6),sch:V('cop',18.14,19.42,b(66)+.03,1.9),vidn:V('one',9.4,11.28,b(75.5),4,{muf:1}),tanu:V('bk',13.76,14.98,b(79.4),34,{mutes:[[.66,1.08]]})}
window.VOICES=Object.values(VO)
`)
R("for(const f of['det','bok','det2','bok2'])","for(const f of['cop','bk','one'])")
// сцени
const B=readFileSync('board.js','utf8').split('\n').filter(l=>/^const (F|glow|poly|line|cop|sweat|carBack|spade)=/.test(l)).join('\n')
cut('// [початок, сцена','window.CUTS=',B+readFileSync('scenes3.js','utf8')+`
// усе на ударах
const CU=[[0,a1],[b(3),a2,'hard',.08,[-60,0,0,-260]],[b(5),a3,'hard',.1,[70,0,0,0]],[b(9),a4,'hard',.08,[0,0,30,-300]],[b(10.5),a5,'whip',.14,[60,0,0,0]],[b(12),a6,'hard',.1,[0,-40,0,-200]],[b(14.5),a7,'hard',.08,[0,0,-26,-420]],
[b(16),d1,'shat',.5],[b(18.5),d2,'hard',.1,[0,70,0,0]],[b(21),d3,'zoom',.14,[0,0,0,-500]],[b(24),d4,'hard',.1,[-70,0,0,0]],[b(26),d4b,'tear',.2,[0,0,0,-200]],[b(28),d5,'close',.14,[60,0,0,0]],[b(30.5),d6,'hard',.1,[0,0,-30,-300]],
[b(32),(u,t)=>dg(u,t,0),'slash',.3],[b(34),u=>m1(u,b(8)+u),'zoom',.14,[0,0,0,-400]],[b(36),(u,t)=>dg(u,t,1),'hard',.1,[-70,0,0,0]],[b(38),u=>m2(u,b(16)+u),'tear',.18,[0,0,16,0]],[b(40),(u,t)=>dg(u,t,2),'hard',.1,[70,0,0,0]],[b(42),u=>m3(u,b(22)+u),'hard',.12,[0,0,50,-400]],[b(44),(u,t)=>dg(u,t,3),'hard',.1,[0,0,-30,-380]],[b(46),u=>m4(u,b(36)+u),'close',.14,[0,0,0,-200]],
[b(48),h1,'cut'],[b(50),h2,'cut'],[b(52),i1,'hard',.16],[b(56),j1,'iris',.18,[0,0,0,-200]],[b(58),j2,'whip',.14,[-60,0,0,0]],[b(60),j3,'whipv',.14,[60,0,0,0]],[b(62),j4,'slash',.28],[b(64),k1,'hard',.12,[0,0,20,-400]],[b(66),k2,'hard',.12,[0,-40,0,-200]],[b(70),e1,'iris',.24,[0,0,0,-300]]]
`)
// підписи
cut('const C=[','function words',`const C=[[m(3),[[w('sho',.17,'ЩО'),w('sho',.42,'В')],[w('sho',.5,'БАГАЖНИКУ?!')]]],[m(5),[[w('nic',.32,'НІЧОГО.',BLU)]]],[m(6.5)-.02,[[[m(5),'ТУК.'],[m(5.5),'ТУК.'],[m(6),'ТУК.']]]],[m(9),[[w('vy',.26,'«ВИ',Y),w('vy',.5,'ВПЕВНЕНІ?»',Y)]]],[m(10.5),[[w('hto',2.18,'А'),w('hto',2.34,'ЦЕ'),w('hto',2.56,'ХТО?')]]],[m(12),[[w('rad',1.7,'РАДІО.',BLU)]]],[m(14.5),[[w('vy2',2.18,'«ВИ',Y),w('vy2',2.48,'ТОЧНО',Y)],[w('vy2',2.88,'ВПЕВНЕНІ?»',Y)]]],[m(16),[[w('vid',3.6,'ВІДКРИВАЙ.')]]],
[m(21),[[w('zav',4.56,'«ЗАВЕРШІТЬ',Y),w('zav',5.12,'РОБОТУ',Y)],[w('zav',5.52,'ВСІХ',Y),w('zav',5.92,'КОРИСТУВАЧІВ!»',Y)]]],[m(24),[[w('tvoyu',5.0,'ТВОЮ'),w('tvoyu',5.72,'М#…')]]],[m(28),[[w('taka',7.04,'ТАКА'),w('taka',7.44,'САМА')],[w('taka',7.76,'В'),w('taka',7.84,'НАС'),w('taka',8.12,'У'),w('taka',8.2,'ВІДДІЛКУ!')]]],[m(30.5),[[w('lop',9.5,'ЛОПАТА'),w('lop',10.0,'Є?')]]],[m(32),[[w('dvi',4.16,'ДВІ.',BLU)]]],
[m(36),[[w('cher',5.6,'ЗА',BLU),w('cher',5.76,'ЧЕРГУ!',BLU)]]],[m(40),[[w('klu',10.92,'ЗА'),w('klu',11.1,'КЛЮЧ!')]]],[m(44),[[w('sim',7.04,'ЗА',BLU),w('sim',7.28,'СІМ',BLU),w('sim',7.6,'ВІКОН,',BLU)],[w('sim',8.1,'БЛ#!',BLU)]]],[m(48),[[w('onv',12.26,'ЗА'),w('onv',12.4,'ОНОВЛЕННЯ,')],[w('onv',13.28,'С#!')]]],
[m(50.5)-.02,[[w('zbe',7.6,'«ЗБЕРЕГТИ',Y),w('zbe',8.06,'ЗМІНИ?»',Y)]]],[m(52),[[w('ni1',8.96,'НІ!',RD)]]],[m(56),[[w('chim',15.12,'І'),w('chim',15.34,'ЧИМ'),w('chim',15.6,'ТЕПЕР')],[w('chim',15.92,'ТОРГУВАТИ?')]]],[m(58),[[w('odne',9.92,'ОДНЕ',BLU),w('odne',10.28,'ВІКНО.',BLU)]]],[m(60),[[w('tov',11.2,'ТОВАР.',BLU)]]],[m(62),[[w('opl',12.06,'ОПЛАТА.',BLU)]]],[m(64),[[w('chek',12.98,'ЧЕК!',BLU)]]],[m(66),[[w('beru',17.2,'БЕРУ.')]]],[m(68.75),[[w('sch',18.28,'ЩАСЛИВОЇ'),w('sch',18.9,'ДОРОГИ.')]]],
[m(74),[]],[m(75.5)-.02,[[[m(74),'ТУК.'],[m(74.5),'ТУК.'],[m(75),'ТУК.']]]],[VO.tanu.start-.04,[[w('vidn',9.6,'«ВІДНОВИТИ',Y),w('vidn',10.48,'СЕАНС?»',Y)]]],[LEN-.26,[[w('tanu',13.84,'ТА',BLU),w('tanu',14.0,'НУ',BLU),w('tanu',14.22,'НА',BLU),w('tanu',14.46,'Х#…',BLU)]]]]
`)
cut("if(t0>b(88)","window.setTime=","if(t>b(71)&&t<b(74)){on(seg(t,b(71),b(71)+.15),()=>{X.lineJoin='round';X.textAlign='center';X.textBaseline='alphabetic';X.font=\"900 21px 'Segoe UI Black','Segoe UI'\";X.strokeStyle='#000';X.lineWidth=8;for(const[s,y]of[['Безкоштовно, поки програма',478],['повністю не вийшла',508]]){X.strokeText(s,180,y);X.fillStyle='#fff';X.fillText(s,180,y)}})}\n if(t>=LEN-.26){X.fillStyle='#000';X.fillRect(0,0,W,H)}}\n")
// звуки
cut('const FX=','window.SFX=',`const FX=[['rain',0,b(16),1.5],['click',.06,2.2],['slam',.07,.9],['boom',.07,.7],['heart',b(3)+.5,1],['whoosh',b(3)-.1,.6],['whoosh',b(5)-.14,.9],...[5,5.5,6,74,74.5,75].map(i=>['knock',b(i),1.5]),...[0,1,2,3].map(i=>['pop',b(6.5)+.05+i*.17,.9+i*.1,.8]),['creak',b(8),.5],['whoosh',b(9)-.08,.6],['swish',b(9)+.36,.7],['whoosh',b(10.5)-.1,.7],['ding',b(10.5)+.06,.4],...[12,12.5,13,13.5,14].map(i=>['knock',b(i),1.1]),['rustle',b(13.5),.9],['heart',b(14.5),1.2],['heart',b(15.3),1.3],['riser',b(13),b(16)-.02,.8],
['slam',b(16),1],['boom',b(16),1.2],['thunder',b(16),.7],['clink',b(16)+.04,1.4],['err',b(16)+.2,.5],['growl',b(17.5),.7],['whoosh',b(18.5)-.1,.9],['slam',b(21),.7],['thunder',b(21),.8],['whoosh',b(24)-.1,.8],['flash',b(26),.5],['err',b(26)+.04,.5],['tick',b(27),1,1],['tick',b(27.5),.9,1],['whoosh',b(28)-.1,.6],['swish',b(28)+.2,.7],['clink',b(30.5)+.22,1.6],['slam',b(30.5),.5],
...[32,33,36,37,40,41,44,45].flatMap(i=>[['crunch',b(i),1.1],['slam',b(i),.45],['swish',b(i)-.12,.9]]),['err',b(34),.6],['whoosh',b(34)-.1,.7],['err',b(38),.6],['scratch',b(38)-.02,.8],...[0,1,2,3].map(i=>['pop',b(42)+i*.25,.8+i*.12,.9]),['err',b(46),.5],['boom',b(47),.8],['whoosh',b(47),.8],
['poweroff',b(48)-.01,1],['crickets',b(48)+.05,b(50.4),2.2],['ding',b(48)+.12,.9],['slam',b(50.5),.8],['swish',b(51.2),1.4],['riser',b(51),b(52)-.02,.6],['slam',b(52),1.1],['boom',b(52),1.2],['crunch',b(52),1.3],
['whoosh',b(56)-.14,1],['sparkle',b(56)+.1,1],...[0,.5,1].flatMap(i=>[['click',b(58+i)+.18,1.6],['coin',b(58+i)+.18,1+i*.2,.8]]),['whoosh',b(58)-.1,.7],['whoosh',b(60)-.1,.7],['success',b(61),1.3],['tap',b(61)-.01,2],['page',b(62),1.6],['kaching',b(62)+.14,1],['whoosh',b(64)-.1,.7],['slam',b(64),.4],['whoosh',b(66)-.1,.8],['swish',b(66)+.3,.6],['crunch',b(68.75),1],['ding',b(68.75)+.1,.9],['swish',b(70)-.06,1.2],['coin',b(71.3),1,.7],['creak',b(75.5),.7,1],['heart',b(77.5),1.1],['heart',b(79),1.2],['poweroff',LEN-.27,.5]]
`)
cut('window.SONGCFG=','window.LEN=','window.SONGCFG=[{at:0,off:.004,level:1.25,duck:.6,shelf:-5,stop:b(15.5)},{at:b(16),off:b(16)+.004,level:1.1,duck:.62,shelf:-5,stop:b(48)},{at:b(52),off:b(52)+.004,level:1.05,duck:.6,shelf:-5,stop:LEN-.27}];')
writeFileSync('scene3.js',s)
// міксер: приглушений голос із багажника
let a=readFileSync('audio-m.js','utf8');const q='src.connect(g).connect(edge)';if(a.split(q).length!==2)throw Error('audio')
writeFileSync('audio-b.js',a.replace(q,"if(v.muf){const f=ctx.createBiquadFilter();f.type='lowpass';f.frequency.value=900;f.Q.value=1.2;src.connect(f).connect(g)}else src.connect(g);g.connect(edge)"))
writeFileSync('scene3.html','<!DOCTYPE html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0;background:#000}canvas{width:540px}</style><body><script src="scene3.js"></script>')
