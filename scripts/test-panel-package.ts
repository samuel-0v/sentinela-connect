import {strict as assert} from 'node:assert';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:net';

// Only run the local build, in a new directory with its own synthetic login.
const version=JSON.parse(readFileSync('package.json','utf8')).version;
const archive='sentinela-panel-'+version+'.tar.gz';
execFileSync('sha256sum',['-c',archive+'.sha256'],{cwd:'data'});
const entries=execFileSync('tar',['-tzf','data/'+archive],{encoding:'utf8'}).trim().split('\n');
assert(entries.includes('src/server.js')&&entries.includes('dist/index.html'));
assert(entries.every(name=>!name.includes('..')&&(name==='alerts.py'||name==='src/server.js'||name.startsWith('dist/'))));
const listener=createServer();
listener.listen(0,'127.0.0.1');
await once(listener,'listening');
const addr=listener.address();
assert(addr&&typeof addr==='object');
const origin='http://127.0.0.1:'+addr.port;
listener.close();
await once(listener,'close');
const dir=mkdtempSync(resolve('data','panel-smoke-'));
try{
  execFileSync('tar',['-xzf','data/'+archive,'-C',dir]);
  assert.deepEqual(readFileSync(resolve(dir,'alerts.py')),readFileSync('deploy/termux/alerts.py'));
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
    for(const url of ['/api/cameras','/api/alerts','/api/archive','/api/dashboard','/api/media/original/example.mkv']){
      assert.equal((await fetch(origin+url)).status,401);
    }
    const login=await fetch(origin+'/api/login',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({username:'admin',password:'admin'})});
    assert.equal(login.status,200);
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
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
    console.log('Pacote validado em demonstração isolada.');
  }finally{child.kill('SIGTERM');await exited}
}finally{rmSync(dir,{recursive:true,force:true})}
