import {useEffect,useRef,useState} from 'react';
import {Compatibility} from './Viewer';
import type {Device} from './Cameras';

type Props={incidentAt?:number;device:Device;devices:Device[];choose:(id:string)=>void;go:(page:'live'|'playback')=>void};
type Source='local'|'drive';

export function clearRecordingHistory(){
  try{
    for(const source of ['local','drive'])for(const key of ['marks','favorites'])
      localStorage.removeItem('sc32-'+source+'-'+key);
    sessionStorage.removeItem('archive-source');
  }catch{/* Storage is optional. */}
}

export function Playback(view:Props){
  const [target,setTarget]=useState(view.incidentAt);
  const [source,setSource]=useState<Source>(()=>view.incidentAt!==undefined?
    (Date.now()-view.incidentAt<3600000||!view.device.drive?'local':'drive'):sessionStorage.getItem('archive-source')==='local'||!view.device.drive?'local':'drive');
  const [compat,setCompat]=useState<{day?:string;time?:number}|null>(null);
  const frame=useRef<HTMLIFrameElement>(null);
  useEffect(()=>{
    function message(event:MessageEvent){
      if(event.origin!==location.origin||!frame.current||event.source!==frame.current.contentWindow)return;
      const data=event.data;
      if(!data||data.source!==source||!view.devices.some(d=>d.id===data.camera))return;
      if(data.camera!==view.device.id)view.choose(data.camera);
      if(data.type==='source'&&(data.next==='local'||data.next==='drive')){
        sessionStorage.setItem('archive-source',data.next);
        setTarget(undefined);setEntry(data.camera);setSource(data.next);
      }else if(data.type==='live')view.go('live');
      else if(data.type==='compatibility')setCompat({day:data.day,time:data.time});
    }
    window.addEventListener('message',message);
    return ()=>window.removeEventListener('message',message);
  },[view,source]);
  // Keep the frame URL stable when a swipe changes the selected camera.
  const [entry,setEntry]=useState(view.device.id);
  const url='/assets/recordings/index.html?source='+source+'&camera='+encodeURIComponent(entry)+(target===undefined?'':'&at='+target);
  if(compat)return <>
    <div className="compat-return"><button onClick={()=>{setTarget(undefined);setEntry(view.device.id);setCompat(null)}}>Voltar ao Original</button></div>
    <Compatibility key={view.device.id} {...view} initialSource={source} initialDay={compat.day} initialTime={compat.time}/>
  </>;
  return <iframe ref={frame} className="recording-frame" title="Gravações originais" src={url}
    allow="fullscreen; picture-in-picture; autoplay; screen-wake-lock" allowFullScreen/>;
}
