(() => {
  const menu = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.nav');
  menu.addEventListener('click', () => { const open = nav.classList.toggle('open'); menu.setAttribute('aria-expanded', String(open)); menu.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); });
  nav.addEventListener('click', e => { if (e.target.closest('a')) { nav.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); } });
  const form = document.querySelector('#lead-form');
  const message = form.querySelector('.form-message');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const data = new FormData(form); const button = form.querySelector('button');
    button.disabled = true; button.textContent = 'Sending request…';
    const loading = document.querySelector('.mascot-panel .veyra-mascot').cloneNode(true);
    loading.classList.add('loading-mark', 'is-talking'); loading.setAttribute('aria-hidden', 'true'); button.append(loading);
    message.textContent = ''; message.classList.remove('success');
    try {
      const response = await fetch('/api/leads', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ name:data.get('name'), email:data.get('email'), company:data.get('company'), targets:data.get('targets'), preference:data.get('preference'), attestation:data.get('attestation') === 'on' }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to send your request.');
      message.textContent = result.message; message.classList.add('success'); form.reset();
    } catch (err) { message.textContent = err.message || 'Unable to send your request. Please try again later.'; }
    finally { button.disabled = false; button.textContent = 'Send request ↗'; }
  });
})();
