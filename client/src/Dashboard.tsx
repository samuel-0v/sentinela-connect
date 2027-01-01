import {Signal,ServiceHealth,type Service} from './Diagnostics';
import {useEffect,useState} from 'react';
import {Battery, BatteryCharging, BatteryWarning, CloudCheck, CloudOff, CloudUpload, Clock3, HardDrive, MemoryStick, Radio, RefreshCw, Settings2, Timer, VideoOff} from 'lucide-react';
import type {Device} from './Cameras';
import {BatteryChart,type Sample} from './BatteryChart';
import {api} from './api';

type Capacity={total:number;free:number};
type Charge=Sample & {rate:number|null};
type Summary={services?:Service[];batteryHistory:Sample[];battery:Charge|null;storage:Capacity|null;memory:Capacity|null;uptime:number;android:boolean};
type Open=(page:'live'|'playback'|'cameras',id?:string)=>void;
const time=(at:number|string)=>new Date(at).toLocaleTimeString('pt-BR',{hour12:false,timeZone:'America/Sao_Paulo'});
const gb=(n:number)=>(n/2**30).toLocaleString('pt-BR',{maximumFractionDigits:1})+' GB';
function uptime(seconds:number){
  const minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60);
  if(hours>=24)return Math.floor(hours/24)+' d '+hours%24+' h';
  return hours?hours+' h '+minutes%60+' min':minutes?minutes+' min':'Menos de 1 min';
}

function Snapshot({id,cycle}:{id:string;cycle:number}){
  const [frame,setFrame]=useState<{url:string;at:number}|null>();
  useEffect(()=>{
    const abort=new AbortController();
    const {signal}=abort;
    async function load(){
      try{
        const response=await fetch('/api/dashboard/'+encodeURIComponent(id)+'/frame',{cache:'no-store',signal});
        const at=Number(response.headers.get('X-Frame-Time'));
        if(!response.ok||!at||!response.headers.get('Content-Type')?.startsWith('image/'))throw Error();
        const blob=await response.blob();
        if(!signal.aborted)setFrame({url:URL.createObjectURL(blob),at});
      }catch{if(!signal.aborted)setFrame(null)}
    }
    void load();
    return ()=>abort.abort();
  },[id,cycle]);
  useEffect(()=>()=>{if(frame)URL.revokeObjectURL(frame.url)},[frame]);
  return frame?<><img src={frame.url} alt="" onError={()=>setFrame(null)}/><time dateTime={new Date(frame.at).toISOString()}>Prévia das {time(frame.at)}</time></>:
    <span className="no-frame"><VideoOff size={27}/>{frame===null?'Sem prévia recente':'Buscando prévia…'}</span>;
}

function CameraTile({camera:d,cycle,open,stale}:{camera:Device;cycle:number;open:Open;stale:boolean}){
  const Upload=stale||!d.drive?CloudOff:d.pending||d.unsent?CloudUpload:CloudCheck;
  const sync=stale?'Drive sem atualização':!d.drive?'Drive não configurado':d.pending?d.pending+(d.pending===1?' bloco pendente':' blocos pendentes'):
    d.unsent?d.unsent+(d.unsent===1?' trecho a enviar':' trechos a enviar'):d.lastUpload?'Drive atualizado às '+time(d.lastUpload):'Drive sem envios';
  const source=d.source==='rtsp'?' · RTSP':d.source==='yoosee'?' · Yoosee':'';
  const state=stale?'Sem atualização':d.recording?'Gravando'+source:d.active?'Conectando':'Pausada';
  return <article className="camera-tile">
    <button className="recent-shot" aria-label={'Abrir '+d.name+' ao vivo'} onClick={()=>open('live',d.id)}>
      <Snapshot id={d.id} cycle={cycle}/>
      <span className={'shot-state '+(!stale&&d.recording?'recording':'')}><i/>{state}</span>
    </button>
    <div className="tile-details">
      <div><h2>{d.name}</h2>
        <Signal device={d} stale={stale}/>
        <span className={'tile-sync '+(stale||d.pending||d.unsent||!d.drive?'waiting':'')} title={d.lastUpload?'Último envio às '+time(d.lastUpload):undefined}>
          <Upload size={16}/>{sync}
        </span>
      </div>
      <div className="tile-links">
        <button onClick={()=>open('playback',d.id)} aria-label={'Gravações de '+d.name}><Clock3 size={17}/>Gravações</button>
        <button className="watch-now" onClick={()=>open('live',d.id)} aria-label={'Ver '+d.name+' ao vivo'}><Radio size={18}/>Ao vivo</button>
      </div>
    </div>
  </article>;
}

