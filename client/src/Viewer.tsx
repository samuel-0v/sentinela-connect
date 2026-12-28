import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type Hls from 'hls.js';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Cctv, ChevronDown, ChevronRight, CircleCheck, CirclePlay, Cloud, CloudCheck, CloudUpload, HardDrive, Play, Radio, SkipBack, SkipForward, Square } from 'lucide-react';
import { connectRtc } from './liveRtc';
import type { Device } from './Cameras';
import { api } from './api';

type Source = 'drive' | 'local';
type Item = { key: string; source: Source; id: string; index: number; start: string; end: string; size?: number };
type PlaybackResponse = { day: string; source: Source; items: Item[] };
type Preview = { state: 'preparing' | 'ready' | 'error'; url?: string; error?: string };

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function clock(iso: string): string { return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
type ViewProps = {
  device: Device;
  devices: Device[];
  choose: (id: string) => void;
  go: (page: 'playback' | 'live') => void;
};

function Viewer({view, live = false, filters, children}: {
  view: ViewProps; live?: boolean; filters?: ReactNode; children: ReactNode
}) {
  const {device, devices, choose, go} = view;
  const connection = device.source === 'rtsp' ? 'RTSP local' : device.source === 'yoosee' ? 'Yoosee remoto' : '—';
  const pending = device.pending || device.unsent;
  return <main className="viewer">
    <div className="viewer-title">
      <h1>{device.name}<ChevronDown size={20}/>
        <select value={device.id} aria-label="Câmera selecionada" onChange={e=>choose(e.target.value)}>
          {devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </h1>
      {filters}
    </div>
    <div className="viewer-layout">
      <div className="viewer-body">{children}</div>
      <aside>
        <h2>Câmeras</h2>
        <div className="viewer-cameras">{devices.map(d=>
          <button key={d.id} aria-pressed={d.id===device.id} onClick={()=>choose(d.id)}>
            <Cctv size={24}/><span>{d.name}<small className={d.recording?'rec':''}>
              {d.recording?'Gravando':d.active?'Conectando':'Pausada'}</small></span>
            {d.id===device.id&&<CircleCheck size={18}/>}
          </button>)}</div>
        <hr/><h2>{device.name} agora</h2>
        <dl>
          <dt>Conexão ativa</dt><dd>{device.active?connection:'—'}</dd>
          <dt>Modo</dt><dd>{{auto:'Automático',rtsp:'RTSP',yoosee:'Yoosee'}[device.mode]}</dd>
          <dt>Último envio</dt><dd>{device.lastUpload ? new Date(device.lastUpload).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'Sem envios'}</dd>
        </dl>
        <div className={'viewer-sync '+(device.drive&&!pending?'synced':'')}>
          {device.drive&&!pending?<CloudCheck size={19}/>:<CloudUpload size={19}/>}
          {!device.drive?'Drive não configurado':device.pending?device.pending+(device.pending===1?' bloco pendente':' blocos pendentes'):device.unsent?device.unsent+(device.unsent===1?' segmento sem envio':' segmentos sem envio'):'Drive em dia'}
        </div>
        <hr/><button className="viewer-link" onClick={()=>go(live?'playback':'live')}>
          {live?<CirclePlay size={19}/>:<Radio size={19}/>}{live?'Ver gravações':'Abrir ao vivo'}<ChevronRight size={18}/>
        </button>
      </aside>
    </div>
  </main>;
}

const hourMs = 3600000;
const timeLabel = (ms:number) => clock(new Date(ms).toISOString()).slice(0,5);
function Timeline({items, current, position, day, source, onSelect}: {
  items:Item[]; current?:Item; position:number; day:string; source:Source;
  onSelect:(item:Item, offset?:number)=>void;
}) {
  const local = source==='local';
  const [zoom, setZoom] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [preview, setPreview] = useState<number|null>(null);
  const [notice, setNotice] = useState('');
  const dragging = useRef(false);
  useEffect(()=>{
    if(!local)return;
    const timer = setInterval(()=>setNow(Date.now()),30000);
    return ()=>clearInterval(timer);
  },[local]);
  useEffect(()=>{setNotice('');},[current?.key,zoom]);
  const midnight = new Date(day+'T00:00:00').getTime();
  const cursor = current ? Date.parse(current.start)+position*1000 : null;
  const focus = cursor ?? (items.length?Date.parse(items[items.length-1].start):midnight);
  const start = local?now-hourMs:zoom?midnight+Math.min(23,Math.floor((focus-midnight)/hourMs))*hourMs:midnight;
  const duration = local||zoom?hourMs:24*hourMs;
  const spans = useMemo(()=>{
    const groups:{left:number;right:number}[]=[];
    for(const item of [...items].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start))){
      const left=Math.max(0,(Date.parse(item.start)-start)/duration);
      const right=Math.min(1,(Date.parse(item.end)-start)/duration);
      if(right<=left)continue;
      const previous=groups.at(-1);
      if(previous && left<=previous.right)previous.right=Math.max(right,previous.right);
      else groups.push({left,right});
    }
    return groups;
  },[items,start,duration]);
  const shown = preview??cursor;
  const value = Math.max(0,Math.min(duration/1000-1,Math.floor(((shown??start)-start)/1000)));
  function commit(seconds:number) {
    const target=start+seconds*1000;
    setPreview(null);
    const hit=items.find(item=>Date.parse(item.start)<=target && target<Date.parse(item.end));
    if(!hit){setNotice('Sem gravação às '+timeLabel(target)+'. Seleção mantida.');return;}
    setNotice('');
    onSelect(hit,(target-Date.parse(hit.start))/1000);
  }
  return <section className="viewer-timeline">
    <div className="scale-row"><h2>Linha do tempo</h2>
      {local?<span>Última hora</span>:<div className="view-switch">
        <button aria-pressed={!zoom} onClick={()=>setZoom(false)}>Dia</button>
        <button aria-pressed={zoom} onClick={()=>setZoom(true)}>Hora</button>
      </div>}
    </div>
    <div className="view-track">
      {spans.map(({left,right})=><span key={left} style={{left:left*100+'%',width:(right-left)*100+'%'}}/>)}
      {shown!==null&&shown>=start&&shown<=start+duration&&<i style={{left:100*value*1000/duration+'%'}}/>}
      <input type="range" aria-label="Linha do tempo das gravações" min={0} max={duration/1000-1}
        value={value} disabled={!items.length} aria-valuetext={clock(new Date(start+value*1000).toISOString())}
        onPointerDown={event=>{
          dragging.current=true;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onChange={event=>{const seconds=event.target.valueAsNumber;
          if(dragging.current)setPreview(start+seconds*1000);else commit(seconds);}}
        onPointerUp={event=>{dragging.current=false;commit(event.currentTarget.valueAsNumber);}}
        onPointerCancel={()=>{dragging.current=false;setPreview(null);}}
        onKeyDown={e=>{
          if(!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(e.key))return;
          e.preventDefault();
          const index=current?items.indexOf(current):-1;
          const item=items[Math.max(0,index+(['ArrowRight','ArrowUp'].includes(e.key)?1:-1))];
          if(item){setNotice('');onSelect(item);}
        }}/>
    </div>
    <div className="view-marks">{[0,1,2,3,4].map(n=><span key={n}>{n===4&&!zoom&&!local?'24:00':timeLabel(start+n*duration/4)}</span>)}</div>
    <div className="view-key"><span>Disponível</span><span>Sem gravação</span>
      <time>{preview!==null?clock(new Date(preview).toISOString()):local?'Local':'Google Drive'}</time>
    </div>
    {notice&&<p role="status">{notice}</p>}
  </section>;
}

export function Playback(view:ViewProps) {
  const camera=view.device.id;

  const [source, setSource] = useState<Source>('drive');
  const [day, setDay] = useState(today());
  const [items, setItems] = useState<Item[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState('Selecione um horário na linha do tempo.');
  const [loading, setLoading] = useState(false);
  const [position,setPosition] = useState(0);
  const [ready,setReady] = useState(false);
  const [failed,setFailed] = useState(false);
  const request = useRef(0);
  const offset = useRef(0);
  const video = useRef<HTMLVideoElement>(null);
  const current = items.find(x => x.key === selected);

  useEffect(() => {
    let active = true;
    setItems([]); setReady(false); setFailed(false); setPosition(0); setLoading(true); setSelected(null); setMessage('Consultando gravações…');
    if (video.current) { video.current.pause(); video.current.removeAttribute('src'); video.current.load(); }
    const url = `/api/playback?day=${day}&source=${source}&camera=${camera}`;
    api<PlaybackResponse>(url)
      .then(result => { if (active) { setItems(result.items); setMessage(result.items.length ? 'Selecione um horário na linha do tempo.' : 'Nenhuma gravação nesta data e fonte.'); } })
      .catch(error => { if (active) { setItems([]); setMessage(error.message); } })
      .finally(() => { if (active) setLoading(false); });
    const timer = setInterval(() => {
      void api<PlaybackResponse>(url).then(result => {
        if (active) {
          setItems(result.items);
          if (result.items.length) setMessage(previous => previous.startsWith('Nenhuma gravação') ? 'Selecione um horário na linha do tempo.' : previous);
        }
      }).catch(() => {});
    }, source === 'local' ? 30000 : 60000);
    return () => { active = false; request.current++; clearInterval(timer); };
  }, [day, source, camera]);

  const prepare = useCallback(async (item: Item, seconds = 0) => {
    const mediaSource=(s:Source)=>s==='local'&&camera!=='sala'?'local-'+camera:s;
    const id = ++request.current;
    setReady(false); setFailed(false); setPosition(seconds); offset.current = seconds;
    setSelected(item.key); setMessage('Preparando este minuto para reprodução…');
    if (video.current) { video.current.pause(); video.current.removeAttribute('src'); video.current.load(); }
    try {
      let status = await api<Preview>('/api/media/prepare', { method: 'POST', body: JSON.stringify({ source: mediaSource(item.source), id: item.id, index: item.index }) });
      for (let attempt = 0; status.state === 'preparing' && attempt < 180; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (id!==request.current) return;
        status = await api<Preview>(`/api/media/status?source=${mediaSource(item.source)}&id=${encodeURIComponent(item.id)}&index=${item.index}`);
      }
      if (id!==request.current) return;
      if (status.state !== 'ready' || !status.url) throw new Error(status.error || 'Não foi possível preparar o vídeo');
      let started = false;
      if (video.current) {
        video.current.src = status.url; video.current.load();
        started = await video.current.play().then(() => true).catch(() => false);
      }
      if (id!==request.current) return;
      if (video.current?.error) throw Error('Falha na reprodução. Tente novamente.');
      setReady(true);
      setMessage(started ? '' : 'Toque em reproduzir para iniciar.');
      const next = items[items.findIndex(x => x.key === item.key) + 1];
      if (next) void api('/api/media/prepare', { method: 'POST', body: JSON.stringify({ source: mediaSource(next.source), id: next.id, index: next.index }) }).catch(() => {});
    } catch (error) {
      if (id!==request.current) return;
      setFailed(true); setMessage(error instanceof Error ? error.message : 'Falha na reprodução');
    }
  }, [items,camera]);

  function jump(delta: number) {
    const index = items.findIndex(x => x.key === selected);
    const next = items[Math.max(0, Math.min(items.length - 1, index + delta))];
    if (next) void prepare(next);
  }
  function ended() {
    const index = items.findIndex(x => x.key === selected);
    const next = index >= 0 ? items[index + 1] : undefined;
    if (next) void prepare(next);
    else { setMessage('Fim das gravações disponíveis nesta data.'); }
  }
  const index=current?items.indexOf(current):-1;
  const filters=<div className="view-filters">
    <div className="view-switch">
      <button aria-pressed={source==='drive'} onClick={()=>setSource('drive')}><Cloud size={17}/>Drive</button>
      <button aria-pressed={source==='local'} onClick={()=>{setDay(today());setSource('local');}}><HardDrive size={17}/>Última hora</button>
    </div>
    {source==='drive'&&<input type="date" aria-label="Data da gravação" value={day} max={today()}
      onChange={e=>{if(e.target.value&&e.target.value<=today())setDay(e.target.value);}}/>}
  </div>;
  return <Viewer view={view} filters={filters}>
    <div className="view-screen">
      <video ref={video} controls={ready} playsInline onEnded={ended}
        onPlay={()=>setMessage('')}
        onLoadedMetadata={e=>{
          const player=e.currentTarget;
          if(offset.current>0)player.currentTime=Math.max(0,Math.min(offset.current,player.duration-.1));
          offset.current=0;
        }}
        onTimeUpdate={e=>{if(ready)setPosition(Math.floor(e.currentTarget.currentTime));}}
        onError={()=>{if(video.current?.hasAttribute('src')){setFailed(true);setMessage('Falha na reprodução. Tente novamente.');}}}/>
      {(!ready||failed)&&<div className="view-empty" role="status">
        <CirclePlay size={40} strokeWidth={1.5}/><span>{message}</span>
        {(!current||failed)&&!!items.length&&!loading&&<button onClick={()=>void prepare(current??items[0])}>
          <Play size={16}/>{failed?'Tentar novamente':'Reproduzir'}</button>}
      </div>}
      {current&&ready&&!failed&&<time className="view-stamp">{clock(new Date(Date.parse(current.start)+position*1000).toISOString())}</time>}
    </div>
    <div className="view-transport">
      <span role="status">{loading?'Consultando…':items.length?items.length+' min disponíveis':'Sem gravação'}</span>
      <button disabled={index<=0} onClick={()=>jump(-1)} aria-label="Minuto anterior"><SkipBack size={19}/></button>
      <button aria-label="Parar" disabled={!ready} onClick={()=>{if(video.current){video.current.pause();video.current.currentTime=0;}}}><Square size={16}/></button>
      <button disabled={index<0||index>=items.length-1} onClick={()=>jump(1)} aria-label="Próximo minuto"><SkipForward size={19}/></button>
    </div>
    <Timeline key={source+day} items={items} current={current} day={day} position={position} source={source}
      onSelect={(item,seconds=0)=>{
        if(ready&&!failed&&item===current&&video.current){
          video.current.currentTime=seconds;
          void video.current.play().catch(()=>setMessage('Toque em reproduzir para iniciar.'));
        } else void prepare(item,seconds);
      }}/>
    {ready&&!failed&&message&&<p className="view-message" role="status">{message}</p>}
  </Viewer>;
}

export function Live(view:ViewProps) {
  const camera=view.device.id;
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [quality, setQuality] = useState<'sub' | 'main'>('sub');
  const [message, setMessage] = useState('Aguardando início da transmissão ao vivo.');
  const session = useRef<string | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  const hls = useRef<Hls | null>(null);
  const connection=useRef<AbortController|null>(null);
  const stop = useCallback(() => {
    connection.current?.abort(); connection.current=null;
    hls.current?.destroy(); hls.current = null;
    player.current?.pause(); if (player.current) { player.current.removeAttribute('src'); player.current.load(); }
    if (session.current) { void fetch(`/api/live/${session.current}`, { method: 'DELETE', keepalive: true }); session.current = null; }
    setActive(false); setMessage('Transmissão desligada.');
  }, []);
  useEffect(() => () => { connection.current?.abort(); hls.current?.destroy(); if (session.current) void fetch(`/api/live/${session.current}`, { method: 'DELETE', keepalive: true }); }, []);
  async function start(hlsOnly=false) {
    const control=new AbortController();
    connection.current=control;
    setStarting(true); setMessage(hlsOnly?'WebRTC interrompido. Conectando por HLS…':'Conectando à câmera…');
    try {
      const video = player.current!;
      const playLive = async (protocol:string) => {
        if (control.signal.aborted) return;
        setActive(true);
        video.muted = false;
        try {
          await video.play();
          setMessage('Ao vivo · '+protocol);
        } catch {
          video.muted = true;
          try {
            await video.play();
            setMessage(protocol+' · Use o controle de volume para ativar o som.');
          } catch { setMessage('Toque em reproduzir para iniciar.'); }
        }
      };
      if(!hlsOnly && (!view.device.sharedLive || view.device.sharedLive.rtc) && typeof RTCPeerConnection!=='undefined'){
        try{
          await connectRtc(video,camera,quality,control.signal,()=>{
            if(control.signal.aborted)return;
            stop();
            if(view.device.sharedLive)void start(true);
            else setMessage('Conexão WebRTC interrompida. Inicie novamente.');
          });
          await playLive('WebRTC');return;
        }catch{
          if(control.signal.aborted)return;
          setMessage('WebRTC indisponível. Conectando por HLS…');
        }
      }
      const result = await api<{ id: string; playlist: string }>('/api/live/start', { method: 'POST', body: JSON.stringify({ quality,camera }) });
      if (control.signal.aborted || !player.current) {void fetch('/api/live/'+result.id,{method:'DELETE'});return;}
      session.current = result.id;
      // Shared HLS can arrive in bursts from a remote keyframe group.
      const shared = Boolean(view.device.sharedLive);
      let available = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        if(session.current!==result.id)return;
        const response = await fetch(result.playlist, { credentials: 'same-origin' });
        if (response.ok && ((await response.text()).match(/#EXTINF/g)?.length ?? 0) >= (shared ? 4 : 1)) { available = true; break; }
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      if (!available) throw new Error('A câmera não iniciou o vídeo ao vivo');
      const { default: Hls } = await import('hls.js');
      if (control.signal.aborted) return;
      if (Hls.isSupported()) {
        const instance = new Hls({ lowLatencyMode: !shared, liveSyncDurationCount: shared ? 4 : 2 });
        hls.current = instance; instance.loadSource(result.playlist); instance.attachMedia(video);
        instance.on(Hls.Events.MANIFEST_PARSED, () => { void playLive('HLS'); });
        instance.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) setMessage('Falha no vídeo ao vivo. Pare e tente novamente.'); });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = result.playlist; await playLive('HLS');
      } else throw new Error('Este navegador não suporta HLS');
    } catch (error) { if(!control.signal.aborted){stop(); setMessage(error instanceof Error ? error.message : 'Falha ao iniciar');} }
    finally { if(!connection.current || connection.current===control)setStarting(false); }
  }
  async function move(direction: string) {
    try { await api('/api/ptz', { method: 'POST', body: JSON.stringify({ direction }) }); setMessage(`Câmera movida: ${direction}`); }
    catch { setMessage('Não foi possível mover a câmera.'); }
  }
  return <Viewer view={view} live filters={<span className={'view-record '+(view.device.recording?'rec':'')}>
    {view.device.recording?'Gravando':view.device.active?'Conectando':'Gravação pausada'}</span>}>
    <div className="view-screen">
      <video ref={player} playsInline controls={active}/>
      {!active?<div className="view-empty"><Cctv size={40} strokeWidth={1.5}/>
        <span>Visualização desligada</span>
        <button disabled={starting||!!session.current} onClick={()=>void start()}><Play size={16}/>{starting?'Conectando…':'Iniciar ao vivo'}</button>
      </div>:<span className="view-stamp">Ao vivo</span>}
    </div>
    <div className="view-live">
      <button onClick={stop} disabled={!active&&!starting&&!session.current}><Square size={15}/>Encerrar ao vivo</button>
      <label>Qualidade<select value={quality} disabled={active||starting||!!session.current} onChange={e=>setQuality(e.target.value as 'sub'|'main')}>
        <option value="sub">Leve · 360p</option><option value="main">Alta · 540p</option></select></label>
      {camera==='sala'&&<div className="view-ptz"><span>Movimento</span>
        <button onClick={()=>void move('up')} aria-label="Mover para cima"><ArrowUp size={20}/></button>
        <button onClick={()=>void move('down')} aria-label="Mover para baixo"><ArrowDown size={20}/></button>
        <button onClick={()=>void move('left')} aria-label="Mover para esquerda"><ArrowLeft size={20}/></button>
        <button onClick={()=>void move('right')} aria-label="Mover para direita"><ArrowRight size={20}/></button>
      </div>}
    </div>
    <p className="view-message" role="status">{message}</p>
    {view.device.sharedLive && <p className="view-message">Transmissão compartilhada · {view.device.sharedLive.viewers} espectadores · {view.device.sharedLive.encoders} conversões</p>}
    {active&&view.device.recording&&<p className="view-message">Encerrar a visualização mantém a gravação ativa.</p>}
  </Viewer>;
}
