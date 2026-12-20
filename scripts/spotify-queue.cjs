const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const sandbox={setTimeout,clearTimeout,AbortSignal,fetch:async()=>({status:204})};
vm.runInNewContext(fs.readFileSync('internal/app/unmute-spotify.js','utf8').replace('start(120);',
 'on=true;seen=stamp();globalThis.test={isMusicContext,isPlaylistPage,playbackPage,routePinnedPlayer,observePlayback,warmQueue,prepareNext,queueSnapshot,preserveTail,load:tracks=>{files=library(tracks)}};'),sandbox);
const t=sandbox.test,wait=ms=>new Promise(r=>setTimeout(r,ms));
const id=c=>'spotify:track:'+c.repeat(22);
const hit='spotify:track:2H2ekprtLWD4djsHw7Aa2Q',local='spotify:local:9mice:Narcotic:Narcotic:120';
const entry=(uri,uid,provider='context')=>({contextTrack:{uri,uid,metadata:{}},provider});
const before=entry(id('a'),'0'),manual=entry(id('b'),'1','queue'),sugar=entry(id('c'),'2'),spray=entry(id('d'),'3');
const tail=[manual,sugar,spray],playlist='spotify:playlist:'+id('R').slice(-22);
let q={queueRevision:'1',prevTracks:[before],nextTracks:[]},calls=[],playing=true,reads=0;
const Player={data:{item:{uri:id('x')},context:{uri:playlist}},getDuration:()=>120000,getProgress:()=>12830,isPlaying:()=>playing,seek:()=>{}};
const api={_queue:{_client:{setQueue:async data=>{
 assert.equal(String(data.queueRevision),String(q.queueRevision));
 q={...q,nextTracks:data.nextTracks,queueRevision:String(Number(q.queueRevision)+1)};calls.push('set');
}},getInternalQueue:()=>q},play:async ctx=>{
 calls.push(ctx.uri);
 if(ctx.uri===playlist){
   Player.data.item={uri:hit};q={queueRevision:'2',nextTracks:tail.slice(),prevTracks:[before]};
 }else{
   assert.equal(ctx.pages[0].items[0].uri,local);
   assert.deepEqual(Array.from(ctx.pages[0].items,x=>x.uri),[local,id('c'),id('d')]);
   Player.data.item={uri:local};q={queueRevision:'3',nextTracks:[manual,...ctx.pages[0].items.slice(1).map(x=>entry(x.uri,x.uid))],prevTracks:[]};
 }
}};
const s={Player,Platform:{PlayerAPI:api,LocalFilesAPI:{getTracks:async()=>{reads++;return [{uri:local}]}}}};
(async()=>{
 t.routePinnedPlayer(s);
 await api.play({uri:playlist},{},{skipTo:{itemUri:hit,itemIndex:16}});
 t.observePlayback(s);await wait(80);
 assert.equal(Player.data.item.uri,local);
 assert.deepEqual(calls,[playlist,'spotify:internal:local-files']);
 assert.deepEqual(Array.from(q.nextTracks),tail);
 const snapshot=t.queueSnapshot(s);
 const edit=entry(id('z'),'edit','queue');
 q.nextTracks=[edit];await t.preserveTail(s,local,snapshot);
 assert.deepEqual(q.nextTracks,[edit]);
 q.nextTracks=[manual];await t.preserveTail(s,local,snapshot);
 assert.deepEqual(Array.from(q.nextTracks),[manual]);
 q.nextTracks=[];Player.data.item.uri=id('x');await t.preserveTail(s,local,snapshot);
 assert.equal(q.nextTracks.length,0);
 console.log('PASS playlist context -> automatic replacement -> manual + shuffled tail, newer edit, stale switch');
 // A second-slot match can download early but must not displace the first slot.
 t.observePlayback(s);Player.data.context={};t.load([]);reads=0;
 const chanel=entry(id('h'),'h'),original=entry(hit,'y');
 q.nextTracks=[chanel,original,sugar,spray];
 const writes=calls.length;
 playing=false;t.warmQueue(s);await wait(5);assert.equal(reads,0);
 playing=true;t.warmQueue(s);await wait(15);
 assert.equal(reads,1);assert.equal(calls.length,writes);assert.equal(q.nextTracks[0],chanel);
 Player.data.item.uri=q.nextTracks.shift().contextTrack.uri;
 await t.prepareNext(s);
 assert.equal(q.nextTracks[0].contextTrack.uri,local);assert.equal(q.nextTracks[0].contextTrack.uid,'y');
 assert.equal(q.nextTracks[1],sugar);assert.equal(q.nextTracks[2],spray);
 assert.equal(q.nextTracks.shift().contextTrack.uri,local);assert.equal(q.nextTracks.shift(),sugar);
 console.log('PASS romance -> chanel -> local -> sugar, no prefetch while paused');
 // Real catalog IDs, synthetic player. Player advances before getInternalQueue().
 const rr=[
 ['54B0RiRhA5tqVOqHaGr0zI','Kai+Angel:Unmute+FkCensor+138413380:white+ferrari:110'],
 ['6aatZDd10jSN8blwLBURlE','9mice:Unmute+FkCensor+136074520:Anora:162'],
 ['r'.repeat(22)],['s'.repeat(22)],
 ['5skPo7PP8yhG7rnkKiezCG','9mice:Unmute+FkCensor+113990664:IMYA:122'],
 ['t'.repeat(22)],['u'.repeat(22)],
 ['0DElGT70mjpA6kbkU26WSd','9mice:Unmute+FkCensor+113990669:KIKO:117']];
 const rows=rr.map(([id],i)=>entry('spotify:track:'+id,'rr'+(32+i)));
 t.load(rr.filter(r=>r[1]).map(r=>({uri:'spotify:local:'+r[1]})));
 const orig=rows[0],file='spotify:local:'+rr[0][1];
 Player.data.item={...orig.contextTrack};
 q={queueRevision:'30',track:before,nextTracks:rows.slice(),prevTracks:[]};
 const plays=[];
 api.play=async ctx=>{
   const uri=ctx.pages[0].items[0].uri;plays.push(uri);
   Player.data.item={uri};
   setTimeout(()=>{q={queueRevision:'32',track:entry(uri,'local'),nextTracks:[],prevTracks:[]}},35);
 };
 assert.equal(t.queueSnapshot(s),null);
 t.observePlayback(s);await wait(30);assert.equal(plays.length,0);
 q={...q,queueRevision:'31',track:orig,nextTracks:rows.slice(1)};
 await wait(180);assert.deepEqual(plays,[file]);
 assert.deepEqual(Array.from(q.nextTracks),rows.slice(1));
 const visits=[file];
 for(let i=1;i<rr.length;i++){
   await t.prepareNext(s);
   const item=q.nextTracks.shift();assert.equal(item.contextTrack.uid,rows[i].contextTrack.uid);
   const uri=item.contextTrack.uri;
   assert.equal(uri,rr[i][1]?'spotify:local:'+rr[i][1]:rows[i].contextTrack.uri);
   visits.push(uri);Player.data.item={...item.contextTrack};q.track=item;q.queueRevision++;
   t.observePlayback(s);
 }
 assert.equal(new Set(visits).size,8);assert.equal(q.nextTracks.length,0);
 q.track=orig;Player.data.item={...orig.contextTrack};
 const again=entry(orig.contextTrack.uri,'intentional-repeat','queue');
 q.nextTracks=[orig,again,sugar];
 assert.deepEqual(Array.from(t.queueSnapshot(s).tail),[again,sugar]);
 console.log('PASS RR 32-39, delayed native track, consecutive replacements, intentional repeat');
 const album='spotify:album:'+id('G').slice(-22);
 Player.data.context={uri:album};Player.getShuffle=()=>false;
 // The smart-shuffle queue in Spotify Desktop contains both providers.
 for(const mode of ['context','enhanced_recommendation','future_recommendation']){
   const mixed=[entry(id('e'),'a',mode),manual,sugar,entry(id('e'),'b',mode),spray];
   const page=t.playbackPage(file,{tail:mixed});
   assert.deepEqual(Array.from(page.pages[0].items,x=>x.uri),[file,id('e'),id('c'),id('e'),id('d')]);
   assert.deepEqual(Array.from(page.pages[0].items.slice(1),x=>x.uid),['a','2','b','3']);
 }
 console.log('PASS shuffle, smart shuffle, recommendation first, repeated URI and manual queue');
 const artist='spotify:artist:'+id('G').slice(-22);
 assert(t.isPlaylistPage('/artist/'+artist.split(':')[2]));
 for(const source of [album,playlist,artist]){
   assert(t.isMusicContext(source));
   Player.data.context={uri:source};q.nextTracks=[manual,sugar,spray];
   const snap=t.queueSnapshot(s),page=t.playbackPage(file,snap);
   assert.deepEqual(Array.from(page.pages[0].items,x=>x.uri),[file,id('c'),id('d')]);
   const writes=calls.length;
   Player.data.item={uri:file};q.track=entry(file,'local');q.nextTracks=[];
   await t.preserveTail(s,file,snap);assert.equal(calls.length,writes);
   Player.data.item={...orig.contextTrack};q.track=orig;
 }
 console.log('PASS album, artist and playlist never inject a stale global tail');
 Player.data.context={uri:playlist};Player.data.item={...orig.contextTrack};
 q.track=orig;q.nextTracks=[sugar,spray];
 let pos=0,pauses=0,resumes=0;
 Player.getProgress=()=>pos;Player.pause=()=>{playing=false;pauses++};Player.play=()=>{playing=true;resumes++};
 const renamed=file.replace('Unmute+FkCensor+','Unmute+');t.load([{uri:renamed}]);
 sandbox.fetch=async()=>{await wait(35);return {status:204}};
 let played;
 api.play=async(ctx,src,opts)=>{played={ctx,opts};Player.data.item={uri:ctx.pages[0].items[0].uri};playing=!opts.initiallyPaused;q.track=entry(Player.data.item.uri,'now')};
 t.observePlayback(s);assert.equal(pauses,1);assert(!playing);
 await wait(100);assert.equal(played.opts.positionMs,0);assert(playing);assert.equal(Player.data.item.uri,renamed);
 assert.deepEqual(Array.from(played.ctx.pages[0].items,x=>x.uri),[renamed,id('c'),id('d')]);
 assert.equal(resumes,0);
 console.log('PASS short hold, start replacement at zero, new Unmute ID tag and native page');
})().catch(e=>{console.error(e);process.exitCode=1});
