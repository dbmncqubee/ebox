import{open}from'./srv2.mjs';import{writeFileSync}from'node:fs'
const{b,p,s}=await open();await p.addScriptTag({path:'board.js'});for(const n of[0,1,2])writeFileSync('board'+(n+1)+'.jpg',Buffer.from(await p.evaluate(n=>BOARD(n),n),'base64'));await b.close();s.close()
