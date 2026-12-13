import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// Execute the actual portal controller with a deliberately delayed initial
// /me response. This reproduces a real browser ordering without a browser or DB.
test('a stale startup session check cannot reset a successful first login',async()=>{
  const nodes=new Map();
  function element(id) {
    if(!nodes.has(id))nodes.set(id,{id,hidden:false,textContent:'',classList:{toggle(){},add(){},remove(){}},handlers:{},
      addEventListener(name,handler){this.handlers[name]=handler;},replaceChildren(){},reset(){},
      querySelector(selector){return selector==='button[type=submit]' ? this.button : null;},
      querySelectorAll(){return [];},scrollIntoView(){},setAttribute(){},append(){},remove(){}});
    return nodes.get(id);
  }
  for(const id of ['auth-screen','change-screen','workspace','message','auth-notice','login-form','change-form','seat-tenant','client-seats-panel','client-seats-title'])element(id);
  element('login-form').button={disabled:false};element('change-form').button={disabled:false};
  element('client-provider-form').elements={provider:{addEventListener(){}}};
  element('change-screen').hidden=true;element('workspace').hidden=true;
  const document={cookie:'',querySelector(selector){if(selector==='#change-error')return null;return selector.startsWith('#')?element(selector.slice(1)):null;},querySelectorAll(){return [];},getElementById:element};
  let finishStartup;const startup=new Promise(resolve=>finishStartup=resolve);let meCount=0;
  const response=(status,data)=>({ok:status>=200&&status<300,status,async json(){return data;}});
  async function fetch(url){if(url==='/api/auth/login')return response(200,{ok:true});if(url==='/api/auth/me'){meCount++;return meCount===1?startup:response(200,{user:{role:'admin',mustChangePassword:true}});}throw new Error(`Unexpected request ${url}`);}
  class FormData {get(key){return key==='email'?'test@example.test':'temporary-password';}}
  class Option {constructor() {}}
  const context={document,window:{addEventListener(){}},localStorage:{setItem(){}},fetch,FormData,Option,console,Date,Math,setTimeout,clearTimeout};
  vm.runInNewContext(await readFile(new URL('../public/portal.js',import.meta.url),'utf8'),context);
  assert.equal(meCount,1);
  element('login-form').handlers.submit({preventDefault(){},currentTarget:element('login-form')});
  for(let i=0;i<10&&element('change-screen').hidden;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(element('change-screen').hidden,false,'login should reach the password-change screen');
  finishStartup(response(401,{error:'Sign in required.'}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(element('change-screen').hidden,false,'an old 401 must not undo the new session');
  assert.equal(element('auth-screen').hidden,true);
});
