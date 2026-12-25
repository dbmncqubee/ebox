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
