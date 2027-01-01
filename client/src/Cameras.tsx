import {Signal,ConnectionHistory,type ConnectionInfo} from './Diagnostics';
import {useEffect,useRef,useState} from 'react';
import {Cctv, ChevronRight, Cloud, CloudCheck, CloudOff, CloudUpload, RefreshCw, Radio, Cable, Workflow, Check, CircleCheck, Clock3, Power, Pencil, Pause} from 'lucide-react';

type Mode = 'auto'|'rtsp'|'yoosee';
export type Device = {
  connection?:ConnectionInfo; observedAt?:number;
  simulated?:boolean; playerPtz?:string; localPtz?:boolean; sharedLive?:{viewers:number;encoders:number;rtc?:boolean}; id:string; name:string; autostart:boolean;unsent:number; active:boolean; recording:boolean; mode:Mode; modes:Mode[];
  source?:Mode; latest?:number; lastUpload?:string; pending:number; drive:boolean; retries:number|null;
  history:{type:string;source?:Mode;at:number}[];
};
const labels={auto:'Automático',rtsp:'RTSP local',yoosee:'Yoosee remoto'};
const events:Record<string,string>={connect:'Conexão iniciada',retry:'Reconexão programada',upload:'Arquivo enviado ao Drive',pending:'Envio pendente'};
const formats = {auto:Workflow,rtsp:Cable,yoosee:Radio};
const time=(t:number|string)=>new Date(t).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo'});
const when=(t:number|string)=>new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
type Props={stale:boolean;all:Device[];choose:(id:string)=>void;device:Device; reload:()=>Promise<void>; go:(screen:'live'|'playback'|'settings')=>void};

