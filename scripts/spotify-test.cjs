const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const path='internal/app/',read=n=>fs.readFileSync(path+n,'utf8');
const sandbox={setTimeout,clearTimeout,AbortSignal};
vm.runInNewContext(read('unmute-spotify.js').replace('start(120);',
 'on=true;seen=stamp();globalThis.test={catalog,pinned,legacy,acceptMatch,localContext,clicked,prepareNext,refreshLocal,shouldPrime,inspect,library,routePinnedPlayer,load:tracks=>{files=library(tracks)}};'),sandbox);
const t=sandbox.test;
const exact=JSON.parse(read('spotify_candidate_manifest.json')).entries,meta=JSON.parse(read('spotify_metadata.json'));
assert.equal(t.pinned.get("spotify:track:2gBm1uTlxF8aSpE5qHVr5y"),"125535667");
const rows=new Map(t.catalog.map(r=>[r[0],r]));
const track=id=>'spotify:track:'+id;
for(const r of exact){
 const row=rows.get(r.yandexId);
 assert.equal(t.pinned.get(track(r.spotifyId)),r.yandexId);
 assert.equal(row[1],r.title);assert.equal(row[2],r.artist);assert.equal(row[3],r.spotifyDurationMs??r.sourceDurationMs);
}
assert.equal(t.pinned.size,exact.length+7+14+2);
let matches=0;
for(const [i,r] of meta.entries()){
 const uri=track(String(i).padStart(22,'0')),row=rows.get(r.id);
 assert.equal(JSON.stringify(row[5]),JSON.stringify(r.labels));assert.equal(row[3],r.ms);assert.equal(row[4],r.localMs);
 assert(!t.acceptMatch(uri,r.labels,r.ms+401));
 if(t.acceptMatch(uri,r.labels,r.ms)){assert.equal(t.pinned.get(uri),r.id);matches++}
}
assert.equal(matches,meta.length);
console.log('Exact IDs',exact.length+7+14+2,'metadata self-match',matches,'of',meta.length);
(async()=>{
 const hit=track('3kkA5knVG6LY5SsicXkNL1'),local='spotify:local:9mice:Narcotic:Narcotic:120',other=track('A'.repeat(22));
 const ctx={uri:'spotify:playlist:test',pages:[{items:[{uri:other},{uri:hit},{uri:other}]}]};
 const page=t.localContext(ctx,{skipTo:{itemIndex:1}},hit,local);
 assert.equal(page[0].pages[0].items[1].uri,local);assert.equal(ctx.pages[0].items[1].uri,hit);
 assert.equal(page[0].pages[0].items[2].uri,other);assert.equal(t.localContext(ctx,{},other,local),null);
 let reads=0,writes=0,resolve;
 const entry=uri=>({provider:'context',contextTrack:{uid:'1',uri,metadata:{}}});
 const q={queueRevision:'1',prevTracks:[entry(other)],nextTracks:[entry(hit),entry(other)]};
 const s={Queue:q,Platform:{PlayerAPI:{_queue:{_client:{setQueue:x=>{writes++;assert.equal(x.prevTracks,q.prevTracks);q.nextTracks=x.nextTracks}}}},LocalFilesAPI:{getTracks:async()=>{reads++;return [{uri:local}]}}},Player:{data:{item:{uri:other}},getProgress:()=>30000,isPlaying:()=>true,getDuration:()=>180000}};
 await Promise.all([t.refreshLocal(s),t.refreshLocal(s)]);assert.equal(reads,1);
 const button={dataset:{testid:'control-button-playpause'},getAttribute:()=>''};
 t.clicked({...s,Player:{...s.Player,data:{item:{uri:hit}},isPlaying:()=>false}},{type:'click',button:0,isTrusted:true,target:{closest:k=>k==='button'?button:null},preventDefault:()=>assert.fail('stole resume')});
 sandbox.fetch=()=>new Promise(r=>resolve=r);
 q.nextTracks[0]=entry(track(exact[0].spotifyId));
 const stale=t.prepareNext(s);await new Promise(r=>setImmediate(r));
 q.queueRevision='2';q.nextTracks[0]=entry(hit);
 const begin=performance.now();
 await Promise.all([t.prepareNext(s),t.prepareNext(s)]);
 assert.equal(q.nextTracks[0].contextTrack.uri,local);assert.equal(q.nextTracks[1].contextTrack.uri,other);
 resolve({status:404});await stale;assert.equal(writes,1);
 console.log('PASS resume, queue change, dedup, page, warm mock ms',performance.now()-begin);
})().catch(err=>{console.error(err);process.exitCode=1});
