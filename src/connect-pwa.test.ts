import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const root=new URL('../client/public/',import.meta.url);
const origin='https://connect.example.invalid';
test('Connect abre na raiz local e mantém ícones distintos para máscaras',()=>{
  const directory=new URL('assets/beiral/',root);
  const manifest=JSON.parse(readFileSync(new URL('connect.webmanifest',directory),'utf8'));
  assert.deepEqual([manifest.start_url,manifest.id,manifest.scope,manifest.display],['/','/','/','standalone']);
  for(const size of [192,512])for(const purpose of ['any','maskable']){
    const file=(purpose==='any'?'local':'maskable')+'-'+size+'.png';
    assert(manifest.icons.some((icon:{src:string;purpose:string;sizes:string})=>
      icon.src===file&&icon.purpose===purpose&&icon.sizes===size+'x'+size));
    const png=readFileSync(new URL(file,directory));
    assert.equal(png.readUInt32BE(16),size);
    assert.equal(png.readUInt32BE(20),size);
  }
});
test('PWA não intercepta APIs, vídeo, formulários, iframe, credenciais ou consultas',async()=>{
  type Event={request:object;respondWith:(value:Promise<Response>)=>void};
  let handle!:(event:Event)=>void;
  const self={location:{origin},addEventListener:(type:string,listener:typeof handle)=>{
    if(type==='fetch')handle=listener;
  }};
  const source=readFileSync(new URL('connect-sw.js',root),'utf8');
  runInNewContext(source,{self,URL,Response,AbortController,setTimeout,clearTimeout,fetch:async()=>{throw Error('offline')}});
  function visit(path:string,extra:object={}){
    let response:Promise<Response>|undefined;
    handle({request:{method:'GET',mode:'navigate',destination:'document',headers:new Headers(),
      url:new URL(path,origin).href,...extra},respondWith:r=>{response=r}});
    return response;
  }
  for(const url of ['/api/dashboard','/api/cameras','/api/login','/api/archive/local/mock/test.mkv',
    '/assets/recordings/index.html','/setup/google','/setup?view=ajustes&code=test','/live?view=ajustes','/?code=test','https://example.invalid/'])assert.equal(visit(url),undefined);
  for(const extra of [{method:'POST'},{mode:'cors'},{destination:'iframe'},
    {headers:new Headers({Authorization:'test'})},{headers:new Headers({Range:'bytes=0-99'})}])assert.equal(visit('/',extra),undefined);
  const settings=await visit('/setup?view=ajustes');
  assert.equal(settings?.status,503);
  assert.match(await settings.text(),/href=""/);
  const offline=await visit('/');
  assert.equal(offline?.status,503);
  assert.equal(offline.headers.get('Cache-Control'),'no-store');
  const html=await offline.text();
  assert.match(html,/Painel indisponível/);
  assert.match(html,/O endereço mudou/);
  assert.doesNotMatch(html,/<(script|input|form|iframe)|https?:\/\//i);
});

test('navegação sem resposta oferece ajuda após dez segundos e libera o temporizador',async()=>{
  let fire!:()=>void;
  let cleared=false;
  let handler!:(event:object)=>void;
  const self={location:{origin},addEventListener:(_:string,callback:typeof handler)=>{handler=callback}};
  runInNewContext(readFileSync(new URL('connect-sw.js',root),'utf8'),{
    self,URL,Response,AbortController,
    setTimeout:(callback:()=>void,ms:number)=>{assert.equal(ms,10000);fire=callback;return 1},
    clearTimeout:(id:number)=>{cleared=id===1},
    fetch:(_:object,{signal}:{signal:AbortSignal})=>new Promise((_,reject)=>{
      signal.addEventListener('abort',()=>reject(Error('timeout')));
    })
  });
  let result!:Promise<Response>;
  handler({request:{url:origin+'/live',method:'GET',mode:'navigate',destination:'document',headers:new Headers()},
    respondWith:(response:Promise<Response>)=>{result=response}});
  fire();
  assert.equal((await result).status,503);
  assert(cleared);
});
