/* One persistent environment and two scroll-scrubbed scenes. No target data or
   live agent calls are involved: the readouts are purely visual. */
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const pinViewport = matchMedia('(min-width: 721px) and (min-height: 700px)');
const root = document.documentElement;
const canvas = document.querySelector('#environment');
const ctx = canvas.getContext('2d');
const loop = document.querySelector('.loop-shell');
const coverage = document.querySelector('.coverage-shell');
const nodes = [...loop.querySelectorAll('.flow-node')];
const loopReadout = loop.querySelector('.loop-readout');
const gateLabel = loop.querySelector('.gate label');
const radar = coverage.querySelector('.radar-sweep');
const radarPoints = [...coverage.querySelectorAll('.radar-point, .radar-blip')];
const counters = [...coverage.querySelectorAll('[data-count]')];
const terminal = document.querySelector('.terminal');
const terminalLines = [...terminal.querySelectorAll('.terminal-body > p')];
const progressText = document.querySelector('.cockpit-progress');
const progressBar = document.querySelector('.cockpit-track i');
const heroHeading = document.querySelector('.hero h1');
heroHeading.setAttribute('aria-label', heroHeading.innerText.trim().replace(/\s+/g, ' '));
const heroWalker = document.createTreeWalker(heroHeading, NodeFilter.SHOW_TEXT);
const heroFragments = []; let heroText;
while ((heroText = heroWalker.nextNode())) heroFragments.push({ node: heroText, original: heroText.nodeValue });
const headings = [...document.querySelectorAll('main h2')].map(element => {
  element.setAttribute('aria-label', element.innerText.trim().replace(/\s+/g, ' '));
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const fragments = []; let text;
  while ((text = walker.nextNode())) fragments.push({ node: text, original: text.nodeValue });
  return { element, fragments, last: -1 };
});
for (const counter of counters) counter.setAttribute('aria-label', counter.dataset.count);

const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
const span = (value, start, end) => clamp((value - start) / (end - start));
const sceneProgress = shell => {
  const r = shell.getBoundingClientRect();
  return clamp(-r.top / Math.max(1, r.height - innerHeight));
};
let lenis = null, running = false, raf = 0, bootTimer = 0, bootActive = false;
let w = 0, h = 0, particles = [], pointerX = .5, pointerY = .5, scrollProgress = 0;
let epoch = 0, frameLast = 0, initialized = false;
const glyphs = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ/·';

