// Only sample an active, local video during a user-requested PTZ step.
export const width=160, height=90;
export type Direction='up'|'down'|'left'|'right';

export function snapshot(video:HTMLVideoElement):Uint8Array|null {
  if(video.paused || video.seeking || video.readyState<2 || !video.videoWidth)return null;
  try {
    const canvas=document.createElement('canvas');
    canvas.width=width; canvas.height=height;
    const ctx=canvas.getContext('2d');
    if(!ctx)return null;
    ctx.drawImage(video,0,0,width,height);
    const rgba=ctx.getImageData(0,0,width,height).data;
    return Uint8Array.from({length:width*height},(_,i)=>
      (rgba[4*i]+2*rgba[4*i+1]+rgba[4*i+2])>>2);
  } catch {return null;}
}

// Match textured blocks in separate areas. The scene travels opposite the lens.
// Reject ambiguous patterns, local motion and shifts against the requested axis.
export function displacement(a:Uint8Array,b:Uint8Array,direction:Direction):number|null {
  if(a.length!==width*height || b.length!==a.length)return null;
  const vertical=direction==='up'||direction==='down';
  const sign=direction==='up'||direction==='left'?1:-1;
  const size=vertical?height:width;
  const votes:{shift:number;region:number}[]=[];
  for(let y=10;y<height-7;y+=10)for(let x=12;x<width-8;x+=13){
    let lo=255,hi=0;
    const points:number[]=[];
    for(let j=-6;j<=6;j+=3)for(let i=-6;i<=6;i+=3){
      const p=(y+j)*width+x+i;
      points.push(p);
      lo=Math.min(lo,a[p]); hi=Math.max(hi,a[p]);
    }
    if(hi-lo<28)continue;
    let sumA=0,sqA=0;
    for(const p of points){sumA+=a[p];sqA+=a[p]*a[p];}
    const varianceA=sqA-sumA*sumA/points.length;
    const scores:number[]=[];
    let best=Infinity,shift=0;
    for(let d=0;d<=Math.floor(size*.65);d++){
      const center=(vertical?y:x)+sign*d;
      if(center<6||center>=size-6)break;
      let score=Infinity;
      for(let cross=-2;cross<=2;cross++){
        const offset=vertical?sign*d*width+cross:sign*d+cross*width;
        let sumB=0,sqB=0,product=0;
        for(const p of points){
          const v=b[p+offset];
          sumB+=v; sqB+=v*v; product+=a[p]*v;
        }
        const varianceB=sqB-sumB*sumB/points.length;
        if(varianceB<36*points.length)continue;
        const correlation=(product-sumA*sumB/points.length)/Math.sqrt(varianceA*varianceB);
        score=Math.min(score,1-correlation);
      }
      scores.push(score);
      if(score<best){best=score;shift=d;}
    }
    if(best>.21||scores.length<7||scores.some((s,i)=>Math.abs(i-shift)>2&&s<best+.065))continue;
    votes.push({shift,region:vertical?Math.floor(x/54):Math.floor(y/30)});
  }
  if(votes.length<6)return null;
  votes.sort((l,r)=>l.shift-r.shift);
  const median=votes[Math.floor(votes.length/2)].shift;
  const agree=votes.filter(v=>Math.abs(v.shift-median)<=Math.max(1,median*.12));
  if(median<2||agree.length<Math.max(6,votes.length*.7)||new Set(agree.map(v=>v.region)).size<2)return null;
  return Math.round(100*median/size);
}
