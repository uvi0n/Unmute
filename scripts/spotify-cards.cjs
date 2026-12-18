const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true});
 try {
 const p=await b.newPage({viewport:{width:980,height:760}});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route(/^https?:/,r=>r.abort());
 const ids=['2gBm1uTlxF8aSpE5qHVr5y','5zZRjHXwOMFdkDuDAu67HX'];
 const art='https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e023a3b000f0753071eb55f221f';
 await p.setContent('<style>body{background:#121212;color:white;font:18px Arial}a{color:white}section{padding:10px}img{width:50px;height:50px} [data-testid="cover-art-container"]{width:64px;height:64px}</style>'+
 '<section data-testid="top-result-card"><img src="'+art+'"><h2 data-testid="top-result-card-title">Starwars</h2><a href="/artist/3KtiWEUyKC5lgHedcN6y6C">MAYOT</a><button aria-label="Слушать Starwars" data-testid="play-button">Play</button></section>'+
 ['tracklist-row','tracklist-item','queue-track','card','queue-item'].map((role,i)=>'<section data-testid="'+role+'"><a href="/track/'+ids[i%2]+'">Starwars</a></section>').join('')+
 '<section data-testid="tracklist-row" aria-labelledby="spotify:track:5jFVf2UKtN4Ne41vXJLG1z"><span>По классике</span></section>'+
 '<section data-testid="tracklist-row"><span>Starwars</span><a href="/artist/wrong">Другой артист</a> 2:04</section>'+
 '<div data-testid="now-playing-widget-v2"><div data-testid="cover-art-container"></div><div data-testid="context-item-info-title">Starwars</div></div>');
 await p.evaluate(()=>{
  window.requests=[];
  const uri='spotify:local:MAYOT:Unmute+FkCensor+125535667:Starwars:124';
  window.fetch=async u=>{if(u.includes('/prepare'))requests.push(u);return {ok:true,status:204,json:async()=>({protocol:1,enabled:true})}};
  const Player={getDuration:()=>120000,getProgress:()=>0,isPlaying:()=>true,data:{item:{uri:'spotify:track:'+'x'.repeat(22)}},playUri:async()=>{}};
  window.Spicetify={Player,showNotification(){},Platform:{PlayerAPI:{play:async ctx=>{Player.data.item.uri=ctx.pages[0].items[0].uri}},History:{location:{pathname:'/search/Starwars'}},LocalFilesAPI:{getTracks:async()=>[{uri}]}}};
 });
 await p.addScriptTag({path:'internal/app/unmute-spotify.js'});
 await p.waitForTimeout(1400);
 assert.deepEqual(errors,[]);
 assert.equal(await p.locator('.um-catalog-star:visible').count(),7);
 assert.equal(await p.evaluate(()=>requests.length),0);
 await p.hover('button');
 await p.waitForFunction(()=>requests.length===1,null,{timeout:1500});
 assert.equal(await p.evaluate(()=>Spicetify.Player.data.item.uri.startsWith("spotify:local:")),false);
 await p.evaluate(()=>{
   Spicetify.Queue={nextTracks:[{contextTrack:{uri:'spotify:track:2H2ekprtLWD4djsHw7Aa2Q',metadata:{title:'your love',artist_name:'9mice'}}}],prevTracks:[]};
   document.body.insertAdjacentHTML('beforeend','<div id="queue-panel"><div role="treeitem"><span>your love</span><span>9mice</span></div><div role="treeitem"><span>your love</span><span>9mice tribute</span></div></div>');
 });
 await p.waitForSelector('#queue-panel .um-catalog-star',{timeout:2600});
 assert.equal(await p.locator('#queue-panel .um-catalog-star').count(),1);
 await p.click('button');
 await p.waitForSelector('#um-now-playing-cover',{timeout:3500});
 assert.equal(await p.getAttribute('#um-now-playing-cover','src'),art);
 assert.equal(await p.evaluate(()=>new URL(requests[0]).searchParams.get('spotifyId')),ids[1]);
 assert.equal(await p.evaluate(()=>Spicetify.Player.data.item.uri.split(':')[3]),'Unmute+FkCensor+125535667');
 assert.deepEqual(errors,[]);
 console.log('PASS hover prefetch without playback, 7 stars, wrong artist excluded, no-link top card, alias routes to canonical audio, edition artwork');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
