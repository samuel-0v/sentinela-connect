import { Playback, Live } from './Viewer';
import { api } from './api';
import Setup from './Setup';
import { Cameras, type Device } from './Cameras';
import Alerts from './Alerts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Cctv, ChevronRight, Clock3, KeyRound, LockKeyhole, LogOut, Moon, Radio, Settings, Sun } from 'lucide-react';

function Logo({ href, onClick }: { href: string; onClick?: React.MouseEventHandler<HTMLAnchorElement> }) {
  return <a className="logo" href={href} onClick={onClick}>
    <svg aria-hidden="true" viewBox="0 0 36 36" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <path d="M4 13V9Q4 4 9 4H13 M23 4H27Q32 4 32 9V13 M32 23V27Q32 32 27 32H23 M13 32H9Q4 32 4 27V23" />
      <circle cx="18" cy="18" r="7" />
      <circle cx="18" cy="18" r="1.6" fill="currentColor" stroke="none" />
    </svg>
    Sentinela <span>Connect</span>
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
        <h1 id="login-title">{create ? 'Crie seu acesso local' : 'Acesse sua conta'}</h1>
        <p>{create ? 'Escolha uma senha de pelo menos 10 caracteres para proteger o painel neste computador.' : demo ? 'Use o acesso de teste. Você poderá alterar a senha após entrar.' : 'Entre para visualizar as câmeras e as gravações da sua casa.'}</p>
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
    </section></main>
  </div>;
}

type Screen = 'playback' | 'live' | 'cameras' | 'settings' | 'setup' | 'alerts';
type Theme = 'light' | 'dark';

const screenPaths: Record<Screen, string> = {
  cameras: '/cameras',
  live: '/live',
  playback: '/recordings',
  settings: '/setup?view=ajustes',
  alerts: '/notifications',
  setup: '/setup',
};
const navigation = [
  ['cameras', 'Câmeras', Cctv],
  ['live', 'Ao vivo', Radio],
  ['playback', 'Gravações', Clock3],
  ['settings', 'Ajustes', Settings],
  ['alerts', 'Notificações', Bell],
] as const;

