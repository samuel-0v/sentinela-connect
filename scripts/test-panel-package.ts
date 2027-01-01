import {strict as assert} from 'node:assert';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:net';

// Only run the local build, in a new directory with its own synthetic login.
const version=JSON.parse(readFileSync('package.json','utf8')).version;
const maintenance=process.argv.includes('--maintenance');
const archive=(maintenance?'sentinela-maintenance-':'sentinela-panel-')+version+'.tar.gz';
execFileSync('sha256sum',['-c',archive+'.sha256'],{cwd:'data'});
const entries=execFileSync('tar',['-tzf','data/'+archive],{encoding:'utf8'}).trim().split('\n');
assert(entries.includes('src/server.js')&&entries.includes('dist/index.html'));
const extras=['guard.py','install-guard.sh','start.sh','src/','src/recording.js','src/yoosee.py','package.json','package-lock.json'];
assert(entries.every(name=>!name.split('/').includes('..')&&(name==='alerts.py'||name==='src/server.js'||name.startsWith('dist/')||
  (maintenance&&(extras.includes(name)||name.startsWith('node_modules/'))))));
if(maintenance){
  assert(extras.every(name=>entries.includes(name)));
  assert(!entries.some(name=>/node_modules\/(glob|minimatch|@fastify\/static)\//.test(name)||name.endsWith('.node')));
}
const listener=createServer();
listener.listen(0,'127.0.0.1');
await once(listener,'listening');
const addr=listener.address();
assert(addr&&typeof addr==='object');
const origin='http://127.0.0.1:'+addr.port;
listener.close();
await once(listener,'close');
const dir=mkdtempSync(resolve(maintenance?tmpdir():'data','panel-smoke-'));
try{
  execFileSync('tar',['-xzf','data/'+archive,'-C',dir]);
  assert.deepEqual(readFileSync(resolve(dir,'alerts.py')),readFileSync('deploy/termux/alerts.py'));
  if(maintenance){
    for(const file of ['guard.py','install-guard.sh','start.sh','src/yoosee.py','package.json','package-lock.json'])
      assert.deepEqual(readFileSync(resolve(dir,file)),readFileSync(file.endsWith('.sh')||file==='guard.py'?'deploy/termux/'+file:file));
  }
  const child=spawn(process.execPath,['src/server.js','--demo','--panel-demo'],{
    cwd:dir,env:{PATH:process.env.PATH,PORT:String(addr.port)},stdio:'inherit'
  });
  const exited=once(child,'exit');
  try{
    for(let i=0;i<60;i++){
      if(child.exitCode!==null)throw Error('O painel não iniciou');
      const health=await fetch(origin+'/api/health').catch(()=>null);
      if(health){assert((await health.json()).panelDemo);break}
      await delay(100);
    }
    for(const url of ['/api/cameras','/api/setup','/api/setup/drive','/api/alerts','/api/archive','/api/dashboard','/api/media/original/example.mkv']){
      const denied=await fetch(origin+url);
      assert.equal(denied.status,401);
      assert.match(denied.headers.get('cache-control')??'',/no-store/);
    }
    const worker=await fetch(origin+'/connect-sw.js');
    assert.equal(worker.status,200);
    assert.match(worker.headers.get('cache-control')??'',/no-cache/);
    assert.equal(worker.headers.get('x-content-type-options'),'nosniff');
    const shell=await fetch(origin+'/live');
    assert.equal(shell.headers.get('referrer-policy'),'no-referrer');
    assert.equal(shell.headers.get('x-frame-options'),'SAMEORIGIN');
    assert.match(worker.headers.get('content-type')??'',/javascript/);
    assert.equal(await worker.text(),readFileSync('client/public/connect-sw.js','utf8'));
    const manifest=await fetch(origin+'/assets/beiral/connect.webmanifest');
    assert.match(manifest.headers.get('content-type')??'',/manifest\+json/);
    assert.equal((await manifest.json()).start_url,'/');
    const login=await fetch(origin+'/api/login',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({username:'admin',password:'admin'})});
    assert.equal(login.status,200);
    assert.match(login.headers.get('set-cookie')??'',/HttpOnly/i);
    assert.match(login.headers.get('set-cookie')??'',/SameSite=Strict/i);
    assert.match(login.headers.get('cache-control')??'',/no-store/);
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    const setup=await fetch(origin+'/api/setup',{headers:{cookie}});
    assert.equal(setup.status,200);
    assert.match(setup.headers.get('cache-control')??'',/no-store/);
    assert.equal((await setup.json()).cameras.length,2);
    const list=async()=>await (await fetch(origin+'/api/cameras',{headers:{cookie}})).json();
    assert((await list()).every((d:{simulated:boolean})=>d.simulated));
    const post=(action:string,from=origin)=>fetch(origin+'/api/cameras/sala',{method:'POST',
      headers:{cookie,origin:from,'content-type':'application/json'},body:JSON.stringify({action})});
    assert.equal((await post('stop','https://example.invalid')).status,403);
    assert.equal((await post('unknown')).status,400);
    assert((await list())[0].active);
    assert.equal((await post('stop')).status,200);
    assert(!(await list())[0].active);
    assert((await list())[1].active);
    assert.equal((await fetch(origin+'/assets/recordings/index.html')).status,200);
    for(const file of ['LICENCA.txt', 'NotoSans-Medium.ttf', 'NotoSansMono-Medium.ttf', 'connect-claro.svg', 'connect-escuro.svg', 'local.svg', 'local-192.png', 'local-512.png', 'maskable-192.png', 'maskable-512.png', 'connect.webmanifest', 'tokens.css', 'brand.css']){
      const path='/assets/beiral/'+file;
      const response=await fetch(origin+path);
      assert.equal(response.status,200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()),readFileSync('client/public'+path));
    }
    // Check every production asset, including lazy player chunks and WASM.
    const assets=entries.filter(name=>name.startsWith('dist/assets/')&&!name.endsWith('/'));
    assert(assets.some(name=>name.endsWith('.wasm')));
    for(const asset of assets){
      const response=await fetch(origin+'/'+asset.slice('dist/'.length));
      assert.equal(response.status,200,asset);
      if(asset.endsWith('.wasm'))assert.match(response.headers.get('content-type')??'',/application\/wasm/);
      if(asset.endsWith('.js'))assert.match(response.headers.get('content-type')??'',/javascript/);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()),readFileSync(resolve(dir,asset)),asset);
    }
    const css=origin+'/assets/beiral/brand.css';
    const head=await fetch(css,{method:'HEAD'});
    assert.equal(head.status,200);
    assert.match(head.headers.get('content-type')??'',/text\/css/);
    const etag=head.headers.get('etag');
    assert(etag);
    const unchanged=await fetch(css,{headers:{'if-none-match':etag,'cache-control':'max-age=0'}});
    assert.equal(unchanged.status,304);
    const partial=await fetch(css,{headers:{range:'bytes=0-15'}});
    assert.equal(partial.status,206);
    assert.equal((await partial.arrayBuffer()).byteLength,16);
    for(const name of ['beiral/','beiral/ausente.css','.env','recordings/.private']){
      assert.equal((await fetch(origin+'/assets/'+name,{redirect:'manual'})).status,404);
    }
    console.log(assets.length,'arquivos validados, incluindo HEAD, ETag e Range.');
    const logout=await fetch(origin+'/api/logout',{method:'POST',headers:{origin,cookie}});
    assert.equal(logout.status,200);
    assert.match(logout.headers.get('set-cookie')??'',/Expires=Thu, 01 Jan 1970|Max-Age=0/i);
    console.log('Pacote validado em demonstração isolada.');
  }finally{child.kill('SIGTERM');await exited}
}finally{rmSync(dir,{recursive:true,force:true})}
