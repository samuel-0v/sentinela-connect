import {useEffect,useState} from 'react';
import type {Device} from './Cameras';

type Source='rtsp'|'yoosee';
const names={rtsp:'RTSP',yoosee:'Yoosee'};
const causes={camera:'Câmera indisponível',session:'Sessão Yoosee expirada',network:'Falha de rede ou acesso à internet',storage:'Falha no armazenamento',unknown:'Causa desconhecida'};
type Reason=keyof typeof causes;
export type ConnectionInfo={last?:number;stopped?:boolean;source?:Source;retryAt?:number;next?:Source;reason:Reason;
  gaps:{paused?:boolean;start:number;end?:number;source:Source;returned?:Source;reason:Reason}[]};
const format=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'medium'});
function duration(ms:number){
  const s=Math.max(0,Math.floor(ms/1000));
  return s>=3600?Math.floor(s/3600)+' h '+Math.floor(s%3600/60)+' min':s>=60?Math.floor(s/60)+' min '+s%60+' s':s+' s';
}

export function Signal({device:d,stale}:{device:Device;stale:boolean}){
  const c=d.connection;
  if(stale||!d.active||d.recording||!c||c.stopped||!d.observedAt)return null;
  return <Elapsed info={c} observedAt={d.observedAt} key={d.observedAt}/>;
}
function Elapsed({info,observedAt}:{info:ConnectionInfo;observedAt:number}){
  const [start]=useState(()=>performance.now());
  const [now,setNow]=useState(observedAt);
  useEffect(()=>{
    const id=setInterval(()=>setNow(observedAt+performance.now()-start),1000);
    return ()=>clearInterval(id);
  },[start,observedAt]);
  const left=info.retryAt?Math.ceil((info.retryAt-now)/1000):0;
  return <div className="signal-note">
    <strong>{info.last?'Sem imagem há '+duration(now-info.last):'Aguardando a primeira imagem'}</strong>
    <span>{causes[info.reason]}</span>
    {info.next&&<span>{left>0?'Nova tentativa em '+left+' s':info.retryAt?'Aguardando confirmação':'Conectando'} · {names[info.next]}</span>}
  </div>;
}

export function ConnectionHistory({info}:{info?:ConnectionInfo}){
  if(!info)return null;
  return <section className="surface connection-history"><h2>Interrupções de vídeo</h2>
    {!info.gaps.length?<p>Nenhuma interrupção registrada.</p>:info.gaps.map((gap,i)=>
      <details key={gap.start+'-'+i}>
        <summary>{format.format(gap.start)} · {gap.end?duration(gap.end-gap.start):info.stopped?'Pausada':'Em andamento'}</summary>
        <p>{causes[gap.reason]} · {names[gap.source]}</p>
        {gap.paused&&<p>Monitoramento pausado manualmente.</p>}
        {gap.end&&!gap.paused&&<p>Retorno em {format.format(gap.end)}{gap.returned?' · '+names[gap.returned]:''}</p>}
      </details>)}
  </section>;
}

const statusNames={running:'Ativo',down:'Parado',missing:'Ausente',unsupervised:'Sem supervisão',paused:'Pausado',unknown:'Sem confirmação'};
const units:Record<string,string>={manager:'Supervisor do painel',web:'Painel local',guard:'Proteção dos serviços',alerts:'Alertas'};
export type Service={unit:string;status:keyof typeof statusNames};
export function ServiceHealth({rows,devices}:{rows:Service[];devices:Device[]}){
  const issues=rows.filter(r=>r.status!=='running'&&r.status!=='paused').length;
  return <details className="service-health">
    <summary>Serviços do gravador <span className={issues?'problem':''}>{issues?issues+' com aviso':rows.filter(r=>r.status==='running').length+' ativos'}</span></summary>
    {rows.map(r=><div key={r.unit}>
      <span>{units[r.unit]??('Gravação · '+(devices.find(d=>'rec-'+d.id===r.unit)?.name??'Câmera'))}</span>
      <strong className={r.status==='running'?'ok':r.status==='paused'?'':'problem'}>{statusNames[r.status]??'Sem confirmação'}</strong>
    </div>)}
  </details>;
}
