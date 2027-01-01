import { UpdateNotice } from './UpdateNotice';
import { AddressHelp, InstallConnect } from './InstallConnect';
import { Dashboard } from './Dashboard';
import { Playback, clearRecordingHistory } from './Playback';
import { Live } from './Live';
import { api } from './api';
import Setup from './Setup';
import { Cameras, type Device } from './Cameras';
import Alerts from './Alerts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Cctv, ChevronRight, KeyRound, LockKeyhole, LogOut, Moon, Settings, Sun } from 'lucide-react';

function Logo({ href, onClick }: { href: string; onClick?: React.MouseEventHandler<HTMLAnchorElement> }) {
  return <a className="logo" aria-label="Sentinela Connect local, início" href={href} onClick={onClick}>
    <img className="logo-light" src="/assets/beiral/connect-claro.svg" alt="Sentinela Connect" />
    <img className="logo-dark" src="/assets/beiral/connect-escuro.svg" alt="Sentinela Connect" />
    <span className="local-label">Local</span>
  </a>;
}

function Login({ onSuccess, create, demo, trial, theme, toggleTheme }: {
  onSuccess: (username: string) => void;
  create: boolean;
  demo: boolean;
  trial: boolean;
  theme: Theme;
  toggleTheme: () => void;
}) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await api<{ ok: boolean; username: string }>('/api/login', { method: 'POST', body: JSON.stringify({ username:username.trim(), password, create }) });
      onSuccess(result.username);
    } catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível entrar'); }
    finally { setBusy(false); }
  }
  return <div className="login-page">
    <header className="topbar"><div className="bar-inner"><Logo href="/" /><div className="tools">
      <ThemeButton theme={theme} onToggle={toggleTheme} />
    </div></div></header>
    {trial && <div className="demo-bar">Primeiro acesso · Teste com contas reais. Use uma senha local exclusiva antes de conectar suas contas.</div>}
    <main className="content login-layout"><section className="login-card" aria-labelledby="login-title">
      <div className="login-copy">
        <img width="64" height="64" src="/assets/beiral/local.svg" alt="" />
        <h1 id="login-title">{create ? 'Crie seu acesso local' : 'Acesse sua conta'}</h1>
        <p>{create ? 'Escolha uma senha de pelo menos 10 caracteres para proteger o painel neste computador.' : demo ? 'Demonstração com dados fictícios. Use a conta de teste deste notebook.' : 'Entre para visualizar as câmeras e as gravações da sua casa.'}</p>
      </div>
      <form onSubmit={submit}>
        <label htmlFor="username">Usuário</label>
        <input id="username" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required />
        <label htmlFor="password">Senha</label>
        <input id="password" type="password" minLength={create ? 10 : undefined} autoComplete={create ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} required />
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary full" disabled={busy}>{busy ? 'Aguarde…' : create ? 'Criar acesso e configurar' : 'Entrar'}</button>
      </form>
      <p className="login-security"><LockKeyhole size={16} />Acesso local da residência</p>
      {!trial && !create && <InstallConnect/>}
    </section></main>
  </div>;
}

type Screen = 'home' | 'playback' | 'live' | 'cameras' | 'settings' | 'setup' | 'alerts';
type Theme = 'light' | 'dark';