function scramble(fragment, progress, salt) {
  const original = fragment.original;
  return [...original].map((char, i) => {
    if (/\s/.test(char)) return char;
    const characterProgress = progress * (original.length + 5) - i;
    if (characterProgress >= 3) return char;
    if (characterProgress < 0) return ' ';
    return glyphs[(i * 13 + Math.floor(characterProgress) * 11 + salt * 7) % glyphs.length];
  }).join('');
}
function restoreHeadings() { for (const heading of headings) { heading.last = -1; heading.fragments.forEach(f => { f.node.nodeValue = f.original; }); } }
function updateHeadings() {
  for (const heading of headings) {
    const top = heading.element.getBoundingClientRect().top;
    const progress = span(innerHeight * .95 - top, 0, innerHeight * .30);
    const step = Math.round(progress * 70);
    if (step === heading.last) continue;
    heading.last = step;
    heading.fragments.forEach((fragment, i) => { fragment.node.nodeValue = progress >= 1 ? fragment.original : scramble(fragment, step / 70, i); });
  }
}
function setSceneProgress() {
  const pin = pinViewport.matches;
  const loopPinned = pin && !loop.classList.contains('no-pin');
  const coveragePinned = pin && !coverage.classList.contains('no-pin');
  if (loopPinned) {
    const p = sceneProgress(loop);
    const starts = [.03, .18, .34, .65, .80]; // an intentionally longer scope-gate beat
    nodes.forEach((node, i) => {
      const q = span(p, starts[i], starts[i] + .10);
      node.style.opacity = String(.18 + .82 * q);
      node.style.transform = `translateY(${(1-q)*14}px)`;
    });
    loop.style.setProperty('--line-progress', String(span(p, .07, .88)));
    const active = p < .18 ? '01 — ROUTING' : p < .34 ? '02 — REASONING' : p < .65 ? '03 — SCOPE REVIEW' : p < .80 ? '04 — EXECUTION' : '05 — FINDINGS';
    if (loopReadout.textContent !== active) loopReadout.textContent = active;
    const gate = p < .45 ? 'AWAITING REVIEW' : 'SCOPE CHECK';
    if (!gateLabel.textContent.includes(gate)) { gateLabel.replaceChildren(); const dot = document.createElement('i'); gateLabel.append(dot, ` ${gate}`); }
    loop.style.setProperty('--gate-focus', String(span(p, .32, .44) * (1 - span(p, .58, .70))));
  }
  if (coveragePinned) {
    const p = sceneProgress(coverage);
    radar.style.transform = `rotate(${Math.round(p * 340)}deg)`;
    radarPoints.forEach((point, i) => { const q = span(p, .12 + i * .07, .24 + i * .07); point.style.opacity = String(.15 + q * .85); });
    counters.forEach(counter => { counter.textContent = String(Math.round(Number(counter.dataset.count) * span(p, .35, .87))); });
  }
  // The illustrative terminal is revealed by the visitor's scroll, not a live session.
  const terminalTop = terminal.getBoundingClientRect().top;
  const reveal = span(innerHeight * .96 - terminalTop, 0, innerHeight * .48);
  terminalLines.forEach((el, i) => { const q = span(reveal, i * .09, .38 + i * .09); el.style.clipPath = `inset(0 ${(1-q)*100}% 0 0)`; });
}
function resetScene() {
  nodes.forEach(node => { node.style.opacity = ''; node.style.transform = ''; });
  loop.style.removeProperty('--line-progress'); loop.style.removeProperty('--gate-focus');
  loopReadout.textContent = '01 — ROUTING'; gateLabel.innerHTML = '<i></i> AUTHORIZED';
  radar.style.transform = ''; radarPoints.forEach(el => { el.style.opacity = ''; });
  counters.forEach(el => { el.textContent = el.dataset.count; });
  terminalLines.forEach(el => { el.style.clipPath = ''; });
  restoreHeadings();
}
function checkPinFit() {
  for (const shell of [loop, coverage]) {
    shell.classList.remove('no-pin');
    if (pinViewport.matches && shell.querySelector('.scene-pin').scrollHeight > innerHeight + 3) shell.classList.add('no-pin');
  }
}
function resize() {
  if (!ctx) return;
  w = innerWidth; h = innerHeight; const dpr = Math.min(devicePixelRatio || 1, 1.5);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const count = w < 720 ? 22 : Math.min(70, Math.round(w * h / 21000));
  // Stable, deterministic seeds avoid visible re-randomization as the page moves.
  particles = Array.from({ length: count }, (_, i) => ({ x: (Math.sin(i * 78.233 + 4) * 43758.5453 % 1 + 1) % 1, y: (Math.sin(i * 29.43 + 7) * 9234.238 % 1 + 1) % 1, layer: i % 3, phase: i * 1.71 }));
  if (running) { resetScene(); checkPinFit(); }
}
function drawField(time) {
  if (!ctx || !w || !h) return;
  // Each station changes the same underlying field; values interpolate during scroll.
  const stops = [
    { id: 'acquire', x: .40, y: .36, strength: .09, green: 167 },
    { id: 'how', x: .62, y: .43, strength: .13, green: 150 },
    { id: 'coverage', x: .70, y: .48, strength: .12, green: 180 },
    { id: 'trust', x: .50, y: .35, strength: .035, green: 170 },
    { id: 'demo', x: .35, y: .43, strength: .06, green: 160 },
  ];
  let current = stops[0], next = stops[1], blend = 0;
  for (let i = 1; i < stops.length; i++) {
    const rect = document.getElementById(stops[i].id).getBoundingClientRect();
    if (rect.top <= h * .4) { current = stops[i]; next = stops[i+1] || current; blend = 0; }
    else { next = stops[i]; blend = clamp((h * 1.4 - rect.top) / h); break; }
  }
  const mix = key => current[key] + (next[key] - current[key]) * blend;
  const intensity = .4 + mix('strength') / .15;
  ctx.clearRect(0, 0, w, h);
  const gx = w * (mix('x') + (pointerX-.5)*.04), gy = h * (mix('y') + (pointerY-.5)*.05);
  const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(w,h)*.8);
  glow.addColorStop(0, `rgba(43,${Math.round(mix('green'))},222,${mix('strength')})`); glow.addColorStop(.5, `rgba(154,190,204,${.04*intensity})`); glow.addColorStop(1, 'rgba(243,244,245,0)');
  ctx.fillStyle = glow; ctx.fillRect(0,0,w,h);
  const coords = particles.map(p => {
    const depth = [.10,.24,.42][p.layer];
    const drift = time * [.00007,.00011,.00017][p.layer] * intensity;
    return { x: ((p.x * w + Math.sin(drift + p.phase)*20 + (pointerX-.5)*depth*35) % w + w) % w, y: ((p.y*h - scrollProgress*h*depth*1.7 + Math.cos(drift*.7+p.phase)*14) % h + h) % h, layer:p.layer };
  });
  for (let i = 0; i < coords.length; i++) {
    const a = coords[i]; ctx.beginPath(); ctx.arc(a.x,a.y,a.layer===2?1.7:1,0,Math.PI*2); ctx.fillStyle = `rgba(33,129,167,${(.14+a.layer*.08)*intensity})`; ctx.fill();
    if (a.layer === 0) continue;
    for (let j = i+1; j < coords.length; j++) { const b = coords[j]; if (a.layer !== b.layer) continue; const distance = Math.hypot(a.x-b.x,a.y-b.y); if (distance > 150) continue; ctx.strokeStyle = `rgba(30,113,147,${.12*(1-distance/150)*intensity})`; ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke(); }
  }
}
function frame(time) {
  if (!running) return;
  if (lenis) lenis.raf(time);
  const total = Math.max(1, document.documentElement.scrollHeight - innerHeight);
  scrollProgress = clamp(window.scrollY / total);
  const hero = document.querySelector('.hero');
  hero.style.setProperty('--hero-rotation', `${Math.round(clamp(window.scrollY / Math.max(1, hero.offsetHeight)) * 160)}deg`);
  const percent = Math.round(scrollProgress * 100);
  progressText.textContent = `${String(percent).padStart(3,'0')}%`;
  progressBar.style.width = `${percent}%`;
  setSceneProgress(); updateHeadings();
  // Cap the decorative field at ~30 fps while scroll-driven content stays frame-accurate.
  if (time - frameLast > 32) { if (!epoch) epoch = time; drawField(time - epoch); frameLast = time; }
  raf = requestAnimationFrame(frame);
}
function finishBoot(skipped = false) {
  if (!bootActive) return;
  bootActive = false; clearTimeout(bootTimer);
  const greeting = document.querySelector('.welcome-greeting');
  greeting.textContent = greeting.dataset.fullGreeting;
  document.querySelector('.mascot-panel .veyra-mascot').classList.remove('is-talking');
  root.classList.remove('booting');
  if (skipped) root.classList.add('no-intro');
  else {
    const started = performance.now();
    function resolveHero(now) {
      const p = clamp((now - started) / 380);
      heroFragments.forEach((fragment, i) => { fragment.node.nodeValue = p >= 1 || !running ? fragment.original : scramble(fragment, p, i); });
      if (p < 1 && running) requestAnimationFrame(resolveHero);
    }
    requestAnimationFrame(resolveHero);
  }
  ['wheel','pointerdown','touchstart','keydown'].forEach(event => window.removeEventListener(event, skipBoot));
  document.dispatchEvent(new Event('veyra:welcome-finished'));
}
function skipBoot() { finishBoot(true); }
function startBoot() {
  let played = true;
  try { played = sessionStorage.getItem('veyra-mascot-welcome-v1') === '1'; sessionStorage.setItem('veyra-mascot-welcome-v1', '1'); } catch {}
  const greetings = [
    'Hey — I’m Veyra. Ready when you are.',
    'Hey — I’m Veyra. Let’s bring your security landscape into focus.',
    'Hey — I’m Veyra. Recon, validate, report. Where do we start?',
    'Hey — I’m Veyra. Let’s start with what’s in scope.',
  ];
  const greeting = document.querySelector('.welcome-greeting');
  const text = greetings[Math.floor(Math.random() * greetings.length)];
  greeting.dataset.fullGreeting = text; greeting.setAttribute('aria-label', text);
  greeting.textContent = text;
  if (played || location.hash || window.scrollY > 20) { root.classList.add('no-intro'); return; }
  bootActive = true; root.classList.add('booting'); greeting.textContent = '';
  ['wheel','pointerdown','touchstart','keydown'].forEach(event => window.addEventListener(event, skipBoot, { passive:true }));
  let index = 0;
  function type() {
    if (!bootActive) return;
    document.querySelector('.mascot-panel .veyra-mascot').classList.add('is-talking');
    greeting.textContent = text.slice(0, ++index);
    if (index < text.length) bootTimer = setTimeout(type, 27); else bootTimer = setTimeout(() => finishBoot(), 200);
  }
  bootTimer = setTimeout(type, 650);
}
function enable() {
  if (running || motion.matches) return;
  running = true; root.classList.add('cinematic');
  resize(); checkPinFit();
  if (!initialized) { initialized = true; startBoot(); }
  // Lenis is progressive enhancement: native scrolling remains functional if it fails to load.
  import('/vendor/lenis.mjs').then(({default: Lenis}) => { if (running && !motion.matches) lenis = new Lenis({ duration: 1.05, smoothWheel: true, syncTouch: false, anchors: true }); }).catch(() => {});
  raf = requestAnimationFrame(frame);
}
function disable() {
  running = false; cancelAnimationFrame(raf); if (lenis) { lenis.destroy(); lenis = null; }
  finishBoot(true); heroFragments.forEach(f => { f.node.nodeValue = f.original; }); root.classList.remove('cinematic'); resetScene();
  if (ctx) ctx.clearRect(0,0,canvas.width,canvas.height);
}
window.addEventListener('resize', resize, { passive:true });
window.addEventListener('pointermove', e => { pointerX = e.clientX / Math.max(1,innerWidth); pointerY = e.clientY / Math.max(1,innerHeight); }, { passive:true });
terminal.addEventListener('pointermove', e => { if (!running) return; const r = terminal.getBoundingClientRect(); terminal.style.setProperty('--cursor-x', `${e.clientX-r.left}px`); terminal.style.setProperty('--cursor-y', `${e.clientY-r.top}px`); }, { passive:true });
document.addEventListener('visibilitychange', () => { if (!running) return; if (document.hidden) cancelAnimationFrame(raf); else raf = requestAnimationFrame(frame); });
motion.addEventListener('change', () => { if (motion.matches) disable(); else enable(); });
pinViewport.addEventListener('change', () => { if (running) { resetScene(); checkPinFit(); } });
if (!motion.matches) enable();
