import{open}from'./srv.mjs';import{writeFileSync}from'node:fs'
const a=+process.argv[3],z=+process.argv[4],st=+process.argv[5],cols=+(process.argv[6]||8),{b,p,s}=await open()
const ts=[];for(let t=a;t<z-1e-6;t+=st)ts.push(+t.toFixed(3))
const d=await p.evaluate(([ts,cols])=>{const w=1920/cols|0,hh=w*16/9|0,o=document.createElement('canvas');o.width=cols*w;o.height=Math.ceil(ts.length/cols)*hh;const g=o.getContext('2d');const t0=performance.now();ts.forEach((t,i)=>{setTime(t);const x=i%cols*w,y=Math.floor(i/cols)*hh;g.drawImage(cv,x,y,w-4,hh-4);g.fillStyle='#0f0';g.font='bold 16px sans-serif';g.fillText(t,x+6,y+18)});return[o.toDataURL('image/jpeg',.88).split(',')[1],(performance.now()-t0)/ts.length]},[ts,cols])
writeFileSync(process.argv[2],Buffer.from(d[0],'base64'));console.log('мс на кадр',d[1]|0);await b.close();s.close()
