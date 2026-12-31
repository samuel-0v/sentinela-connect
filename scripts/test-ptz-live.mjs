import {chromium} from 'playwright';
// Run after npm run build. All network requests and camera frames are simulated.
const browser=await chromium.launch({headless:true});
try {
await Promise.all([true,false].flatMap(rtc=>[360,390,1280].map(async width=>{
const local=width!==360;
const level=local?(width===1280?'normal':rtc?'fine':'wide'):undefined;
const id=!local?'camera2':'sala';
const p=await browser.newPage({viewport:{width,height:820}});
p.setDefaultTimeout(4500);
await p.addInitScript(()=>{window.RTCPeerConnection=class {addTransceiver(){} async createOffer(){return {sdp:'mock'}} async setLocalDescription(){} async setRemoteDescription(){} close(){}};Object.defineProperties(HTMLMediaElement.prototype,{paused:{get:()=>!!window.isPaused},readyState:{get:()=>4},seeking:{get:()=>false},currentTime:{get:()=>performance.now()/1000}});
Object.defineProperty(HTMLVideoElement.prototype,'videoWidth',{get:()=>1280});
HTMLMediaElement.prototype.play=async()=>{};
CanvasRenderingContext2D.prototype.drawImage=()=>{window.sampled=true;};
HTMLMediaElement.prototype.canPlayType=()=>'probably';});
const moves=[];
await p.route('**/*',async r=>{
 const u=new URL(r.request().url()).pathname;
 if(u==='/live')return r.fulfill({path:'dist/index.html'});
 if(u.startsWith('/assets/hls-'))return r.fulfill({contentType:'text/javascript',body:'export default {isSupported:()=>false}'});
 if(u.startsWith('/assets/'))return r.fulfill({path:'dist'+u});
 if(u==='/hls')return r.fulfill({body:'#EXTINF'.repeat(5)});
 if(u.startsWith('/api/ptz'))moves.push({url:u,...r.request().postDataJSON()});
 await r.fulfill({json:({'/api/ptz':{ok:false,unconfirmed:true},'/api/health':{ok:true,firstRun:false},'/api/me':{username:'teste'},'/api/cameras':[{id,name:id,localPtz:local,playerPtz:local?undefined:'ready',sharedLive:{rtc},active:true,recording:true,history:[]}],'/api/live/start':{id:'test',playlist:'/hls'}})[u]||{}});
});
p.on('pageerror',e=>console.log(e.message));
await p.goto('https://sentinela.test/live');
await p.getByRole('button',{name:'Iniciar ao vivo',exact:true}).click();
await p.locator('.primary-feed .feed-meta').filter({hasText:rtc?'WebRTC':'HLS'}).waitFor();
await p.getByRole('button',{name:'Mover',exact:true}).click();
const selector=p.getByRole('combobox',{name:'Passo ONVIF'});
if(local){
 if(await selector.inputValue()!=='wide')throw Error('default');
 await selector.selectOption(level);
}else if(await selector.count())throw Error('Yoosee');
if(await p.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth))throw Error('overflow');
const b=p.getByRole('button',{name:'Mover para cima'});
await p.evaluate(()=>window.isPaused=true);
await b.click();if(moves.length)throw Error('paused');
await p.evaluate(()=>window.isPaused=false);
await b.click();
await b.evaluate(el=>el.click());
await p.getByText(local?'Comando enviado sem confirmação':'A câmera respondeu.',{exact:false}).waitFor();
console.log(id,width,moves.length,moves[0]?.camera,moves[0]?.direction,await b.isDisabled(),await p.evaluate(()=>document.documentElement.scrollWidth));
if(moves.length!==1||moves[0].level!==level||moves[0].url!==(local?'/api/ptz':'/api/ptz/player')||moves[0].camera!==id||moves[0].direction!=='up'||!await b.isDisabled())throw Error('controle');

await p.waitForFunction(()=>!document.querySelector('.ptz-pad').disabled,null,{timeout:local?2000:3500});
if(moves.length!==1||await p.evaluate(()=>window.sampled))throw Error('duplicate or snapshot');
await p.close();
})));
}finally{await browser.close()}
