// Optional browser regression: install playwright-core without saving it and set
// VEYRA_TEST_BROWSER to a trusted Chromium executable. No external APIs are called.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';

const executablePath=process.env.VEYRA_TEST_BROWSER;
test('chat interface: context, failure recovery, stale responses and mobile layout', {skip:!executablePath,timeout:60000},async()=>{
  const {chromium}=await import('playwright-core');
  const assets=new Map([['/portal',['../public/portal.html','text/html']],['/portal.css',['../public/portal.css','text/css']],['/portal.js',['../public/portal.js','text/javascript']]]);
  const server=createServer(async(req,res)=>{const item=assets.get(new URL(req.url,'http://local').pathname);if(!item){res.writeHead(404);res.end();return;}res.writeHead(200,{'content-type':item[1]});res.end(await readFile(new URL(item[0],import.meta.url)));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
    for(const viewport of [{width:390,height:844},{width:1440,height:900}]) {
      const page=await browser.newPage({viewport}),errors=[],calls=[];let provider={configured:true,usable:true,provider:'openrouter',model:'fixture/model',revision:'11111111-1111-4111-8111-111111111111',ownership:'owner',encryptionReady:true};page.on('dialog',dialog=>dialog.accept());page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;let obj,status=200;
        if(path==='/api/auth/me')obj={user:{email:'client@example.test',role:'client',mustChangePassword:false}};
        else if(path==='/api/client/dashboard')obj={stats:{active_engagements:2,pending_scopes:0,findings:0,pending_manual:0,pending_structured:0,engagement_statuses:{active:2},finding_severities:{},manual_statuses:{},structured_statuses:{}}};
        else if(path==='/api/client/provider-settings'){
          if(req.method()==='POST'){const data=req.postDataJSON();if(data.action==='disconnect')provider={configured:false,ownership:'client',encryptionReady:true};else provider={configured:true,usable:true,provider:data.provider,model:data.model,revision:'22222222-2222-4222-8222-222222222222',ownership:'client',encryptionReady:true};}
          obj={settings:provider};
        }
        else if(path==='/api/client/engagements')obj={engagements:[{id:'eng1',target:'example.test',status:'active'},{id:'eng2',target:'other.test',status:'active'}]};
        else if(path==='/api/client/manual-plans'||path==='/api/client/structured-plans')obj={plans:[]};
        else if(path==='/api/client/assistant'){
          const body=req.postDataJSON();calls.push(body);const prompt=body.messages.at(-1).content;
          if(prompt==='delayed')await new Promise(r=>setTimeout(r,400));
          if(prompt==='failure'){status=502;obj={error:'Provider unavailable'};}
          else obj={answer:'Fixture <img src=x onerror=alert(1)> answer',executionEnabled:false};
        } else {status=404;obj={error:'unexpected'};errors.push('Unexpected '+path);}
        await route.fulfill({status,contentType:'application/json',body:JSON.stringify(obj)});
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/portal`);
      await page.locator('[data-view="client-agent"]').click();
      const form=page.locator('#assistant-form'),select=page.locator('#assistant-engagement'),box=page.locator('#assistant-messages'),prompt=form.locator('[name=prompt]');
      await select.selectOption('eng1');await form.locator('[name=consent]').check();await prompt.fill('first question');await prompt.press('Enter');
      await box.getByText('Fixture <img src=x onerror=alert(1)> answer').waitFor();assert.equal(await box.locator('img').count(),0);assert.equal(calls[0].consent,true);assert.equal(calls[0].messages.length,1);
      await prompt.fill('follow up');await form.locator('[type=submit]').click();await page.waitForFunction(()=>document.querySelectorAll('#assistant-messages .is-agent:not(.is-pending)').length===2);assert.equal(calls[1].messages.length,3);
      await prompt.fill('failure');await form.locator('[type=submit]').click();await page.locator('#assistant-error').getByText('Provider unavailable').waitFor();assert.equal(await prompt.inputValue(),'failure');assert.equal(await box.getByText('failure').count(),0);
      await prompt.fill('delayed');await form.locator('[type=submit]').click();await box.getByText('Thinking…').waitFor();await select.selectOption('eng2');await new Promise(r=>setTimeout(r,600));assert.equal(await box.getByText('delayed').count(),0);assert.equal(await box.getByText('Fixture <img src=x onerror=alert(1)> answer').count(),0);
      await prompt.fill('other engagement');await form.locator('[type=submit]').click();await box.getByText('Fixture <img src=x onerror=alert(1)> answer').waitFor();assert.equal(calls.at(-1).engagementId,'eng2');assert.equal(calls.at(-1).messages.length,1);
      await page.locator('#assistant-clear').click();assert.equal(await box.getByText('other engagement').count(),0);
      await page.locator('[data-view="client-provider"]').click();await page.locator('#client-provider-status').getByText('openrouter',{exact:false}).waitFor();
      await page.locator('#client-provider-disconnect [name=password]').fill('fixture-password');await page.locator('#client-provider-disconnect button').click();await page.getByText('No key connected.',{exact:false}).waitFor();
      await page.locator('#client-provider-form [name=provider]').selectOption('anthropic');assert.equal(await page.locator('#client-provider-form [name=model]').inputValue(),'claude-sonnet-4-5');
      await page.locator('#client-provider-form [name=apiKey]').fill('fixture-private-key');await page.locator('#client-provider-form [name=password]').fill('fixture-password');await page.locator('#client-provider-form button').click();await page.getByText('Your provider settings were saved.',{exact:false}).waitFor();assert.equal(await page.locator('#client-provider-form [name=apiKey]').inputValue(),'');
      await page.locator('[data-view="client-agent"]').click();await page.locator('#chat-provider-name').getByText('anthropic',{exact:false}).waitFor();assert.equal(await form.locator('[name=consent]').isChecked(),false);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();
    }
    const adminPage=await browser.newPage({viewport:{width:1280,height:900}}),adminCalls=[];
    await adminPage.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;let obj;
      if(path==='/api/auth/me')obj={user:{email:'admin@example.test',role:'admin',mustChangePassword:false}};
      else if(path==='/api/staff/dashboard')obj={stats:{active_tenants:1,active_engagements:1,pending_scopes:0,findings:0,pending_manual:0,pending_structured:0,open_leads:0,engagement_statuses:{},finding_severities:{},manual_statuses:{},structured_statuses:{},lead_statuses:{}}};
      else if(path==='/api/staff/tenants' && req.method()==='POST'){adminCalls.push(req.postDataJSON());obj={tenant:{id:'tenant1'}};}
      else if(path==='/api/staff/tenants')obj={tenants:[{id:'tenant1',name:'Example Org',status:'active',seats:2,engagements:0}]};
      else if(path==='/api/staff/tenants/tenant1/users')obj={users:[{id:'seat1',email:'owner@example.test',status:'active',ownership:'owner',provider:'openrouter',model:'openrouter/free',provider_configured:true},{id:'seat2',email:'client@example.test',status:'active',ownership:'client',provider:'anthropic',model:'claude-test',provider_configured:true}]};
      else obj={error:'unexpected'};
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(obj)});
    });
    await adminPage.goto(`http://127.0.0.1:${server.address().port}/portal`);await adminPage.locator('[data-view="staff-tenants"]').click();
    const tenantForm=adminPage.locator('#tenant-form');await tenantForm.locator('[name=name]').fill('New Org');await tenantForm.locator('[name=email]').fill('new@example.test');await tenantForm.locator('[name=initialPassword]').fill('fixture-password-123');await tenantForm.locator('[name=providerKey]').fill('unique-fixture-provider-key');await tenantForm.locator('button[type=submit]').click();
    await adminPage.getByText('Client account provisioned.',{exact:false}).waitFor();assert.equal(adminCalls[0].providerKey,'unique-fixture-provider-key');assert.equal(adminCalls[0].providerModel,'openrouter/free');assert.equal(await tenantForm.locator('[name=providerKey]').inputValue(),'');
    await adminPage.getByText('View seats ↗').click();const seatPanel=adminPage.locator('#client-seats');await seatPanel.getByText('client@example.test').waitFor();assert.equal(await seatPanel.getByText('Assign OpenRouter').count(),1);assert.equal(await seatPanel.getByText('Disconnect key').count(),1);await adminPage.close();
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test('a delayed older provider response cannot hide a saved key', {skip:!executablePath,timeout:30000},async()=>{
  const {chromium}=await import('playwright-core');
  const assets=new Map([['/portal',['../public/portal.html','text/html']],['/portal.css',['../public/portal.css','text/css']],['/portal.js',['../public/portal.js','text/javascript']]]);
  const server=createServer(async(req,res)=>{const item=assets.get(new URL(req.url,'http://local').pathname);if(!item){res.writeHead(404);return res.end();}res.writeHead(200,{'content-type':item[1]});res.end(await readFile(new URL(item[0],import.meta.url)));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
  try{
    browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});const page=await browser.newPage();let gets=0;let current={configured:true,usable:true,encryptionReady:true,provider:'anthropic',model:'claude-test',ownership:'client',revision:'11111111-1111-4111-8111-111111111111'};
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;let obj;
      if(path==='/api/auth/me')obj={user:{email:'race@example.test',role:'client',mustChangePassword:false}};
      else if(path==='/api/client/dashboard')obj={stats:{active_engagements:0,pending_scopes:0,findings:0,pending_manual:0,pending_structured:0,engagement_statuses:{},finding_severities:{},manual_statuses:{},structured_statuses:{}}};
      else if(path==='/api/client/provider-settings' && req.method()==='GET'){
        gets++;if(gets===1){await new Promise(r=>setTimeout(r,1200));obj={settings:{configured:false,encryptionReady:true}};}
        else obj={settings:current};
      } else if(path==='/api/client/provider-settings' && req.method()==='POST')obj={settings:{configured:true}};
      else obj={};
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(obj)});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/portal`);await page.locator('[data-view="client-provider"]').click();
    const form=page.locator('#client-provider-form');await form.locator('[name=provider]').selectOption('anthropic');await form.locator('[name=model]').fill('claude-test');await form.locator('[name=apiKey]').fill('fixture-private-key');await form.locator('[name=password]').fill('fixture-password');await form.locator('button').click();
    await page.getByText('Your provider settings were saved.',{exact:false}).waitFor();await new Promise(r=>setTimeout(r,1400));
    assert.match(await page.locator('#client-provider-status').textContent(),/anthropic/);assert.equal(await page.locator('#client-provider-badge').textContent(),'CONNECTED');
    current={configured:true,usable:true,encryptionReady:true,provider:'openrouter',model:'openrouter/free',ownership:'owner',revision:'22222222-2222-4222-8222-222222222222'};
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.locator('#client-provider-status').getByText('openrouter',{exact:false}).waitFor();await page.close();
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
