
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script, createContext } from 'node:vm';
import { equal, deepEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';

const baseCode=readFileSync(join('fixtures','baseline-observer.js'),'utf8');
const candCode=readFileSync(join('cmd','LyraAudio','observer.js'),'utf8');
const page=readFileSync(join('cmd','LyraAudio','preview.html'),'utf8');
const command=readFileSync(join('cmd','LyraAudio','main.go'),'utf8');
const node=(...attrs)=>({nodeType:1,hasAttribute:a=>attrs.includes(a)});
const external=node();
const badge=node('data-fkc-badge-fixture');
const ownMenu=node('data-fkc-menuitem');
const ownButton=node('data-fkc-ugc-btn');
const addition=(...nodes)=>({type:'childList',addedNodes:nodes,removedNodes:[]});
const href=()=>({type:'attributes',attributeName:'href',addedNodes:[],removedNodes:[]});
function renderer(code){
 let observer,filter,seq=0,badges=0;
 const jobs=new Map(), clears=[];
 const done={track:0,album:0,playlist:0,shortcut:0};
 const ctx=createContext({
  window:{},document:{body:{}},BADGE_ATTR:'data-fkc-badge-fixture',
  console:{error:(...a)=>clears.push(a.join(' '))},
  setTimeout:(fn,delay)=>{jobs.set(++seq,{fn,delay});return seq;},
  clearTimeout:id=>jobs.delete(id),
  requestAnimationFrame:fn=>{jobs.set(++seq,{fn,delay:-1});return seq;},
  cancelAnimationFrame:id=>jobs.delete(id),
  MutationObserver:class{constructor(cb){observer=cb} observe(_,opts){filter=opts}},
  refreshBadges:()=>{badges++},
  injectTrackMenus:()=>{done.track++},
  injectAlbumMenus:()=>{done.album++},
  injectPlaylistMenus:()=>{done.playlist++},
  injectUncensoredButton:()=>{done.shortcut++}
 });
 new Script(code,{filename:'observer-under-test.js'}).runInContext(ctx);
 const kick=delay=>{
  for(const [id,job] of [...jobs])if(job.delay===delay&&jobs.delete(id))job.fn();
 };
 return {
  send:(...records)=>observer(records),kick, filter,
  clearBootstrap(){kick(-1);kick(80);kick(300);for(const k in done)done[k]=0;badges=0},
  sample:()=>({...done,badges}), scans:()=>Object.values(done).reduce((a,b)=>a+b,0),
  jobs:()=>[...jobs.values()].map(x=>x.delay), errors:()=>clears
 };
}
test('preview package contains isolated renderer code, no native patch or network launch',()=>{
 ok(candCode.includes('function scheduleMenus()')&&!baseCode.includes('function scheduleMenus()'));
 ok(!/(fetch\s*\(|require\(|XMLHttpRequest|<iframe)/.test(candCode));
 ok(page.includes("connect-src 'none'"));
 ok(!/internal\/(launch|ipc|asarpatch|app)|exec\.Command|net\//.test(command));
});
test('menu opens once next visual frame and native href badge logic remains',()=>{
 const r=renderer(candCode);r.clearBootstrap();
 r.send(addition(external));r.send(addition(external));r.send(href());
 equal(r.scans(),0);r.kick(-1);
 deepEqual(r.sample(),{track:1,album:1,playlist:1,shortcut:1,badges:0});
 r.kick(80);r.kick(300);
 equal(r.scans(),4);equal(r.sample().badges,1);equal(r.errors().length,0);
 equal(JSON.stringify(r.filter.attributeFilter),'["href"]');
});
test('own injected items and badges do not recursively rescan menus',()=>{
 const r=renderer(candCode);r.clearBootstrap();
 r.send(addition(badge,ownMenu,ownButton));r.send(addition(ownMenu));
 r.kick(-1);r.kick(80);equal(r.scans(),0);
 r.send(addition(ownMenu,external));
 r.kick(-1);equal(r.scans(),4);
});
test('hidden renderer timer fallback fires once and stale frame is cancelled',()=>{
 const r=renderer(candCode);r.clearBootstrap();
 r.send(addition(external));r.send(addition(external));
 equal(r.jobs().filter(i=>i===80).length,1);
 r.kick(80);r.kick(-1);
 equal(r.scans(),4);equal(r.jobs().filter(i=>i===-1).length,0);
});
test('href-only and removal-only notifications still update badges with no menu scan',()=>{
 const r=renderer(candCode);r.clearBootstrap();
 r.send(href(),{type:'childList',addedNodes:[],removedNodes:[external]});
 r.kick(-1);r.kick(80);r.kick(300);
 equal(r.scans(),0);equal(r.sample().badges,1);
});
test('A/B exact observed implementations: 240 mixed DOM additions in 20 frames',()=>{
 const a=renderer(baseCode),b=renderer(candCode);a.clearBootstrap();b.clearBootstrap();
 for(let frame=0;frame<20;frame++){
  for(let batch=0;batch<12;batch++){
   a.send(addition(external));b.send(addition(external));
  }
  a.kick(-1);b.kick(-1);
 }
 const counts={mutationBatches:240,renderedFrames:20,baselineMenuScans:a.scans(),batchedMenuScans:b.scans(),avoidedMenuScans:a.scans()-b.scans(),observedRealYandexDrag:false};
 console.log(JSON.stringify(counts));
 equal(counts.baselineMenuScans,960);equal(counts.batchedMenuScans,80);
});

