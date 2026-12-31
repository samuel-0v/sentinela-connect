import {useEffect,useRef,useState,type RefObject} from 'react';

type Point={x:number;y:number};
const center={x:0,y:0};
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
const clamp=(value:number,limit:number)=>Math.max(-limit,Math.min(limit,value));

// Pan in viewport pixels. Keep digital zoom independent of the PTZ motor and feed.
export function useLiveZoom(video:RefObject<HTMLVideoElement|null>,enabled:boolean){
  const surface=useRef<HTMLButtonElement>(null);
  const [zoom,setZoom]=useState(1);
  const change=useRef<(n:number)=>void>(()=>{});
  const dragged=useRef(false);
  useEffect(()=>{
    const hit=surface.current,media=video.current;
    if(!hit||!media||!enabled)return;
    let scale=1,offset=center;
    const pointers=new Map<number,Point>();
    function apply(next:number,delta=center,focus=center){
      const el=video.current;
      if(!el)return;
      const w=el.clientWidth,h=el.clientHeight;
      const fit=el.videoWidth&&el.videoHeight?Math.min(w/el.videoWidth,h/el.videoHeight):1;
      const z=Math.min(4,Math.max(1,next));
      const xMax=Math.max(0,((el.videoWidth||w)*fit*z-w)/2);
      const yMax=Math.max(0,((el.videoHeight||h)*fit*z-h)/2);
      offset={
        x:clamp(focus.x+(offset.x-focus.x)*z/scale+delta.x,xMax),
        y:clamp(focus.y+(offset.y-focus.y)*z/scale+delta.y,yMax)
      };
      scale=z;
      el.style.scale=z===1?'':String(z);
      el.style.translate=z===1?'':offset.x+'px '+offset.y+'px';
      el.style.transformOrigin=z===1?'':'center';
      setZoom(z);
    }
    change.current=n=>apply(n);
    function point(e:PointerEvent){
      const box=hit!.getBoundingClientRect();
      return {x:e.clientX-box.left-box.width/2,y:e.clientY-box.top-box.height/2};
    }
    function start(e:PointerEvent){
      if(e.button!==0||pointers.size>=2)return;
      dragged.current=pointers.size>0;
      pointers.set(e.pointerId,point(e));
      hit!.setPointerCapture(e.pointerId);
    }
    function move(e:PointerEvent){
      const before=pointers.get(e.pointerId);
      if(!before)return;
      const after=point(e);
      if(pointers.size===1){
        if(scale===1||(!dragged.current&&distance(before,after)<5))return;
        apply(scale,{x:after.x-before.x,y:after.y-before.y});
      }else{
        const other=[...pointers].find(([id])=>id!==e.pointerId)![1];
        const startDistance=distance(before,other);
        if(startDistance>1)apply(scale*distance(after,other)/startDistance,
          {x:(after.x-before.x)/2,y:(after.y-before.y)/2},
          {x:(before.x+other.x)/2,y:(before.y+other.y)/2});
      }
      pointers.set(e.pointerId,after);
      dragged.current=true;
    }
    function end(e:PointerEvent){pointers.delete(e.pointerId)}
    function keys(e:KeyboardEvent){
      const arrows:Record<string,Point>={ArrowUp:{x:0,y:36},ArrowDown:{x:0,y:-36},ArrowRight:{x:-36,y:0},ArrowLeft:{x:36,y:0}};
      if(scale>1&&arrows[e.key])apply(scale,arrows[e.key]);
      else if(e.key==='+'||e.key==='=')apply(scale+1);
      else if(e.key==='-')apply(scale-1);
      else if(e.key==='0')apply(1);
      else return;
      e.preventDefault();
    }
    const resize=new ResizeObserver(()=>apply(scale));
    resize.observe(media);
    hit.addEventListener('pointerdown',start);
    hit.addEventListener('pointermove',move);
    hit.addEventListener('pointerup',end);
    hit.addEventListener('pointercancel',end);
    hit.addEventListener('lostpointercapture',end);
    hit.addEventListener('keydown',keys);
    return ()=>{
      resize.disconnect();
      hit.removeEventListener('pointerdown',start);
      hit.removeEventListener('pointermove',move);
      hit.removeEventListener('pointerup',end);
      hit.removeEventListener('pointercancel',end);
      hit.removeEventListener('lostpointercapture',end);
      hit.removeEventListener('keydown',keys);
      media.style.scale=media.style.translate=media.style.transformOrigin='';
      change.current=()=>{};
      dragged.current=false;
      setZoom(1);
    };
  },[video,enabled]);
  return {surface,zoom,dragged,cycle:()=>change.current(zoom>=3.99?1:Math.floor(zoom)+1)};
}
