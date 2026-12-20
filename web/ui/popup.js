const $=id=>document.getElementById(id);
async function send(message){
  $('error').textContent='';
  try{const r=await chrome.runtime.sendMessage(message);if(!r?.ok)throw Error()}
  catch{$('error').textContent='Ошибка расширения. Попробуй ещё раз.'}
  await render()
}
async function render(){
  const cfg=await chrome.storage.local.get(['setting:enabled','databaseStatus']);
  for(const key of ['enabled'])$(key).checked=cfg['setting:'+key]!==false;
  const db=cfg.databaseStatus;
  $('db').textContent=db?.count?(db.error?'Сохранённая база · ':'В каталоге · ')+db.count.toLocaleString('ru-RU'):db?.error?'База недоступна':'Загружаем каталог…'
}
for(const key of ['enabled'])$(key).onchange=()=>send({type:'setting',key,value:$(key).checked});
$('refresh').onclick=async()=>{$('refresh').disabled=true;try{await send({type:'refresh'})}finally{$('refresh').disabled=false}};
chrome.storage.onChanged.addListener(render);
render();

const usage=document.createElement('p');
usage.id='session';
$('db').parentElement.after(usage);
async function counts(){
 const {replacements=0}=await chrome.storage.session.get('replacements');
 usage.textContent='Запусков замены за сеанс · '+replacements;
}
chrome.storage.onChanged.addListener((c,k)=>{if(k==='session'&&c.replacements)counts()});
counts();
