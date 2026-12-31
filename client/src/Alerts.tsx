import { useEffect, useState } from 'react';
import { Settings2, Radio, Clock3, Check, CircleAlert, Copy, Eye, EyeOff, History, Send } from 'lucide-react';
import { api } from './api';
import './alerts.css';
import type {Device} from './Cameras';

type Incident={camera:string;type:string;message:string;startedAt:string;endedAt:string|null};
type Config={nightPercent:number;enabled:boolean;topic:string;offlineMinutes:number;reminderMinutes:number;reportTime:string;events:Record<string,boolean>};
type Data={config:Config;status:{updatedAt:string|null;pending:number;lastError:string;incidents:Incident[]}};
const labels:Record<string,string>={offline:'Câmera desconectada',recovery:'Câmera reconectada',drive:'Falha ou atraso no Drive',auth:'Autorização expirada', 'google-auth':'Autorização Google expirada','yoosee-auth':'Sessão Yoosee expirada',storage:'Pouco armazenamento',stuck:'Gravador travado',corrupt:'Gravação inválida',daily:'Resumo diário',heat:'Temperatura da bateria a partir de 45 °C',power:'Carregador conectado ou desconectado',powerLoss:'Interrupção de alimentação após 5 min',drain:'Bateria descarregando na tomada',gap:'Possível lacuna na gravação',battery:'Bateria baixa (20% e 10%)',nightBattery:'Verificação da bateria às 21h'};
const date=(v:string|null)=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'medium',timeZone:'America/Sao_Paulo'}):'—';
type Props={devices:Device[];demo:boolean;open:(id:string,at?:number)=>void};
export default function Alerts({devices,demo,open}:Props){
 const [settings,setSettings]=useState(false);
 const [filter,setFilter]=useState('all');
 const [camera,setCamera]=useState('');
 const [limit,setLimit]=useState(10);
 const [stale,setStale]=useState(false);

 const [data,setData]=useState<Data|null>(null),[busy,setBusy]=useState(true),[saving,setSaving]=useState(false),[show,setShow]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 async function load(){try{setData(await api<Data>('/api/alerts'));setError('')}catch(e){setError(e instanceof Error?e.message:'Não foi possível carregar alertas')}finally{setBusy(false)}}
 useEffect(()=>{void load();const timer=window.setInterval(()=>{void api<Data>('/api/alerts').then(next=>{setStale(false);setData(current=>current?{...current,status:next.status}:next)}).catch(()=>setStale(true));},15000);return()=>window.clearInterval(timer)},[]);
 function change(p:Partial<Config>){if(data)setData({...data,config:{...data.config,...p}})}
 async function save(){if(!data)return;if(demo){setMessage('Preferências simuladas até sair desta tela.');return}setSaving(true);setMessage('');setError('');try{setData(await api<Data>('/api/alerts',{method:'PUT',body:JSON.stringify(data.config)}));setMessage('Preferências salvas.')}catch(e){setError(e instanceof Error?e.message:'Falha ao salvar')}finally{setSaving(false)}}
 async function test(){if(demo){setMessage('Teste simulado. Nenhuma mensagem foi enviada.');return}setSaving(true);setMessage('');setError('');try{await api('/api/alerts/test',{method:'POST',body:'{}'});setMessage('Notificação de teste enviada.')}catch(e){setError(e instanceof Error?e.message:'Falha ao enviar teste')}finally{setSaving(false)}}
 async function copy(){if(!data?.config.topic)return;try{await navigator.clipboard.writeText(data.config.topic);setMessage('Tópico copiado. No app ntfy, toque em + e assine este tópico.')}catch{setMessage("Não foi possível copiar. Use o botão de mostrar tópico para copiá-lo manualmente.")}}
 if(busy)return <main className="content alerts-page"><div className="boot">Carregando notificações…</div></main>;
 if(error&&!data)return <main className="content alerts-page"><p role="alert" className="form-error">{error}</p><button className="primary" onClick={()=>void load()}>Tentar novamente</button></main>;
 if(!data)return null;
 const {incidents,updatedAt,pending,lastError}=data.status;
 const active=incidents.filter(item=>!item.endedAt).length;
 const cameras=[...new Set(incidents.map(item=>item.camera).filter(Boolean))];
 const visible=incidents.filter(item=>(!camera||item.camera===camera)&&
   (filter==='all'||(filter==='open'?!item.endedAt:!!item.endedAt)))
   .sort((a,b)=>Number(!!a.endedAt)-Number(!!b.endedAt)||Date.parse(b.startedAt)-Date.parse(a.startedAt));
 const delayed=stale||!updatedAt||Date.now()-Date.parse(updatedAt)>90000;
 return <main className="content alerts-page">
 <header className="alerts-head"><div><h1>Alertas</h1><p>{active===1?'1 em andamento':active+' em andamento'} · {incidents.length-active} resolvidos</p></div>
 <button className="alert-tool" aria-expanded={settings} aria-controls="delivery" onClick={()=>{setSettings(!settings);setMessage('')}}><Settings2 size={18}/>Preferências</button></header>
 {delayed&&<p className="alerts-error" role="alert">{stale?'Falha ao atualizar. Exibindo os últimos dados disponíveis.':updatedAt?'Monitor sem atualização recente. Verifique o serviço de alertas.':'Aguardando a primeira atualização do monitor.'}</p>}
 {lastError&&<p className="alerts-error" role="alert">Falha na entrega · {lastError}</p>}
 {message&&<p className="alerts-message" role="status"><Check size={17}/>{message}</p>}{error&&<p className="alerts-error" role="alert">{error}</p>}
 <section id="delivery" hidden={!settings} className="alerts-card"><div className="alerts-card-head"><div><h2>Entrega por ntfy</h2><p>O tópico identifica seu canal de notificações.</p></div><label className="alerts-switch"><input type="checkbox" checked={data.config.enabled} onChange={e=>change({enabled:e.target.checked})}/><span>{data.config.enabled?'Ativado':'Desativado'}</span></label></div>
 {demo?<p className="alerts-note">Simulação local. As preferências duram até sair desta tela e nenhum aviso será enviado.</p>:<div className="topic-box"><label htmlFor="ntfy-topic">Tópico ntfy</label><div className="topic-control"><input id="ntfy-topic" readOnly value={show?data.config.topic:'••••••••••••••••••••••••'} aria-label="Tópico ntfy"/><button type="button" className="icon-action" aria-label={show?'Ocultar tópico':'Mostrar tópico'} onClick={()=>setShow(!show)}>{show?<EyeOff size={18}/>:<Eye size={18}/>}</button><button type="button" className="icon-action" aria-label="Copiar tópico para assinar" title="Copiar tópico para assinar" onClick={()=>void copy()}><Copy size={18}/></button></div><small className="topic-help">No aplicativo ntfy, toque em + e assine o tópico copiado.</small></div>}
 {!demo&&<p className="alerts-note"><CircleAlert size={17}/>O ntfy.sh é um serviço público. O nome do tópico funciona como segredo. Mantenha-o privado. As mensagens não incluem vídeo, senha ou endereço IP.</p>}
 <div className="alerts-fields"><label>Alertar após desconexão<select value={data.config.offlineMinutes} onChange={e=>change({offlineMinutes:Number(e.target.value)})}>{[1,2,3,5,10,15,30,60].map(n=><option key={n} value={n}>{n} min</option>)}</select></label><label>Lembrete durante a queda<select value={data.config.reminderMinutes} onChange={e=>change({reminderMinutes:Number(e.target.value)})}><option value="0">Desativado</option><option value="60">A cada hora</option></select></label><label>Resumo diário<input type="time" value={data.config.reportTime} onChange={e=>change({reportTime:e.target.value})}/></label></div>
 <div className="night-settings">
  <label>Limite de bateria às 21h
   <select disabled={!data.config.events.nightBattery} value={data.config.nightPercent} onChange={e=>change({nightPercent:Number(e.target.value)})}>
    {Array.from({length:81},(_,i)=>i+20).filter(n=>n%5===0||n===data.config.nightPercent).map(n=><option key={n} value={n}>{n}%</option>)}
   </select>
  </label>
  <p>Fora da tomada, avisa abaixo desse limite ou se o consumo recente indicar menos de 10% de carga às 7h. Sem histórico suficiente, vale apenas o limite. Horário de Brasília.</p>
 </div>
 <p className="alerts-note">Após 5 minutos fora da tomada, o monitor verifica o Wi-Fi e as gravações. Sem internet, o aviso fica no aparelho até a conexão voltar.</p>
 <div className="alerts-events"><h3>Eventos</h3>{Object.keys(data.config.events).map(key=><label className="alerts-event" key={key}><span>{labels[key]||key}</span><input type="checkbox" checked={data.config.events[key]!==false} onChange={e=>change({events:{...data.config.events,[key]:e.target.checked}})}/></label>)}</div>
 <div className="alerts-actions"><button type="button" onClick={()=>void test()} disabled={saving||(!demo&&!data.config.topic)}><Send size={16}/>{demo?"Simular teste":"Enviar teste"}</button><button type="button" className="primary" onClick={()=>void save()} disabled={saving}>{saving?'Salvando…':'Salvar preferências'}</button></div></section>
 <section className="alerts-card alerts-history" aria-label="Histórico de alertas">
   <div className="alerts-card-head"><h2><History size={19}/>Histórico</h2>
   {pending>0&&<span className="alerts-pending">{pending} {pending===1?'envio pendente':'envios pendentes'}</span>}</div>
   <div className="incident-filters">
    <div role="group" aria-label="Estado do alerta">{[['all','Todos'],['open','Em andamento'],['closed','Resolvidos']].map(([key,name])=>
     <button key={key} aria-pressed={filter===key} onClick={()=>{setFilter(key);setLimit(10)}}>{name}</button>)}</div>
    <select aria-label="Filtrar por câmera" value={camera} onChange={e=>{setCamera(e.target.value);setLimit(10)}}>
     <option value="">Todas as câmeras</option>{camera&&!cameras.includes(camera)&&<option>{camera}</option>}{cameras.map(name=><option key={name}>{name}</option>)}
    </select>
   </div>
   {!visible.length?<div className="alerts-empty"><Check size={22}/><p>{incidents.length?'Nenhum alerta para estes filtros.':'Nenhum incidente registrado ainda.'}</p></div>:
   <div className="incident-list">{visible.slice(0,limit).map(item=>{
     const matches=devices.filter(d=>d.name===item.camera);
     const device=matches.length===1?matches[0]:undefined;
     const at=Date.parse(item.startedAt);
     const recent=Date.now()-at<3600000;
     return <article className="incident" key={[item.camera,item.type,item.startedAt].join('/')}>
      <span className={'incident-dot '+(item.endedAt?'resolved':'open')}/>
      <div><strong>{item.camera||'Sistema'} · {labels[item.type]||item.type}</strong>
       <p>{item.message}</p>
       {item.type==='powerLoss'&&item.endedAt&&<p>Tempo fora da tomada · {Math.max(0,Math.floor((Date.parse(item.endedAt)-at)/60000))} min</p>}
       <small>{date(item.startedAt)} · {item.endedAt?'Resolvido em '+date(item.endedAt):'Em andamento'}</small></div>
      {device&&<div className="incident-links">
       {(device.drive||recent)&&<button onClick={()=>open(device.id,at)}><Clock3 size={16}/>Gravação</button>}
       <button onClick={()=>open(device.id)}><Radio size={16}/>Ao vivo</button>
      </div>}
     </article>
   })}</div>}
   {visible.length>limit&&<button className="alert-tool" onClick={()=>setLimit(limit+10)}>Mostrar mais</button>}
   <small className="alerts-updated">Atualização do monitor · {date(updatedAt)} · Horário de Brasília</small>
 </section></main>
}
