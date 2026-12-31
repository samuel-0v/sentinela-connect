import {useEffect, useState} from 'react';

// Vite fingerprints the entry script. Compare paths only, never run fetched markup.
export function UpdateNotice() {
  const [available,setAvailable] = useState(false);
  useEffect(()=>{
    const current = document.querySelector('script[type="module"][src]')?.getAttribute('src');
    if (!current?.startsWith('/assets/index-') || available) return;
    let pending:AbortController|undefined;
    let last = 0;
    async function check(){
      if (document.hidden || pending || Date.now()-last < 60000) return;
      last = Date.now();
      const controller = pending = new AbortController();
      const timer = setTimeout(()=>controller.abort(),6000);
      try {
        const response = await fetch('/',{cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
        if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) return;
        const next = (await response.text()).match(/<script type="module"[^>]* src="(\/assets\/index-[\w-]+\.js)"/)?.[1];
        if (next && current !== next && !controller.signal.aborted) setAvailable(true);
      } catch { /* A failed version check must never interrupt playback. */ }
      finally { clearTimeout(timer); pending=undefined; }
    }
    const interval = setInterval(check,30*60*1000);
    document.addEventListener('visibilitychange',check);
    window.addEventListener('online',check);
    return ()=>{
      clearInterval(interval);
      pending?.abort();
      document.removeEventListener('visibilitychange',check);
      window.removeEventListener('online',check);
    };
  },[available]);
  if (!available) return null;
  return <aside className="connect-update" role="status">
    <span>Nova versão do Connect disponível.</span>
    <button type="button" className="primary" onClick={()=>location.reload()}>Recarregar painel</button>
  </aside>;
}
