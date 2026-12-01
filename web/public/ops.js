/* Veyra is a local, scripted FAQ. Nothing in this file calls a model or scans a target. */
(() => {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const mascots = [...document.querySelectorAll('.veyra-mascot')];
  const glyph = document.querySelector('.glyph-face');
  let blinkTimer;
  function blink() {
    if (motion.matches || document.hidden) { blinkTimer = setTimeout(blink, 3000); return; }
    mascots.forEach(face => face.classList.add('is-blinking')); glyph.classList.add('is-blinking');
    setTimeout(() => { mascots.forEach(face => face.classList.remove('is-blinking')); glyph.classList.remove('is-blinking'); }, 130);
    blinkTimer = setTimeout(blink, 2700 + Math.random() * 4200);
  }
  blinkTimer = setTimeout(blink, 2500 + Math.random() * 2000);
  motion.addEventListener('change', () => { if (motion.matches) { mascots.forEach(face => face.classList.remove('is-blinking')); glyph.classList.remove('is-blinking'); } });
  const stage = document.querySelector('.mascot-stage');
  stage.addEventListener('pointermove', e => {
    if (motion.matches) return;
    const r = stage.getBoundingClientRect();
    const face = stage.querySelector('.veyra-mascot');
    face.style.setProperty('--eye-x', `${Math.max(-3, Math.min(3, (e.clientX - r.left - r.width / 2) / r.width * 6))}px`);
    face.style.setProperty('--eye-y', `${Math.max(-3, Math.min(3, (e.clientY - r.top - r.height / 2) / r.height * 6))}px`);
  }, { passive: true });
  stage.addEventListener('pointerleave', () => { const face = stage.querySelector('.veyra-mascot'); face.style.removeProperty('--eye-x'); face.style.removeProperty('--eye-y'); });

  const phases = [
    { id: 'acquire', label: 'ACQUIRE', event: 'public interface ready for your visit' },
    { id: 'how', label: 'RECON', event: 'example sequence: route, reason, review scope' },
    { id: 'coverage', label: 'ENGAGE', event: 'example capability roster: recon, OWASP, CVE lookup' },
    { id: 'trust', label: 'VERIFY', event: 'example control: review authorization before action' },
    { id: 'demo', label: 'STAND BY', event: 'demo requests are reviewed by the team' },
  ];
  const ticker = document.querySelector('.ticker-event');
  let activePhase = '';
  function updatePhase() {
    const marker = innerHeight * .35;
    let current = phases[0];
    for (const phase of phases) if (document.getElementById(phase.id).getBoundingClientRect().top <= marker) current = phase;
    if (current.id !== activePhase) {
      activePhase = current.id;
      document.documentElement.dataset.phase = current.label.toLowerCase().replace(' ', '-');
      ticker.replaceChildren(); const label = document.createElement('b'); label.textContent = `[ ${current.label} ]`; ticker.append(label, `  ${current.event}`);
      document.querySelectorAll('.rail-phase').forEach(link => link.classList.toggle('active', link.getAttribute('href') === `#${current.id}`));
    }
  }
  let scheduled = false;
  window.addEventListener('scroll', () => { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { updatePhase(); scheduled = false; }); } }, { passive: true });
  window.addEventListener('resize', updatePhase, { passive: true }); updatePhase();

  const launch = document.querySelector('.chat-launch');
  const panel = document.querySelector('.chat-panel');
  const close = document.querySelector('.chat-close');
  const messages = document.querySelector('.chat-messages');
  const live = document.querySelector('.chat-live');
  const form = document.querySelector('.chat-input-form');
  const input = document.querySelector('#chat-input');
  const avatar = document.querySelector('.chat-avatar .veyra-mascot');
  const replies = document.querySelector('.chat-replies');
  let typingTimer = 0, pending = null;
  launch.hidden = false;
  function setOpen(open, returnFocus = false) {
    panel.hidden = !open; launch.setAttribute('aria-expanded', String(open)); launch.classList.remove('attention');
    launch.setAttribute('aria-label', open ? 'Minimize Veyra scripted FAQ' : 'Open Veyra scripted FAQ');
    if (open) { messages.scrollTop = messages.scrollHeight; input.focus({ preventScroll: true }); }
    else if (returnFocus) launch.focus({ preventScroll: true });
  }
  launch.addEventListener('click', () => setOpen(panel.hidden));
  close.addEventListener('click', () => setOpen(false, true));
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false, true); } });
  document.addEventListener('veyra:welcome-finished', () => { if (!motion.matches && panel.hidden) { launch.classList.add('attention'); setTimeout(() => launch.classList.remove('attention'), 1100); } });
  const answers = {
    about: 'VEYRA is an AI-assisted penetration-testing CLI built around declared engagement scope, security tools, and recorded findings. This website is a preview; the web agent is not live yet.',
    scope: 'The CLI checks declared host scope in its scope-required tools. The planned web experience will add a human review layer. No target is scanned from this public page.',
    coverage: 'The CLI includes reconnaissance tools, OWASP-focused skills, and a local CVE lookup. The CVE corpus requires a separate ingestion step. Coverage depends on installed tools and configuration.',
    price: 'Pricing is not published here. The team can discuss your requirements and next steps through the demo request form.',
    fallback: 'That’s a good one for the team. Use “Talk to a human” below and tell us what you need.',
  };
  function appendMessage(role, value) {
    const box = document.createElement('div'); box.className = `chat-message ${role}`;
    const label = document.createElement('span'); label.textContent = role === 'bot' ? 'VEYRA / FAQ' : 'YOU';
    const text = document.createElement('p'); if (value) text.textContent = value;
    box.append(label, text); messages.append(box); messages.scrollTop = messages.scrollHeight; return text;
  }
  function completePending() {
    if (!pending) return;
    clearTimeout(typingTimer); pending.element.textContent = pending.answer; live.textContent = pending.answer; pending = null; avatar.classList.remove('is-talking');
  }
  function reply(key, question) {
    completePending(); appendMessage('user', question);
    const answer = answers[key] || answers.fallback; const element = appendMessage('bot', '');
    if (motion.matches) { element.textContent = answer; live.textContent = answer; messages.scrollTop = messages.scrollHeight; return; }
    pending = { element, answer }; avatar.classList.add('is-talking'); let i = 0;
    function type() { if (!pending) return; i = Math.min(answer.length, i + 3); element.textContent = answer.slice(0, i); messages.scrollTop = messages.scrollHeight; if (i < answer.length) typingTimer = setTimeout(type, 22); else completePending(); }
    type();
  }
  replies.addEventListener('click', e => {
    const link = e.target.closest('[data-chat-demo]'); if (link) { completePending(); setOpen(false); return; }
    const button = e.target.closest('[data-answer]'); if (button) reply(button.dataset.answer, button.textContent.trim());
  });
  function route(question) {
    const q = question.toLowerCase();
    if (/\b(demo|human|contact|sales|team)\b/.test(q)) return 'demo';
    if (/\b(scope|authorization|authorisation|authori[sz]ed|permission)\b/.test(q)) return 'scope';
    if (/\b(cve|coverage|owasp|tool|tools|check|vulnerabilit\w*|recon)\b/.test(q)) return 'coverage';
    if (/\b(price|pricing|cost|billing)\b/.test(q)) return 'price';
    if (/\b(what|veyra|who|how)\b/.test(q)) return 'about';
    return 'fallback';
  }
  form.addEventListener('submit', e => {
    e.preventDefault(); const question = input.value.trim(); if (!question) return; input.value = '';
    const key = route(question);
    if (key === 'demo') { completePending(); setOpen(false); location.hash = 'demo'; return; }
    reply(key, question);
  });
})();