function route(): Screen {
  if (location.pathname === '/live') return 'live';
  if (location.pathname === '/recordings') return 'playback';
  if (location.pathname === '/notifications') return 'alerts';
  if (location.pathname === '/setup') {
    return new URLSearchParams(location.search).get('view') === 'ajustes' ? 'settings' : 'setup';
  }
  return 'cameras';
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
  const [demo, setDemo] = useState(false);
  const [create, setCreate] = useState(false);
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

  const reload=useCallback(async()=>{
    try{
      const r=await fetch('/api/cameras');
      if(r.status===401){setUsername(null);setDevices([]);return;}
      if(!r.ok)throw Error();
      setDevices(await r.json());setError('');
    }catch{setError('Falha ao atualizar as câmeras. Tentando novamente em 10 segundos.');}
  },[]);
  useEffect(()=>{if(!username)return;void reload();const t=setInterval(reload,10000);return ()=>clearInterval(t);},[username,reload]);
  useEffect(()=>{const update=()=>setScreen(route());window.addEventListener('popstate',update);return ()=>window.removeEventListener('popstate',update);},[]);
  useEffect(() => {
    api<{firstRun:boolean;demo:boolean;trial:boolean}>('/api/health').then(async health=>{
      setCreate(health.firstRun);setDemo(health.demo);setTrial(!!health.trial);
      if(!health.firstRun){
        const me=await api<{username:string;needsSetup:boolean}>('/api/me');
        setUsername(me.username);
        if(me.needsSetup && location.pathname==='/')navigate('setup');
      }
    }).catch(()=>setUsername(null)).finally(()=>setChecking(false));
  },[]);

  function navigate(next: Screen) {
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
      setDevices([]);
      setUsername(null);
    } catch (err) {
      setLogoutError(err instanceof Error ? err.message : 'Não foi possível sair.');
    } finally {
      setSigningOut(false);
    }
  }

  if (checking) return <div className="boot" role="status">Carregando Sentinela…</div>;
  if (!username) return <Login demo={demo} trial={trial} create={create} theme={theme} toggleTheme={toggleTheme}
    onSuccess={name => { setUsername(name); setCreate(false); if (create || demo || trial) navigate('setup'); }} />;

  const wizard = <Setup demo={trial ? false : demo} trial={trial}
    paused={trial || (!!devices.length && devices.every(d => !d.active))}
    finish={() => { if (trial) { void logout(); } else { void reload(); navigate('cameras'); } }} />;
  return <div className="app-shell">
    <header className="topbar"><div className="bar-inner">
      <Logo href={screenPaths[trial ? 'setup' : 'cameras']} onClick={event => follow(event, trial ? 'setup' : 'cameras')} />
      {!trial && <nav className="connect-nav" aria-label="Painel">
        {navigation.map(([id, title, Icon]) => {
          const current = screen === id || (id === 'settings' && screen === 'setup');
          return <a key={id} href={screenPaths[id]} className={current ? 'active' : undefined}
            aria-current={current ? 'page' : undefined} onClick={event => follow(event, id)}>
            <Icon size={20} />{title}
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
    {demo && <div className="demo-bar">Simulação · Use apenas dados fictícios. Câmeras e Drive reais estão desconectados.</div>}
    <div className="workspace">
      {logoutError && <p className="panel-error" role="alert">{logoutError}</p>}
      {!trial && error && <p className="panel-error" role="alert">{error}</p>}
      {trial || screen === 'setup' ? wizard : screen === 'alerts' ? <Alerts /> : screen === 'settings' ?
        <main className="content compact settings">
          <div className="title"><h1>Ajustes</h1></div>
          <div className="settings-list">
            <PasswordDialog />
            <button className="row settings-row" type="button" onClick={() => navigate('setup')}>
              <Settings size={20} /><span>Configurar câmeras e contas</span><ChevronRight size={18} />
            </button>
            <button className="row settings-row" type="button" disabled={signingOut} onClick={() => void logout()}>
              <LogOut size={20} /><span>{signingOut ? 'Saindo…' : 'Sair'}</span><ChevronRight size={18} />
            </button>
          </div>
        </main> :
        device ? <div key={device.id}>{screen==='cameras'?<Cameras all={devices} choose={chooseCamera} device={device} reload={reload} go={navigate}/>:screen==='playback'?<Playback device={device} devices={devices} choose={chooseCamera} go={navigate}/>:<Live device={device} devices={devices} choose={chooseCamera} go={navigate}/>}</div>
          : !error && <div className="boot" role="status">Consultando câmeras…</div>}
    </div>
  </div>;
}

function PasswordDialog({ compact = false }: { compact?: boolean }) {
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
    setBusy(true);
    try{
      await api('/api/password',{method:'POST',body:JSON.stringify({current,next})});
      form.reset();setSaved(true);setMessage('Senha alterada. Use a nova senha no próximo acesso.');
    }catch(err){setMessage(err instanceof Error?err.message:'Não foi possível alterar a senha.');}
    finally{setBusy(false);}
  }
  return <><button className={compact ? 'icon-action' : 'row settings-row'} type="button" title={compact ? 'Alterar senha local' : undefined} aria-label={compact ? 'Alterar senha local' : undefined}
    onClick={() => { setMessage(''); setSaved(false); dialog.current?.showModal(); }}>
    <KeyRound size={20} />{!compact && <><span>Alterar senha local</span><ChevronRight size={18} /></>}
    </button>
    <dialog ref={dialog} className="setup-pane password-dialog" aria-labelledby="pass-title" onClose={()=>dialog.current?.querySelector('form')?.reset()}>
      <form onSubmit={submit}><h2 id="pass-title">Alterar senha local</h2>
        {!saved&&<><p>Escolha uma senha com pelo menos 10 caracteres. As outras sessões locais serão encerradas.</p>
        <label>Senha atual<input type="password" name="current" autoComplete="current-password" required/></label>
        <label>Nova senha<input type="password" name="next" autoComplete="new-password" minLength={10} maxLength={256} required/></label>
        <label>Confirmar nova senha<input type="password" name="confirm" autoComplete="new-password" minLength={10} maxLength={256} required/></label></>}
        {message&&<p role={saved?'status':'alert'}>{message}</p>}
        <footer><button type="button" disabled={busy} onClick={()=>dialog.current?.close()}>{saved?'Fechar':'Cancelar'}</button>
        {!saved&&<button disabled={busy} className="primary">Salvar senha</button>}</footer>
      </form>
    </dialog></>;
}
