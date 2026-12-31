import {createPortal} from 'react-dom';
import {useLiveZoom} from './liveZoom';
import {CameraPicker} from './CameraPicker';
import {useEffect,useRef,useState,type RefObject} from 'react';
import {ArrowDown,ArrowLeft,ArrowRight,ArrowUp,ArrowLeftRight,Cctv,ZoomIn,Clock3,Grid2X2,Maximize,Minimize,Move,PictureInPicture2,Play,RotateCw,Square,SquareDashed,Volume2,VolumeX} from 'lucide-react';
import type {Device} from './Cameras';
import type {Direction} from './ptzFeedback';
import {api} from './api';
import {openFeed,type FeedStatus} from './liveFeed';

type Layout='grid'|'pip'|'single';
type Quality='main'|'sub';
type Props={device:Device;devices:Device[];choose:(id:string)=>void;go:(page:'live'|'playback')=>void};
const layouts=[['grid','Grade',Grid2X2],['pip','PiP',PictureInPicture2],['single','Uma',SquareDashed]] as const;

function Tile({device,selected,sound,quality,layout,activate,zoomSlot}:{
  device:Device;selected:boolean;sound:boolean;quality:Quality;layout:Layout;activate:()=>void;zoomSlot:HTMLSpanElement|null
}){
  const {id:camera,simulated=false}=device;
  const shared=!!device.sharedLive,rtc=!shared||!!device.sharedLive?.rtc;
  const video=useRef<HTMLVideoElement>(null);
  const [attempt,retry]=useState(0);
  const [status,setStatus]=useState<FeedStatus>({state:'loading',message:'Conectando…'});
  const [resolution,setResolution]=useState('');
  const ready=status.state==='ready';
  useEffect(()=>{
    const element=video.current!;
    return openFeed(element,{camera,quality,simulated,shared,rtc},setStatus);
  },[camera,quality,simulated,shared,rtc,attempt]);
  useEffect(()=>{
    const element=video.current!;
    element.muted=!ready||!selected||!sound;
    return ()=>{element.muted=true};
  },[ready,selected,sound]);
  const mini=layout==='pip'&&!selected;
  const {surface,zoom,dragged,cycle}=useLiveZoom(video,ready&&!mini);
  const zoomLabel=Number(zoom.toFixed(1)).toLocaleString('pt-BR')+'×';
  return <div className={'live-tile '+(selected?'primary-feed':'secondary-feed')} data-camera={camera}>
    <video ref={video} className={simulated&&camera!=='sala'?'demo-mono':undefined} playsInline disablePictureInPicture aria-label={device.name} onResize={e=>{
      const v=e.currentTarget;
      setResolution(v.videoWidth?v.videoWidth+' × '+v.videoHeight:'');
    }}/>
    <button type="button" ref={surface} className="tile-hit" data-zoomed={zoom>1}
      onClick={event=>{if(!event.detail||!dragged.current)activate()}}
      aria-label={(mini?'Tornar principal ':layout==='grid'?'Ampliar ':layout==='pip'?'Voltar à grade de ':'Tela cheia de ')+device.name}>
      <span className="feed-name"><i className={ready?'connected':''}/>{device.name}</span>
      {ready&&!mini&&<span className="feed-meta">{status.message} {resolution}</span>}
      {ready&&layout==='grid'&&<Maximize className="expand-feed" size={18}/>}
    </button>
    {selected&&zoomSlot&&createPortal(
      <button className="live-zoom" type="button" onClick={cycle} disabled={!ready}
        aria-label={'Zoom digital de '+device.name+' · '+zoomLabel}
        title={'Zoom de '+device.name+' · Ampliar até 4× e voltar a 1×'}>
        <ZoomIn/>{zoomLabel}
      </button>,zoomSlot)}
    {!ready&&<div className="live-progress" role="status">
      {!mini&&<span>{status.message}</span>}
      {status.state==='failed'?<button onClick={()=>retry(n=>n+1)} aria-label={'Reconectar '+device.name}><RotateCw size={16}/>{!mini&&'Reconectar'}</button>:
      mini?<span>Conectando…</span>:null}
    </div>}
  </div>;
}

