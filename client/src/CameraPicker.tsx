import type {Device} from './Cameras';

export function CameraPicker({device,devices,choose}:{
  device:Device; devices:Device[]; choose:(id:string)=>void
}){
  return <select className="camera-picker" value={device.id} aria-label="Câmera selecionada"
    onChange={event=>choose(event.target.value)}>
    {devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
  </select>;
}
