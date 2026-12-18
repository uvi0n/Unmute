const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const code=fs.readFileSync("internal/app/unmute-spotify.js","utf8");
const id=n=>"spotify:track:"+n.repeat(22);
const wait=()=>new Promise(r=>setImmediate(r));
const alt=id("E"),src=id("T"),original=id("A");
const entry={contextTrack:{uri:src,uid:"unique",metadata:{title:"Example",artist_name:"Performer",duration_ms:"180000"}},provider:"context",blocked:[],removed:[]};
async function setup(song=false,local=[],card=null,rendered=[],prepare=null){
 let enabled=false,playing=false,progress=0,hit=true,block=null;
 const calls=[],events={},elements={},nowReports=[];let tick,reportNow;
 const queue={queueRevision:"first",nextTracks:[entry,{contextTrack:{uri:id("Z")}}],prevTracks:[{uri:id("X")}]};
 const result={uri:alt,name:"Example",artists:{items:[{profile:{name:"Performer"}}]},duration:{totalMilliseconds:180050},contentRating:{label:"EXPLICIT"},playability:{playable:true}};
 const s={Queue:queue,Player:{data:{item:{uri:original}},playUri:async u=>{calls.push(u);if(u.startsWith("spotify:local:"))s.Player.data.item.uri=u},isPlaying:()=>playing,getProgress:()=>progress,getDuration:()=>200000},
 Platform:{PlayerAPI:{play:async (ctx,source,options)=>{if(ctx.uri!=="spotify:internal:local-files"){calls.push(ctx.uri);return}assert.equal(source.featureIdentifier,"local_files");assert.equal(options.skipTo.itemIndex,0);const u=ctx.pages[0].items[0].uri;calls.push(u);s.Player.data.item.uri=u},_queue:{_client:{setQueue:async q=>{calls.push(q);Object.assign(queue,q)}}}},LocalFilesAPI:{getTracks:async()=>local}},
 GraphQL:{Definitions:{searchModalResults:1,getTrack:2},Request:async query=>{if(block)await block;return query===1?{data:{searchV2:{topResultsV2:{itemsV2:hit?[{item:{data:result}}]:[]}}}}:{data:{trackUnion:result}}}},showNotification:()=>{}};
 const doc={querySelectorAll:()=>rendered,getElementById:()=>null,createElement:()=>({style:{},setAttribute(){}}),body:{append:n=>{elements[n.id]=n}},addEventListener:(k,fn)=>events[k]=fn};
 vm.runInNewContext(code,{document:doc,Spicetify:s,URL,setTimeout,clearTimeout,AbortSignal,setInterval:(fn,n)=>{if(n===1000)tick=fn;if(n===2500)reportNow=fn},fetch:async(url,options)=>url.endsWith("/now")?(nowReports.push(JSON.parse(options.body)),{status:204}):url.includes("/prepare")?(prepare?prepare(url,options):{status:404}):{ok:true,json:async()=>({protocol:1,enabled})}});
 await wait();
 function click(role="row"){
 const row={isConnected:true,querySelector:q=>q.includes('explicit')?null:q.includes('track')?{pathname:"/track/"+src.slice(-22),textContent:"Example"}:{textContent:"Performer"},innerText:"Example\nPerformer\n3:00"};
 const button={isConnected:true,dataset:{testid:role},click:()=>calls.push("original"),getAttribute:()=>song==="pirate-text"?"Включить трек «В этой оу е»":"Слушать Example",closest:k=>k==="main"?{}:k.startsWith("[data-testid")?card:null};
 if(song){
 row.querySelector=q=>q.includes('explicit')?{}:q.includes('track')?{pathname:"/track/"+(song==="unknown"?src.slice(-22):"3kkA5knVG6LY5SsicXkNL1"),textContent:"your love"}:{textContent:"9mice"};
 row.innerText="your love\n9mice\n2:00";
 if(song==="pirate-text"){
 row.querySelector=q=>q.includes("explicit")?{}:q.includes("track")?null:{pathname:"/artist/5IS4dQ9lDW01IY1buR7bW7",textContent:"СЕРЕГА ПИРАТ"};
 row.innerText="В этой оу е\nСЕРЕГА ПИРАТ\n2:12";
 }
 if(song==="pirate"){
 row.querySelector=q=>q.includes("explicit")?{}:q.includes("track")?{pathname:"/track/4FC3B2ogUmH7TJVo9gHNZC",textContent:"В этой оу е"}:{textContent:"СЕРЕГА ПИРАТ"};
 row.innerText="В этой оу е\nСЕРЕГА ПИРАТ\n2:12";
 }
 }
 let stopped=false;events.click({isTrusted:true,button:0,target:{closest:x=>x==="button"?button:role==="row"?row:null},preventDefault:()=>{stopped=true},stopImmediatePropagation(){}});
 return stopped;
 }
 return {queue,s,calls,tick,click,elements,nowReports,reportNow,playing:v=>{playing=v},progress:v=>{progress=v},toggle:async v=>{enabled=v;tick();await wait()},miss:()=>hit=false,hold:p=>block=p};
}
(async()=>{
 let a=await setup();
 assert.equal(a.click(),false);await a.toggle(true);
 assert(!a.click(),"unmapped play remains native");
 assert(!a.click("control-button-skip-forward"));
 a.playing(true);a.tick();await wait();assert.equal(a.calls.length,0);
 await a.toggle(false);assert(!a.click());
 const manifest=require("../internal/app/spotify_candidate_manifest.json").entries;

 const links=new Map(JSON.parse(code.match(/const pinned=new Map\((.+)\);/)[1]));
 assert.equal(links.size,2151);
 for(const v of manifest)assert.equal(links.get("spotify:track:"+v.spotifyId),v.yandexId);
 const local=[],requests=[];
 a=await setup(false,local,null,[],url=>{
  const q=new URL(url).searchParams;
  requests.push([q.get("id"),q.get("spotifyId")]);return {status:204};
 });
 const sample=manifest[0];
 a.queue.nextTracks=[{...entry,contextTrack:{uri:"spotify:track:"+sample.spotifyId,uid:"only"}}];
 await a.toggle(true);a.tick();await wait();assert.equal(requests.length,0);
 const rows=JSON.parse(code.match(/const catalog=(.+);/)[1]);
 const rowMap=new Map(rows.map(r=>[r[0],r]));

 a.queue.nextTracks=[];
 for(const m of manifest){
   const row=rowMap.get(m.yandexId);
   const item="spotify:local:"+[m.artist,"Unmute FkCensor "+m.yandexId,m.title,Math.floor((row[4]||row[3])/1000)].map(encodeURIComponent).join(":");
   local.splice(0,1,{uri:item});
   await a.s.Platform.PlayerAPI.play({uri:"spotify:track:"+m.spotifyId},{},{});
   assert.equal(a.calls.at(-1),item,m.yandexId);
   assert.deepEqual(requests.at(-1),[m.yandexId,m.spotifyId]);
 }
 assert.equal(a.calls.length,2144);
 console.log("OK 2151 exact routes, 2144 synthetic cold Local Files selections, no idle downloads");
 for(const m of manifest.filter(t=>["115063213","118504989","125535669"].includes(t.yandexId))){
   const row=rowMap.get(m.yandexId);
   const item="spotify:local:"+[m.artist,"Unmute FkCensor "+m.yandexId,m.title,Math.floor((row[4]||row[3])/1000)].map(encodeURIComponent).join(":");
   a=await setup(false,[{uri:item}],null,[],url=>({status:new URL(url).searchParams.get("spotifyId")===m.spotifyId?204:404}));
   a.queue.nextTracks=[];a.s.Platform.History={location:{pathname:"/track/"+m.spotifyId}};
   await a.toggle(true);assert(a.click("play-button"));await wait();assert.deepEqual(a.calls,[item]);
   a.s.Player.data.item.metadata={title:m.title,artist_name:m.artist};
   a.queue.nextTracks=[{contextTrack:{uri:"spotify:local:X:Unmute+FkCensor+135256913:Y:136"}}];
   a.reportNow();await wait();assert.equal(a.nowReports.at(-1).currentCache,m.yandexId);assert.equal(a.nowReports.at(-1).nextCache,"135256913");
 }
 console.log("OK direct track Play for three reported IDs and current/next cache protection");
 const extraRows=require("../internal/app/spotify_metadata.json");
 const sampleRow=extraRows.find(r=>r.labels.length===1+1);
 const localMatch="spotify:local:"+[sampleRow.labels[1],"Unmute FkCensor "+sampleRow.id,sampleRow.labels[0],Math.floor(sampleRow.localMs/1000)].map(encodeURIComponent).join(":");
 const hot=[];
 a=await setup(false,[{uri:localMatch}],null,[],url=>{hot.push(url);return {status:204}});
 const cold={...entry,contextTrack:{uri:src,uid:"slot",metadata:{title:sampleRow.labels[0],artist_name:sampleRow.labels[1],duration_ms:sampleRow.ms}}};
 a.queue.nextTracks=[cold,entry];await a.toggle(true);a.tick();await wait();assert.equal(hot.length,0);
 a.playing(true);a.tick();await wait();assert.equal(hot.length,1);assert.equal(a.queue.nextTracks[0].contextTrack.uri,localMatch);assert.equal(a.queue.nextTracks[1],entry);
 assert.deepEqual(JSON.parse(new URL(hot[0]).searchParams.get("labels")),sampleRow.labels);
 for(const change of [{duration_ms:sampleRow.ms+401},{"artist_name:1":"other"},{title:sampleRow.labels[0]+" (remix)"}]){
   a=await setup(false,[{uri:localMatch}]);a.queue.nextTracks=[{...cold,contextTrack:{...cold.contextTrack,metadata:{...cold.contextTrack.metadata,...change}}}];
   await a.toggle(true);a.playing(true);a.tick();await wait();assert.equal(a.calls.length,0);
 }
 console.log("OK early next only, paused idle, full credits, rejects wrong duration/remix");
 let releaseCold;
 const slow=manifest.find(t=>t.yandexId==="115063213");
 const late=[];
 a=await setup(false,late,null,[],()=>new Promise(r=>releaseCold=r));
 a.queue.nextTracks=[];a.s.Platform.History={location:{pathname:"/track/"+slow.spotifyId}};
 await a.toggle(true);
 let start=Date.now();assert(a.click("play-button"));
 while(!a.calls.length&&Date.now()-start<1800)await new Promise(r=>setTimeout(r,5));
 assert.deepEqual(a.calls,["original"]);assert(Date.now()-start<1500);
 console.log("Slow source fallback ms",Date.now()-start);
 late.push({uri:"spotify:local:Aarne:Unmute+FkCensor+115063213:"+encodeURIComponent("ВМЕСТЕ")+":133"});
 releaseCold({status:204});await wait();assert.deepEqual(a.calls,["original"]);
 const file="spotify:local:9mice:Narcotic:Narcotic:120";
 a=await setup(true,[{uri:file}]);await a.toggle(true);assert(a.click());await wait();assert.deepEqual(a.calls,[file]);
 a.queue.nextTracks[0]={...entry,contextTrack:{uri:"spotify:track:2H2ekprtLWD4djsHw7Aa2Q",metadata:{title:"your love",artist_name:"9mice",duration_ms:"120033",is_explicit:"true"}}};
 a.playing(true);a.tick();await wait();assert.equal(a.calls[1].nextTracks[0].contextTrack.uri,file);
 a=await setup(true,[{uri:file}]);a.queue.nextTracks=[];await a.toggle(true);
 const badge=a.elements["um-track-replaced"];assert(badge.hidden);
 assert(a.click());await wait();a.tick();await wait();assert(badge.hidden);
 a.playing(true);a.tick();await wait();assert(!badge.hidden);
 a.playing(false);a.tick();await wait();assert(!badge.hidden);
 a.s.Player.data.item.uri=original;a.tick();await wait();assert(badge.hidden);
 a.s.Player.data.item.uri=file;a.playing(true);a.tick();await wait();assert(badge.hidden,"manual file play is not an Unmute replacement");
 assert.equal(badge.textContent,"✱");
 a=await setup(true,[{uri:file.replace(":120",":132")}]);await a.toggle(true);assert(a.click());await wait();assert.deepEqual(a.calls,["original"]);
 a=await setup(true);await a.toggle(true);let term;
 a.s.GraphQL.Request=async(q,p)=>{if(q===1)term=p.searchTerm;return {data:{}}};
 assert(a.click());await wait();assert.equal(term,undefined);assert.deepEqual(a.calls,["original"]);
 a=await setup("unknown",[{uri:file}]);a.queue.nextTracks=[];await a.toggle(true);
 assert(!a.click());assert.equal(a.calls.length,0);
 const pinId="spotify:track:4FC3B2ogUmH7TJVo9gHNZC";
 const pirate="spotify:local:"+[encodeURIComponent("Серега Пират"),"Unmute+FkCensor+123382745",encodeURIComponent("В этой траве"),"131"].join(":");
 a=await setup("pirate",[{uri:pirate}]);a.queue.nextTracks=[];await a.toggle(true);
 a.s.GraphQL.Request=async()=>{throw Error("Pinned track must not query Spotify")};
 assert(a.click());await wait();assert.deepEqual(a.calls,[pirate]);
 a=await setup("pirate",[{uri:pirate}]);a.queue.nextTracks[0]={...entry,contextTrack:{uri:pinId,metadata:{title:"В этой оу е",artist_name:"СЕРЕГА ПИРАТ",duration_ms:"132000",is_explicit:"true"}}};await a.toggle(true);a.playing(true);a.tick();await wait();
 assert.equal(a.calls[0].nextTracks[0].contextTrack.uri,pirate);
 for(const wrong of [[],[{uri:pirate.replace(":131",":150")}],[{uri:pirate.replace("123382745","123382746")}]]) {
   a=await setup("pirate",wrong);a.queue.nextTracks=[];await a.toggle(true);assert(a.click());await wait();assert.deepEqual(a.calls,["original"]);
 }
 a=await setup("pirate",[{uri:pirate}]);a.queue.nextTracks=[];a.s.Player.data.item={uri:pinId};a.progress(45000);await a.toggle(true);
 assert(!a.click("control-button-playpause"));await wait();assert.deepEqual(a.calls,[]);
 a.progress(1000);assert(!a.click("control-button-playpause"));
 a=await setup("pirate");a.queue.nextTracks=[];a.s.Player.data.item={uri:pinId};a.progress(45000);await a.toggle(true);
 assert(!a.click("control-button-playpause"));await wait();assert.deepEqual(a.calls,[]);
 a=await setup("pirate-text",[{uri:pirate}]);a.queue.nextTracks=[];await a.toggle(true);
 assert(a.click());await wait();assert.deepEqual(a.calls,[pirate]);
 a=await setup(false,[{uri:pirate}]);a.s.Platform.History={location:{pathname:"/album/0LAPvszu3cMDMY4pfbsBFJ"}};a.queue.nextTracks=[];await a.toggle(true);
 assert(a.click("play-button"));await wait();assert.deepEqual(a.calls,[pirate]);
 a=await setup(false,[{uri:pirate}]);a.s.Platform.History={location:{pathname:"/album/different"}};a.queue.nextTracks=[];await a.toggle(true);assert(!a.click("play-button"));
 const searchCard={querySelectorAll:()=>[{pathname:"/track/4FC3B2ogUmH7TJVo9gHNZC",textContent:"В этой оу е"}]};
 a=await setup(false,[{uri:pirate}],searchCard);a.s.Platform.History={location:{pathname:"/search/в%20этой"}};a.queue.nextTracks=[];await a.toggle(true);
 assert(a.click("play-button"));await wait();assert.deepEqual(a.calls,[pirate]);
 a=await setup(false,[{uri:pirate}],{querySelectorAll:()=>[{pathname:"/track/zzzzzzzzzzzzzzzzzzzzzz",textContent:"В этой оу е"}]});a.s.Platform.History={location:{pathname:"/search/в%20этой"}};a.queue.nextTracks=[];await a.toggle(true);
 assert(!a.click("play-button"));
 a=await setup("pirate",[{uri:pirate}]);a.queue.nextTracks[0]={...entry,provider:"autoplay",contextTrack:{uri:pinId,metadata:{title:"В этой оу е",artist_name:"СЕРЕГА ПИРАТ",duration_ms:"132000",is_explicit:"true"}}};await a.toggle(true);a.playing(true);a.tick();await wait();
 assert.equal(a.calls[0].nextTracks[0].contextTrack.uri,pirate);
 assert(a.elements["um-track-replaced"].hidden);a.s.Player.data.item.uri=pirate;a.playing(true);a.tick();await wait();assert(!a.elements["um-track-replaced"].hidden);
 const leaf={nodeType:3,nodeValue:"В этой оу е",isConnected:true};
 const otherLeaf={nodeType:3,nodeValue:"В этой оу е",isConnected:true};
 const rendered=[{getAttribute:()=>"/track/4FC3B2ogUmH7TJVo9gHNZC?x=1",childNodes:[leaf]}, {getAttribute:()=>"/track/wrong",childNodes:[otherLeaf]}];
 a=await setup(true,[{uri:pirate}],null,rendered);a.queue.nextTracks=[];await a.toggle(true);a.playing(true);a.tick();await wait();
 assert.equal(leaf.nodeValue,"В этой траве");assert.equal(otherLeaf.nodeValue,"В этой оу е");
 await a.s.Platform.PlayerAPI.play({uri:pinId},{},{});assert.deepEqual(a.calls,[pirate]);
 await a.toggle(false);a.tick();assert.equal(leaf.nodeValue,"В этой оу е");
 await a.s.Platform.PlayerAPI.play({uri:pinId},{},{});assert.deepEqual(a.calls,[pirate,pinId]);
 const localOnDemand=[];
 let prepares=0;
 a=await setup("pirate",localOnDemand,null,[],(url,options)=>{
   assert.equal(new URL(url).searchParams.get("id"),"123382745");assert.equal(options.method,"POST");
   if(++prepares===1)return {status:202};
   localOnDemand.push({uri:pirate});return {status:204};
 });
 a.queue.nextTracks=[];await a.toggle(true);assert.equal(prepares,0);assert(a.click());
 await new Promise(r=>setTimeout(r,760));assert.equal(prepares,3);assert.deepEqual(a.calls,[pirate]);
 const geometry=vm.runInNewContext(code.slice(code.indexOf("  function starPlacement("),code.indexOf("  function updateReplacement("))+";starPlacement");
 assert.equal(JSON.stringify(geometry({left:133,right:270,top:15,bottom:29},{right:290},304)),JSON.stringify({x:274,y:22}));
 assert.equal(geometry({left:133,right:290,top:15,bottom:29},{right:290},300),null);
 assert(!code.includes("cursor:help"));assert(!code.includes("replaced.title="));
 const src17="spotify:track:2H2ekprtLWD4djsHw7Aa2Q", row16=id("C"),row18=id("S");
 const rr17={contextTrack:{uri:src17,uid:"RR-17",metadata:{title:"your love",artist_name:"9mice",duration_ms:"120000",is_explicit:"true"}},provider:"context",blocked:[],removed:[]};
 const rr18={contextTrack:{uri:row18,uid:"RR-18",metadata:{title:"sugar",artist_name:"9mice"}},provider:"context"};
 // Manual Next before the automatic tick. The mock button records native Next.
 a=await setup(false,[{uri:file}]);a.queue.nextTracks=[rr17,rr18];await a.toggle(true);
 assert(a.click("control-button-skip-forward"));await wait();
 assert.equal(a.calls.length,2);assert.equal(a.calls[1],"original");
 assert.equal(a.calls[0].nextTracks[0].contextTrack.uri,file);
 assert.equal(a.calls[0].nextTracks[1],rr18);
 // A queue edit while Next is pending must never skip the newly selected song.
 a=await setup(false,[{uri:file}]);a.queue.nextTracks=[rr17,rr18];await a.toggle(true);
 assert(a.click("control-button-skip-forward"));a.queue.nextTracks=[rr18];await wait();assert.equal(a.calls.length,0);
 // A delayed setQueue must be undone when the toggle went off during the write.
 a=await setup(false,[{uri:file}]);a.queue.nextTracks=[rr17,rr18];await a.toggle(true);
 let finishWrite;const client=a.s.Platform.PlayerAPI._queue._client,apply=client.setQueue;
 client.setQueue=async q=>{client.setQueue=apply;await new Promise(r=>finishWrite=r);await apply(q)};
 a.playing(true);a.tick();await wait();await a.toggle(false);finishWrite();await wait();
 assert.equal(a.queue.nextTracks[0],rr17);assert.equal(a.queue.nextTracks[1],rr18);
 console.log("OK early Next, changed queue, disable during write");
 a=await setup(false,[{uri:file}]);a.s.Player.data.item.uri=row16;a.queue.nextTracks=[rr17,rr18];a.playing(true);
 await a.toggle(true);a.playing(true);a.tick();await wait();
 assert.equal(a.queue.nextTracks[0].contextTrack.uri,file);
 assert.equal(a.queue.nextTracks[0].contextTrack.uid,"RR-17");
 assert.equal(a.queue.nextTracks[1],rr18);
 a.s.Player.data.item.uri=file;a.queue.nextTracks=[rr18];a.tick();await wait();assert(!a.elements["um-track-replaced"].hidden);
 assert.equal(a.queue.nextTracks[0],rr18);
 a=await setup(false,[{uri:file}]);a.s.Player.data.item.uri=row16;a.queue.nextTracks=[rr17,rr18];await a.toggle(true);a.playing(true);a.tick();await wait();assert.equal(a.queue.nextTracks[0].contextTrack.uri,file);
 await a.toggle(false);assert.equal(a.queue.nextTracks[0],rr17);assert.equal(a.queue.nextTracks[1],rr18);
 a=await setup(false,[{uri:file}]);a.s.Player.data.item.uri=row16;
 const raw={queueRevision:"28",nextTracks:[rr17,rr18],prevTracks:[]};
 a.s.Queue={items:[]};a.s.Platform.PlayerAPI._queue.getInternalQueue=()=>raw;
 a.s.Platform.PlayerAPI._queue._client.setQueue=async body=>{assert.equal(body.queueRevision,28n);a.calls.push(body);Object.assign(raw,body)};
 await a.toggle(true);a.playing(true);a.tick();await wait();
 assert.equal(raw.nextTracks[0].contextTrack.uri,file);assert.equal(raw.nextTracks[1],rr18);
 await a.toggle(false);assert.equal(raw.nextTracks[0],rr17);
 a=await setup();
 a.s.Player.data.item={uri:id("A"),metadata:{title:"Example",artist_name:"Performer",image_url:"spotify:image:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}};
 a.playing(true);a.reportNow();await wait();
 assert.equal(a.nowReports.at(-1).title,"Example");assert.equal(a.nowReports.at(-1).artist,"Performer");
 assert.equal(a.nowReports.at(-1).artwork,"https://i.scdn.co/image/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
 assert.equal(a.nowReports.at(-1).playing,true);assert.equal(a.nowReports.at(-1).replaced,false);
 a.playing(false);a.reportNow();await wait();assert.equal(a.nowReports.at(-1).playing,false);
 a.s.Player.data.item=null;a.reportNow();await wait();assert.equal(a.nowReports.at(-1).title,"");
 const topSingle={querySelectorAll:()=>[{pathname:"/album/5J6ZJjNjEQgqjE2qzft6Ub",textContent:"your love"}]};
 a=await setup(false,[{uri:file}],topSingle);a.s.Platform.History={location:{pathname:"/search/your%20love"}};a.queue.nextTracks=[];await a.toggle(true);
 assert(a.click("play-button"));await wait();assert.deepEqual(a.calls,[file]);
 a=await setup(false,[{uri:file}]);a.queue.nextTracks=[];await a.toggle(true);
 await a.s.Platform.PlayerAPI.play({uri:"spotify:playlist:"+id("R").slice(-22)},{},{skipTo:{itemUri:"spotify:track:2H2ekprtLWD4djsHw7Aa2Q",itemIndex:16}});
 assert.deepEqual(a.calls,["spotify:playlist:"+id("R").slice(-22)]);
 console.log("OK your love search uses Narcotic and playlist selection retains context");
 console.log("OK Spotify now playing reports live and paused, also with replacement off");
 console.log("OK modern queue: public summary lacks a revision, write native BigInt, preserve order");
 console.log("OK RR 16 → replacement in same slot 17 → unchanged 18; disabling restores pending original");
 console.log("OK right-of-title overlay hides if cramped, no native help cursor or tooltip");
 console.log("OK one on-demand ID, index refresh, no download at toggle");
 console.log("OK exact displayed title, switch off restores it, native direct Play");
 console.log("OK search result Play, unrelated ID ignored, autoplay queue and confirmed badge");
 console.log("OK album Play and exact artist row without a track link");
 console.log("OK real Now Playing shape and resume from paused original");
 console.log("OK exact Spotify ID -> FkCensor 123382745, Play and queue, rejected wrong file");
 console.log("OK 9mice explicit alias, local Play and queue, duration guard, no Spotify search and fallback");
 console.log("OK toggle, Play, Next, native fallback, queued replacement, history/order/UID, stale revision, off in flight");
})()