function Movement({device,wall}:{device:Device;wall:RefObject<HTMLDivElement|null>}){
  const {id:camera,playerPtz,simulated}=device;
  const [level,setLevel]=useState('wide');
  const [message,setMessage]=useState('');
  const [moving,setMoving]=useState(false);
  const locked=useRef(false);
  const timer=useRef<number|undefined>(undefined);
  const mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;clearTimeout(timer.current)};
  },[]);
  async function move(direction:Direction){
    if(locked.current||playerPtz&&playerPtz!=='ready')return;
    const video=wall.current?.querySelector<HTMLVideoElement>('.primary-feed video');
    if(!video||video.parentElement?.dataset.camera!==camera||video.paused||video.seeking||video.readyState<2){
      setMessage('Aguarde a imagem da câmera antes de mover.');return;
    }
    locked.current=true;setMoving(true);
    let cooldownMs=playerPtz?2000:500;
    try{
      if(simulated){
        const x={left:7,right:-7,up:0,down:0}[direction],y={up:7,down:-7,left:0,right:0}[direction];
        video.style.transform='translate('+x+'%, '+y+'%) scale(1.18)';
        setMessage('Movimento simulado. Nenhum comando foi enviado.');
        return;
      }
      setMessage('Enviando movimento…');
      const result=await api<{unconfirmed?:boolean;cooldownMs?:number}>(playerPtz?'/api/ptz/player':'/api/ptz',{
        method:'POST',body:JSON.stringify({camera,direction,id:crypto.randomUUID(),level:playerPtz?undefined:level})
      });
      cooldownMs=result.cooldownMs??cooldownMs;
      setMessage(result.unconfirmed?'Comando enviado sem confirmação da câmera.':'A câmera respondeu.');
    }catch(error){setMessage(error instanceof Error?error.message:'Comando sem confirmação.')}
    finally{if(mounted.current)timer.current=window.setTimeout(()=>{locked.current=false;setMoving(false)},cooldownMs+50)}
  }
  return <div className="view-ptz live-motion" role="group" aria-label={'Mover '+device.name}>
    <div><strong>Movimento · {device.name}</strong>
      {simulated?<p>Controle simulado</p>:playerPtz?<p>{playerPtz==='ready'?'Yoosee · um passo por toque':'Movimento indisponível'}</p>:
      <label>Passo ONVIF <select value={level} disabled={moving} onChange={e=>setLevel(e.target.value)}>
        <option value="fine">Fino</option><option value="normal">Normal</option><option value="wide">Amplo</option>
      </select></label>}
      <p role="status">{message}</p>
    </div>
    <fieldset className="ptz-pad" onKeyDown={e=>{if(e.repeat&&(e.key==='Enter'||e.key===' '))e.preventDefault()}} disabled={moving||!!playerPtz&&playerPtz!=='ready'}>
      <button onClick={()=>void move('up')} aria-label="Mover para cima"><ArrowUp size={20}/></button>
      <button onClick={()=>void move('left')} aria-label="Mover para esquerda"><ArrowLeft size={20}/></button>
      <button onClick={()=>void move('right')} aria-label="Mover para direita"><ArrowRight size={20}/></button>
      <button onClick={()=>void move('down')} aria-label="Mover para baixo"><ArrowDown size={20}/></button>
    </fieldset>
  </div>;
}

