import {useEffect, useRef, useState} from 'react';
import {ChevronRight, Download, Smartphone, X} from 'lucide-react';

type Invitation = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
};
type Status = 'insecure' | 'unsupported' | 'checking' | 'failed' | 'ready';
const standalone = matchMedia('(display-mode: standalone)').matches ||
  Boolean((navigator as Navigator & {standalone?:boolean}).standalone);
const android = /Android/i.test(navigator.userAgent);
const https = location.protocol === 'https:';
const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(location.hostname);
let installed = standalone;
let invitation: Invitation | undefined;
let status: Status = !window.isSecureContext || (!https && !local) ? 'insecure'
  : !('serviceWorker' in navigator) ? 'unsupported' : 'checking';
const change = new EventTarget();
function update() { change.dispatchEvent(new Event('change')); }

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  invitation = event as Invitation;
  update();
});
window.addEventListener('appinstalled', () => {
  installed = true;
  invitation = undefined;
  update();
});

let attempt = 0;
async function verify() {
  const id = ++attempt;
  status = 'checking';
  update();
  const timer = window.setTimeout(()=>{
    if (attempt === id) { status = 'failed'; update(); }
  },8000);
  try {
    await navigator.serviceWorker.register('/connect-sw.js', {scope:'/', updateViaCache:'none'});
    const registration = await navigator.serviceWorker.ready;
    if (id === attempt) status = registration.active?.scriptURL === location.origin+'/connect-sw.js' ? 'ready' : 'failed';
  } catch {
    if (id === attempt) status = 'failed';
  } finally { clearTimeout(timer); update(); }
}
if (status === 'checking') void verify();

const serviceLabel:Record<Status,string> = {
  insecure:'Bloqueado', unsupported:'Sem suporte', checking:'Verificando…', failed:'Não iniciou', ready:'Ativo'
};

export function InstallConnect({settings=false}:{settings?:boolean}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy,setBusy] = useState(false);
  const [,refresh] = useState(0);
  useEffect(() => {
    const render = () => refresh(value => value+1);
    change.addEventListener('change', render);
    render();
    return () => change.removeEventListener('change', render);
  },[]);
  if (installed && !settings) return null;
  const offered = !installed && status === 'ready' && Boolean(invitation);
  async function install() {
    if (!invitation || !offered) { dialog.current?.showModal(); return; }
    const prompt = invitation;
    invitation = undefined;
    dialog.current?.close();
    setBusy(true);
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      dialog.current?.showModal();
    } finally { setBusy(false); }
  }
  return <>
    <button type="button" className={settings?'row settings-row':'connect-install'}
      onClick={()=>settings ? dialog.current?.showModal() : void install()} disabled={busy}>
      {installed ? <Smartphone size={19}/> : <Download size={19}/>}
      {settings?<><span><strong>{installed?'Connect instalado':'Instalar Connect'}</strong>
        <small>Verificar conexão e instalação</small></span><ChevronRight size={18}/></>:'Instalar Connect'}
    </button>
    <dialog className="install-help" ref={dialog} aria-labelledby="install-title">
      <button type="button" className="icon-action" aria-label="Fechar" onClick={()=>dialog.current?.close()}><X size={20}/></button>
      <img src="/assets/beiral/local.svg" width="52" height="52" alt=""/>
      <h2 id="install-title">Connect na tela inicial</h2>
      <dl aria-live="polite">
        <div><dt>Conexão</dt><dd>{status==='insecure' ? (https?'HTTPS não confirmado':'HTTP sem proteção') : https?'HTTPS':'Local neste aparelho'}</dd></div>
        <div><dt>Serviço do app</dt><dd>{serviceLabel[status]}</dd></div>
        <div><dt>Instalação</dt><dd>{installed?'Instalado':offered?'Disponível':status==='ready'?'Consultar menu':status==='checking'?'Verificando…':'Indisponível'}</dd></div>
      </dl>
      {status==='insecure' && <p>Use o endereço HTTPS do Connect com um certificado reconhecido pelo navegador. Não ignore avisos de segurança nem digite sua senha nessa conexão.</p>}
      {status==='unsupported' && <p>Este navegador não oferece o serviço do app. Abra o painel diretamente no Chrome atualizado, fora de outros aplicativos.</p>}
      {status==='checking' && <p role="status">Verificando se o navegador consegue iniciar o serviço do Connect…</p>}
      {status==='failed' && <>
        <p>Confira o Wi-Fi de casa e as permissões do navegador. Se houver um aviso de certificado, não prossiga nem informe sua senha.</p>
        <button type="button" className="connect-install" onClick={()=>void verify()}>Verificar novamente</button>
      </>}
      {status==='ready' && (installed ? <p>{standalone?'Você está usando o Connect em uma janela própria.':'Abra o Connect pelo ícone na tela inicial.'}</p> :
        offered ? <button type="button" className="connect-install" disabled={busy} onClick={()=>void install()}>Instalar Connect</button> :
        <>{android ? <p>No Chrome, toque em <strong>⋮</strong> e procure <strong>Adicionar à tela inicial</strong> ou <strong>Instalar e criar atalhos</strong>. Se disponível, escolha <strong>Instalar</strong>.</p> :
        <p>Abra o menu do navegador e procure <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.</p>}
        <p>Se aparecer apenas <strong>Criar atalho</strong>, o ícone poderá abrir uma aba do navegador.</p></>)}
      {!https && local && <p>O teste local só vale neste aparelho. No celular, use HTTPS confiável.</p>}
      <AddressHelp/>
    </dialog>
  </>;
}

export function AddressHelp() {
  return <details className="address-help">
    <summary>O endereço mudou?</summary>
    <ol>
      <li>Confirme o novo endereço HTTPS no gravador e abra-o no navegador.</li>
      <li>Se aparecer um aviso de certificado, pare. Não informe sua senha.</li>
      <li>Entre no painel e escolha <strong>Instalar Connect</strong> em Ajustes. Teste o novo ícone antes de remover o antigo.</li>
    </ol>
  </details>;
}
