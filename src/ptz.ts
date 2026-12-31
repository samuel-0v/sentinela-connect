// Only the primary camera has a validated ONVIF profile in this installation.
// Never use that profile as a fallback for a remote or missing camera.
export function localPtzHost(id:unknown, config:{host?:unknown;mode?:unknown}, fallback:string) {
  if(id!=='sala' || !['rtsp','auto'].includes(String(config.mode ?? 'rtsp'))) return null;
  const host=config.host || fallback;
  return typeof host==='string' && /^[a-zA-Z0-9.-]+$/.test(host) ? host : null;
}

export function ptzVector(direction:unknown): [number,number] | null {
  switch(direction){
    case 'left': return [-0.2,0];
    case 'right': return [0.2,0];
    case 'up': return [0,0.2];
    case 'down': return [0,-0.2];
    default: return null;
  }
}

export type PtzTarget = {kind:'onvif';host:string} | {kind:'yoosee'} | null;
export function ptzTarget(id:string, state:{source?:unknown;recording:boolean},
  config:{host?:unknown;mode?:unknown}, fallback:string, cloud:boolean):PtzTarget {
  if(!state.recording || !['sala','camera2'].includes(id))return null;
  if(state.source==='yoosee')return cloud ? {kind:'yoosee'} : null;
  if(state.source!=='rtsp')return null;
  const host=localPtzHost(id,config,fallback);
  return host ? {kind:'onvif',host} : null;
}

const durations={fine:200,normal:400,wide:800} as const;
export type StepLevel=keyof typeof durations;
export function isStepLevel(value:unknown):value is StepLevel {
  return typeof value==='string' && Object.hasOwn(durations,value);
}

export async function onvifStep(host:string, vector:[number,number], level:StepLevel='wide', send=fetch) {
  const duration=durations[level];
  const post=async (action:string,body:string)=>{
    const soap=`<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:t="http://www.onvif.org/ver20/ptz/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema"><s:Body><t:${action}><t:ProfileToken>IPCProfilesToken0</t:ProfileToken>${body}</t:${action}></s:Body></s:Envelope>`;
    const response=await send(`http://${host}:5000/onvif/ptz_service`,{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/soap+xml; charset=utf-8'},body:soap,signal:AbortSignal.timeout(2500)});
    const text=await response.text();
    return response.ok && text.includes(action+'Response') && !text.includes(':Fault');
  };
  const stop=async()=>{
    await new Promise(resolve=>setTimeout(resolve,duration));
    return post('Stop','<t:PanTilt>true</t:PanTilt><t:Zoom>false</t:Zoom>');
  };
  const [move,stopped]=await Promise.allSettled([
    post('ContinuousMove',`<t:Velocity><tt:PanTilt x="${vector[0]}" y="${vector[1]}"/></t:Velocity><t:Timeout>PT${duration/1000}S</t:Timeout>`),
    stop()
  ]);
  return move.status==='fulfilled' && move.value && stopped.status==='fulfilled' && stopped.value;
}
