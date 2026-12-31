import {api} from './api';
import {connectRtc} from './liveRtc';
import type Hls from 'hls.js';

export type FeedOptions={
  camera:string;quality:'sub'|'main';simulated:boolean;shared:boolean;rtc:boolean;
};
export type FeedStatus={state:'loading'|'ready'|'failed';message:string};

// One lifetime per camera, independent of which tile is in front.
export function openFeed(video:HTMLVideoElement,options:FeedOptions,report:(status:FeedStatus)=>void){
  const {camera,quality,simulated,shared,rtc}=options;
  let current:AbortController|undefined;
  let hls:Hls|undefined,session:string|undefined;
  const remove=(id:string)=>void fetch('/api/live/'+encodeURIComponent(id),{method:'DELETE',keepalive:true}).catch(()=>{});
  function close(){
    current?.abort();current=undefined;
    hls?.destroy();hls=undefined;
    if(session)remove(session);
    session=undefined;
    video.pause();video.srcObject=null;video.removeAttribute('src');video.load();
  }
  async function start(fallback=false){
    const controller=current=new AbortController();
    const {signal}=controller;
    const loading=(message:string)=>report({state:'loading',message});
    function fail(message:string){
      if(signal.aborted)return;
      close();report({state:'failed',message});
    }
    async function play(protocol:string){
      if(signal.aborted)return;
      try{
        await video.play();
        if(!signal.aborted)report({state:'ready',message:protocol});
      }catch{
        fail('Não foi possível reproduzir. Tente novamente.');
      }
    }
    video.muted=true;
    loading(fallback?'Reconectando por HLS…':'Conectando…');
    try{
      if(simulated){
        video.loop=true;
        video.src='/api/demo-video';
        if(camera!=='sala')video.addEventListener('loadedmetadata',()=>{
          if(video.duration>5)video.currentTime=5;
        },{once:true,signal});
        await play('Simulação');
        return;
      }
      if(!fallback&&rtc&&typeof RTCPeerConnection!=='undefined'){
        try{
          await connectRtc(video,camera,quality,signal,()=>{
            if(signal.aborted)return;
            if(!shared)return fail('WebRTC interrompido.');
            close();void start(true);
          });
          await play('WebRTC');return;
        }catch{
          if(signal.aborted)return;
          loading('Conectando por HLS…');
        }
      }
      // If a session is created during navigation, reclaim its ID on response.
      const result=await api<{id:string;playlist:string}>('/api/live/start',{
        method:'POST',body:JSON.stringify({camera,quality})
      });
      if(signal.aborted){remove(result.id);return}
      session=result.id;
      let available=false;
      for(let n=0;n<100;n++){
        signal.throwIfAborted();
        const response=await fetch(result.playlist,{credentials:'same-origin',signal});
        if(response.ok&&((await response.text()).match(/#EXTINF/g)?.length??0)>=(shared?4:1)){
          available=true;break;
        }
        await new Promise(resolve=>setTimeout(resolve,500));
      }
      if(!available)throw Error('A câmera não iniciou o vídeo.');
      const {default:Player}=await import('hls.js');
      if(signal.aborted)return;
      if(Player.isSupported()){
        const instance=hls=new Player({lowLatencyMode:!shared,liveSyncDurationCount:shared?4:2});
        instance.on(Player.Events.MANIFEST_PARSED,()=>void play('HLS'));
        instance.on(Player.Events.ERROR,(_,data)=>{if(data.fatal)fail('Transmissão HLS interrompida.')});
        instance.loadSource(result.playlist);instance.attachMedia(video);
      }else if(video.canPlayType('application/vnd.apple.mpegurl')){
        video.src=result.playlist;await play('HLS');
      }else fail('Este navegador não suporta HLS.');
    }catch(e){fail(e instanceof Error?e.message:'Falha ao iniciar.')}
  }
  void start();
  return close;
}
