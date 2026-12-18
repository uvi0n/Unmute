const fs=require('fs'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
 try{
 const p=await b.newPage({viewport:{width:980,height:800},deviceScaleFactor:1.5});
 p.setDefaultTimeout(4000);
 const errs=[];p.on('pageerror',e=>{errs.push(e.message);console.log(e.message)});
 await p.route(/^https?:/,r=>r.abort());
 await p.evaluate(()=>{
  window.state={version:'v2.6.0',arch:'amd64',goVersion:'1.25.14',settings:{theme:'dark',uiScale:100,localStats:false,spotifyAuto:false,animations:false},stats:{today:0,total:0,failed:0},patch:'noym',update:{},startup:{},spotifyFound:false,localCounters:{replacements:0,failures:0}};
  window.events=[];window.fkcState=async()=>window.state;window.fkcAction=async(k,v)=>events.push([k,v]);
 });
 const css=fs.readFileSync('assets/ui/fonts/fonts.css','utf8').replace(/[\w-]+\.woff2/g,f=>'data:font/woff2;base64,'+fs.readFileSync('assets/ui/fonts/'+f).toString('base64'));
 await p.setContent(fs.readFileSync('assets/ui/index.html','utf8').replace('<!--fonts-->','<style>'+css+'</style>'));
 await p.waitForFunction(()=>document.querySelector('#st-btn').textContent==='Установить');
 await p.evaluate(()=>document.fonts.ready);
 const snap=async name=>p.screenshot({path:'images/'+name+'.png',animations:'disabled'});
 await snap('start');await p.click('#st-btn');await p.click('#sp-auto');
 assert.deepEqual(await p.evaluate(()=>events.map(e=>e[0]).filter(e=>e!=="titlebar")),['setupYM','setupSpotify']);
 await p.evaluate(()=>{Object.assign(state,{ymDir:'…\\Programs\\YandexMusic',ymVersion:'5.0',patch:'ok',enabled:true,connected:true,reachable:true,spotifyConnected:true,spotifyExact:1305,spotifyConditional:1887,spotifyCacheBytes:8800000,spotifyMode:'ready',spotifyFound:true,nowPlaying:{title:'Северное сияние',artist:'Полюс',playing:false},spotifyNowPlaying:{title:'После полуночи',artist:'Контур',playing:true,replaced:true}});state.settings.spotifyAuto=true;fkcPush(state)});
 await snap('players');await p.click('#sp-auto');assert.deepEqual(await p.evaluate(()=>events.at(-1)),['setting',{key:'spotifyAuto',value:false}]);
 await p.click('[data-tab=settings]');await snap('settings');await p.click('#refresh-catalog');assert.equal(await p.evaluate(()=>events.at(-1)[0]),'refreshCatalog');await p.click('#sp-clear');assert.equal(await p.evaluate(()=>events.at(-1)[0]),'clearSpotifyCache');
 await p.click('[data-tab=about]');await snap('about');
 await p.click('#b-update');assert.equal(await p.evaluate(()=>events.at(-1)[0]),'checkUpdate');
 await p.evaluate(()=>{state.update={newer:true,latest:'v2.6.1'}});
 await p.waitForFunction(()=>document.querySelector('#b-update').textContent.includes('v2.6.1'));
 await p.click('#b-update');assert.equal(await p.evaluate(()=>events.at(-1)[0]),'installUpdate');
 await p.setViewportSize({width:760,height:560});await p.click('[data-tab=home]');
 assert(await p.locator('#sp-auto').isVisible());assert.deepEqual(errs,[]);
 console.log('PASS install, toggle, tabs');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)});