function Resource({label,value,ram=false}:{label:string;value:Capacity|null;ram?:boolean}){
  const Icon=ram?MemoryStick:HardDrive;
  const used=value?Math.round(100*(value.total-value.free)/value.total):0;
  return <div className="health-item"><dt><Icon size={18}/>{label}</dt>
    <dd>{value?<><strong>{gb(ram?value.total-value.free:value.free)}</strong> {ram?'em uso':'livres'} de {gb(value.total)}
      <meter min={0} max={100} value={used} aria-label={label+' em uso'} /></>:'Indisponível'}</dd>
  </div>;
}
function BatteryStatus({charge}:{charge:Charge|null}){
  const low=charge&&((!charge.plugged&&charge.percent<=20)||(charge.temperature??0)>=45);
  const minutes=charge?.rate&&!charge.plugged?Math.round(charge.percent/charge.rate*60):null;
  const Icon=charge?.plugged?BatteryCharging:low?BatteryWarning:Battery;
  return <div className={'health-item battery-item'+(low?' low':'')}>
    <dt><Icon size={18}/>Bateria</dt>
    <dd>{charge?<><strong>{charge.percent}%</strong> {charge.plugged?'Na tomada':'Fora da tomada'}
      <meter min={0} max={100} value={charge.percent} aria-label="Carga da bateria" />
      <small>{charge.rate?'Consumo de '+charge.rate.toLocaleString('pt-BR',{maximumFractionDigits:1})+'% por hora':charge.plugged?'Energia conectada':'Estimando consumo…'}</small>
      {minutes!==null&&<small>Autonomia estimada · {Math.floor(minutes/60)} h {minutes%60} min</small>}
      <small>{charge.temperature!=null?charge.temperature.toLocaleString('pt-BR')+' °C · ':''}Leitura às {time(charge.at)}</small></>:<>Sem leitura<small>Verifique o Termux:API</small></>}</dd>
  </div>
}

export function Dashboard({devices,stale,reload,open}:{devices:Device[];stale:boolean;reload:()=>Promise<void>;open:Open}){
  const [cycle,setCycle]=useState(0);
  const [summary,setSummary]=useState<Summary|null>();
  const [refreshing,setRefreshing]=useState(false);
  useEffect(()=>{
    function tick(){if(!document.hidden)setCycle(n=>n+1)}
    const timer=window.setInterval(tick,60000);
    document.addEventListener('visibilitychange',tick);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',tick)};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    api<Summary>('/api/dashboard',{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted)setSummary(data);
    }).catch(()=>{if(!controller.signal.aborted)setSummary(null)});
    return ()=>controller.abort();
  },[cycle]);
  async function refresh(){
    setRefreshing(true);setCycle(n=>n+1);
    try{await reload()}finally{setRefreshing(false)}
  }
  const count=devices.filter(d=>d.recording).length;
  const allRecording=!stale && devices.length>0 && count===devices.length;
  const recordingStatus=stale?'Atualização indisponível':
    !devices.length?'Consultando câmeras…':
    allRecording?count+(count===1?' câmera gravando':' câmeras gravando'):
    count+' de '+devices.length+' gravando';
  return <main className="overview">
    <div className="home-heading">
      <div><h1>Minha casa</h1><p className={allRecording?'all-recording':undefined}>{recordingStatus}</p></div>
      <button className="icon-action" aria-label="Atualizar painel" title="Atualizar painel" disabled={refreshing} onClick={()=>void refresh()}><RefreshCw size={18}/></button>
      <button className="manage-home" aria-label="Gerenciar câmeras" title="Gerenciar câmeras" onClick={()=>open('cameras')} disabled={!devices.length}><Settings2 size={18}/><span>Gerenciar</span></button>
    </div>
    <div className="camera-grid">{devices.map(d=><CameraTile key={d.id} camera={d} cycle={cycle} open={open} stale={stale}/>)}</div>
    <section className="home-health" aria-labelledby="health-title">
      <h2 id="health-title">{summary?.android?'Gravador Android':'Gravador local'}</h2>
      {summary===undefined?<p>Consultando o aparelho…</p>:summary===null?<p>Dados do aparelho indisponíveis.</p>:
      <dl>
        {summary.android&&<BatteryStatus charge={summary.battery}/>}
        <Resource label="Armazenamento" value={summary.storage}/>
        <Resource label="Memória" value={summary.memory} ram/>
        <div className="health-item"><dt><Timer size={18}/>Painel ativo há</dt><dd><strong>{uptime(summary.uptime)}</strong></dd></div>
      </dl>}
      {summary?.services&&<ServiceHealth rows={summary.services} devices={devices}/>}
      {summary?.android&&<details className="battery-history"><summary>Histórico da bateria</summary><BatteryChart samples={summary.batteryHistory??[]}/></details>}
    </section>
  </main>;
}
