import assert from 'node:assert/strict';
import {chromium} from 'playwright';

// Only the synthetic panel on loopback. Ports alone would not separate cookies.
const origins = ['http://127.0.0.1:8767/', 'http://localhost:8767/'];
for (const origin of origins) {
  const response = await fetch(origin+'api/health',{redirect:'error'});
  assert.equal((await response.json()).panelDemo,true);
}
const context = await chromium.launchPersistentContext('',{
  channel:'chromium',viewport:null,
  args:['--disable-background-networking','--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
});
try {
  context.setDefaultTimeout(12000);
  const control = await context.browser().newBrowserCDPSession();
  const apps=[];
  for (const manifestId of origins) {
    const tab=await context.newPage();
    await tab.goto(manifestId);
    await tab.waitForSelector('#password');
    assert.equal(await tab.evaluate(()=>localStorage.getItem('address-test')),null);
    await tab.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
    await control.send('PWA.install',{manifestId,installUrlOrBundleUrl:manifestId});
    await control.send('PWA.changeAppUserSettings',{manifestId,displayMode:'standalone'});
    const opened=context.waitForEvent('page');
    await control.send('PWA.launch',{manifestId});
    const app=await opened;
    await app.waitForSelector('#password');
    assert.equal(app.url(),manifestId);
    assert(await app.evaluate(()=>matchMedia('(display-mode: standalone)').matches));
    await app.fill('#password','admin');
    await app.click('form button.primary');
    await app.waitForSelector('.camera-tile img');
    await app.evaluate(()=>localStorage.setItem('address-test','local'));
    apps.push(app);
    await tab.close();
  }
  console.log('Duas instalações independentes, ambas com login próprio.');
  const [oldApp,newApp]=apps;
  await context.setOffline(true);
  await oldApp.reload({waitUntil:'domcontentloaded'}).catch(()=>{});
  await oldApp.getByText('O endereço mudou?').click();
  await oldApp.getByText(/ícone antigo/).waitFor();
  assert.equal(await oldApp.locator('form,input,script').count(),0);
  await context.setOffline(false);
  await oldApp.getByText('Tentar novamente').click();
  await oldApp.waitForSelector('.camera-tile img');
  await control.send('PWA.uninstall',{manifestId:origins[0]});
  await newApp.reload();
  await newApp.waitForSelector('.camera-tile img');
  assert.deepEqual(await newApp.evaluate(()=>caches.keys()),[]);
  await control.send('PWA.uninstall',{manifestId:origins[1]});
  console.log('Ajuda offline, reconexão e remoção do app antigo sem perder a nova sessão.');
} finally { await context.close(); }
