import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import embedded from '@sparticuz/chromium';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const require=createRequire(import.meta.url);
const app='http://127.0.0.1:5186', api='http://127.0.0.1:54321';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5186','--strictPort'],{cwd:'apps/web',env:{...process.env,VITE_SUPABASE_URL:api,VITE_SUPABASE_ANON_KEY:'synthetic-local-test-only'},stdio:'ignore'});
let browser;
const account='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', mail='qa@vault.invalid', accountPassword='Fictional-QA-login-only', master='Synthetic violet forest compass meadow only-9217';
const bodyText='FICTIONAL-LOCAL-VAULT-ITEM-NOT-A-REAL-KEY';
const payloadTitle='QA ONLY synthetic project';
const captured=[]; let metadata=null; let nodes=[];
try{
  for(let i=0;i<100;i++){if(await fetch(app).then(r=>r.ok).catch(()=>false))break;if(i===99)throw Error('Local server did not start');await new Promise(r=>setTimeout(r,100))}
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || await embedded.executablePath(),headless:true,args:embedded.args});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];const unexpected=[];
  page.on('pageerror',e=>errors.push(e.message));
  const now=Date.now(), sec=Math.floor(now/1000);
  const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const user={id:account,aud:'authenticated',role:'authenticated',email:mail,app_metadata:{},user_metadata:{},created_at:new Date(now).toISOString(),email_confirmed_at:new Date(now).toISOString()};
  const jwt=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:account,role:'authenticated',aud:'authenticated',iat:sec,exp:sec+3600})+'.synthetic';
  const session={access_token:jwt,token_type:'bearer',expires_in:3600,expires_at:sec+3600,refresh_token:'synthetic-refresh-only',user};
  const cors={'access-control-allow-origin':app,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS','content-type':'application/json'};
  await page.route(api+'/**',async route=>{
    const req=route.request(), url=new URL(req.url()), method=req.method();
    if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const body=req.postDataJSON();
    if(body)captured.push({path:url.pathname,method,body});
    let data,status=200;
    if(url.pathname==='/auth/v1/signup'||url.pathname==='/auth/v1/token')data=session;
    else if(url.pathname==='/auth/v1/user')data=user;
    else if(url.pathname==='/auth/v1/logout'){data={};status=200;}
    else if(url.pathname.endsWith('/vault_meta')){
      if(method==='GET')data=metadata?[metadata]:[];
      else if(method==='POST'){metadata={...body,key_revision:1};status=201;data=null;}
      else {unexpected.push(method+' '+url.pathname);status=405;data={message:'unexpected write'};}
    }else if(url.pathname.endsWith('/nodes')){
      if(method==='GET')data=nodes;
      else if(method==='POST'){const ts=new Date().toISOString();const record={...body,created_at:ts,updated_at:ts};nodes.push(record);data=record;status=201;}
      else if(method==='PATCH'){const id=url.searchParams.get('id')?.slice(3);const idx=nodes.findIndex(n=>n.id===id);assert.ok(idx>=0);nodes[idx]={...nodes[idx],...body,updated_at:new Date().toISOString()};data=nodes[idx];}
      else {unexpected.push(method+' '+url.pathname);status=405;data={message:'unexpected delete'};}
    }else{unexpected.push(method+' '+url.pathname);status=404;data={message:'unexpected request'};}
    return route.fulfill({status,headers:cors,body:JSON.stringify(data)});
  });
  // Do not permit any remote request from the local QA fixture.
  await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===app||u.origin===api)return route.fallback();unexpected.push(u.origin);return route.abort()});
  const screenshots=process.env.VAULT_QA_SCREENSHOTS;
  if(screenshots)await mkdir(screenshots,{recursive:true});
  const snap=async name=>{if(screenshots)await page.screenshot({path:screenshots+'/'+name+'.png',fullPage:true})};
  const audit=async(name)=>{
    await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
    const results=await page.evaluate(async()=>{const r=await window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return r.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,reason:n.failureSummary}))}))});
    console.log('ACCESSIBILITY',name,JSON.stringify(results));assert.deepEqual(results,[],name+' accessibility');return results;
  };
  await page.goto(app);await page.getByRole('heading',{name:'Welcome back'}).waitFor();
  await snap('01-login-desktop');await audit('desktop sign-in');
  await page.getByRole('button',{name:'Create an account'}).click();
  await page.getByLabel('Email address').fill(mail);await page.getByLabel('Create a login password').fill(accountPassword);
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  await page.getByRole('heading',{name:'Create your vault'}).waitFor();
  await page.getByLabel('Vault secret key',{exact:true}).fill(master);
  await page.getByLabel('Confirm vault secret key',{exact:true}).fill(master+'wrong');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:/Create encrypted vault/}).click();
  await page.getByRole('alert').filter({hasText:'Secret keys do not match'}).waitFor();
  assert.equal(metadata,null);
  await page.getByLabel('Confirm vault secret key',{exact:true}).fill(master);
  await page.getByRole('button',{name:/Create encrypted vault/}).click();
  await page.getByRole('heading',{name:'Welcome to your vault.'}).waitFor({timeout:20000});
  await page.getByRole('heading',{name:'Your first page starts here'}).waitFor();
  assert.ok(metadata?.wrapped_dek&&metadata?.verifier_ciphertext&&metadata?.kdf_params?.salt);
  assert.ok(!JSON.stringify(metadata).includes(master));
  await snap('02-home-empty-desktop');
  await page.getByRole('button',{name:/New page/}).click();
  await page.getByLabel('Page title',{exact:true}).waitFor();
  await page.getByLabel('Page title',{exact:true}).fill(payloadTitle);
  await page.getByLabel('Page body',{exact:true}).fill(bodyText);
  await page.getByText(/^Saved ·/).waitFor({timeout:15000});
  assert.equal(nodes.length,1);
  assert.ok(nodes[0].ciphertext&&nodes[0].iv);assert.ok(!JSON.stringify(nodes).includes(bodyText)&&!JSON.stringify(nodes).includes(payloadTitle));
  assert.ok(!JSON.stringify(captured).includes(master)&&!JSON.stringify(captured).includes(bodyText)&&!JSON.stringify(captured).includes(payloadTitle));
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('vault-tree.secret-key')),null);
  await page.getByLabel('Page body',{exact:true}).press('End');
  await page.getByRole('button',{name:'＋ Block',exact:true}).click();
  await page.getByRole('menuitem',{name:'Environment (.env)'}).click();
  const ledger=page.locator('.ledger-environment');
  await ledger.getByLabel('Variable name').fill('QA_EXAMPLE_TOKEN');
  const syntheticSecret='FICTIONAL-ROW-VALUE-ONLY';
  await ledger.getByRole('button',{name:'Reveal',exact:true}).click();
  await ledger.getByLabel('Value',{exact:true}).fill(syntheticSecret);
  await ledger.getByRole('button',{name:'Hide',exact:true}).click();
  assert.equal(await ledger.getByLabel('Value',{exact:true}).count(),0);
  assert.equal(await ledger.getByRole('button',{name:'Reveal value for QA_EXAMPLE_TOKEN'}).count(),1);
  assert.ok(!await ledger.innerText().then(t=>t.includes(syntheticSecret)));
  await ledger.getByRole('button',{name:'＋ Add variable'}).click();
  await ledger.getByLabel('Variable name').nth(1).fill('QA_MODE');
  await ledger.getByLabel('Secret value').nth(1).uncheck();
  await ledger.getByLabel('Value',{exact:true}).fill('fictional');
  await ledger.getByRole('button',{name:'Reveal all'}).click();
  assert.equal(await ledger.getByLabel('Value',{exact:true}).first().inputValue(),syntheticSecret);
  await ledger.getByRole('button',{name:'Hide all'}).click();
  await page.getByRole('button',{name:'🔒 Reveal page',exact:true}).click();
  await ledger.getByLabel('Value',{exact:true}).nth(1).waitFor();
  assert.equal(await ledger.getByLabel('Value',{exact:true}).first().inputValue(),syntheticSecret);
  await page.getByRole('button',{name:'🔓 Mask page',exact:true}).click();
  await ledger.getByRole('button',{name:'Reveal value for QA_EXAMPLE_TOKEN'}).waitFor();
  assert.equal(await ledger.getByLabel('Value',{exact:true}).count(),1);
  await ledger.getByRole('button',{name:'＋ Add variable'}).click();
  await ledger.getByRole('button',{name:'Remove entry'}).last().click();
  assert.equal(await ledger.getByLabel('Variable name').count(),2);
  assert.equal(await ledger.getByLabel('Value',{exact:true}).count(),1);
  await ledger.getByRole('button',{name:'Paste / Raw .env'}).click();
  assert.ok((await ledger.getByLabel('Raw .env content').inputValue()).includes(syntheticSecret));
  await ledger.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByText(/^Saved ·/).waitFor({timeout:15000});
  assert.ok(!JSON.stringify(captured).includes(syntheticSecret));
  await snap('03-editor-desktop');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'ledger horizontal overflow');
  await snap('08-editor-mobile');
  for (const theme of ['Editorial','Midnight Dark']) {
    await page.getByRole('button',{name:'Appearance and theme'}).click();
    await page.getByRole('button',{name:theme,exact:true}).click();
    await page.getByRole('button',{name:'Close appearance controls'}).click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'ledger horizontal overflow '+theme);
    await snap('09-ledger-'+theme.replace(' ','-'));
  }
  await page.getByRole('button',{name:'Appearance and theme'}).click();
  await page.getByRole('button',{name:'Bento Light',exact:true}).click();
  await page.getByRole('button',{name:'Close appearance controls'}).click();
  await page.setViewportSize({width:1440,height:900});
  console.log('PASS ledger: add, edit, per-row reveal, fixed mask, public values, bulk reveal/hide, raw view cancel, encrypted sync.');
  await page.getByRole('button',{name:'Page options, templates, and export'}).click();
  await page.getByRole('button',{name:'Export / Import'}).click();
  await page.getByRole('menuitem',{name:'Plaintext JSON export…'}).click();
  const exportDialog=page.getByRole('dialog',{name:'Plaintext JSON export'});
  await exportDialog.getByLabel('Re-enter vault secret key').fill('wrong-local-passphrase');
  await exportDialog.getByRole('checkbox').check();
  await exportDialog.getByRole('button',{name:'Download JSON'}).click();
  await exportDialog.getByRole('alert').filter({hasText:'Incorrect vault master passphrase'}).waitFor();
  await exportDialog.getByLabel('Re-enter vault secret key').fill(master);
  const downloaded=page.waitForEvent('download');
  await exportDialog.getByRole('button',{name:'Download JSON'}).click();
  const download=await downloaded;
  assert.ok(download.suggestedFilename().endsWith('.plaintext.json'));
  const exported=await download.createReadStream();
  let downloadedText='';for await (const chunk of exported)downloadedText+=chunk.toString();
  assert.ok(downloadedText.includes(bodyText));
  assert.ok(!JSON.stringify(captured).includes(master));
  await page.keyboard.press('Escape');
  console.log('PASS explicit plaintext export rejected wrong key and required fresh master passphrase.');

  await page.getByRole('button',{name:'Vault home'}).click();
  await page.getByRole('heading',{name:'Welcome to your vault.'}).waitFor();
  await snap('04-home-desktop');
  await page.getByRole('button',{name:'Templates',exact:true}).click();
  await page.getByRole('menuitem',{name:/Personal record/}).click();
  await page.locator('.ledger-pairs').waitFor();
  assert.equal(await page.locator('.ledger-pairs').getByLabel('Secret value').count(),3);
  await page.getByRole('button',{name:'Vault home'}).click();
  await page.getByRole('button',{name:'Templates',exact:true}).click();
  await page.getByRole('menuitem',{name:/Developer project/}).click();
  await page.locator('.ledger-environment').waitFor();
  await page.locator('.ledger-pairs').waitFor();
  await page.getByRole('button',{name:'Vault home'}).click();
  await page.getByRole('button',{name:'Templates',exact:true}).click();
  await page.getByRole('menuitem',{name:/Confidential note/}).click();
  await page.locator('.document-property').getByRole('button',{name:'Reveal field to edit'}).waitFor();
  await page.getByRole('button',{name:'Vault home'}).click();
  console.log('PASS personal, developer project, and confidential note templates.');
  await page.locator('.vault-recent-list button').filter({hasText:payloadTitle}).waitFor();await audit('vault overview desktop');
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.locator('.settings-page').waitFor();
  await snap('07-security-settings');
  await page.getByRole('button',{name:'Workspace',exact:true}).click();
  // Check all retained themes at mobile width; screenshot a sample.
  await page.setViewportSize({width:390,height:844});
  for(const theme of ['Bento Light','Midnight Dark','Editorial','Ocean','Deep Midnight','Graphite']){
    await page.getByRole('button',{name:'Appearance and theme'}).click();
    await page.getByRole('button',{name:theme,exact:true}).click();
    assert.equal(await page.getByRole('button',{name:theme,exact:true}).getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:'Close appearance controls'}).click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow '+theme);
    await audit('mobile overview '+theme);
    if(theme==='Midnight Dark')await snap('05-dark-mobile');
    if(theme==='Ocean')await snap('06-ocean-mobile');
  }
  await page.getByRole('button',{name:'Open navigation menu'}).click();
  await page.getByRole('button',{name:'Lock vault'}).click();
  await page.getByRole('heading',{name:'Unlock your vault'}).waitFor();
  assert.equal(await page.getByText(payloadTitle,{exact:true}).count(),0);
  await page.getByLabel('Vault secret key',{exact:true}).fill('wrong-key-for-local-fixture');
  await page.getByRole('button',{name:'Unlock vault'}).click();
  await page.getByRole('alert').filter({hasText:'Incorrect secret key'}).waitFor();
  assert.equal(await page.getByText(bodyText,{exact:true}).count(),0);
  await page.getByLabel('Vault secret key',{exact:true}).fill(master);
  await page.getByRole('button',{name:'Unlock vault'}).click();
  await page.getByRole('heading',{name:'Welcome to your vault.'}).waitFor();
  await page.locator('.vault-recent-list button').filter({hasText:payloadTitle}).click();
  await page.getByLabel('Page body',{exact:true}).getByText(bodyText,{exact:true}).waitFor();
  await page.locator('.ledger-environment').getByRole('button',{name:'Reveal value for QA_EXAMPLE_TOKEN'}).waitFor();
  await page.locator('.ledger-environment').getByRole('button',{name:'Reveal',exact:true}).click();
  assert.equal(await page.locator('.ledger-environment').getByLabel('Value',{exact:true}).first().inputValue(),syntheticSecret);
  await page.locator('.ledger-environment').getByRole('button',{name:'Hide',exact:true}).click();
  await page.reload();
  await page.getByRole('heading',{name:'Unlock your vault'}).waitFor();
  assert.equal(await page.getByText(bodyText,{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('vault-tree.secret-key')),null);
  await page.getByRole('button',{name:'Sign out of account'}).click();
  await page.getByRole('heading',{name:'Welcome back'}).waitFor();
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  console.log('PASS synthetic browser: signup, mismatch, local master setup, encrypted writes, masked persistence, six themes, mobile lock, wrong key, correct key, reload, sign-out.');
} finally {await browser?.close();server.kill();}
