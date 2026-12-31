import {useEffect,useState} from 'react';
import {ArrowLeft, ArrowRight,Camera,Check, Cloud, HardDrive, ShieldCheck, RefreshCw, Plus, Settings2, Video, Volume2} from 'lucide-react';
import './setup.css';

type Row={yooseeName?:string;customName?:boolean;id:string;deviceId:string;host:string;saved:boolean;name:string;mode:string;password?:string;username?:string;port?:number|string;streamPath?:string;online?:boolean;added?:boolean;originalHost?:string};
type Drive={connected:boolean;email?:string;pending?:boolean;folder?:string;free?:number|null;available?:boolean};
const retentionOptions=[0,7,15,30,60,90];
const steps=['Fontes','Google Drive','Câmeras','Revisão'];
const modes:Record<string,string>={auto:'Automático',rtsp:'RTSP local',yoosee:'Yoosee remoto'};
async function api<T>(step:string,body?:object):Promise<T>{
  const response=await fetch('/api/setup'+step,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Não foi possível concluir esta etapa.');
  return data;
}
export default function Setup({finish,paused,demo,trial=false}:{trial?:boolean;demo:boolean;finish:()=>void;paused:boolean}){
  const [step,setStep]=useState(0), [rows,setRows]=useState<Row[]>([]);
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[region,setRegion]=useState('BR');
  const [clientFile,setClientFile]=useState<File>();
  const [drive,setDrive]=useState<Drive>(),[folder,setFolder]=useState('Sentinela');
  const [retentionDays,setRetentionDays]=useState(0);
  const [modernRtsp,setModernRtsp]=useState(demo);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[login,setLogin]=useState(trial),[yooseeAvailable,setYooseeAvailable]=useState(true);
  const [probes,setProbes]=useState<Record<string,{busy:boolean;video?:boolean;audio?:boolean;message?:string}>>({});
  const [found,setFound]=useState<number>(),[waiting,setWaiting]=useState(false),[done,setDone]=useState(false);
  function move(n:number){setError('');setStep(n);window.scrollTo(0,0);}
  async function run(task:()=>Promise<void>){
    setBusy(true);setError('');
    try{await task();}catch(e){setError(e instanceof Error?e.message:'Falha na conexão.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{void run(async()=>{
    const state=await api<{cameras:Row[];yooseeAvailable?:boolean;retentionDays?:number}>('');
    setYooseeAvailable(state.yooseeAvailable !== false);
    setModernRtsp(demo||state.retentionDays!==undefined);
    if (retentionOptions.includes(state.retentionDays||0)) setRetentionDays(state.retentionDays||0);
    setRows(state.cameras.map(r=>({...r,originalHost:r.host})));
  });},[]);
  function update(id:string,values:Partial<Row>){setRows(old=>old.map(r=>r.id===id?{...r,...values}:r));setProbes(old=>{const next={...old};delete next[id];return next;});}
  function discover(useLogin:boolean){void run(async()=>{
    const input=useLogin?{email:email.trim(),password,region}:{};
    setPassword('');
    const {devices}=await api<{devices:{deviceId:string;online:boolean;yooseeName?:string}[]}>('/discover',input);
    setFound(devices.length);
    const next:Row[]=rows.filter(r=>!r.added||!r.deviceId||devices.some(d=>d.deviceId===r.deviceId))
      .map(r=>({...r,online:undefined,yooseeName:undefined}));
    for(const device of devices){
      const existing=next.find(r=>r.deviceId===device.deviceId);
      const match=existing||next.find(r=>!r.deviceId&&!r.saved&&!r.host);
      if(match){
        Object.assign(match,device);
        if(!existing)match.mode='yoosee';
        if(!match.customName&&device.yooseeName)match.name=device.yooseeName;
        continue;
      }
      let i=2;while(next.some(r=>r.id==='camera'+i))i++;
      next.push({id:'camera'+i,name:device.yooseeName||'Câmera '+i,...device,mode:'yoosee',host:'',saved:false,added:true});
    }
    setRows(next);setEmail('');setLogin(false);
  });}
  async function probe(row:Row){
    setProbes(old=>({...old,[row.id]:{busy:true}}));
    try {
      const result=await api<{video?:boolean;audio?:boolean;message?:string}>('/probe',{
        id:row.id,host:row.host,username:row.username?.trim()||'admin',password:row.password||'',
        port:Number(row.port||554),streamPath:row.streamPath?.trim()||'/onvif1'
      });
      setProbes(old=>({...old,[row.id]:{busy:false,video:result.video!==false,audio:result.audio===true,message:result.message}}));
    } catch(e) { setProbes(old=>({...old,[row.id]:{busy:false,message:e instanceof Error?e.message:'Não foi possível testar o RTSP.'}})); }
  }
  async function readDrive(){
    const d=await api<Drive>('/drive');setDrive(d);
    if(d.folder)setFolder(d.folder);
    if(d.pending){setWaiting(false);setClientFile(undefined);}
  }
  useEffect(()=>{
    if(step!==1||!waiting)return;
    const timer=setInterval(async()=>{try{const d=await api<Drive>('/drive');if(d.pending){setDrive(d);setClientFile(undefined);setWaiting(false);setError('');}}catch{}},5000);
    const stop=setTimeout(()=>setWaiting(false),120000);
    return ()=>{clearInterval(timer);clearTimeout(stop);};
  },[waiting,step]);
  function connect(){
    const tab=window.open('about:blank','_blank');
    if(!tab){setError('Permita a abertura da janela do Google e tente novamente.');return;}
    tab.opener=null;
    void run(async()=>{try{let credentials;
      if(clientFile){
        try{credentials=JSON.parse(await clientFile.text());}
        catch{throw Error('Escolha um arquivo JSON válido de aplicativo Google Desktop.');}
      }
      const {url}=await api<{url:string}>('/google',{credentials});tab.location.href=url;setWaiting(true);}catch(e){tab.close();throw e;}});
  }
  function next(){
    if(step===0&&login&&(email||password)){discover(true);return;}
    if(step===0){setPassword('');move(1);if(!drive)void run(readDrive);return;}
    if(step===1&&(!drive?.connected||!folder.trim()||waiting)){setError('Confirme a conta e a pasta do Drive antes de continuar.');return;}
    if(step===2){
      for(const r of rows){
        if(!r.name.trim())return setError('Informe um nome para cada câmera.');
        if((r.mode!=='yoosee'&&!r.host)||(!r.deviceId&&r.mode!=='rtsp'))return setError('Confira a origem de '+r.name+'.');
        if(r.mode==='rtsp' && (!Number.isInteger(Number(r.port||554)) || Number(r.port||554)<1 || Number(r.port||554)>65535))return setError('Confira a porta RTSP de '+r.name+'.');
        if(r.host&&(!r.saved||r.host!==r.originalHost)&&!r.password?.trim())return setError('Informe a senha RTSP de '+r.name+'.');
      }
    }
    if(step<3)return move(step+1);
    void run(async()=>{
      await api('/save',{cameras:rows,folder,email:drive?.email,changed:!!drive?.pending,...(modernRtsp?{retentionDays}:{})});
      setRows(rows.map(r=>({...r,password:''})));setDone(true);
    });
  }
  if(done)return <main className="content compact setup"><section className="setup-pane"><ShieldCheck size={36}/><h1>{demo?'Simulação concluída':'Configuração salva'}</h1><p>{demo?'A demonstração não altera as câmeras nem envia vídeos.':trial?'As contas e os perfis foram salvos somente no ambiente de teste. Nenhum gravador foi iniciado.':'As gravações continuam pausadas. Escolha uma câmera no painel para iniciar a captura e o envio.'}</p><button className="primary" onClick={finish}>{trial?'Encerrar teste':'Abrir câmeras'}</button></section></main>;
  return <main className="content compact setup">
    <div className="section-heading"><h1>Configurar câmeras e contas</h1><p>Conecte suas contas e escolha como receber o vídeo de cada câmera.</p></div>
    <ol className="steps">{steps.map((s,i)=><li key={s} aria-current={step===i?'step':undefined} className={step>=i?'passed':''}><span>{i<step?<Check size={16}/>:i+1}</span>{s}</li>)}</ol>
    <form className="setup-pane" onSubmit={e=>{e.preventDefault();next()}}>
    {step===0&&<>
      <h2><Camera/>Fontes de vídeo</h2>
      <p>Escolha uma câmera local por RTSP. O Yoosee é opcional e só aparece quando o serviço está disponível neste computador.</p>
      {!yooseeAvailable&&<div className="setup-note">Yoosee indisponível neste ambiente. Configure o endereço RTSP abaixo; isso não impede o vídeo local.</div>}
      {yooseeAvailable&&!login?<div className="setup-options"><button type="button" disabled={busy} onClick={()=>discover(false)}><RefreshCw size={17}/>{demo?'Simular descoberta':'Usar sessão salva'}</button>
      {!demo&&<button type="button" onClick={()=>setLogin(true)}>Entrar com e-mail</button>}</div>:yooseeAvailable&&<>
      <div className="setup-fields"><label>E-mail Yoosee<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)}/></label>
      <label>Senha Yoosee<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
      <label>País<input maxLength={2} value={region} onChange={e=>setRegion(e.target.value.toUpperCase())}/></label></div>
      <p>Entrar pode encerrar outra sessão do Yoosee. A sessão fica no chaveiro do computador. O Connect não salva sua senha Yoosee.</p>
      <div className="setup-options"><button type="button" disabled={busy||!email.includes('@')||!password||region.length!==2} onClick={()=>discover(true)}>Entrar e buscar câmeras</button><button type="button" onClick={()=>{setPassword('');setLogin(false)}}>Cancelar</button></div></>}
      <h3>{found===undefined?'Perfis locais':'Dispositivos encontrados · '+found}</h3>
      {rows.map(r=><div className="setup-row" key={r.id}><span>{r.name}{r.yooseeName&&<small>{r.yooseeName===r.name?'Nome do Yoosee':'No Yoosee: '+r.yooseeName}</small>}</span><small>{r.online===undefined?(r.deviceId?'Yoosee configurado':r.saved?'RTSP configurado':'Configurar'):(r.online?'Online':'Offline')}{r.deviceId?' · …'+r.deviceId.slice(-4):''}</small></div>)}
    </>}
    {step===1&&<>
      <h2><Cloud/>Destino das gravações</h2>
      {drive?.connected?<div className="drive-account"><HardDrive/><div><strong>{drive.email}</strong><small>{drive.free!=null?(drive.free/1e9).toLocaleString('pt-BR',{maximumFractionDigits:1})+' GB livres':'Google Drive'}{drive.pending?' · Aguardando confirmação':''}</small></div></div>:<p>Autorize o acesso pelo Google. A senha da conta não passa pelo Sentinela.</p>}
      <div className="setup-options">{!demo&&<button type="button" disabled={busy||waiting||(drive?.available===false&&!clientFile)} onClick={connect}>{drive?.connected?'Escolher outra conta':'Entrar com Google'}</button>}<button type="button" disabled={busy} onClick={()=>void run(readDrive)}>Atualizar</button></div>
      {waiting&&<p>Aguardando autorização na janela do Google. <button type="button" onClick={()=>void run(async()=>{await api('/cancel-google',{});setWaiting(false);await readDrive()})}>Cancelar troca</button></p>}
      {drive?.available===false&&<label>Credenciais do aplicativo Google Desktop (.json)<input type="file" accept=".json,application/json" onChange={e=>setClientFile(e.target.files?.[0])}/><small>Selecione o arquivo do projeto OAuth apenas na primeira configuração deste computador.</small></label>}
      <label>Pasta no Meu Drive<input required maxLength={80} value={folder} onChange={e=>setFolder(e.target.value)}/></label>
      <p>Uma pasta privada será criada se necessário. Os arquivos antigos não serão movidos.</p>
      {modernRtsp&&<><label>Retenção no Drive<select value={retentionDays} onChange={e=>setRetentionDays(Number(e.target.value))}>{retentionOptions.map(days=><option value={days} key={days}>{days===0?'Nunca excluir':days+' dias'}</option>)}</select></label>
      <p>Ao excluir, os arquivos antigos deste app na conta escolhida também podem ser removidos permanentemente. Use “Nunca excluir” para novas instalações se preferir gerenciar isso manualmente.</p></>}
    </>}
    {step===2&&<>
      <h2><Settings2/>Nomes e conexão</h2><p>RTSP é independente do Yoosee. Usuário, porta e caminho são opcionais: usamos <strong>admin</strong>, <strong>554</strong> e <strong>/onvif1</strong> quando ficarem em branco.</p>
      {rows.map(r=><fieldset key={r.id}><legend>{r.deviceId?'Yoosee · …'+r.deviceId.slice(-4):'Câmera local'}</legend>
        <div className="setup-fields"><label>Nome<input required maxLength={32} value={r.name} onChange={e=>update(r.id,{name:e.target.value,customName:true})}/></label>
        <label>Modo<select value={r.mode} onChange={e=>update(r.id,{mode:e.target.value})}>{Object.entries(modes).map(([m,title])=><option key={m} disabled={!r.deviceId&&m!=='rtsp'} value={m}>{title}</option>)}</select></label></div>
        <div className="setup-fields"><label>IP local RTSP<input required={r.mode!=='yoosee'} placeholder="192.168.1.20" value={r.host} onChange={e=>update(r.id,{host:e.target.value.trim()})}/></label>
        {modernRtsp&&<label>Usuário RTSP <small>padrão: admin</small><input autoComplete="username" placeholder="admin" value={r.username||''} onChange={e=>update(r.id,{username:e.target.value})}/></label>}</div>
        {modernRtsp&&<div className="setup-fields"><label>Porta <small>padrão: 554</small><input inputMode="numeric" placeholder="554" value={r.port??''} onChange={e=>update(r.id,{port:e.target.value})}/></label>
        <label>Caminho do stream <small>padrão: /onvif1</small><input placeholder="/onvif1" value={r.streamPath||''} onChange={e=>update(r.id,{streamPath:e.target.value})}/></label>
        <label>Senha RTSP<input type="password" autoComplete="new-password" placeholder={r.saved&&r.host===r.originalHost?'Manter a senha atual':'Senha da câmera'} value={r.password||''} onChange={e=>update(r.id,{password:e.target.value})}/></label></div>}
        {modernRtsp&&r.mode==='rtsp'&&<div className="probe-row"><button type="button" disabled={busy||!r.host||probes[r.id]?.busy} onClick={()=>void probe(r)}><Video size={16}/>{probes[r.id]?.busy?'Testando…':'Testar vídeo e áudio'}</button>{probes[r.id]&&!probes[r.id].busy&&!probes[r.id].message&&<small className="probe-ok"><Video size={14}/>Vídeo {probes[r.id].video?'OK':'não detectado'} · <Volume2 size={14}/>Áudio {probes[r.id].audio?'OK':'não detectado'}</small>}{probes[r.id]?.message&&<small className="probe-error">{probes[r.id].message}</small>}</div>}
        {r.yooseeName&&r.name!==r.yooseeName&&<button type="button" onClick={()=>update(r.id,{name:r.yooseeName,customName:false})}>Usar nome do Yoosee · {r.yooseeName}</button>}
        {r.added&&<button type="button" onClick={()=>setRows(rows.filter(x=>x.id!==r.id))}>Remover da configuração</button>}
      </fieldset>)}
      <button type="button" onClick={()=>{let i=2;while(rows.some(r=>r.id==='camera'+i))i++;setRows([...rows,{id:'camera'+i,name:'Câmera '+i,deviceId:'',mode:'rtsp',host:'',saved:false,added:true}])}}><Plus size={16}/>Adicionar câmera RTSP</button>
    </>}
    {step===3&&<>
      <h2><ShieldCheck/>Revisar configuração</h2>
      <p>Confira o destino e as câmeras. Salvar mantém os gravadores pausados.</p>
      <div className="setup-row">Google Drive<strong>{drive?.email}</strong></div>
      <div className="setup-row">Pasta<strong>{folder}</strong></div>
      <div className="setup-row">Retenção<strong>{modernRtsp?(retentionDays===0?'Nunca excluir':retentionDays+' dias'):'30 dias (configuração atual)'}</strong></div>
      {rows.map(r=><div className="setup-row" key={r.id}>{r.name}<strong>{modes[r.mode]}{r.mode!=='yoosee'?' · '+r.host:''}</strong></div>)}
      <p>Segmentos de 1 minuto, envio em blocos de 10 minutos e retenção de {modernRtsp?(retentionDays===0?'nunca excluir':retentionDays+' dias'):'30 dias'} no Drive. A qualidade segue o stream escolhido da câmera; este assistente não faz transcodificação.</p>
      <p>Depois de salvar, abra <strong>Câmeras</strong> e escolha <strong>Iniciar gravação</strong> para começar a captura e o envio.</p>
      {trial?<p>Ao salvar, o Connect verificará a pasta no Drive real e poderá criá-la se ela não existir. Esta configuração não será aplicada ao gravador principal.</p>:(drive?.pending||folder!==drive?.folder)&&<p>Ao retomar, os arquivos pendentes irão para o destino acima. A página pública mantém a restrição à conta original.</p>}
      {!paused&&<p role="alert">Pause todas as câmeras no painel antes de salvar.</p>}
    </>}
    {error&&<p className="setup-error" role="alert">{error}</p>}
    <footer><button type="button" disabled={busy} onClick={()=>step?move(step-1):void run(async()=>{await api('/cancel',{});finish()})}><ArrowLeft size={16}/>{step?'Voltar':'Sair'}</button>
      <button className="primary" disabled={busy||!rows.length||(step===3&&!paused)}>{busy?'Aguarde…':step===3?'Salvar configuração':'Continuar'}<ArrowRight size={16}/></button></footer>
    </form>
  </main>;
}
