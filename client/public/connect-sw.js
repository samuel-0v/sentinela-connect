// No Cache Storage. Only a failed top-level navigation gets a local explanation.
const screens = new Set(['/', '/live', '/recordings', '/notifications', '/setup', '/cameras']);
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode !== 'navigate' || req.destination !== 'document' ||
      req.headers.has('Authorization') || req.headers.has('Range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !screens.has(url.pathname)) return;
  if (url.search && !(url.pathname === '/setup' && url.search === '?view=ajustes')) return;
  event.respondWith(navigate(req));
});

async function navigate(request) {
  // A previous LAN address may silently time out instead of rejecting immediately.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    return await fetch(request, {signal:controller.signal});
  } catch {
    return new Response(`<!doctype html>
<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect local indisponível</title>
<style>body{margin:0;display:grid;min-height:100svh;place-items:center;background:#0f1e2d;color:#edf2f6;font:16px/1.5 system-ui}main{width:min(86%,380px)}h1{font-size:30px;line-height:1.15}p{color:#c1dfff}a{display:inline-block;padding:13px 22px;border-radius:32px;background:#c1dfff;color:#10263b;text-decoration:none}details{margin:24px 0}summary{cursor:pointer;padding:10px 0}ol{padding-left:22px;color:#c1dfff}li+li{margin-top:10px}</style>
<main>Sentinela Connect · Local<h1>Painel indisponível</h1>
<p>Confira se você está no Wi-Fi de casa e se o gravador está ligado.</p>
<a href="">Tentar novamente</a>
<details><summary>O endereço mudou?</summary>
<ol><li>Confirme o novo endereço HTTPS no gravador e abra-o no navegador.</li>
<li>Se aparecer um aviso de certificado, pare. Não informe sua senha.</li>
<li>Entre no painel, abra Ajustes e escolha Instalar Connect. Teste a nova instalação antes de remover o ícone antigo.</li></ol>
</details></main></html>`, {
    status:503,
    headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"}
    });
  } finally {
    clearTimeout(timer);
  }
}