const screenPaths: Record<Screen, string> = {
  home: '/',
  cameras: '/cameras',
  live: '/live',
  playback: '/recordings',
  settings: '/setup?view=ajustes',
  alerts: '/notifications',
  setup: '/setup',
};
const navigation = [
  ['home', 'Início', 'M3 10 12 3l9 7v11h-6v-7H9v7H3Z'],
  ['live', 'Ao vivo', 'M8 7a7 7 0 0 0 0 10m8 0a7 7 0 0 0 0-10M5 4a11 11 0 0 0 0 16m14 0a11 11 0 0 0 0-16M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0'],
  ['playback', 'Gravações', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2'],
  ['alerts', 'Alertas', 'M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3Zm5 10q2 2 4 0'],
  ['settings', 'Ajustes', 'M3 7h5m4 0h9M3 17h10m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0'],
] as const;

function route(): Screen {
  if (location.pathname === '/live') return 'live';
  if (location.pathname === '/recordings') return 'playback';
  if (location.pathname === '/notifications') return 'alerts';
  if (location.pathname === '/setup') {
    return new URLSearchParams(location.search).get('view') === 'ajustes' ? 'settings' : 'setup';
  }
  return location.pathname==='/cameras'?'cameras':'home';
}

function ThemeButton({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const label = theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro';
  return <button className="icon-action" type="button" aria-label={label} title={label} onClick={onToggle}>
    {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
  </button>;
}

export default function App() {
  const [username, setUsername] = useState<string | null>(null);
  const [trial, setTrial] = useState(false);
  const [panelDemo, setPanelDemo] = useState(false);
  const [demo, setDemo] = useState(false);
  const [create, setCreate] = useState(false);
  const [unavailable,setUnavailable] = useState(false);
  const [checking, setChecking] = useState(true);
  const [screen, setScreen] = useState<Screen>(route);
  const [devices, setDevices] = useState<Device[]>([]);
  const [selected, setSelected] = useState(() => sessionStorage.getItem('camera') || 'sala');
  const [error, setError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [themePreference, setThemePreference] = useState<Theme | null>(() => {
    try {
      const saved = localStorage.getItem('sentinela-connect-theme');
      return saved === 'light' || saved === 'dark' ? saved : null;
    } catch {
      return null;
    }
  });
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const theme = themePreference ?? (systemDark ? 'dark' : 'light');
  const device = devices.find(d => d.id === selected) || devices[0];

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setThemePreference(next);
    try { localStorage.setItem('sentinela-connect-theme', next); } catch { /* Use the preference for this visit. */ }
  }

  const pendingRefresh=useRef<AbortController|null>(null);
  const nextRefresh=useRef(10000);
  const reload=useCallback(async()=>{
    pendingRefresh.current?.abort();
    const controller=new AbortController();
    pendingRefresh.current=controller;
    const timeout=setTimeout(()=>controller.abort(),8000);
    nextRefresh.current=10000;
    try{
      const r=await fetch('/api/cameras',{signal:controller.signal});
      if(pendingRefresh.current!==controller)return;
      if(r.status===401){setUsername(null);setDevices([]);return;}
      if(!r.ok)throw Error();
      const rows:Device[]=await r.json();
      if(pendingRefresh.current!==controller)return;
      for(const d of rows){
        if(!d.active||d.recording||!d.connection?.retryAt||!d.observedAt)continue;
        const left=d.connection.retryAt-d.observedAt;
        if(left>0)nextRefresh.current=Math.min(nextRefresh.current,Math.max(2000,left+500));
      }
      setDevices(rows);setError('');
    }catch{
      if(pendingRefresh.current===controller)setError('Falha ao atualizar as câmeras. Tentando novamente em 10 segundos.');
    }finally{
      clearTimeout(timeout);
      if(pendingRefresh.current===controller)pendingRefresh.current=null;
    }
  },[]);
  useEffect(()=>{
    if(!username)return;
    let active=true;
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      if(!pendingRefresh.current)await reload();
      if(active)timer=setTimeout(poll,nextRefresh.current);
    }
    void poll();
    return ()=>{
      active=false;
      clearTimeout(timer);
      pendingRefresh.current?.abort();
      pendingRefresh.current=null;
    };
  },[username,reload]);
  useEffect(()=>{const update=()=>{setIncidentAt(undefined);setScreen(route())};window.addEventListener('popstate',update);return ()=>window.removeEventListener('popstate',update);},[]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let active = true;
    async function start() {
      const options = {signal:controller.signal, cache:'no-store' as const};
      const health = await api<{ok:boolean;firstRun:boolean;demo:boolean;panelDemo?:boolean;trial:boolean}>('/api/health',options);
      if (!active) return;
      if (health.ok !== true || typeof health.firstRun !== 'boolean') throw Error();
      setPanelDemo(!!health.panelDemo);setCreate(health.firstRun);setDemo(health.demo);setTrial(!!health.trial);
      if (health.firstRun) return;
      const response = await fetch('/api/me',options);
      if (response.status === 401) return;
      if (!response.ok) throw Error();
      const me = await response.json();
      if (!active) return;
      if (typeof me.username !== 'string' || !me.username) throw Error();
      setUsername(me.username);
      if(me.needsSetup && location.pathname==='/')navigate('setup');
    }
    start().catch(()=>{if(active)setUnavailable(true)}).finally(()=>{
      clearTimeout(timer);
      if(active)setChecking(false);
    });
    return ()=>{active=false;clearTimeout(timer);controller.abort()};
  },[]);

  const [incidentAt,setIncidentAt]=useState<number>();
  function navigate(next: Screen,at?:number) {
    setIncidentAt(at);
    if (location.pathname + location.search !== screenPaths[next]) history.pushState({}, '', screenPaths[next]);
    setScreen(next);
    window.scrollTo(0, 0);
  }
  function follow(event: React.MouseEvent<HTMLAnchorElement>, next: Screen) {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    navigate(next);
  }
  function chooseCamera(id: string) {
    sessionStorage.setItem('camera', id);
    setSelected(id);
  }
  async function logout() {
    setLogoutError('');
    setSigningOut(true);
    try {
      await api('/api/logout', { method: 'POST' });
      clearRecordingHistory();
      setDevices([]);
      setUsername(null);
    } catch (err) {
      setLogoutError(err instanceof Error ? err.message : 'Não foi possível sair.');
    } finally {
      setSigningOut(false);
    }
  }

  if (checking) return <div className="boot" role="status"><img width="72" height="72" src="/assets/beiral/local.svg" alt="Carregando Sentinela Connect local" /></div>;
  if (unavailable) return <main className="login-page login-layout content">
    <section className="login-card login-copy" role="alert">
      <img width="64" height="64" src="/assets/beiral/local.svg" alt="" />
      <h1>Painel indisponível</h1>
      <p>Não foi possível verificar o acesso ao Connect. Confira o Wi-Fi de casa e se o gravador está ligado.</p>
      <button className="primary full" onClick={()=>location.reload()}>Tentar novamente</button>
      <AddressHelp/>
    </section>
  </main>;
  if (!username) return <Login demo={demo} trial={trial} create={create} theme={theme} toggleTheme={toggleTheme}
    onSuccess={name => { setUsername(name); setCreate(false); if (create || (demo&&!panelDemo) || trial) navigate('setup'); }} />;

  const wizard = <Setup demo={trial ? false : demo} trial={trial}
    paused={trial || (!!devices.length && devices.every(d => !d.active))}
    finish={() => { if (trial) { void logout(); } else { void reload(); navigate('home'); } }} />;
  return <div className="app-shell">
    <header className="topbar"><div className="bar-inner">
      <Logo href={screenPaths[trial ? 'setup' : 'home']} onClick={event => follow(event, trial ? 'setup' : 'home')} />
      {!trial && <nav className="connect-nav" aria-label="Painel">
        {navigation.map(([id, title, path]) => {
          const current = screen === id || (id === 'settings' && (screen === 'setup'||screen==='cameras'));
          return <a key={id} href={screenPaths[id]} className={current ? 'active' : undefined}
            aria-current={current ? 'page' : undefined} onClick={event => follow(event, id)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>{title}
          </a>;
        })}
      </nav>}
      <div className="tools">
        <ThemeButton theme={theme} onToggle={toggleTheme} />
        {trial ? <>
          <PasswordDialog compact />
          <button className="icon-action" type="button" aria-label="Sair" title="Sair" disabled={signingOut} onClick={() => void logout()}><LogOut size={20} /></button>
        </> : <a className="icon-action" href={screenPaths.settings} aria-label="Ajustes da conta" title="Ajustes da conta" onClick={event => follow(event, 'settings')}><KeyRound size={20} /></a>}
      </div>
    </div></header>

    {trial && <div className="demo-bar">Teste com contas reais · Configuração isolada, sem gravação nem envio de vídeos.</div>}
    {demo && <div className="demo-bar">{panelDemo?'Connect 3.8.0 · Câmeras e dados simulados':'Simulação · Use apenas dados fictícios. Câmeras e Drive reais estão desconectados.'}</div>}
    <div className="workspace">
      {!trial && <UpdateNotice/>}
      {logoutError && <p className="panel-error" role="alert">{logoutError}</p>}
      {!trial && error && <p className="panel-error" role="alert">{error}</p>}
      {trial || screen === 'setup' ? wizard : screen === 'alerts' ? <Alerts devices={devices} demo={demo} open={(id,at)=>{chooseCamera(id);navigate(at===undefined?'live':'playback',at)}}/> : screen === 'settings' ?
        <main className="content compact settings">
          <div className="title"><h1>Ajustes</h1><p>Sentinela Connect 3.8.0 · {panelDemo?'Demonstração local':location.protocol==='https:'?'Acesso pela rede':'Acesso local'}</p></div>
          <div className="preferences">
            <section><h2>Monitoramento</h2><div className="settings-list">
              <button className="row settings-row" onClick={()=>navigate('cameras')}>
                <Cctv size={21}/><span><strong>Gerenciar câmeras</strong><small>{error?'Estado indisponível':devices.length?devices.filter(d=>d.recording).length+' de '+devices.length+' gravando':'Consultando câmeras…'}</small></span><ChevronRight size={18}/>
              </button>
              <button className="row settings-row" onClick={()=>navigate('alerts')}>
                <Bell size={20}/><span><strong>Alertas e notificações</strong><small>Histórico, eventos e entrega pelo ntfy</small></span><ChevronRight size={18}/>
              </button>
              <button className="row settings-row" onClick={()=>navigate('setup')}>
                <Settings size={20}/><span><strong>Configurar câmeras e contas</strong><small>Assistente de conexão e Google Drive</small></span><ChevronRight size={18}/>
              </button>
            </div></section>
            <section><h2>Acesso e aparência</h2><div className="settings-list">
              <button className="row settings-row" onClick={toggleTheme}>
                {theme==='dark'?<Moon size={20}/>:<Sun size={20}/>}<span><strong>Tema {theme==='dark'?'escuro':'claro'}</strong><small>Usar tema {theme==='dark'?'claro':'escuro'} neste navegador</small></span><ChevronRight size={18}/>
              </button>
              <InstallConnect settings/>
              <PasswordDialog demo={panelDemo}/>
              <button className="row settings-row" disabled={signingOut} onClick={()=>void logout()}>
                <LogOut size={20}/><span><strong>{signingOut?'Saindo…':'Sair'}</strong><small>Encerrar a sessão neste navegador</small></span><ChevronRight size={18}/>
              </button>
            </div></section>
          </div>
        </main> :
        screen==='home'? <Dashboard devices={devices} stale={!!error} reload={reload}
          open={(page,id)=>{if(id)chooseCamera(id);navigate(page)}}/> :
        device ? <div key={screen==='cameras'?device.id:screen}>{screen==='cameras'?<Cameras stale={!!error} all={devices} choose={chooseCamera} device={device} reload={reload} go={navigate}/>:screen==='playback'?<Playback incidentAt={incidentAt} device={device} devices={devices} choose={chooseCamera} go={navigate}/>:<Live device={device} devices={devices} choose={chooseCamera} go={navigate}/>}</div>
          : !error && <div className="boot" role="status">Consultando câmeras…</div>}
    </div>
  </div>;
}

function PasswordDialog({ compact = false,demo=false }: { compact?: boolean;demo?:boolean }) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [message,setMessage]=useState('');
  const [saved,setSaved]=useState(false);
  const [busy,setBusy]=useState(false);
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget;
    const data=new FormData(form);
    const current=data.get('current'),next=data.get('next');
    if(next!==data.get('confirm'))return setMessage('As novas senhas não coincidem.');
    if(demo){form.reset();setSaved(true);setMessage('Simulação concluída. A senha de demonstração continua a mesma.');return}
    setBusy(true);
    try{
      await api('/api/password',{method:'POST',body:JSON.stringify({current,next})});
      form.reset();setSaved(true);setMessage('Senha alterada. Use a nova senha no próximo acesso.');
    }catch(err){setMessage(err instanceof Error?err.message:'Não foi possível alterar a senha.');}
    finally{setBusy(false);}
  }
  return <><button className={compact ? 'icon-action' : 'row settings-row'} type="button" title={compact ? 'Alterar senha local' : undefined} aria-label={compact ? 'Alterar senha local' : undefined}
    onClick={() => { setMessage(''); setSaved(false); dialog.current?.showModal(); }}>
    <KeyRound size={20} />{!compact && <><span><strong>Alterar senha local</strong><small>Proteger o acesso ao painel</small></span><ChevronRight size={18} /></>}
    </button>
    <dialog ref={dialog} className="setup-pane password-dialog" aria-labelledby="pass-title" onClose={()=>dialog.current?.querySelector('form')?.reset()}>
      <form onSubmit={submit}><h2 id="pass-title">Alterar senha local</h2>
        {!saved&&<><p>{demo?'Use apenas dados fictícios. A senha não será alterada.':'Escolha uma senha com pelo menos 10 caracteres. As outras sessões deste acesso serão encerradas.'}</p>
        <label>Senha atual<input type="password" name="current" autoComplete="current-password" required/></label>
        <label>Nova senha<input type="password" name="next" autoComplete="new-password" minLength={10} maxLength={256} required/></label>
        <label>Confirmar nova senha<input type="password" name="confirm" autoComplete="new-password" minLength={10} maxLength={256} required/></label></>}
        {message&&<p role={saved?'status':'alert'}>{message}</p>}
        <footer><button type="button" disabled={busy} onClick={()=>dialog.current?.close()}>{saved?'Fechar':'Cancelar'}</button>
        {!saved&&<button disabled={busy} className="primary">Salvar senha</button>}</footer>
      </form>
    </dialog></>;
}
