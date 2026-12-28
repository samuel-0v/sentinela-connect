export async function connectRtc(video:HTMLVideoElement,camera:string,quality:string,signal:AbortSignal,onLost:()=>void) {
  const pc=new RTCPeerConnection({iceServers:[]});
  const media=new MediaStream();
  let id:string|undefined, timer:number|undefined, watchdog:number|undefined, closed=false;
  function close(){
    closed=true;
    window.clearInterval(timer);
    window.clearInterval(watchdog);
    pc.close();
    if(video.srcObject===media)video.srcObject=null;
    if(id)void fetch('/api/live/'+id,{method:'DELETE',keepalive:true}).catch(()=>{});
    id=undefined;
  }
  signal.addEventListener('abort',close,{once:true});
  try{
    pc.ontrack=e=>{
      media.addTrack(e.track);
      if('jitterBufferTarget' in e.receiver)e.receiver.jitterBufferTarget=0;
    };
    for(const kind of ['video','audio'])pc.addTransceiver(kind,{direction:'recvonly'});
    const offer=await pc.createOffer();
    await pc.setLocalDescription(offer);
    const res=await fetch('/api/live/start',{method:'POST',signal,headers:{'Content-Type':'application/json'},
      body:JSON.stringify({camera,quality,offer:offer.sdp})});
    if(!res.ok)throw Error('WebRTC indisponível');
    const result=await res.json();
    id=result.id;
    signal.throwIfAborted();
    video.muted=true;
    video.srcObject=media;
    await pc.setRemoteDescription({type:'answer',sdp:result.sdp});
    void video.play().catch(()=>{});
    const until=performance.now()+9000;
    while(!video.videoWidth || video.readyState<2){
      signal.throwIfAborted();
      if(pc.connectionState==='failed'||performance.now()>until)throw Error('Sem vídeo WebRTC');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    signal.throwIfAborted();
    pc.onconnectionstatechange=()=>{if(!closed&&pc.connectionState==='failed')onLost()};
    // ICE can remain connected when only the video source stalls.
    let frames=video.getVideoPlaybackQuality?.().totalVideoFrames;
    let progress=performance.now();
    watchdog=window.setInterval(()=>{
      const current=video.getVideoPlaybackQuality?.().totalVideoFrames;
      if(video.paused || document.hidden || current===undefined || current!==frames){
        frames=current;
        progress=performance.now();
      }else if(!closed && performance.now()-progress>9000)onLost();
    },1500);
    timer=window.setInterval(async()=>{
      try{
        const res=await fetch('/api/live/'+id+'/keep',{method:'POST',signal});
        if(!res.ok||!(await res.json()).active)throw Error();
      }catch{if(!closed)onLost()}
    },12000);
  }catch(e){close();throw e}
}
