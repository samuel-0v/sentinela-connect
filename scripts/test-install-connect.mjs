import {strict as assert} from 'node:assert';
import {chromium,devices} from 'playwright';

const base = 'http://127.0.0.1:8767';
assert.equal((await (await fetch(base+'/api/health')).json()).panelDemo,true);
const browser = await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
try {
  for (const scenario of ['blocked','unsupported','retry','offer','standalone']) {
    const page = await browser.newPage({...devices['Pixel 5'],viewport:{width:320,height:690},
      colorScheme:scenario==='retry'?'dark':'light'});
    page.setDefaultTimeout(8000);
    await page.addInitScript(mode=>{
      if(mode==='blocked') Object.defineProperty(window,'isSecureContext',{value:false});
      if(mode==='unsupported') delete Navigator.prototype.serviceWorker;
      if(mode==='retry'){
        const register=navigator.serviceWorker.register.bind(navigator.serviceWorker);
        navigator.serviceWorker.register=(...args)=>{
          navigator.serviceWorker.register=register;
          return Promise.reject(new Error('simulated failure'));
        };
      }
      if(mode==='standalone') Object.defineProperty(navigator,'standalone',{value:true});
      window.addEventListener('beforeinstallprompt',e=>{if(e.isTrusted){e.preventDefault();e.stopImmediatePropagation()}});
    },scenario);
    await page.goto(base+'/setup?view=ajustes');
    const dialog=page.locator('dialog.install-help');
    if (scenario==='standalone' || scenario==='offer') {
      await page.fill('#password','admin');
      await page.click('form button.primary');
      await page.getByText('Verificar conexão e instalação').click();
    } else await page.locator('button.connect-install').first().click();
    await dialog.waitFor();
    if(scenario==='blocked') await dialog.getByText('Bloqueado').waitFor();
    else if(scenario==='unsupported') await dialog.getByText('Sem suporte').waitFor();
    else {
      if(scenario==='retry') await dialog.getByText('Verificar novamente').click();
      await dialog.getByText('Ativo',{exact:true}).waitFor();
      if(scenario==='standalone') await dialog.getByText('Instalado',{exact:true}).waitFor();
      else await dialog.getByText(/No Chrome/).waitFor();
    }
    await dialog.getByText("O endereço mudou?").click();
    await dialog.getByText(/Teste o novo ícone/).waitFor();
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    if (scenario==='offer') {
      await page.evaluate(()=>{
        const event=new Event('beforeinstallprompt',{cancelable:true});
        event.prompt=async()=>{window.calls=(window.calls||0)+1};
        event.userChoice=Promise.resolve({outcome:'dismissed'});
        window.dispatchEvent(event);
      });
      await dialog.getByRole('button',{name:'Instalar Connect',exact:true}).click();
      assert.equal(await page.evaluate(()=>window.calls),1);
      await page.getByText('Verificar conexão e instalação').click();
      await dialog.getByText('Consultar menu').waitFor();
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await page.close();
    console.log(scenario,'OK');
  }
} finally {await browser.close()}
