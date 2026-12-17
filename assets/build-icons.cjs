const fs=require('node:fs'),{chromium}=require('playwright')
;(async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true})
 try{
 const p=await b.newPage()
 const svg=fs.readFileSync('assets/UM.svg','utf8')
 for(const dark of [false,true])for(const paused of [false,true]){
 const name='assets/icon_'+(dark?'black':'white')+(paused?'_paused':'')+'.ico'
 let src=dark?svg.replace('#ffffff','#101010').replace('#000000','#ffffff'):svg
 const sizes=[16,20,24,32,40,48,64,96,128,256]
 let head=Buffer.alloc(6+16*sizes.length),offset=head.length,parts=[head]
 head.writeUInt16LE(1,2);head.writeUInt16LE(sizes.length,4)
 for(const [i,n] of sizes.entries()){
 let png=Buffer.from(await p.evaluate(async({src,n,paused})=>{
 let img=new Image()
 img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(src)
 await img.decode()
 let c=document.createElement('canvas');c.width=c.height=n
 let ctx=c.getContext('2d');ctx.globalAlpha=paused?0.48:1
 ctx.drawImage(img,0,0,n,n)
 return c.toDataURL().split(',')[1]
 },{src,n,paused}),'base64')
 let j=6+16*i;head[j]=head[j+1]=n%256
 head.writeUInt16LE(1,j+4);head.writeUInt16LE(32,j+6);head.writeUInt32LE(png.length,j+8);head.writeUInt32LE(offset,j+12)
 offset+=png.length;parts.push(png)
 }
 fs.writeFileSync(name,Buffer.concat(parts))
 }
 }finally{await b.close()}
})()
