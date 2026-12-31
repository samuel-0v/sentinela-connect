import test from 'node:test';
import assert from 'node:assert/strict';
import {displacement,width as w,height as h} from '../client/src/ptzFeedback';
let seed=17;
const a=Uint8Array.from({length:w*h},()=>((seed=Math.imul(seed,1664525)+1013904223)>>>24));
function shifted(dx:number,dy:number){
  return a.map((_,i)=>{
    const x=i%w-dx,y=Math.floor(i/w)-dy;
    return x<0||x>=w||y<0||y>=h?0:a[y*w+x];
  });
}
test('PTZ detects camera displacement in each requested direction',()=>{
  assert.equal(displacement(a,shifted(1,40),'up'),44);
  assert.equal(displacement(a,shifted(0,-43),'down'),48);
  assert.equal(displacement(a,shifted(43,0),'left'),27);
  assert.equal(displacement(a,shifted(-43,1),'right'),27);
});
test('PTZ rejects ambiguous, stationary, local and contrary motion',()=>{
  assert.equal(displacement(a,a,'left'),null);
  assert.equal(displacement(a,shifted(0,20),'down'),null);
  assert.equal(displacement(a,new Uint8Array(w*h),'up'),null);
  const b=a.slice(); b.set(shifted(0,12).subarray(0,w*20));
  assert.equal(displacement(a,b,'up'),null);
});
