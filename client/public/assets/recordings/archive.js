import {recordingTools} from './exports.js?v=251';
import {mobilePlayer} from './mobile.js?v=230';
import { calendar } from './calendar.js?v=220';
import { neighbour, receive } from './playback.js';
import { RangeSource } from './media.js';
import { createPlayer, pref, store } from './player.js?v=240';
import { localDate, clock, hm, shift, timeline, readClips, offsetAt } from './timeline.js?v=220';

  const el = id => document.getElementById(id);
const camera=el('camera'), day=el('day'), remember=el('remember');
day.value=day.max=localDate(Date.now());
const status=text=>{el('status').textContent=text};
const local=new URLSearchParams(location.search).get('source')==='local';
const source=local?'local':'drive';
const send=(type,extra={})=>window.parent.postMessage({type,source,camera:camera.value,...extra},location.origin);
const validCamera=id=>/^[a-z][a-z0-9_-]{0,31}$/.test(id);
const theme=()=>document.documentElement.classList.toggle('dark',parent.document.documentElement.dataset.theme==='dark');
theme();
const observer=new MutationObserver(theme);
observer.observe(parent.document.documentElement,{attributes:true,attributeFilter:['data-theme']});
let noticeTimer;
function notify(text){
  el('info').textContent=text;
  const notice=el('notice');
  clearTimeout(noticeTimer);
  notice.hidden=!text||!mobile.expanded();
  notice.textContent=notice.hidden?'':text;
  if(!notice.hidden)noticeTimer=setTimeout(()=>notice.hidden=true,3500);
}
const player=createPlayer({progress,ended,jump,failure,notify,changeCamera});
const mobile=mobilePlayer(player,notify);
const rail=timeline(el('timeline'),(clip,t)=>choose(clip,t,true),thumbnail);
const actions=recordingTools({player,notify,fileSource,listDay,
  current:()=>({file:currentFile(),files,time:point,camera:selectedCamera,mode}),
  visit(id,t){
    const clip=id===selectedCamera&&day.value===localDate(t)&&clips.find(c=>c.start<=t&&t<c.end);
    if(clip)choose(clip,t,true);
    else{
      camera.value=id;day.value=localDate(t);
      loadDay(true,t,true);
    }
    el('archive').scrollIntoView();
  }
});
const picker=calendar(el('pickDay'),day,camera,availableDays,()=>loadDay(true));
let connected=true,request,refreshTimer;
let selected,clips=[],files=[],media,warm,point,mode='original',lastWrite=0,watched=false;
let selectedCamera='',movingDay=false;
remember.checked=pref('remember',false)===true;
const marks=()=>pref('marks',{});
const currentFile=()=>selected?.file;
function save(force=false){
  if(!watched||!remember.checked||!selected||mode!=='original'||!player.ready()||!Number.isFinite(point))return;
  if(!force&&Date.now()-lastWrite<5000)return;
  const saved=marks();
  saved[selectedCamera]=Math.floor(point);
  store('marks',saved);lastWrite=Date.now();resumeButton();
}
function resumeButton(){
  const row=document.querySelector('.resume');
  const parent=el('screen').hidden?el('emptyResume'):document.querySelector('.watch');
  parent.append(row,document.querySelector('.alternate'));
  const t=marks()[camera.value];
  const btn=el('continue');
  btn.hidden=!remember.checked||!Number.isFinite(t)||t>Date.now()||t<=0;
  if(btn.hidden)return;
  btn.textContent='Continuar · '+localDate(t).slice(5).split('-').reverse().join('/')+' '+clock(t);
  btn.onclick=()=>{day.value=localDate(t);loadDay(true,t,true)};
}
remember.onchange=()=>{
  store('remember',remember.checked);
  if(remember.checked)save(true);else store('marks',null);
  resumeButton();
};
function cancelWarm(){warm?.ctrl.abort();warm=null}
function stopMedia(){
  media?.ctrl.abort();media=null;player.close();
}
function clearPlayer(cross=false,switching=false){
  mobile.closePip();el('cameraTitle').textContent='';
  save(true);stopMedia();cancelWarm();selected=null;point=undefined;watched=false;
  el('clock').textContent='';
  el('continue').hidden=true;el('continue').textContent='';el('continue').onclick=null;
  files=[];clips=[];rail.clear();el('screen').hidden=!cross&&!switching;
  if(switching)player.message('Abrindo outra câmera…');
  if(cross)player.message('Consultando o próximo dia…');
  el('times').replaceChildren();notify('');
  if(!cross&&!switching)exitFull();
}
function exitFull(){
  mobile.reset();
}
function logout(message){
  connected=false;
  request?.abort();clearTimeout(refreshTimer);picker.clear();clearPlayer();camera.replaceChildren();
  actions.reset(false);observer.disconnect();status(message);
}
async function json(url,signal){
  const response=await fetch(url,{signal,cache:'no-store',credentials:'same-origin'});
  if(!response.ok)throw Error(String(response.status));
  return response.json();
}
// A preview uses its own cursor and abort signal. Reuse already-read pages
// without moving the main decoder or borrowing its authorization lifetime.
async function thumbnail(clip,t,host,signal){
  if(!connected||!clip.file.size||document.hidden)throw Error('unavailable');
  const job=fileSource(clip.file,true);
  signal.addEventListener('abort',()=>job.ctrl.abort(),{once:true});
  const active=media?.id===clip.file.id?media:warm?.id===clip.file.id?warm:null;
  if(active)for(const [key,page] of active.source.cache)job.source.cache.set(key,page);
  await player.thumbnail(job.source,offsetAt(clip,t),host,signal);
}
function fileSource(file,previewOnly=false,report){
  const ctrl=new AbortController();
  let received=0,reads=0;
  const url=file.url;
  async function download(start,end){
    if(previewOnly&&(start==null||++reads>6))throw Error('preview-limit');
    const headers={};
    if(start!=null)headers.Range='bytes='+start+'-'+end;
    for(let attempt=0;attempt<2;attempt++){
      if(ctrl.signal.aborted)throw Error('cancelled');
      const attemptCtrl=new AbortController();
      const abort=()=>attemptCtrl.abort();
      ctrl.signal.addEventListener('abort',abort,{once:true});
      const timeout=setTimeout(abort,start==null?120000:30000);
      try{
        const res=await fetch(url,{headers,signal:attemptCtrl.signal,cache:'no-store',referrerPolicy:'no-referrer'});
        if(res.ok&&(start==null||res.status===206)){
          if(start==null){
            const blob=await receive(res,file.size,(bytes,total)=>{
              report?.(bytes,total);
              if(media?.ctrl===ctrl)player.busy('Baixando arquivo',bytes,total);
            });
            return {ok:true,blob:()=>blob};
          }
          const bytes=await res.arrayBuffer();
          received+=bytes.byteLength;
          if(media?.ctrl===ctrl&&!player.ready())player.busy('Lendo gravação',received);
          return {status:res.status,headers:res.headers,arrayBuffer:()=>bytes};
        }
        if(res.status<500||attempt)return res;
        await res.body?.cancel();
      }catch(e){if(attempt||ctrl.signal.aborted)throw e}
      finally{clearTimeout(timeout);ctrl.signal.removeEventListener('abort',abort)}
      await new Promise(resolve=>setTimeout(resolve,500));
    }
  }
  return {id:file.id,ctrl,source:new RangeSource(file.size,download,ctrl.signal),download};
}
function preview(){
  save(true);
  send('compatibility',{day:day.value,time:point});
}
function failure(error){
  if(!selected||!media)return;
  if(error.message==='401')return logout('Sessão expirada. Entre novamente.');
  const file=currentFile();
  const whole=media.whole;
  stopMedia();cancelWarm();exitFull();
  if(error.message==='no-range'){
    const mb=file.size?' ('+Math.ceil(file.size/1e6)+' MB)':'';
    player.message('Leitura parcial indisponível.',[['Abrir arquivo inteiro'+mb,()=>original(false,true)],['Player de compatibilidade',()=>preview()]]);
    return;
  }
  const messages={
    start:'O Original não iniciou neste navegador.',
    decode:'Não foi possível decodificar o Original.',
    seek:'Não foi possível ir até este horário.',
    duration:'Duração do arquivo indisponível.',
    player:'O módulo de reprodução não carregou.',
    timeout:'A gravação demorou para abrir.',
    '403':'Acesso ao arquivo negado.',
    '404':'Arquivo não encontrado.',
    '429':'Limite de leitura do Drive atingido.'
  };
  const actions=[['Tentar Original de novo',()=>original(false,whole)]];
  if(!whole&&file.size>0&&!['403','404','429'].includes(error.message))
    actions.push(['Abrir inteiro ('+Math.ceil(file.size/1e6)+' MB)',()=>original(false,true)]);
  player.message(messages[error.message]||'Falha na leitura do Original.',actions);
  notify((error.code?'Original 3.2 · '+error.code+'. ':'')+'Você também pode escolher o player de compatibilidade.');
}
async function original(auto=false,whole=false){
  if(!selected||!connected)return;
  const file=currentFile();
  // At a continuous boundary keep the last few pages for an immediate rewind.
  const previous=auto&&warm?.id===file.id&&warm.ahead&&media&&!media.whole&&
    files[files.indexOf(file)-1]?.id===media.id ? media : null;
  if(previous){media=null;player.close()}else stopMedia();
  notify('');
  if(warm?.id===file.id&&!warm.ctrl.signal.aborted){media=warm;warm=null}
  else {cancelWarm();media=fileSource(file)}
  if(previous){warm=previous;warm.ahead=false}
  const job=media;job.whole=whole;
  if(!player.prepared(job.source))player.busy(whole?'Baixando arquivo completo…':'Preparando gravação…');
  let source=job.source;
  if(!(file.size>0)&&!whole)return failure(Error('no-range'));
  if(whole){
    try{
      const res=await job.download();
      if(!res.ok)throw Error(String(res.status));
      const blob=await res.blob();
      if(job!==media)return;
      if(!blob.size||file.size&&blob.size!==file.size)throw Error('incomplete');
      source=new File([blob],'video.mkv',{type:'video/x-matroska'});
    }catch(e){if(media===job)failure(e);return}
  }
  await player.load(source,offsetAt(selected,point),auto);
}
el('preview').onclick=preview;
el('live').onclick=()=>send('live');
function highlight(){
  const list=el('times');
  list.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const btn=Array.from(list.children).find(b=>b.dataset.id===currentFile()?.id);
  if(btn){
    btn.setAttribute('aria-current','true');
    if(btn.offsetTop<list.offsetTop+list.scrollTop||btn.offsetTop+btn.offsetHeight>list.offsetTop+list.scrollTop+list.clientHeight)
      list.scrollTop=btn.offsetTop-list.offsetTop;
  }
}
function choose(clip,t=clip.start,auto=false,keepPreview=false){
  const same=currentFile()?.id===clip.file.id;
  const samePlayer=same&&player.ready();
  if(!same){save(true);watched=false;lastWrite=0}
  selected=clip;selectedCamera=camera.value;point=t;
  if(warm&&same&&(warm.ahead?clip.file.end-t>48000:t-clip.file.start>12000))cancelWarm();

  el('cameraTitle').textContent=camera.selectedOptions[0].textContent;
  rail.move(t,true);highlight();notify('');
  if(samePlayer){player.message('');player.seek(offsetAt(clip,t),auto)}
  else original(auto);
}
function progress(seconds,duration,playing){
  if(!selected||mode!=='original')return;
  const file=currentFile();
  const row=file.clips.findLast?.(c=>c.offset<=seconds+.001)||
    [...file.clips].reverse().find(c=>c.offset<=seconds+.001)||file.clips[0];
  if(playing&&row!==selected&&row.start-selected.end>2500)
    notify('Intervalo sem gravação. Reprodução retomada às '+clock(row.start)+'.');
  selected=row;
  point=Math.min(row.end-1,row.start+Math.max(0,seconds-row.offset)*1000);
  player.stamp(point);rail.move(point);
  if(!playing)return;
  watched=true;save();
  const target=document.hidden?null:neighbour(files,file,seconds,duration,Number(el('speed').value),navigator.connection);
  if(warm&&warm.id!==target?.file.id)cancelWarm();
  if(!target||warm)return;
  const job=warm=fileSource(target.file);
  job.ahead=target.ahead;
  const {source}=job;
  const last=Math.floor((source.size-1)/source.chunk);
  if(last<2)return; // Don't fetch an entire short recording speculatively.
  // The previous file only needs its header and final seek index.
  const load=target.ahead
    ? player.prepare(source)
    : Promise.all([source.part(0),source.part(last)]);
  load.catch(()=>{if(warm===job)job.ctrl.abort()});
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelWarm()});
function jump(seconds){
  if(!selected||!player.ready())return;
  const t=point+seconds*1000;
  const clip=clips.find(c=>c.start<=t&&t<c.end);
  if(clip)choose(clip,t,player.active());
  else notify('Sem trecho às '+clock(t)+'. Escolha outro horário.');
}
function ended(){
  if(!selected)return;
  const file=currentFile(),next=files[files.indexOf(file)+1];
  const last=file.clips.at(-1).end;
  if(next){
    const first=next.clips[0];
    if(Math.abs(first.start-last)<=2500)choose(first,first.start,true);
    else {
      exitFull();
      player.message('Intervalo sem gravação.',[['Continuar às '+clock(first.start),()=>choose(first,first.start,true)]]);
    }
  }else if(day.value<localDate(Date.now())&&!movingDay){
    day.value=shift(day.value,1);loadDay(true,last,true,true);
  }else {mobile.closePip();notify('Fim das gravações disponíveis.')}
}
function renderList(){
  const list=el('times');
  const old=new Map([...list.children].map(b=>[b.dataset.id,b]));
  let next=list.firstChild;
  for(const file of [...files].reverse()){
    const btn=old.get(file.id)||document.createElement('button');
    old.delete(file.id);btn.dataset.id=file.id;
    btn.textContent=hm(file.start)+' – '+hm(file.end);
    btn.onclick=()=>choose(file.clips[0],file.clips[0].start,player.active(),true);
    if(btn!==next)list.insertBefore(btn,next);next=btn.nextSibling;
  }
  for(const btn of old.values())btn.remove();
  highlight();
}
async function availableDays(id,signal,add){
  const result=await json('/api/archive?'+new URLSearchParams({camera:id,source}),signal);
  add(result.days);
}
async function listDay(date,id,signal){
  const result=await json('/api/archive?'+new URLSearchParams({day:date,camera:id,source}),signal);
  return result.files.filter(f=>/^[\w-]+$/.test(f.id)&&f.end>f.start).map(f=>{
    const url=local?'/api/archive/local/'+encodeURIComponent(id)+'/'+f.id+'.mkv':'/api/media/original/'+f.id+'.mkv';
    const file={local,id:f.id,start:f.start,end:f.end,size:f.size,url,
      description:JSON.stringify({version:2,clips:f.clips})};
    file.clips=readClips(file);delete file.description;
    return file;
  });
}
function changeCamera(direction){
  if(!selected||camera.length<2||!player.ready())return;
  camera.selectedIndex=(camera.selectedIndex+direction+camera.length)%camera.length;
  return loadDay(true,point,player.active(),false,true);
}
async function loadDay(reset=false,target,auto=false,cross=false,switching=false){
  if(el('archive').hidden)return;
  clearTimeout(refreshTimer);request?.abort();
  if(reset)clearPlayer(cross,switching);
  if(!selected&&!cross)resumeButton();
  const date=day.value,id=camera.value;
  send('selected');
  day.max=localDate(Date.now());picker.sync();
  if(!connected||!/^\d{4}-\d\d-\d\d$/.test(date)||date>day.max)return status('Escolha uma data até hoje.');
  if(!validCamera(id))return status('Escolha uma câmera.');
  request=new AbortController();
  const {signal}=request;
  const name=camera.selectedOptions[0].textContent;
  el('today').setAttribute('aria-pressed',String(date===day.max));
  el('yesterday').setAttribute('aria-pressed',String(date===shift(day.max,-1)));
  if(!selected)status('Consultando gravações…');
  movingDay=cross;
  try{
    const result=await listDay(date,id,signal);
    if(signal.aborted)return;
    picker.update(id,date,result.length>0);
    if(!result.length){clearPlayer();resumeButton();return status(name+' · Nenhuma gravação disponível nesta data.')}
    const kept=result.find(f=>f.id===currentFile()?.id);
    if(!kept&&selected)clearPlayer();
    files=result;clips=files.flatMap(f=>f.clips);
    el('screen').hidden=false;
    renderList();resumeButton();
    if(kept){
      selected=kept.clips.find(c=>c.start<=point&&point<c.end)||kept.clips[0];
      rail.update(clips);
    }else{
      const exact=clips.find(c=>c.start<=target&&target<c.end);
      const clip=exact||(cross?clips[0]:target!=null?clips.find(c=>c.start>=target):null)||files.at(-1).clips[0];
      const t=exact?target:clip.start;
      rail.set(clips,date,t);
      const gap=target!=null&&!exact&&(!cross||Math.abs(clip.start-target)>2500);
      choose(clip,t,auto&&!gap);
      if(gap)exitFull();
      if(gap)notify('Sem gravação às '+clock(target)+'. Trecho disponível às '+clock(t)+'. Toque para assistir.');
    }
    status(name+' · '+files.length+(files.length===1?' gravação':' gravações'));
  }catch(e){
    if(signal.aborted)return;
    if(cross||switching)clearPlayer();
    if(e.message==='401')logout('Sessão expirada. Entre novamente.');
    else status('Não foi possível consultar as gravações. Nova tentativa em um minuto.');
  }finally{
    if(!signal.aborted&&connected){
      movingDay=false;
      refreshTimer=setTimeout(()=>loadDay(),60000);
    }
  }
}
  el('refresh').onclick=()=>loadDay();
  camera.onchange=()=>loadDay(true,point,player.active());
  day.onchange=()=>loadDay(true);
  el('today').onclick=()=>{day.value=localDate(Date.now());loadDay(true)};
  el('yesterday').onclick=()=>{day.value=shift(localDate(Date.now()),-1);loadDay(true)};

for(const key of ['local','drive']){
  el(key).setAttribute('aria-pressed',String(key===source));
  el(key).onclick=()=>{if(key!==source)send('source',{next:key})};
}
window.addEventListener('pagehide',()=>logout(''));
async function init(){
  try{
    const devices=await json('/api/cameras');
    if(!connected)return;
    for(const d of devices)if(validCamera(d.id))camera.add(new Option(d.name,d.id));
    const initial=new URLSearchParams(location.search).get('camera')||sessionStorage.getItem('camera');
    if([...camera.options].some(o=>o.value===initial))camera.value=initial;
    actions.update();
    if(local){
      const result=await json('/api/archive?'+new URLSearchParams({camera:camera.value,source}));
      if(!connected)return;
      day.value=result.days.at(-1)||localDate(Date.now());
    }
    const at=Number(new URLSearchParams(location.search).get('at'));
    if(at>0&&at<=Date.now()){
      day.value=localDate(at);
      await loadDay(true,at);
    }else await loadDay();
  }catch{status('Não foi possível carregar as câmeras. Atualize o painel.')}
}
void init();
