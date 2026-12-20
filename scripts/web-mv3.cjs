const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const dir=require('path').resolve(process.argv[2]||'web');
 const b=await chromium.launchPersistentContext('',{channel:'msedge',headless:true,args:['--disable-extensions-except='+dir,'--load-extension='+dir]});
 try{
 const w=b.serviceWorkers()[0]||await b.waitForEvent('serviceworker',{timeout:4500});
 const p=await b.newPage();p.on('pageerror',e=>console.log(e.message));
 await p.route('https://music.yandex.ru/**',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
 await p.route('https://api.music.yandex.ru/**',r=>r.fulfill({headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'},json:{result:{downloadInfo:{transport:'raw',urls:['https://example.org/orig'],trackId:'130919918'}}}}));
 await p.goto('https://music.yandex.ru/');
 const play=()=>p.evaluate(async()=>{let r=await fetch('https://api.music.yandex.ru/get-file-info?trackId=130919918',{headers:{'x-yandex-music-multi-auth-user-id':'fixture'}});return (await r.clone().json()).result.downloadInfo.urls[0]});
 const first=await play();
 console.log('first',first.slice(0,12),await w.evaluate(async()=>(await chrome.storage.local.get('databaseStatus')).databaseStatus?.count));
 assert(first.startsWith('blob:'));
 assert.equal(await play(),first);
 const pop=await b.newPage();await pop.goto(new URL('/ui/popup.html',w.url()).href);
 await pop.locator('#enabled').uncheck();await p.waitForTimeout(300);
 assert.equal(await play(),'https://example.org/orig');
 await pop.locator('#enabled').check();await p.waitForTimeout(300);
 assert((await play()).startsWith('blob:'));console.log('MV3 toggle OK');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