export function Cameras({stale,all,choose,device:d,reload,go}:Props){
  const [name,setName]=useState(d.name);
  const [editing,edit]=useState(false);
  const hasActiveCamera = all.some(item => item.active);
  const recordingCount = all.filter(item => item.recording).length;
  const [mode,setMode]=useState(d.mode);
  const [confirm,setConfirm]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const locked=busy||!!confirm||stale;
  useEffect(()=>{
    if(confirm)dialog.current?.showModal();
    else dialog.current?.close();
  },[confirm]);
  const actions:Record<string,string>={pause:'Pausar todas',enable:'Ativar início automático',disable:'Desativar início automático',start:'Iniciar gravação',stop:'Parar gravação',restart:'Reconectar',mode:'Aplicar modo'};
  async function submit(action:string){
    if(stale||busy)return;
    setBusy(true);setMessage('');
    try {
      const r=await fetch('/api/cameras/'+(action==='pause'?'@all':d.id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,mode:action==='mode'?mode:undefined,name:action==='rename'?name.trim():undefined})});
      if(!r.ok)throw Error((await r.json()).error||'Alteração recusada.');
      await reload();
      edit(false);
      setMessage(d.simulated?'Simulação atualizada. Nenhuma câmera real foi alterada.':action==='rename'?'Nome atualizado neste painel.':action==='pause'?'Gravações e envios pausados.':action==='enable'||action==='disable'?'Preferência de inicialização salva.':action==='mode'?'Modo salvo.':action==='stop'?'Gravador parado.':'Conexão solicitada. Aguarde a chegada do vídeo.');
    }catch(err){setMessage(err instanceof Error?err.message:'Falha ao aplicar alteração.');}
    finally{setConfirm('');setBusy(false);}
  }
  const detail:Record<string,string>={
    restart:'A conexão será reiniciada. Pode haver uma breve interrupção na gravação.',
    mode:'Modo selecionado · '+labels[mode]+(d.active?'. A conexão será reiniciada.':'. A câmera continuará parada.'),
    pause:'A captura e os envios serão interrompidos em todas as câmeras. Os arquivos locais serão preservados.',
    stop:'A captura e o envio serão interrompidos nesta câmera.',
    start:'Inicia a captura e o envio automático ao Drive.',
    enable:'O gravador iniciará com a sessão do sistema. A gravação atual não muda.',
    disable:'O gravador não iniciará automaticamente na próxima sessão. A gravação atual não muda.'
  };
  return <main className="content compact management">
    <button className="back-settings" onClick={()=>go('settings')}>‹ Ajustes</button>
    <div className="title overview-heading">
      <h1>Câmeras</h1>
      <small>{stale?'Sem atualização':recordingCount+' de '+all.length+' gravando'}</small>
    </div>
    <dialog className="decision" ref={dialog} aria-labelledby="confirm-title" onCancel={e=>{e.preventDefault();if(!busy)setConfirm('')}}>
      <h2 id="confirm-title">{actions[confirm]}{confirm==='pause'?' as câmeras':' · '+d.name}?</h2>
      <p>{detail[confirm]}</p>
      {stale&&<p role="alert">Aguarde a atualização das câmeras.</p>}
      <div className="device-actions"><button disabled={busy} onClick={()=>setConfirm('')}>Cancelar</button>
      <button disabled={busy||stale} className={confirm==='pause'||confirm==='stop'?'danger':'primary'} onClick={()=>void submit(confirm)}>{busy?'Aplicando…':'Confirmar'}</button></div>
    </dialog>
    {message&&<p className="notice" role="status">{message}</p>}
    <div className="camera-list">
      {all.map(item => {
        const selected = item.id === d.id;

        const DriveIcon = !item.drive ? CloudOff : item.pending || item.unsent ? CloudUpload : CloudCheck;
        const driveStatus = !item.drive ? 'Drive não configurado' : item.pending === 0 ? (item.unsent ? item.unsent + (item.unsent === 1 ? ' segmento sem envio' : ' segmentos sem envio') : 'Drive em dia')
          : item.pending === 1 ? '1 bloco pendente' : item.pending + ' blocos pendentes';
        return <div key={item.id} className={selected ? 'row camera-row chosen' : 'row camera-row'}>
          <button type="button" className="camera-select" aria-pressed={selected} disabled={busy||!!confirm} onClick={() => choose(item.id)}>
            <Cctv size={23} aria-hidden="true" />
            <span className="camera-identity">
              <strong>{item.name}</strong>
              <small>{item.source && item.source !== item.mode ? labels[item.source] + ' · ' : ''}{labels[item.mode]}</small>
            </span>
            <span className={'device-state ' + (item.recording ? 'ok' : item.active ? 'waiting' : '')}>
              <i />{item.recording ? 'Gravando' : item.active ? 'Conectando' : 'Pausada'}
            </span>
            <span className={'camera-drive ' + (!item.drive ? '' : item.pending || item.unsent ? 'wait' : 'ok')}>
              <DriveIcon size={17} aria-hidden="true" />{driveStatus}
            </span>
            {selected && <CircleCheck className="camera-check" size={18} aria-hidden="true" />}
          </button>
          <button type="button" className="camera-live-link" aria-label={'Ver ' + item.name + ' ao vivo'} disabled={locked}
            onClick={() => { choose(item.id); go('live'); }}>
            Ao vivo <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>;
      })}
    </div>
    <div className="selected-camera">
      {editing?<form onSubmit={e=>{e.preventDefault();void submit('rename')}}>
        <label>Nome no painel<input autoFocus maxLength={32} required value={name} onChange={e=>setName(e.target.value)}/></label>
        <button className="primary" disabled={locked||!name.trim()}>Salvar</button><button className="outline-action" type="button" onClick={()=>{setName(d.name);edit(false)}}>Cancelar</button>
      </form>:<><h2>{d.name}</h2><button className="rename" aria-label="Renomear câmera" disabled={locked} onClick={()=>{setName(d.name);edit(true)}}><Pencil size={16}/></button></>}
      {!editing&&<button className="outline-action" onClick={()=>go('playback')}><Clock3 size={16}/>Gravações</button>}
    </div>
    <div className="manage-grid">
      <section className="surface"><h2><Cable size={19}/>Conexão</h2>
        <Signal device={d} stale={stale}/>
        <div className="mode-list">{(['auto','rtsp','yoosee'] as Mode[]).map(m=>{
          const Icon=formats[m],enabled=d.modes.includes(m);
          return <button key={m} aria-pressed={mode===m} disabled={!enabled||locked||editing} onClick={()=>{setMode(m);setMessage('');}}>
            <Icon size={19}/><span>{labels[m]}<small>{!enabled?(m==='auto'?'Requer RTSP e Yoosee configurados.':m==='rtsp'?'Configure o acesso pela rede local.':'Configure uma conta Yoosee.'):m==='auto'?'Prioriza o RTSP e usa o Yoosee se a conexão cair.':m==='rtsp'?'Usa apenas a rede da câmera.':'Recebe o vídeo pela internet.'}</small></span>
            {mode===m&&<Check size={18}/>}</button>;
        })}</div>
        {mode!==d.mode?<div className="device-actions"><button className="primary" disabled={locked||editing} onClick={()=>setConfirm('mode')}>Aplicar modo</button><button disabled={busy||!!confirm} onClick={()=>setMode(d.mode)}>Descartar</button></div>:
        <div className="device-actions">
          <button className={d.active?'danger':'primary'} disabled={locked||editing} onClick={()=>setConfirm(d.active?'stop':'start')}><Power size={16}/>{actions[d.active?'stop':'start']}</button>
          {d.active&&<button disabled={locked||editing} onClick={()=>setConfirm('restart')}><RefreshCw size={15}/>Reconectar</button>}
        </div>}
        <div className="startup"><span>Iniciar com o sistema</span><button role="switch" aria-label="Iniciar com o sistema" aria-checked={d.autostart} disabled={locked||editing} onClick={()=>setConfirm(d.autostart?'disable':'enable')}><i/></button></div>
      </section>
      <div className="side-stack"><section className="surface"><h2><Cloud size={20}/>Google Drive</h2>
        <div className="stat-line">Último envio<strong>{d.lastUpload?when(d.lastUpload):'Sem envios'}</strong></div>
        <div className="stat-line">Blocos pendentes<strong>{d.drive?d.pending:'Não configurado'}</strong></div>
        <div className="stat-line">Segmentos sem envio<strong>{d.unsent}</strong></div>
        {d.sharedLive&&<div className="stat-line">Espectadores ao vivo<strong>{d.sharedLive.viewers}</strong></div>}
      </section>
      <section className="surface"><h2><Clock3 size={18}/>Atividade na última hora</h2>
        <div className="stat-line">Reconexões<strong>{d.retries??'Indisponível'}</strong></div>
        <div className="stat-line">Última gravação<strong>{d.latest?when(d.latest):'Sem registro'}</strong></div>
        {d.history.length?d.history.map((e,i)=><div className="activity" key={i}><time>{time(e.at)}</time><span>{events[e.type]}{e.source?' · '+labels[e.source]:''}</span></div>):<p>Sem eventos na última hora.</p>}
      </section><ConnectionHistory info={d.connection}/></div>
    </div>
    <section className="all-controls"><div><h2>Todas as câmeras</h2><p>Interrompe a gravação e os envios de todas as câmeras.</p></div>
      <button disabled={!hasActiveCamera||locked||editing} onClick={()=>setConfirm('pause')}><Pause size={16}/>Pausar todas</button>
    </section>
  </main>;
}
