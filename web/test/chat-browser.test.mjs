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
      const page=await browser.newPage({viewport}),errors=[],calls=[];page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;let obj,status=200;
        if(path==='/api/auth/me')obj={user:{email:'client@example.test',role:'client',mustChangePassword:false}};
        else if(path==='/api/client/dashboard')obj={stats:{active_engagements:2,pending_scopes:0,findings:0,pending_manual:0,pending_structured:0,engagement_statuses:{active:2},finding_severities:{},manual_statuses:{},structured_statuses:{}}};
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
      await page.locator('#assistant-clear').click();assert.equal(await box.getByText('other engagement').count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();
    }
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