export function Live({device,devices,choose,go}:Props){
  const [mode,setMode]=useState<Layout>('grid');
  const [running,setRunning]=useState(false);
  const [sound,setSound]=useState(false);
  const [motion,setMotion]=useState(false);
  const [quality,setQuality]=useState<Quality>('sub');
  const [other,setOther]=useState<string>();
  const [expanded,setExpanded]=useState(false);
  const wall=useRef<HTMLDivElement>(null);
  const [zoomSlot,setZoomSlot]=useState<HTMLSpanElement|null>(null);
  const second=devices.find(d=>d.id===other&&d.id!==device.id)??devices.find(d=>d.id!==device.id);
  const layout=second?mode:'single';
  const visible=devices.filter(d=>d.id===device.id||layout!=='single'&&d.id===second?.id);
  const canMove=device.simulated||device.localPtz||device.playerPtz;
  function select(id:string){
    if(id===device.id)return;
    setOther(device.id);choose(id);
  }
  useEffect(()=>{
    const sync=()=>setExpanded(!!document.fullscreenElement&&document.fullscreenElement===wall.current);
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setExpanded(false)};
    document.addEventListener('fullscreenchange',sync);
    document.addEventListener('keydown',escape);
    return ()=>{document.removeEventListener('fullscreenchange',sync);document.removeEventListener('keydown',escape)};
  },[]);
  async function fullscreen(){
    if(expanded){
      setExpanded(false);
      if(document.fullscreenElement&&document.fullscreenElement===wall.current)await document.exitFullscreen().catch(()=>{});
    }else{
      try{await wall.current!.requestFullscreen()}catch{setExpanded(true)}
    }
  }
  function stop(){
    setRunning(false);setSound(false);setMotion(false);
    if(expanded)void fullscreen();
  }
  function activate(id:string){
    if(layout==='single'){void fullscreen();return}
    if(layout==='grid'){select(id);setMode('pip');return}
    if(id!==device.id)select(id);else setMode('grid');
  }
  return <main className="viewer live-page">
    <div ref={wall} className={'live-wall'+(expanded?' live-expanded':'')}>
      <div className="viewer-title">
        <CameraPicker device={device} devices={devices} choose={select}/>
        {second&&<div className="live-modes" role="group" aria-label="Exibição ao vivo">
          {layouts.map(([id,title,Icon])=><button key={id} aria-pressed={id===layout} onClick={()=>setMode(id)}><Icon size={17}/>{title}</button>)}
        </div>}
      </div>
      {!running?<div className="live-idle">
        <div className="idle-previews" aria-hidden="true">{visible.map(d=><img key={d.id} src={'/api/dashboard/'+encodeURIComponent(d.id)+'/frame'} alt="" onError={e=>e.currentTarget.hidden=true}/>)}</div>
        <div><Cctv size={30}/><strong>{visible.map(d=>d.name).join(' e ')}</strong>
          <button onClick={()=>setRunning(true)}><Play size={17}/>Iniciar ao vivo</button>
        </div>
      </div>:<div className={'live-deck layout-'+layout}>
        {visible.map(d=><Tile key={d.id} device={d} selected={d.id===device.id} sound={sound} quality={quality} layout={layout} zoomSlot={zoomSlot} activate={()=>activate(d.id)}/>)}
      </div>}
      <div className="live-toolbar">
        {running?<><button aria-label={sound?'Silenciar':'Ativar som'} aria-pressed={sound} onClick={()=>setSound(!sound)}>{sound?<Volume2/>:<VolumeX/>}</button>
          {second&&<button aria-label="Trocar câmera principal" onClick={()=>select(second.id)}><ArrowLeftRight/><span>Trocar</span></button>}
          <span className="zoom-slot" ref={setZoomSlot}/>
          {canMove&&<button aria-label="Mover" aria-pressed={motion} onClick={()=>setMotion(!motion)}><Move/><span>Mover</span></button>}
          <button className="expand-wall" aria-label={expanded?'Sair da tela cheia':'Tela cheia'} onClick={()=>void fullscreen()}>{expanded?<Minimize/>:<Maximize/>}</button>
          <button className="end-live" onClick={stop} aria-label="Encerrar ao vivo"><Square/><span>Encerrar</span></button></>:
          <><label>Qualidade <select value={quality} onChange={e=>setQuality(e.target.value as Quality)}>
            <option value="sub">Leve · 360p</option><option value="main">Alta · 540p</option>
          </select></label><button onClick={()=>go('playback')}><Clock3/>Gravações</button></>}
      </div>
      {running&&motion&&canMove&&<Movement key={device.id} device={device} wall={wall}/>}
    </div>
    <div className="live-notes">
      <div><span className={'view-record '+(device.recording?'rec':'')}>{device.name} · {device.recording?'Gravando':device.active?'Conectando':'Gravação pausada'}</span>
      <p>{!running?'A transmissão começa quando você toca em Iniciar ao vivo.':layout==='grid'?'Toque em uma câmera para ampliar. O som acompanha a câmera selecionada.':layout==='pip'?'Toque na miniatura para trocar ou na imagem principal para voltar à grade.':'Apenas a câmera selecionada está sendo exibida.'}</p>
      {running&&<p>A lupa amplia a câmera selecionada até 4× e volta a 1×. Você também pode ampliar com dois dedos e arrastar a imagem.</p>}
      {running&&!device.simulated&&<p>{quality==='main'?'Alta · 540p':'Leve · 360p'} · Encerrar o ao vivo mantém a gravação.</p>}
      {device.sharedLive&&<p>Transmissão compartilhada · {device.sharedLive.viewers} espectadores · {device.sharedLive.encoders} conversões</p>}</div>
      {running&&<button onClick={()=>go('playback')}><Clock3 size={17}/>Gravações</button>}
    </div>
  </main>;
}
