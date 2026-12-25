import{open}from'./srv.mjs';import{writeFileSync}from'node:fs'
const ts=process.argv[3].split(',').map(Number),cols=+(process.argv[4]||6),{b,p,s}=await open()
console.log(await p.evaluate(()=>{const e=gl.getExtension('WEBGL_debug_renderer_info');return e&&gl.getParameter(e.UNMASKED_RENDERER_WEBGL)}))
const d=await p.evaluate(([ts,cols])=>{const n=ts.length,w=1920/cols|0,hh=w*16/9|0,o=document.createElement('canvas');o.width=cols*w;o.height=Math.ceil(n/cols)*hh;const g=o.getContext('2d');g.imageSmoothingQuality='high';const t0=performance.now();ts.forEach((t,i)=>{setTime(t);const x=i%cols*w,y=Math.floor(i/cols)*hh;g.drawImage(cv,x,y,w-4,hh-4);g.fillStyle='#ff0';g.font='16px sans-serif';g.fillText(t,x+6,y+18)});const r=o.toDataURL('image/jpeg',.88).split(',')[1];return[r,(performance.now()-t0)/n]},[ts,cols])
writeFileSync(process.argv[2],Buffer.from(d[0],'base64'));console.log('мс на кадр',d[1]|0);await b.close();s.close()
