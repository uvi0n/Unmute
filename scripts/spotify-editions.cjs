const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const sandbox={setTimeout,clearTimeout,AbortSignal};
vm.runInNewContext(fs.readFileSync('internal/app/unmute-spotify.js','utf8').replace('start(120);',
 'on=true;seen=stamp();globalThis.t={applyCatalog,horizon,pinned,acceptMatch,prepareURL,bestCover,catalog,credits};'),sandbox);
const {pinned,acceptMatch,prepareURL,bestCover,catalog,credits}=sandbox.t;
const id=n=>'spotify:track:'+(n+'').padStart(22,'Z');
let accepted=0,ambiguous=0,checked=0;
for(const [i,row] of catalog.entries()){
 const names=row[5]||credits[row[0]];
 if(!names)continue;
 const uri=id(i);
 const [title,artist,...guests]=names;
 const labels=[title,artist,...guests.reverse()];
 assert(!acceptMatch(uri,[title+' (Unmute test remix)',artist,...guests],row[3]));
 assert(!acceptMatch(uri,[title,'Unknown artist xyz',...guests],row[3]));
 checked++;
 if(acceptMatch(uri,labels,row[3])){
   assert.equal(pinned.get(uri),row[0]);
   const query=new URL(prepareURL(row[0],uri)).searchParams;
   if(query.has('labels'))assert.equal(query.get('labels'),JSON.stringify(names));
   accepted++;
 }else ambiguous++;
}
const url='https://i.scdn.co/image/';
assert.equal(bestCover({coverArt:{sources:[{url:url+'abc',width:64},{url:'http://example.org',width:900},{url:url+'def',width:640}]}}),url+'def');
console.log('PASS edition tests',checked,'accepted',accepted,'unresolved',ambiguous,'reject remix + wrong artist, largest trusted cover');

const newTrack='A'.repeat(22),extra='spotify:track:'+newTrack;
sandbox.t.applyCatalog({revision:2,additions:[['9876543210','Example','Artist',133100,133000,newTrack]]});
assert.equal(pinned.get(extra),'9876543210');
assert.equal(new URL(prepareURL('9876543210',extra)).searchParams.get('spotifyId'),newTrack);
sandbox.t.applyCatalog({revision:1,additions:[['9876543211','Other','Artist',133100,133000,newTrack]]});
assert.equal(pinned.get(extra),'9876543210');
const player={Player:{getProgress:()=>1500,data:{item:{uri:id(33333)}}}};
assert.equal(sandbox.t.horizon(player),4);player.Player.data.item.uri=id(33334);
assert.equal(sandbox.t.horizon(player),6);
console.log('PASS dynamic catalog, older revision ignored and adaptive skip horizon');
