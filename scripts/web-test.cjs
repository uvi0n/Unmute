const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs');
(async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true});
 try {
 const p=await b.newPage({viewport:{width:338,height:500}});
 p.setDefaultTimeout(4500);
 const errors=[];p.on('pageerror',e=>errors.push(String(e)));
 if(process.argv.includes('--icons')){
 for(const n of [16,32,48,128]){
 await p.setContent('<style>body{margin:0}svg{width:'+n+'px;height:'+n+'px}</style>'+fs.readFileSync('assets/UM.svg','utf8'));
 await p.locator('svg').screenshot({omitBackground:true,path:'web/icons/'+n+'.png'});
 }}
 const {refreshList}=await import('../web/database/source.mjs');
 const db=await refreshList(null);
 console.log('catalog',db.count);assert(db.count>0);
 const cfg={databaseStatus:{count:db.count}};
 await p.addInitScript(cfg=>{
 let listeners=[];
 window.chrome=window.chrome||{};
 chrome.storage={session:{get:async()=>({replacements:0})},local:{get:async()=>cfg},onChanged:{addListener:fn=>listeners.push(fn)}};
 chrome.runtime={id:'fixture',sendMessage:async msg=>{
 if(msg.type==='setting'){let k='setting:'+msg.key;cfg[k]=msg.value;listeners.forEach(f=>f({[k]:{newValue:msg.value}},'local'))}
 return {ok:true,data:window.fixture}}}
 },cfg);
 await p.goto(require('node:url').pathToFileURL(process.cwd()+'/web/ui/popup.html').href);
 await p.waitForSelector('#enabled:checked');assert.equal(await p.locator('#spotify').count(),0);
 await p.locator('body').screenshot({path:'../web-ref/popup.png'});
 await p.route('https://music.yandex.ru/**',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
 await p.goto('https://music.yandex.ru/');
 const id='130919918',url=db.data.replacements[id].url;
 await p.evaluate(db=>window.fixture={enabled:true,revision:db.revision,data:db.data},db);
 const orig='https://example.org/track';
 let transport='raw',hits=0;
 await p.route('https://api.music.yandex.ru/**',r=>r.fulfill({headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'},json:{result:{downloadInfo:{transport,urls:[orig],trackId:id}}}}));
 await p.route('https://raw.githubusercontent.com/**',async r=>{
 assert.equal(r.request().url().split('?')[0],url.split('?')[0]);hits++;
 const data=await fetch(url);assert(data.ok);
 await r.fulfill({headers:{'access-control-allow-origin':'*'},body:Buffer.from(await data.arrayBuffer())})
 });
 for(const path of ['web/main.js','web/content.js'])await p.addScriptTag({path});
 const play=async(auth)=>p.evaluate(async auth=>{
 const res=await fetch('https://api.music.yandex.ru/get-file-info?trackId=130919918',{headers:auth?{'x-yandex-music-multi-auth-user-id':'fixture'}:{}});
 return (await res.json()).result.downloadInfo.urls[0];
 },auth);
 assert.equal(await play(false),orig);
 transport='encraw';assert.equal(await play(true),orig);transport='raw';
 const result=await play(true);assert(result.startsWith('blob:'),JSON.stringify({result,hits,errors}));
 assert.equal(await play(true),result);assert.equal(hits,1);
 const duration=await p.evaluate(src=>new Promise((resolve,reject)=>{let a=new Audio();a.onloadedmetadata=()=>resolve(a.duration);a.onerror=()=>reject(Error('decode'));a.src=src}),result);
 assert(duration>140&&duration<160);assert.deepEqual(errors,[]);
 console.log('Yandex fixture, real audio metadata',duration,'s, cached, guest and protected unchanged');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
