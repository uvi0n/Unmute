const fs=require('fs'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
 try{
 const p=await b.newPage({viewport:{width:800,height:720},deviceScaleFactor:1});
 p.setDefaultTimeout(4000);
 const errs=[];p.on('pageerror',e=>{errs.push(e.message);console.log(e.message)});
 await p.route(/^https?:/,r=>r.abort());
 await p.evaluate(()=>{
  window.state={version:'v2.6.4',arch:'amd64',goVersion:'1.25.14',settings:{theme:'dark',uiScale:100,localStats:false,spotifyAuto:false,animations:false},stats:{today:0,total:0,failed:0},patch:'noym',update:{},startup:{},spotifyFound:false,localCounters:{replacements:0,failures:0}};
  window.events=[];window.fkcState=async()=>window.state;window.fkcAction=async(k,v)=>{events.push([k,v]);if(k==="setting"){state.settings[v.key]=v.value;window.fkcPush(state)}};
 });
 const css=fs.readFileSync('assets/ui/fonts/fonts.css','utf8').replace(/[\w-]+\.woff2/g,f=>'data:font/woff2;base64,'+fs.readFileSync('assets/ui/fonts/'+f).toString('base64'));
 await p.setContent(fs.readFileSync('assets/ui/index.html','utf8').replace('<!--fonts-->','<style>'+css+'</style>'));
 await p.waitForFunction(()=>document.querySelector('#st-btn').textContent==='Установить');
 await p.evaluate(()=>document.fonts.ready);

 await p.evaluate(()=>{Object.assign(state,{spotifyFound:true,spotifyConnected:true,spotifyLegacy:true,spotifyMode:'ready'});window.fkcPush(state)});
 await p.waitForFunction(()=>document.querySelector('#sp-auto').textContent==='Обновить');
 await p.click('#sp-auto');
 assert.equal(await p.evaluate(()=>events.at(-1)[0]),'setupSpotify');
 await p.evaluate(()=>{state.spotifyLegacy=false;window.fkcPush(state)});
 await p.waitForFunction(()=>document.querySelector('#sp-auto').textContent==='включить');
 console.log('PASS Spotify upgrade prompt and setup action');
 await p.click('[data-tab=settings]');
 assert.equal(await p.isVisible('#login-mode'),false);
 await p.click('[data-opt=autostart]');
 for(const mode of ['spotify','yandex','off','last','both']){
  await p.click('[data-login='+mode+']');
  assert.deepEqual(await p.evaluate(()=>events.at(-1)),['setting',{key:'loginPlayers',value:mode==='last'?'':mode}]);
  assert.equal(await p.getAttribute('[data-login='+mode+']','aria-pressed'),'true');
 }
 await p.locator('#login-mode').screenshot({path:'../login-preview.png'});
 await p.click('[data-opt=autostart]');
 assert.equal(await p.isVisible('#login-mode'),false);
 assert.deepEqual(errs,[]);
 console.log('PASS Windows startup and 5 profiles')
 }finally{await b.close()}
})()
