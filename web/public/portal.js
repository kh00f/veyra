(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const authScreen = $('#auth-screen'), changeScreen = $('#change-screen'), workspace = $('#workspace');
  const message = $('#message'), notice = $('#auth-notice');
  let user = null, currentView = '', epoch = 0, selectedSeatTenant = null, assistantTurns = [], assistantEpoch = 0, assistantPending = false, assistantProviderRevision = null, providerReadSequence = 0, cliExportRevision = null;
  // Only preview responses include this per-tab, test-data-only fallback. It
  // avoids third-party cookie restrictions; production uses HttpOnly cookies.
  const previewStorageKey='veyra-preview-session';
  function readPreviewSession() { try { const value=JSON.parse(sessionStorage.getItem(previewStorageKey)); return value && /^[A-Za-z0-9_-]{43}$/.test(value.token) && /^[A-Za-z0-9_-]{43}$/.test(value.csrf) ? value : null; } catch { return null; } }
  let previewSession=readPreviewSession();
  function setPreviewSession(value) { previewSession=value; try { if(value) sessionStorage.setItem(previewStorageKey,JSON.stringify(value)); else sessionStorage.removeItem(previewStorageKey); } catch {} }

  // Cookies are shared across tabs; clear displayed tenant data if another tab
  // signs in or out, then re-check the current server-side session.
  const sessionChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('veyra-session') : null;
  function notifySessionChange() {
    if (sessionChannel) sessionChannel.postMessage('changed');
    else { try { localStorage.setItem('veyra-session-change', String(Date.now()) + Math.random()); } catch {} }
  }
  function otherTabChanged() { authView(); boot(); }
  if (sessionChannel) sessionChannel.addEventListener('message', event => { if (event.data === 'changed') otherTabChanged(); });
  else window.addEventListener('storage', event => { if (event.key === 'veyra-session-change') otherTabChanged(); });
  function showMessage(text, success = false) { message.textContent = text; message.classList.toggle('success',success); message.hidden = false; }
  function showNotice(text, success = false) { notice.textContent = text; notice.classList.toggle('success',success); notice.hidden = false; }
  function hideMessage() { message.hidden = true; message.textContent = ''; }
  function cookie(name) { const piece = document.cookie.split('; ').find(item => item.startsWith(`${name}=`)); return piece ? piece.slice(name.length + 1) : ''; }
  async function api(path, {method='GET',data} = {}) {
    const headers = {};
    if (previewSession) headers['x-veyra-preview-session']=previewSession.token;
    if (method === 'POST') { headers['content-type']='application/json'; headers['x-csrf-token']=previewSession ? previewSession.csrf : cookie('__Host-veyra_csrf'); }
    const requestEpoch = epoch;
    const response = await fetch(path,{method,headers,credentials:'same-origin',body:method === 'POST' ? JSON.stringify(data ?? {}) : undefined});
    const result = await response.json();
    if (requestEpoch !== epoch) { const error = new Error('Request cancelled.'); error.cancelled = true; throw error; }
    if (!response.ok) { if (response.status === 401 && path !== '/api/auth/login') setPreviewSession(null); const error = new Error(result.error || 'Request failed.'); error.status=response.status; throw error; }
    return result;
  }
  async function downloadCliPackage(data) {
    const headers={'content-type':'application/json','x-csrf-token':previewSession ? previewSession.csrf : cookie('__Host-veyra_csrf')};
    if(previewSession)headers['x-veyra-preview-session']=previewSession.token;
    const requestEpoch=epoch;
    const response=await fetch('/api/client/cli-download',{method:'POST',headers,credentials:'same-origin',body:JSON.stringify(data)});
    if(requestEpoch!==epoch){const error=new Error('Request cancelled.');error.cancelled=true;throw error;}
    if(!response.ok){let result={};try{result=await response.json();}catch{}const error=new Error(result.error||'CLI download failed.');error.status=response.status;throw error;}
    if(!(response.headers.get('content-type')||'').toLowerCase().startsWith('application/gzip'))throw new Error('The server returned an invalid CLI download.');
    const blob=await response.blob(),objectUrl=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=objectUrl;link.download='veyra-cli.tar.gz';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),5000);
    link.href=objectUrl;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),5000);
  }
  function clearWorkspace() {
    ['client-engagements','client-detail-content','staff-engagements','staff-detail-content','staff-leads','tenant-list','staff-audit','employee-list','client-seats','agent-engagements','client-plans','staff-plans','client-structured-plans','staff-structured-plans'].forEach(id => document.getElementById(id).replaceChildren());
    providerReadSequence++;clearAssistant();assistantProviderRevision=null;cliExportRevision=null;$('#chat-provider-name').textContent='Loading account provider…';$('#assistant-engagement').replaceChildren(new Option('Select an engagement',''));
    selectedSeatTenant=null; $('#client-seats-title').textContent=''; $('#client-seats-panel').hidden=true;
    ['client-detail','staff-detail'].forEach(id => { document.getElementById(id).hidden = true; });
    ['client-detail-title','staff-detail-title','user-email','user-role'].forEach(id => { document.getElementById(id).textContent = ''; });
    $$('[data-analytics]').forEach(root=>{ root.querySelectorAll('[data-chart]').forEach(node=>node.replaceChildren()); root.querySelectorAll('[data-stat]').forEach(node=>{node.textContent='—';}); const updated=root.querySelector('[data-updated]'); if(updated)updated.textContent='Not loaded yet'; });
    $$('form',workspace).forEach(form => form.reset());
    $('#seat-tenant').replaceChildren(new Option('Select an organization',''));
    $('#manual-plan-engagement').replaceChildren(new Option('Select an engagement',''));
    $('#structured-plan-engagement').replaceChildren(new Option('Select an engagement',''));
    $('#skill-engagement').replaceChildren(new Option('Select an engagement',''));$('#skill-suggestion-result').replaceChildren();$('#skill-suggestion-result').hidden=true;
    const changeError=$('#change-error'); if (changeError) changeError.remove();
    $('#change-form').reset(); $('#login-form').reset(); hideMessage();
  }
  function authView() { epoch++; clearWorkspace(); authScreen.hidden=false; changeScreen.hidden=true; workspace.hidden=true; user=null; currentView=''; }
  function changeView() { authScreen.hidden=true; changeScreen.hidden=false; workspace.hidden=true; }
  function workspaceView(account) {
    epoch++; clearWorkspace(); user=account; authScreen.hidden=true; changeScreen.hidden=true; workspace.hidden=false; notice.hidden=true;
    const staff = user.role === 'admin' || user.role === 'employee';
    $('#user-email').textContent=user.email; $('#user-role').textContent=staff ? `${user.role.toUpperCase()} / OPERATIONS` : 'CLIENT / ACCOUNT';
    $('#workspace-kind').textContent=staff ? 'OPERATIONS' : 'CLIENT';
    const resetRequestButton=$('#password-reset-request'),resetRequestStatus=$('#password-reset-request-status');
    if(user.role==='client'){
      const requested=!!user.passwordResetRequestedAt;
      resetRequestButton.disabled=requested;resetRequestButton.textContent=requested?'Request sent':'Request a password reset';
      resetRequestStatus.textContent=requested?'Your administrator has been notified. They can require a password change without setting your new password.':'If you need help signing in, notify your account administrator. They can require a password change without choosing your new password.';
    }
    $$('[data-access]').forEach(item => { item.hidden = item.dataset.access !== (staff ? 'staff' : 'client'); });
    $$('.admin-only').forEach(item => { item.hidden = user.role !== 'admin'; });
    go(staff ? 'staff-overview' : 'client-dashboard');
  }
  async function boot() {
    try { const {user:account}=await api('/api/auth/me'); if (account.mustChangePassword) { user=account; changeView(); } else workspaceView(account); }
    catch(error) { if (error.cancelled) return; authView(); if (error.status !== 401) showNotice(error.message); }
  }
  async function submit(button, action, target = 'workspace') {
    button.disabled=true;
    try { await action(); }
    catch(error) { if (error.cancelled) return; if (error.status === 401 && target !== 'auth') { authView(); showNotice('Your session has ended. Please sign in again.'); } else if (target === 'auth') showNotice(error.message); else if (target === 'change') { alertMessageChange(error.message); } else showMessage(error.message); }
    finally { button.disabled=false; }
  }
  function alertMessageChange(text) {
    let box=$('#change-error'); if (!box) { box=document.createElement('div'); box.id='change-error';box.className='notice';box.setAttribute('role','status'); $('#change-form').before(box); } box.textContent=text;
  }
  $('#login-form').addEventListener('submit', event => {
    event.preventDefault(); const form=event.currentTarget, button=$('button[type=submit]',form); notice.hidden=true;
    // A startup /me request may still be in flight. Its old 401 must not
    // overwrite the session created by this sign-in attempt.
    epoch++;
    submit(button,async()=>{ const data=new FormData(form); const login=await api('/api/auth/login',{method:'POST',data:{email:data.get('email'),password:data.get('password')}}); setPreviewSession(login.previewSession || null); notifySessionChange(); form.reset(); const {user:account}=await api('/api/auth/me'); if(account.mustChangePassword){user=account;changeView();}else workspaceView(account); },'auth');
  });
  $('#change-form').addEventListener('submit', event => {
    event.preventDefault(); const form=event.currentTarget, button=$('button[type=submit]',form), data=new FormData(form);
    submit(button,async()=>{ if(data.get('newPassword')!==data.get('confirmPassword')) throw new Error('New passwords do not match.'); await api('/api/auth/change-password',{method:'POST',data:{currentPassword:data.get('currentPassword'),newPassword:data.get('newPassword')}}); setPreviewSession(null); notifySessionChange(); form.reset(); authView(); showNotice('Password updated. Please sign in with your new password.',true); },'change');
  });
  $$('.sign-out').forEach(button => button.addEventListener('click',()=>submit(button,async()=>{ await api('/api/auth/logout',{method:'POST'}); setPreviewSession(null); notifySessionChange(); authView(); showNotice('You have signed out.',true); },workspace.hidden ? 'change' : 'workspace')));
  function make(tag, className, text) { const el=document.createElement(tag); if(className) el.className=className; if(text !== undefined && text !== null) el.textContent=String(text); return el; }
  function btn(text, handler, className='row-button') { const el=make('button',className,text);el.type='button';el.addEventListener('click',handler);return el; }
  function badge(value) { const el=make('span',`badge ${String(value).replace(/[^a-z_]/gi,'')}`,String(value).replace(/_/g,' ')); return el; }
  function formatDate(value) { const date=new Date(value); return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(); }
  function empty(container, text) { container.replaceChildren(make('div','empty',text)); }
  function row(title, subtitle, status, actions=[]) { const outer=make('div','list-row'), main=make('div','list-main');main.append(make('b','',title),make('small','',subtitle));outer.append(main);const extras=make('div','list-actions');if(status) extras.append(badge(status));actions.forEach(a=>extras.append(a));outer.append(extras);return outer; }
  function meta(label,value) { const box=make('div');box.append(make('span','',label),make('b','',value));return box; }
  function detailBlock(label,content) { const el=make('div','detail-section');el.append(make('h3','',label),make('pre','detail-pre',content));return el; }
  function reportAction(role,id) {
    const box=make('div','detail-section');
    box.append(make('h3','','Working report'),make('p','report-note','Download a confidential, point-in-time text report including all recorded finding states and evidence. It is not a completed-assessment certification.'));
    const button=btn('Download report (.txt) ↗',()=>submit(button,async()=>{
      const {report}=await api(`/api/${role}/engagements/${id}/report`,{method:'POST'});
      const url=URL.createObjectURL(new Blob([report.text],{type:'text/plain;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download=`veyra-report-${report.engagementId}.txt`;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      showMessage('Report generated. Handle the downloaded evidence securely.',true);
    }),'outline');
    box.append(button);return box;
  }

  function errorText(error) { if (error.cancelled) return; if (error.status === 401) { authView();showNotice('Your session has ended. Please sign in again.'); } else showMessage(error.message); }
  const labels={'client-dashboard':'DASHBOARD','client-overview':'ENGAGEMENTS','client-create':'NEW ENGAGEMENT','client-agent':'AGENT WORKSPACE','client-provider':'AI PROVIDER','staff-overview':'OVERVIEW','staff-reviews':'ENGAGEMENT REVIEWS','staff-plans':'PLAN REVIEWS','staff-leads':'DEMO REQUESTS','staff-tenants':'CLIENT ACCOUNTS','staff-audit':'AUDIT TRAIL','staff-team':'STAFF ACCOUNTS','staff-provider':'AI PROVIDER'};
  async function go(view) {
    currentView=view; hideMessage(); $$('[data-screen]').forEach(section=>{section.hidden=section.dataset.screen!==view;});
    $$('.nav-item').forEach(item=>item.classList.toggle('active',item.dataset.view===view)); $('#crumb').textContent=labels[view] || view.toUpperCase();
    try { await refresh(view); } catch(error){errorText(error);}
  }
  $$('.nav-item').forEach(button=>button.addEventListener('click',()=>go(button.dataset.view)));
  $$('[data-go]').forEach(button=>button.addEventListener('click',()=>go(button.dataset.go)));
  $$('.refresh').forEach(button=>button.addEventListener('click',()=>submit(button,()=>refresh(currentView))));
  async function refresh(view) {
    if(view==='client-dashboard') return loadDashboard('client');
    if(view==='client-overview') return loadClient();
    if(view==='client-agent') return loadAgentReadiness();
    if(view==='client-provider') return loadClientProvider();
    if(view==='staff-overview') return loadDashboard('staff');
    if(view==='staff-reviews') return loadReviews();
    if(view==='staff-plans') return loadManualPlans();
    if(view==='staff-leads') return loadLeads();
    if(view==='staff-tenants') return loadTenants();
    if(view==='staff-audit') return loadAudit();
    if(view==='staff-team') return loadEmployees();
    if(view==='staff-provider') return loadProviderSettings();
  }
  $('#engagement-form').addEventListener('submit', event=>{
    event.preventDefault(); const form=event.currentTarget,button=$('button[type=submit]',form),data=new FormData(form);
    const lines=value=>String(value || '').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    submit(button,async()=>{await api('/api/client/engagements',{method:'POST',data:{target:data.get('target'),inScope:lines(data.get('inScope')),outOfScope:lines(data.get('outOfScope')),authorizedBy:data.get('authorizedBy'),authorizationRef:data.get('authorizationRef'),attestation:data.get('attestation')==='on'}});form.reset();await go('client-overview');showMessage('Engagement submitted for staff review.',true);});
  });
  async function loadClient() {
    const {engagements}=await api('/api/client/engagements'), container=$('#client-engagements');container.replaceChildren();
    if(!engagements.length) return empty(container,'No engagements yet. Submit a scope to get started.');
    engagements.forEach(eng=>container.append(row(eng.target,`CREATED ${formatDate(eng.createdAt)}  /  ${eng.id}`,eng.status,[btn('View details ↗',()=>clientDetail(eng.id))])));
  }
  function manualPlanCard(plan,staff=false) {
    const card=make('article','review-card'),top=make('div','review-card-top'),title=make('div');
    title.append(make('span','tenant-name',staff ? plan.tenant_name : 'MANUAL REVIEW'),make('h2','',plan.intent));top.append(title,badge(plan.status));card.append(top);
    const scope=plan.scope_snapshot || {};
    const details=make('div','review-meta');details.append(meta('TARGET',scope.target || '—'),meta('SUBMITTED',formatDate(plan.created_at)),meta('IN SCOPE',(scope.inScope || []).join(', ')),meta('OUT OF SCOPE',(scope.outOfScope || []).join(', ') || 'None'),meta('AUTHORIZED BY',scope.authorizedBy || '—'),meta('AUTHORIZATION REFERENCE',scope.authorizationRef || '—'),meta('EXPIRES',formatDate(plan.expires_at)));
    if(staff)details.append(meta('CURRENT ENGAGEMENT',plan.engagement_status),meta('CURRENT ORGANIZATION',plan.tenant_status));card.append(details);
    card.append(detailBlock('Proposed actions and targets (client supplied; not automatically validated)',plan.proposed_actions));
    if(plan.reason)card.append(detailBlock('Review feedback',plan.reason));
    if(staff && plan.status==='pending'){
      if(plan.tenant_status!=='active'||plan.engagement_status!=='active')card.append(make('p','muted','Review unavailable while organization or engagement is inactive.'));
      else {const actions=make('div','review-actions'),label=make('label','','REVIEW REASON'),input=make('input');input.placeholder='Document your decision';input.maxLength=2000;label.append(input);actions.append(label);
        for(const [decision,caption,style] of [['endorsed','Endorse for discussion','primary'],['changes_requested','Request changes','outline']]){
          const button=btn(caption,()=>submit(button,async()=>{if(!input.value.trim())throw new Error('A review reason is required.');await api(`/api/staff/manual-plans/${plan.id}/decision`,{method:'POST',data:{decision,reason:input.value}});await loadManualPlans();showMessage('Manual review recorded. Execution remains disabled.',true);}),style);actions.append(button);
        }card.append(actions);}
    }
    return card;
  }
  async function loadAgentReadiness() {
    const providerRead=++providerReadSequence;
    const [list,review,structured,provider]=await Promise.all([api('/api/client/engagements'),api('/api/client/manual-plans'),api('/api/client/structured-plans'),api('/api/client/provider-settings')]);
    if(providerRead===providerReadSequence)renderClientProvider(provider.settings);
    const container=$('#agent-engagements'),select=$('#manual-plan-engagement'),plans=$('#client-plans'),assistantSelect=$('#assistant-engagement'),previousAssistant=assistantSelect.value;container.replaceChildren();select.replaceChildren(new Option('Select an engagement',''));$('#structured-plan-engagement').replaceChildren(new Option('Select an engagement',''));$('#skill-engagement').replaceChildren(new Option('Select an engagement',''));assistantSelect.replaceChildren(new Option('Select an engagement',''));plans.replaceChildren();
    const active=list.engagements.filter(eng=>eng.status==='active');
    if(!active.length)empty(container,'No approved engagements in the current list. Submit a scope for staff review to get started.');
    active.forEach(eng=>{container.append(row(eng.target,`APPROVED SCOPE  /  ${eng.id}`,eng.status,[btn('View engagement ↗',async()=>{await go('client-overview');await clientDetail(eng.id);})]));select.add(new Option(eng.target,eng.id));$('#structured-plan-engagement').add(new Option(eng.target,eng.id));$('#skill-engagement').add(new Option(eng.target,eng.id));assistantSelect.add(new Option(eng.target,eng.id));});
    if(active.some(eng=>eng.id===previousAssistant))assistantSelect.value=previousAssistant;else if(previousAssistant)clearAssistant();
    if(!review.plans.length)empty(plans,'No manual plan reviews submitted.');else review.plans.forEach(plan=>plans.append(manualPlanCard(plan)));
    renderStructuredPlans(structured.plans,false);
  }
  function applyChatProvider(settings) {
    const revision=settings?.configured && settings.usable ? settings.revision : null;
    if(revision!==assistantProviderRevision){clearAssistant();$('#assistant-form').elements.consent.checked=false;assistantProviderRevision=revision;}
    $('#chat-provider-name').textContent=revision?`${settings.provider} · ${settings.model}`:'No usable provider key · configure AI provider';
  }
  function clearAssistant() {
    assistantEpoch++; assistantTurns=[]; assistantPending=false;
    $('#assistant-messages').replaceChildren($('#assistant-welcome').content.cloneNode(true));
    const form=$('#assistant-form'); form.elements.prompt.value=''; form.elements.prompt.disabled=false; $('button[type=submit]',form).disabled=false;
    $('#assistant-error').hidden=true; $('#assistant-error').textContent='';
  }
  function assistantBubble(role, text) {
    const box=$('#assistant-messages'); if(box.querySelector('.assistant-empty'))box.replaceChildren();
    const bubble=make('article',`assistant-turn ${role==='YOU'?'is-user':'is-agent'}`);
    bubble.append(make('b','',role),make('p','',text));box.append(bubble);box.scrollTop=box.scrollHeight;return bubble;
  }
  $('#assistant-engagement').addEventListener('change',clearAssistant);
  $('#assistant-clear').addEventListener('click',clearAssistant);
  $('#assistant-messages').addEventListener('click',event=>{
    const suggestion=event.target.closest('[data-chat-suggestion]');if(!suggestion)return;
    const prompt=$('#assistant-form').elements.prompt;prompt.value=suggestion.dataset.chatSuggestion;prompt.focus();
  });
  $('#assistant-prompt').addEventListener('keydown',event=>{
    if(event.key==='Enter' && !event.shiftKey && !event.isComposing){event.preventDefault();if(!assistantPending)$('#assistant-form').requestSubmit();}
  });
  $('#assistant-form').addEventListener('submit',async event=>{
    event.preventDefault(); if(assistantPending)return;
    const form=event.currentTarget,button=$('button[type=submit]',form),engagementId=form.elements.engagementId.value,prompt=form.elements.prompt.value.trim(),currentAssistant=assistantEpoch;
    if(!engagementId || !prompt || !form.elements.consent.checked)return;
    if(!assistantProviderRevision){const error=$('#assistant-error');error.textContent='Configure a provider under AI provider before starting a conversation.';error.hidden=false;return;}
    const recent=assistantTurns.slice(-14).map(turn=>({role:turn.role,content:turn.content.slice(0,8000)}));
    const messages=[...recent,{role:'user',content:prompt}];
    while(messages.length>1 && new TextEncoder().encode(JSON.stringify(messages)).length>48000)messages.splice(0,2);
    assistantPending=true;button.disabled=true;$('#assistant-error').hidden=true;form.elements.prompt.value='';form.elements.prompt.disabled=true;
    const bubble=assistantBubble('YOU',prompt), waiting=assistantBubble('VEYRA','Thinking…');waiting.classList.add('is-pending');
    try {
      const {answer}=await api('/api/client/assistant',{method:'POST',data:{engagementId,messages,consent:true,providerRevision:assistantProviderRevision}});
      if(currentAssistant!==assistantEpoch || form.elements.engagementId.value!==engagementId)return;
      waiting.remove();assistantBubble('VEYRA',answer);assistantTurns.push({role:'user',content:prompt},{role:'assistant',content:answer});assistantTurns=assistantTurns.slice(-14);
      const box=$('#assistant-messages');while(box.children.length>40)box.firstElementChild.remove();
    } catch(error) {
      if(currentAssistant!==assistantEpoch || error.cancelled)return;
      if(error.status===401){authView();showNotice('Your session has ended. Please sign in again.');return;}
      waiting.remove();bubble.remove();if(!form.elements.prompt.value)form.elements.prompt.value=prompt;
      const errorBox=$('#assistant-error');errorBox.textContent=error.message || 'Unable to get a response. Please try again.';errorBox.hidden=false;
      if(!$('#assistant-messages').children.length)$('#assistant-messages').replaceChildren($('#assistant-welcome').content.cloneNode(true));
    } finally {
      if(currentAssistant===assistantEpoch){assistantPending=false;button.disabled=false;form.elements.prompt.disabled=false;}
    }
  });
  $('#skill-suggestion-form').addEventListener('submit',event=>{
    event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),data=new FormData(form),result=$('#skill-suggestion-result');
    const engagementId=data.get('engagementId'),task=data.get('task');result.hidden=true;result.replaceChildren();
    submit(button,async()=>{const {suggestion}=await api('/api/client/skill-suggestions',{method:'POST',data:{engagementId,task}});
      if(form.elements.engagementId.value!==engagementId || form.elements.task.value!==task)return;
      if(suggestion){result.append(make('h3','','Suggested skill'),make('p','muted',`${suggestion.name} · ${suggestion.category}`),make('p','muted','Keyword match only. No agent, model, tool or network assessment was started.'));}
      else result.append(make('h3','','No matching skill'),make('p','muted','Try a different description. No assessment was started.'));
      result.hidden=false;
    });
  });
  ['input','change'].forEach(name=>$('#skill-suggestion-form').addEventListener(name,()=>{$('#skill-suggestion-result').hidden=true;}));
  $('#manual-plan-form').addEventListener('submit',event=>{
    event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),data=new FormData(form);
    submit(button,async()=>{await api('/api/client/manual-plans',{method:'POST',data:{engagementId:data.get('engagementId'),intent:data.get('intent'),actions:data.get('actions')}});form.reset();await loadAgentReadiness();showMessage('Plan submitted for manual review. No agent activity was started.',true);});
  });
  async function loadManualPlans(){const [manual,structured]=await Promise.all([api('/api/staff/manual-plans'),api('/api/staff/structured-plans')]),container=$('#staff-plans');container.replaceChildren();if(!manual.plans.length)empty(container,'No manual plan reviews submitted.');else manual.plans.forEach(plan=>container.append(manualPlanCard(plan,true)));renderStructuredPlans(structured.plans,true);}
  function renderStructuredPlans(plans,staff) {
    const container=$(staff?'#staff-structured-plans':'#client-structured-plans');container.replaceChildren();if(!plans.length)return empty(container,'No structured plan records.');
    plans.forEach(plan=>{const card=make('article','review-card'),top=make('div','review-card-top'),title=make('div'),scope=plan.scope_snapshot||{};
      title.append(make('span','tenant-name',staff?plan.tenant_name:'STRUCTURED PREPARATION'),make('h2','',plan.intent));top.append(title,badge(plan.status));card.append(top);
      const info=make('div','review-meta');info.append(meta('TARGET',scope.target),meta('IN SCOPE',(scope.inScope||[]).join(', ')),meta('OUT OF SCOPE',(scope.outOfScope||[]).join(', ')||'None'),meta('AUTHORIZED BY',scope.authorizedBy),meta('REFERENCE',scope.authorizationRef),meta('EXPIRES',formatDate(plan.expires_at)),meta('REQUESTER',plan.requested_by_user_id),meta('SNAPSHOT VERSION',plan.snapshot_version),meta('PLAN DIGEST',plan.plan_digest));card.append(info);
      card.append(detailBlock('Exact proposed action',JSON.stringify(plan.action_snapshot,null,2)));
      if(plan.reason)card.append(detailBlock('Decision feedback',`${plan.reason}\nReviewer: ${plan.reviewer_user_id} · ${formatDate(plan.decided_at)}`));
      if(plan.revocation_reason)card.append(detailBlock('Revocation',`${plan.revocation_reason}\nReviewer: ${plan.revoked_by} · ${formatDate(plan.revoked_at)}`));
      if(staff && ['pending','approved'].includes(plan.status)){const actions=make('div','review-actions'),label=make('label','','REASON'),input=make('input');input.placeholder='Document your decision';input.maxLength=2000;label.append(input);actions.append(label);
        const choices=plan.status==='pending'?[['decision','approved','Approve preparation'],['decision','denied','Deny']]:[['revoke','revoked','Revoke decision']];
        choices.forEach(([operation,decision,caption])=>{const button=btn(caption,()=>submit(button,async()=>{if(!input.value.trim())throw new Error('A reason is required.');await api(`/api/staff/structured-plans/${plan.id}/${operation}`,{method:'POST',data:{decision,reason:input.value}});await loadManualPlans();showMessage('Decision recorded. No execution is authorized or started.',true);}),'outline');actions.append(button);});card.append(actions);
      }container.append(card);
    });
  }
  $('#structured-plan-form').addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),data=new FormData(form);submit(button,async()=>{await api('/api/client/structured-plans',{method:'POST',data:{engagementId:data.get('engagementId'),intent:data.get('intent'),actions:[{tool:'http_request',input:{url:data.get('url'),method:data.get('method')}}]}});form.reset();await loadAgentReadiness();showMessage('Structured plan submitted. No tool activity was started.',true);});});
  async function clientDetail(id) {
    try {
      const [detail,findings,audit]=await Promise.all([api(`/api/client/engagements/${id}`),api(`/api/client/engagements/${id}/findings`),api(`/api/client/engagements/${id}/audit`)]);
      const e=detail.engagement, container=$('#client-detail-content'); $('#client-detail-title').textContent=e.target; container.replaceChildren();
      container.append(detailBlock('Authorization & scope',`STATUS: ${e.status}\nIN SCOPE: ${e.inScope.join(', ')}\nOUT OF SCOPE: ${e.outOfScope.join(', ') || 'None'}\nATTESTATION: ${e.attestation ? 'Confirmed' : 'Not confirmed'}\nAUTHORIZED BY: ${e.authorizedBy}\nREFERENCE: ${e.authorizationRef}`));
      container.append(reportAction('client',e.id));
      const f=make('div','detail-section');f.append(make('h3','','Findings'));
      if(!findings.findings.length) f.append(make('div','empty','No findings recorded.'));
      findings.findings.forEach(item=>{const block=make('div','detail-block');block.append(make('b','',`${item.displayId} / ${item.title}`),make('small','',`${item.severity} · ${item.state} · ${item.asset}${item.cvss ? ` · ${item.cvss}` : ''}`),make('pre','detail-pre',`${item.description}\n\nEVIDENCE\n${item.evidence.join('\n')}\n\nHISTORY\n${item.history.map(h=>`${h.state} · ${formatDate(h.at)}${h.reason ? ` · ${h.reason}` : ''}`).join('\n')}`));f.append(block);});container.append(f);
      const a=make('div','detail-section');a.append(make('h3','','Audit trail')); if(!audit.events.length)a.append(make('div','empty','No audit events.'));
      audit.events.forEach(event=>{const block=make('div','detail-block');block.append(make('b','',event.data?.action || event.tool || event.kind),make('small','',`${formatDate(event.ts)} · ${event.kind}`),make('pre','detail-pre',JSON.stringify(event.data ?? {allowed:event.allowed,reason:event.reason},null,2)));a.append(block);});container.append(a);
      $('#client-detail').hidden=false;$('#client-detail').scrollIntoView({behavior:'smooth',block:'start'});
    } catch(error){errorText(error);}
  }
  $('#close-client-detail').addEventListener('click',()=>{$('#client-detail').hidden=true;});
  // Snapshot charts show only server aggregates; neither the graphics nor zero
  // states imply that any agent or scan has run.
  const chartColors=['#2ba7de','#e0b65f','#8c9ab9','#cad6db','#8ca2ab'];
  const svgNS='http://www.w3.org/2000/svg';
  const amount=(obj,key)=>Number.isSafeInteger(obj?.[key]) && obj[key]>=0 ? obj[key] : 0;
  function svgNode(tag,attrs={}) {const node=document.createElementNS(svgNS,tag);for(const [name,value] of Object.entries(attrs))node.setAttribute(name,String(value));return node;}
  function bars(container,rows,palette=chartColors) {
    container.replaceChildren();const total=rows.reduce((sum,row)=>sum+row.count,0);
    if(!total)container.append(make('p','chart-empty','No records yet.'));
    rows.forEach((item,index)=>{const row=make('div','bar-row'),head=make('div','bar-head');head.append(make('span','',item.label),make('strong','',item.count.toLocaleString()));
      const track=make('div','bar-track'),svg=svgNode('svg',{viewBox:'0 0 100 4',preserveAspectRatio:'none','aria-hidden':'true'});
      svg.append(svgNode('rect',{x:0,y:0,width:total?item.count/total*100:0,height:4,fill:palette[index%palette.length]}));track.append(svg);row.append(head,track);container.append(row);
    });
  }
  function engagementsChart(root,stats) {
    const statuses=stats.engagement_statuses, rows=[['active','Active'],['pending_review','Pending review'],['suspended','Suspended'],['closed','Closed']].map(([key,label])=>({label,count:amount(statuses,key)}));
    const total=rows.reduce((n,r)=>n+r.count,0),container=$('[data-chart="donut"]',root),legend=$('[data-chart="engagements"]',root);container.replaceChildren();legend.replaceChildren();
    const svg=svgNode('svg',{viewBox:'0 0 100 100','aria-hidden':'true'});svg.append(svgNode('circle',{cx:50,cy:50,r:40,fill:'none',stroke:'#edf3f4','stroke-width':10}));let offset=0;
    rows.forEach((item,index)=>{if(total && item.count){const portion=item.count/total*100;svg.append(svgNode('circle',{cx:50,cy:50,r:40,fill:'none',stroke:chartColors[index],'stroke-width':10,pathLength:100,'stroke-dasharray':`${portion} ${100-portion}`,'stroke-dashoffset':-offset,transform:'rotate(-90 50 50)'}));offset+=portion;}
      const row=make('div','legend-row'),dot=make('span',`chart-dot tone-${index}`);dot.setAttribute('aria-hidden','true');row.append(dot,make('span','',item.label),make('strong','',item.count.toLocaleString()));legend.append(row);
    });
    const center=make('div','donut-total');center.append(make('strong','',total.toLocaleString()),make('small','','ENGAGEMENTS'));container.append(svg,center);
  }
  let dashboardSequence=0;
  async function loadDashboard(role) {
    const sequence=++dashboardSequence,{stats}=await api(`/api/${role}/dashboard`);
    if(sequence!==dashboardSequence)return;
    const root=$(`[data-analytics="${role}"]`);
    const required=['active_engagements','pending_scopes','findings','pending_manual','pending_structured',...(role==='staff'?['active_tenants','open_leads']:[])];
    const breakdowns=['engagement_statuses','finding_severities','manual_statuses','structured_statuses',...(role==='staff'?['lead_statuses']:[])];
    if(!stats || required.some(key=>!Number.isSafeInteger(stats[key])||stats[key]<0)||breakdowns.some(key=>!stats[key]||typeof stats[key]!=='object'||Array.isArray(stats[key]))) throw new Error('Dashboard data is unavailable. Please refresh.');
    const values={...stats,pending_plans:stats.pending_manual+stats.pending_structured};
    $$('[data-stat]',root).forEach(node=>{node.textContent=values[node.dataset.stat].toLocaleString();});
    engagementsChart(root,stats);
    const m=stats.manual_statuses, p=stats.structured_statuses;
    bars($('[data-chart="reviews"]',root),[
      {label:'Pending',count:amount(m,'pending')+amount(p,'pending')},
      {label:'Endorsed / approved',count:amount(m,'endorsed')+amount(p,'approved')},
      {label:'Changes / denied',count:amount(m,'changes_requested')+amount(p,'denied')},
      {label:'Expired',count:amount(m,'expired')+amount(p,'expired')},
      {label:'Revoked / stale',count:amount(p,'revoked')+amount(p,'stale')},
    ]);
    bars($('[data-chart="findings"]',root),['Critical','High','Medium','Low','None'].map(label=>({label,count:amount(stats.finding_severities,label)})),['#be6c64','#d48e62','#d8b466','#58a8c7','#cad6db']);
    if(role==='staff')bars($('[data-chart="leads"]',root),[['new','New'],['scheduled','Scheduled'],['demo_provisioned','Demo provisioned'],['converted','Converted'],['rejected','Rejected']].map(([key,label])=>({label,count:amount(stats.lead_statuses,key)})));
    $('[data-updated]',root).textContent=new Date().toLocaleString();
  }
  async function loadReviews() {
    const {engagements}=await api('/api/staff/engagements'), container=$('#staff-engagements');container.replaceChildren();
    if(!engagements.length) return empty(container,'No engagement requests yet.');
    engagements.forEach(e=>{
      const card=make('article','review-card'),top=make('div','review-card-top'),title=make('div');title.append(make('span','tenant-name',e.tenant_name.toUpperCase()),make('h2','',e.target));top.append(title,badge(e.status));card.append(top);
      const details=make('div','review-meta');details.append(meta('IN SCOPE',(e.in_scope || []).join(', ')),meta('OUT OF SCOPE',(e.out_of_scope || []).join(', ') || 'None'),meta('AUTHORIZED BY',e.authorized_by),meta('AUTHORIZATION REFERENCE',e.authorization_ref),meta('CLIENT ATTESTATION',e.authorization_attestation ? 'Confirmed at submission' : 'Not confirmed'));card.append(details);
      const actions=make('div','review-actions');
      if(e.status==='pending_review') {
        const label=make('label','','REVIEW REASON'),input=make('input');input.placeholder='Document your decision';input.maxLength=2000;label.append(input);actions.append(label);
        for(const [decision,caption,style] of [['approve','Approve scope ↗','primary'],['reject','Reject','outline']]) {
          const button=btn(caption,()=>submit(button,async()=>{if(!input.value.trim())throw new Error('A review reason is required.'); await api(`/api/staff/engagements/${e.id}/review`,{method:'POST',data:{decision,reason:input.value}});await loadReviews();showMessage(`Engagement ${decision === 'approve' ? 'approved' : 'rejected'}.`,true);}),style);actions.append(button);
        }
      }
      actions.append(btn('View findings & audit ↗',()=>staffDetail(e)));card.append(actions);container.append(card);
    });
  }
  async function staffDetail(e) {
    try { const [findings,audit]=await Promise.all([api(`/api/staff/engagements/${e.id}/findings`),api(`/api/staff/engagements/${e.id}/audit`)]); const content=$('#staff-detail-content'); content.replaceChildren();$('#staff-detail-title').textContent=`${e.tenant_name} / ${e.target}`;
      content.append(reportAction('staff',e.id));
      const f=make('div','detail-section');f.append(make('h3','','Findings'));if(!findings.findings.length)f.append(make('div','empty','No findings recorded.'));
      findings.findings.forEach(item=>{const block=make('div','detail-block');block.append(make('b','',`VY-${String(item.sequence_number).padStart(3,'0')} / ${item.title}`),make('small','',`${item.severity} · ${item.state} · ${item.asset}`),make('pre','detail-pre',`${item.description}\n\nEVIDENCE\n${item.evidence.join('\n')}\n\nHISTORY\n${item.history.map(h=>`${h.state} · ${formatDate(h.at)}${h.reason ? ` · ${h.reason}` : ''}`).join('\n')}`));f.append(block);});content.append(f);
      const a=make('div','detail-section');a.append(make('h3','','Engagement audit'));if(!audit.events.length)a.append(make('div','empty','No audit events.'));audit.events.forEach(event=>{const block=make('div','detail-block');block.append(make('b','',event.data?.action || event.tool || event.kind),make('small','',`${formatDate(event.ts)} · ${event.kind}`),make('pre','detail-pre',JSON.stringify(event.data ?? {allowed:event.allowed,reason:event.reason},null,2)));a.append(block);});content.append(a);$('#staff-detail').hidden=false;$('#staff-detail').scrollIntoView({behavior:'smooth',block:'start'});
    }catch(error){errorText(error);}
  }
  $('#close-staff-detail').addEventListener('click',()=>{$('#staff-detail').hidden=true;});
  async function loadLeads() {
    const {leads}=await api('/api/staff/leads'),container=$('#staff-leads');container.replaceChildren();if(!leads.length)return empty(container,'No demo requests in the queue.');
    leads.forEach(lead=>{const card=make('article','review-card'),top=make('div','review-card-top'),title=make('div');title.append(make('span','tenant-name',`DEMO / ${formatDate(lead.created_at)}`),make('h2','',lead.company_name));top.append(title,badge(lead.status));card.append(top);
      const info=make('div','review-meta');info.append(meta('CONTACT',`${lead.contact_name} · ${lead.contact_email}`),meta('PREFERENCE',lead.demo_preference),meta('TARGETS',lead.target_description),meta('ATTESTATION',lead.authorization_attestation ? 'Confirmed' : 'Not confirmed'));card.append(info);
      const actions=make('div','review-actions'); if(['new','scheduled'].includes(lead.status)) {
        for(const [status,caption] of [['scheduled','Mark scheduled'],['rejected','Reject request']]){const button=btn(caption,()=>submit(button,async()=>{await api(`/api/staff/leads/${lead.id}/status`,{method:'POST',data:{status}});await loadLeads();showMessage('Demo request updated.',true);}));actions.append(button);}
        if(user.role==='admin') actions.append(btn('Use for provisioning ↗',async()=>{await go('staff-tenants');const form=$('#tenant-form');form.elements.name.value=lead.company_name;form.elements.email.value=lead.contact_email;form.elements.leadId.value=lead.id;form.scrollIntoView({behavior:'smooth'});}));
      }card.append(actions);container.append(card);});
  }
  async function loadTenants() {
    const {tenants}=await api('/api/staff/tenants'),container=$('#tenant-list'),select=$('#seat-tenant');container.replaceChildren();select.replaceChildren(new Option('Select an organization',''));
    if(!tenants.length)empty(container,'No client accounts provisioned yet.');
    tenants.forEach(tenant=>{const actions=[];if(user.role==='admin'){actions.push(btn('View seats ↗',()=>loadClientSeats(tenant)));const next=tenant.status==='active'?'suspended':'active',button=btn(next==='suspended'?'Suspend':'Reinstate',()=>submit(button,async()=>{if(!confirm(`${next === 'suspended' ? 'Suspend' : 'Reinstate'} ${tenant.name}?${next === 'suspended' ? ' Existing sessions will be revoked.' : ''}`))return;await api(`/api/staff/tenants/${tenant.id}/status`,{method:'POST',data:{status:next}});await loadTenants();showMessage('Client account updated.',true);}),next==='suspended'?'row-button danger':'row-button');actions.push(button);}container.append(row(tenant.name,`${tenant.seats} SEATS  /  ${tenant.engagements} ENGAGEMENTS  /  ${tenant.id}`,tenant.status,actions));if(tenant.status==='active')select.add(new Option(tenant.name,tenant.id));});
  }
  async function loadClientSeats(tenant) {
    selectedSeatTenant=tenant.id;const requestEpoch=epoch;
    try {
      const {users}=await api(`/api/staff/tenants/${tenant.id}/users`);
      if (requestEpoch!==epoch || selectedSeatTenant!==tenant.id) return;
      const container=$('#client-seats');container.replaceChildren();$('#client-seats-title').textContent=tenant.name;$('#client-seats-panel').hidden=false;
      if(!users.length)empty(container,'No client seats.');
      users.forEach(seat=>{const next=seat.status==='active'?'suspended':'active';
        const button=btn(next==='suspended'?'Suspend':'Reinstate',()=>submit(button,async()=>{
          if(!confirm(`${next==='suspended'?'Suspend':'Reinstate'} ${seat.email}?${next==='suspended'?' Existing sessions will be revoked.':''}`))return;
          await api(`/api/staff/tenants/${tenant.id}/users/${seat.id}/status`,{method:'POST',data:{status:next}});await loadClientSeats(tenant);showMessage('Client seat updated.',true);
        }),next==='suspended'?'row-button danger':'row-button');const actions=[button];
        if(user.role==='admin'){
          const reset=btn('Reset password',()=>submit(reset,async()=>{
            if(!confirm(`Require ${seat.email} to choose a new password at next sign-in? Their current sessions will be revoked. You will not set their new password.`))return;
            await api(`/api/staff/tenants/${tenant.id}/users/${seat.id}/password-reset`,{method:'POST',data:{}});
            await loadClientSeats(tenant);showMessage(`Password reset required for ${seat.email}; active sessions were revoked.`,true);
          }),'row-button danger');actions.push(reset);
        }
        if(user.role==='admin' && seat.ownership!=='client') {
          const assign=btn('Assign OpenRouter',()=>{
            const dialog=make('form','stack');dialog.append(make('p','muted',`Assign a unique OpenRouter key to ${seat.email}. Existing owner-provided keys for this account are replaced.`));
            const model=make('input');model.placeholder='Model ID';model.value='openrouter/free';model.required=true;model.maxLength=200;
            const key=make('input');key.type='password';key.placeholder='Unique OpenRouter API key';key.autocomplete='off';key.required=true;key.maxLength=512;
            const save=make('button','outline','Save provider');save.type='submit';dialog.append(model,key,save);
            dialog.addEventListener('submit',event=>{event.preventDefault();const providerKey=key.value,providerModel=model.value;key.value='';submit(save,async()=>{await api(`/api/staff/tenants/${tenant.id}/users/${seat.id}/provider`,{method:'POST',data:{providerKey,providerModel}});await loadClientSeats(tenant);showMessage(`Provider saved for ${seat.email}.`,true);});});
            container.append(dialog);key.focus();
          });actions.push(assign);
          if(seat.provider_configured){const disconnect=btn('Disconnect key',()=>submit(disconnect,async()=>{if(!confirm('Disconnect this owner-provided key from VEYRA? It will remain valid at OpenRouter.'))return;await api(`/api/staff/tenants/${tenant.id}/users/${seat.id}/provider/disconnect`,{method:'POST'});await loadClientSeats(tenant);showMessage('Owner key disconnected.',true);}));actions.push(disconnect);}
        }
        const provider=seat.provider_configured?`${seat.provider} / ${seat.model} / ${seat.ownership==='client'?'CLIENT-OWNED':'OWNER-PROVIDED'}`:'NO KEY';
        const resetNotice=seat.password_reset_requested_at?` / PASSWORD RESET REQUESTED ${formatDate(seat.password_reset_requested_at)}`:'';
        container.append(row(seat.email,`CLIENT / ${provider} / CREATED ${formatDate(seat.created_at)}${resetNotice}`,seat.status,actions));
      });
      $('#client-seats-panel').scrollIntoView({behavior:'smooth',block:'start'});
    }catch(error){errorText(error);}
  }
  $('#close-client-seats').addEventListener('click',()=>{selectedSeatTenant=null;$('#client-seats-panel').hidden=true;$('#client-seats').replaceChildren();});
  $('#tenant-form').addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),data=new FormData(form);submit(button,async()=>{await api('/api/staff/tenants',{method:'POST',data:{name:data.get('name'),email:data.get('email'),initialPassword:data.get('initialPassword'),leadId:data.get('leadId') || null,providerModel:data.get('providerModel'),providerKey:data.get('providerKey')}});form.reset();await loadTenants();showMessage('Client account provisioned. Share the temporary password securely.',true);});});
  $('#seat-form').addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),data=new FormData(form);submit(button,async()=>{await api(`/api/staff/tenants/${data.get('tenantId')}/users`,{method:'POST',data:{email:data.get('email'),initialPassword:data.get('initialPassword'),providerModel:data.get('providerModel'),providerKey:data.get('providerKey')}});form.reset();await loadTenants();showMessage('Client seat provisioned. Share the temporary password securely.',true);});});
  async function loadEmployees() {
    const {employees}=await api('/api/staff/employees'),container=$('#employee-list');container.replaceChildren();
    if(!employees.length)return empty(container,'No employee accounts provisioned yet.');
    employees.forEach(employee=>{
      const next=employee.status==='active'?'suspended':'active';
      const button=btn(next==='suspended'?'Suspend':'Reinstate',()=>submit(button,async()=>{
        if(!confirm(`${next==='suspended'?'Suspend':'Reinstate'} ${employee.email}?${next==='suspended'?' Existing sessions will be revoked.':''}`)) return;
        await api(`/api/staff/employees/${employee.id}/status`,{method:'POST',data:{status:next}});await loadEmployees();showMessage('Employee access updated.',true);
      }),next==='suspended'?'row-button danger':'row-button');
      container.append(row(employee.email,`EMPLOYEE  /  CREATED ${formatDate(employee.created_at)}`,employee.status,[button]));
    });
  }
  $('#employee-form').addEventListener('submit',event=>{
    event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),data=new FormData(form);
    submit(button,async()=>{await api('/api/staff/employees',{method:'POST',data:{email:data.get('email'),initialPassword:data.get('initialPassword')}});form.reset();await loadEmployees();showMessage('Employee provisioned. Share the temporary password securely.',true);});
  });
  function renderClientProvider(settings) {
    applyChatProvider(settings);
    $('#client-provider-badge').textContent=settings.configured?(settings.usable?'CONNECTED':'UNAVAILABLE'):'NOT CONNECTED';
    $('#client-provider-status').textContent=!settings.encryptionReady?'Server encryption is not configured.':settings.configured?`${settings.provider} · ${settings.model} · ${settings.ownership==='owner'?'Provided by your administrator':'Your own key'}${settings.usable?'':' · key unavailable'} · ${user.email}`:`No key connected. Signed in as ${user.email}. Configure your own provider below or ask an administrator to assign a key to this exact account.`;
    $('#client-provider-disconnect').hidden=!settings.configured;
    const downloadForm=$('#cli-download-form'),downloadStatus=$('#cli-download-status');
    cliExportRevision=settings.configured&&settings.usable&&settings.ownership==='client'&&typeof settings.revision==='string'?settings.revision:null;
    downloadForm.hidden=!cliExportRevision;
    if(cliExportRevision)downloadStatus.textContent='A personal CLI package can be generated with this provider and model. Export requires your current password.';
    else if(settings.ownership==='owner'&&settings.configured)downloadStatus.textContent='Your administrator-provided key cannot be exported. Disconnect it and configure your own provider key to create a personal CLI package.';
    else if(!settings.encryptionReady)downloadStatus.textContent='Server encryption is unavailable; a secure configured CLI package cannot be created.';
    else if(!settings.configured)downloadStatus.textContent='Connect a provider key you own to enable a configured CLI download.';
    else downloadStatus.textContent='The provider key is not currently usable; contact your administrator or reconfigure your own provider.';
  }
  async function loadClientProvider() {
    const providerRead=++providerReadSequence;
    const {settings}=await api('/api/client/provider-settings');
    if(providerRead===providerReadSequence)renderClientProvider(settings);
  }
  // The owner may update this account in another browser. Refresh when the
  // client returns to the tab; a newer request always wins over an older one.
  window.addEventListener('focus',()=>{
    if(!user || user.role!=='client')return;
    if(currentView==='client-provider')loadClientProvider().catch(errorText);
    else if(currentView==='client-agent')loadClientProvider().catch(errorText);
  });
  $('#password-reset-request').addEventListener('click',event=>{
    const button=event.currentTarget;
    submit(button,async()=>{
      const result=await api('/api/client/password-reset-request',{method:'POST',data:{}});
      if(user)user.passwordResetRequestedAt=result.requestedAt;
      button.disabled=true;button.textContent='Request sent';
      $('#password-reset-request-status').textContent='Your administrator has been notified. They can require a password change without setting your new password.';
      showMessage('Password reset request sent to your account administrator.',true);
    });
  });
  $('#client-provider-form').elements.provider.addEventListener('change',event=>{
    $('#client-provider-form').elements.model.value={openrouter:'openrouter/free',anthropic:'claude-sonnet-4-5',deepseek:'deepseek-chat'}[event.target.value];
  });
  $('#client-provider-form').addEventListener('submit',event=>{
    event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),data=new FormData(form);
    form.elements.apiKey.value='';form.elements.password.value='';
    submit(button,async()=>{await api('/api/client/provider-settings',{method:'POST',data:{action:'configure',provider:data.get('provider'),model:data.get('model'),apiKey:data.get('apiKey'),password:data.get('password')}});providerReadSequence++;await loadClientProvider();showMessage('Your provider settings were saved. Key validity has not been tested.',true);});
  });
  $('#client-provider-disconnect').addEventListener('submit',event=>{
    event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),password=form.elements.password.value;form.elements.password.value='';
    submit(button,async()=>{if(!confirm('Disconnect this key from VEYRA? The key remains valid at its provider until revoked there.'))return;await api('/api/client/provider-settings',{method:'POST',data:{action:'disconnect',password}});providerReadSequence++;await loadClientProvider();showMessage('Key disconnected from VEYRA. Revoke it at the provider if needed.',true);});
  });
  $('#cli-download-form').addEventListener('submit',event=>{
    event.preventDefault();const form=event.currentTarget,button=$('button[type=submit]',form),password=form.elements.password.value,providerRevision=cliExportRevision;
    form.elements.password.value='';
    submit(button,async()=>{
      if(!form.elements.confirmExport.checked)throw new Error('Confirm that you understand how the downloaded provider key must be protected.');
      if(!providerRevision)throw new Error('Refresh your provider settings before downloading the CLI.');
      await downloadCliPackage({password,providerRevision,confirmed:true});
      form.reset();showMessage('Configured CLI package downloaded. Keep the archive and installed provider key private.',true);
    });
  });
  async function loadProviderSettings() {
    const {settings}=await api('/api/staff/provider-settings');
    const form=$('#provider-form');form.elements.model.value=settings.model;form.elements.apiKey.value='';
    $('#provider-key-badge').textContent=settings.keyConfigured ? (settings.keyUsable ? 'KEY STORED' : 'KEY UNAVAILABLE') : 'NO KEY';
    $('#provider-status').textContent=!settings.encryptionReady ? 'Server encryption key is not configured. Ask your deployment administrator to configure it.' : settings.keyConfigured && !settings.keyUsable ? 'The saved key cannot be decrypted. Restore the server encryption key or replace the OpenRouter key.' : settings.keyConfigured ? 'A key is stored. Its validity with OpenRouter has not been verified.' : 'No OpenRouter key is stored yet.';
  }
  $('#provider-clear-key').addEventListener('click',()=>{
    const button=$('#provider-clear-key');submit(button,async()=>{if(!confirm('Remove the stored OpenRouter key?'))return;const model=$('#provider-form').elements.model.value;$('#provider-form').elements.apiKey.value='';await api('/api/staff/provider-settings',{method:'POST',data:{model,clearKey:true}});await loadProviderSettings();showMessage('OpenRouter key removed.',true);});
  });
  async function loadAudit() {
    const result=await api('/api/staff/audit'),container=$('#staff-audit');container.replaceChildren();const events=[...result.events.map(event=>({title:event.action,subtitle:`PLATFORM · ${formatDate(event.ts)} · ${event.tenant_id || 'GLOBAL'}`,ts:event.ts})),...result.engagementEvents.map(event=>({title:event.data?.action || event.tool || event.kind,subtitle:`ENGAGEMENT · ${formatDate(event.ts)} · ${event.tenant_id}`,ts:event.ts}))].sort((a,b)=>new Date(b.ts)-new Date(a.ts));
    if(!events.length)return empty(container,'No events recorded yet.');events.forEach(event=>container.append(row(event.title,event.subtitle,null)));
  }
  boot();
})();
