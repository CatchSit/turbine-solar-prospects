// How the CRM feels to use, in one place (Greg 2026-12-31): saves you can see,
// things that open where they are, our own tooltips, plain-English problems,
// and pages that come back where you left them.
//
// Load it straight after shared/app-menu.js. It brings its own styles.
//
// Rules it keeps:
//   - nothing says "saved" until the save has really gone through;
//   - the more something is used, the less it moves (level());
//   - people who ask their computer for less movement get none.
const Feel = (() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const mouse = matchMedia('(hover: hover) and (pointer: fine)');
  const OUT = 'cubic-bezier(.2,.8,.2,1)';
  const TICK = '<svg class="fl-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12.5l5 5L19.5 7"/></svg>';

  const CSS = `
  body{font-kerning:normal;text-rendering:optimizeLegibility}
  h1{letter-spacing:-.018em}h2{letter-spacing:-.011em}
  td,time,input[type=number],input[type=date],input[type=time]{font-variant-numeric:tabular-nums}
  ::placeholder{transition:opacity .15s}:focus::placeholder{opacity:.45}

  button:not(:disabled){transition:transform .12s ${OUT},background-color .12s,border-color .12s,color .12s}
  :is(.btn,.btn-primary,.btn-secondary,.btn-ghost,.btn-blue,.log-contact-btn):not(:disabled):active{transform:scale(.97)}

  .fl-tick{width:15px;height:15px;flex:none;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;vertical-align:-2.5px;margin-right:6px;stroke-dasharray:24;animation:fl-draw .3s .05s ${OUT} backwards}
  @keyframes fl-draw{from{stroke-dashoffset:24}to{stroke-dashoffset:0}}
  .fl-busy:disabled{opacity:.85!important;cursor:progress}
  .fl-busy:disabled::before{content:"";display:inline-block;width:12px;height:12px;margin-right:7px;vertical-align:-1.5px;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;animation:fl-spin .7s linear infinite}
  @keyframes fl-spin{to{transform:rotate(1turn)}}

  /* two things in one place, one melting into the other */
  .fl-sw,.fl-w{display:inline-grid;vertical-align:middle}.fl-sw>*,.fl-w>*{grid-area:1/1;transition:opacity .2s,filter .2s,transform .2s ${OUT}}
  .fl-sw .fl-tick{animation:none;margin:0;vertical-align:0}
  .fl-sw>:last-child,.fl-w>:last-child,.fl-on .fl-sw>:first-child,.fl-on .fl-w>:first-child{opacity:0;filter:blur(4px)}
  .fl-sw>:last-child,.fl-on .fl-sw>:first-child{transform:scale(.6)}
  .fl-on .fl-sw>:last-child,.fl-on .fl-w>:last-child{opacity:1;filter:none;transform:none}

  /* a box opens: the page behind steps back */
  .fl-stage{backdrop-filter:blur(2px) saturate(.8)}
  .fl-stage.fl-1{animation:fl-in .2s}.fl-stage.fl-1>:first-child{animation:fl-up .28s ${OUT}}
  .fl-stage.fl-2{animation:fl-in .12s}.fl-stage.fl-2>:first-child{animation:fl-up2 .16s ${OUT}}
  @keyframes fl-in{from{opacity:0}}@keyframes fl-up{from{transform:translateY(18px) scale(.96)}}@keyframes fl-up2{from{transform:translateY(6px)}}
  [tabindex="-1"]:focus{outline:none}

  .fl-pull>*{transform:translateY(var(--fl-y,0));transition:transform .09s linear}.fl-pull.fl-back>*{transition:transform .42s cubic-bezier(.2,1.1,.3,1)}

  #fl-tip{position:fixed;left:0;top:0;z-index:3200;background:#13271d;color:#fff;font-size:12.5px;line-height:18px;padding:7px 11px;border-radius:8px;max-width:min(280px,calc(100vw - 16px));white-space:pre-line;overflow-wrap:anywhere;pointer-events:none;opacity:0;visibility:hidden;transition:opacity .12s,visibility .12s}
  #fl-tip.on{opacity:1;visibility:visible}#fl-tip.quick{transition:none}

  /* a problem, said plainly */
  #fl-msg{position:fixed;z-index:3100;top:20px;left:calc(50% + var(--am-w,0px)/2);transform:translateX(-50%);width:min(440px,calc(100vw - 24px));display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:2px 11px;padding:14px 12px 14px 16px;background:#fff;color:#14201a;border:1px solid #dfe5e0;border-left:4px solid #b85544;border-radius:12px;box-shadow:0 18px 50px rgba(13,24,18,.28);font-size:14px;line-height:1.45}
  #fl-msg[hidden]{display:none}#fl-msg.fl-new{animation:fl-drop .24s ${OUT}}@keyframes fl-drop{from{opacity:0;transform:translate(-50%,-12px)}}
  #fl-msg>svg{width:20px;height:20px;margin-top:1px;fill:none;stroke:#b85544;stroke-width:2;stroke-linecap:round}
  #fl-msg b{font-weight:600;overflow-wrap:anywhere}#fl-msg p{grid-column:2;margin:0;color:#56635b;white-space:pre-line;overflow-wrap:anywhere}#fl-msg p:empty{display:none}
  #fl-msg button{grid-column:3;grid-row:1;width:32px;height:32px;margin:-5px 0 0;border:0;border-radius:8px;background:none;color:#56635b;font-size:15px;line-height:1;cursor:pointer}#fl-msg button:hover{background:#eff3ef}
  #fl-msg details{grid-column:2;margin-top:6px;font-size:12px;color:#56635b}#fl-msg summary{cursor:pointer}#fl-msg details span{display:block;margin-top:4px;overflow-wrap:anywhere}
  .fl-need{display:block;margin:5px 0 0;color:#a3402f;font-size:12.5px;font-weight:500;line-height:1.4}.fl-need.above{margin:0 0 8px}
  [aria-invalid=true]:is(input,select,textarea){border-color:#b85544!important;box-shadow:0 0 0 3px rgba(184,85,68,.14)}
  @media (prefers-reduced-motion:reduce){.fl-tick,.fl-stage,.fl-stage>:first-child,#fl-msg{animation:none!important}.fl-sw>*,.fl-w>*,#fl-tip,button{transition:none!important}}
  @media print{#fl-msg,#fl-tip{display:none!important}}`;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  /* ── The more it's used, the less it moves ──
     1 = full (first three times), 2 = quick (up to seven), 3 = almost nothing. */
  const USES = (() => { try { return 'fl-uses-' + JSON.parse(localStorage.getItem('sb-gkvropheqktytghmiwgp-auth-token')).user.id.slice(0, 8); } catch { return 'fl-uses'; } })();
  function level(key) {
    let n = 0;
    try {
      const all = JSON.parse(localStorage.getItem(USES)) || {};
      n = all[key] || 0;
      if (n < 7) { all[key] = n + 1; localStorage.setItem(USES, JSON.stringify(all)); }
    } catch { /* storage blocked: treat as new */ }
    return still.matches || n >= 7 ? 3 : n >= 3 ? 2 : 1;
  }

  /* ── Saved ── */
  const el = x => typeof x === 'string' ? document.querySelector(x) : x;
  function glow(target, key = 'save') {
    const t = el(target);
    if (!t || still.matches) return;
    const l = level('glow-' + key);
    t.animate([{ backgroundColor: '#cdebd8' }, { backgroundColor: '#cdebd8', offset: .25 }, {}], { duration: l === 3 ? 650 : 1150, easing: 'ease-out' });
    if (l < 3) t.animate([{ boxShadow: '0 0 0 0 rgba(43,164,94,.5)' }, { boxShadow: `0 0 0 ${l === 1 ? 13 : 7}px rgba(43,164,94,0)` }], { duration: 700, easing: OUT });
  }
  // The button itself says it worked, then goes back to its own words.
  const doneButtons = new Map();
  function putBack(b) { const d = doneButtons.get(b); if (!d) return; clearTimeout(d.timer); doneButtons.delete(b); b.innerHTML = d.html; b.style.minWidth = d.minWidth; d.then?.(); }
  function saved(button, word = 'Saved', then) {
    const b = el(button);
    if (!b) return;
    putBack(b);
    const d = { html: b.innerHTML, minWidth: b.style.minWidth, then };
    b.style.minWidth = b.offsetWidth + 'px';
    b.innerHTML = TICK + '<span></span>';
    b.lastChild.textContent = word;
    if (level('saved') < 3) b.animate([{ boxShadow: '0 0 0 0 rgba(43,164,94,.55)' }, { boxShadow: '0 0 0 13px rgba(43,164,94,0)' }], { duration: 700, easing: OUT });
    d.timer = setTimeout(() => putBack(b), 1300);
    doneButtons.set(b, d);
  }
  document.addEventListener('input', () => [...doneButtons.keys()].forEach(putBack), true);
  document.addEventListener('click', e => { const b = e.target.closest?.('button'); if (b) putBack(b); }, true);
  // A short line of text with a tick drawn in front of it.
  function ok(target, word = 'Saved') { const t = el(target); if (t) { t.textContent = ' ' + word; t.insertAdjacentHTML('afterbegin', TICK); } }

  // Good news on a page with no message corner of its own.
  function good(text) {
    const t = document.createElement('div');
    t.setAttribute('role', 'status');
    t.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:3000;max-width:min(380px,calc(100vw - 40px));background:#1f2937;color:#fff;font-size:13px;line-height:1.4;padding:12px 16px;border-radius:10px';
    document.body.append(t); ok(t, text);
    setTimeout(() => t.remove(), 5000);
  }

  /* ── Working on it: a button that turns itself off and ends in "…" gets a spinner. ── */
  document.addEventListener('click', e => {
    const b = e.target.closest?.('button');
    if (b) setTimeout(() => { if (b.disabled) b.classList.toggle('fl-busy', /…$/.test(b.textContent.trim())); });
  });
  // For a button with no words of its own for this. Returns what puts it back.
  function busy(button, word = 'Saving…') {
    const b = el(button);
    if (!b) return () => {};
    const html = b.innerHTML, w = b.style.minWidth;
    b.style.minWidth = b.offsetWidth + 'px';
    b.disabled = true; b.textContent = word; b.classList.add('fl-busy');
    return () => { b.disabled = false; b.innerHTML = html; b.style.minWidth = w; b.classList.remove('fl-busy'); };
  }

  /* ── Open where it is ── */
  function grow(target, key, from = 0) {
    const t = el(target);
    if (!t || !t.offsetHeight || !t.animate) return;
    const l = level('grow-' + key), h = t.offsetHeight;
    if (l === 3 || h === from) return;
    t.animate([{ height: from + 'px', overflow: 'clip', opacity: from ? 1 : 0 }, { height: h + 'px', overflow: 'clip', opacity: 1 }], { duration: l === 1 ? 240 : 140, easing: OUT });
  }
  // Uncovered from the top edge, only as far down as the screen shows.
  function wipe(target, key) {
    const t = el(target), l = level('wipe-' + key);
    if (!t || l === 3 || !t.animate) return;
    const h = Math.min(t.offsetHeight, innerHeight);
    t.animate([{ clipPath: 'inset(0 -8px 100% -8px)', opacity: .4 }, { clipPath: `inset(0 -8px calc(100% - ${h}px) -8px)`, opacity: 1 }], { duration: l === 1 ? 300 : 160, easing: OUT });
  }

  /* ── Problems, in plain English ──
     What the database or the browser says, turned into what to do about it.
     Messages already written for people come back unchanged. */
  const REASONS = [
    [/statement timeout|57014|timed? ?out/i, 'The CRM took too long to answer. Wait a minute, then try again.'],
    [/failed to fetch|networkerror|load failed|fetch failed|network request|err_internet|failed to send a request/i, 'No connection. Check your internet, then try again.'],
    [/\bjwt\b|token (is|has) expired|not authenticated|refresh token|pgrst30/i, 'You have been signed out. Refresh the page and sign in again.'],
    [/row-level security|permission denied|42501|not authori[sz]ed/i, "You don't have permission to do this. Ask a manager."],
    [/duplicate key|23505/i, 'It is already in the CRM. Check the list before adding it again.'],
    [/value too long|22001/i, 'One of the boxes has too much in it. Shorten it, then try again.'],
    [/invalid input syntax|out of range|check constraint|not-null|23502|23514|22p02/i, 'One of the boxes has something the CRM can\'t save. Check the dates and figures, then try again.'],
    [/foreign key|23503/i, 'Something this belongs to has been removed. Refresh the page and try again.'],
    [/payload too large|exceeded the maximum allowed size|entity too large/i, 'The file is too big. Make it smaller, then try again.'],
  ];
  const TECHNICAL = /pgrst|violates|schema cache|does not exist|\brelation\b|\bcolumn\b|syntax|undefined|\bnull\b|is not (a function|defined)|typeerror|non-2xx|unexpected (token|end)|\bjson\b|[{}]|\b[a-z]+_[a-z_]+\b|^\d{3}\b/i;
  function plain(text) {
    const t = String(text ?? '').trim();
    if (!t) return 'Try again in a minute.';
    const known = REASONS.find(([re]) => re.test(t));
    return known ? known[1] : TECHNICAL.test(t) ? 'Something went wrong. Try again, and if it keeps happening tell Greg.' : t;
  }
  // For a line of text on the page: pass it the error itself.
  function why(error) {
    const raw = error?.message ?? error, said = plain(raw);
    if (said !== String(raw ?? '').trim()) console.warn('Problem behind the message:', error);
    return said;
  }

  let msg = null, msgPlain = false, msgAt = 0;
  function hideProblem() { if (msg) msg.hidden = true; }
  // Stands in for the browser's own alert box. The first line is what
  // happened, the second is what to do.
  function problem(text) {
    const raw = String(text ?? '').trim();
    let head, rest, changed = false;
    const cut = raw.match(/^([^:.\n]{3,80}): ([\s\S]+)$/);
    if (cut && !/^(dev copy|https?)$/i.test(cut[1])) {
      head = cut[1]; rest = plain(cut[2]); changed = rest !== cut[2].trim();
      rest = rest[0].toUpperCase() + rest.slice(1);
    } else {
      const said = plain(raw);
      changed = said !== raw;
      const m = said.match(/^([\s\S]*?[.!?])\s+([\s\S]+)$/);
      [head, rest] = m ? [m[1], m[2]] : [said, ''];
    }
    head = head.replace(/^Failed to save$/, 'Not saved').replace(/^Failed to /, "Couldn't ").replace(/^Could not /, "Couldn't ").replace(/\.$/, '');
    if (changed) console.warn('Problem behind the message:', raw);
    if (!msg) {
      msg = document.createElement('div');
      msg.id = 'fl-msg'; msg.setAttribute('role', 'alert');
      msg.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/></svg><b></b><button type="button" aria-label="Close this message">✕</button><p></p><details><summary>Technical detail</summary><span></span></details>';
      msg.querySelector('button').addEventListener('click', hideProblem);
      document.body.append(msg);
    }
    msg.querySelector('b').textContent = head;
    msg.querySelector('p').textContent = rest.replace(/\n{2,}/g, '\n');
    const more = msg.querySelector('details');
    more.hidden = !changed; more.open = false;
    more.querySelector('span').textContent = raw;
    msg.hidden = false; msgPlain = !changed; msgAt = Date.now();
    if (!still.matches) { msg.classList.remove('fl-new'); void msg.offsetWidth; msg.classList.add('fl-new'); }
  }
  window.alert = problem;
  // Putting it right clears a "please fill this in" message by itself.
  document.addEventListener('input', () => { if (msgPlain && Date.now() - msgAt > 400) hideProblem(); }, true);
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && msg && !msg.hidden) { e.stopImmediatePropagation(); hideProblem(); } }, true);

  /* Fields that still need something. Each item is [field, is it fine?, what to do].
     Every gap is marked at once and the cursor goes to the first. */
  const FIELD = 'input:not([type=hidden]):not([type=file]),select,textarea';
  let needs = 0;
  function clearNeed(f) { document.getElementById(f.dataset.flNeed)?.remove(); delete f.dataset.flNeed; f.removeAttribute('aria-invalid'); f.removeAttribute('aria-describedby'); }
  function check(items) {
    let first = null;
    items.forEach(([target, fine, text]) => {
      const f = el(target);
      if (!f) { if (!fine) { problem(text); first ||= document.body; } return; }   // never let a gap through unseen
      if (f.dataset.flNeed) clearNeed(f);
      if (fine) return;
      const isField = f.matches(FIELD), note = document.createElement('span');
      note.className = 'fl-need' + (isField ? '' : ' above'); note.id = f.dataset.flNeed = 'fl-need-' + ++needs; note.textContent = text;
      if (isField) { f.after(note); f.setAttribute('aria-invalid', 'true'); } else f.before(note);
      f.setAttribute('aria-describedby', note.id);
      const clear = () => { if (f.dataset.flNeed === note.id) clearNeed(f); ['input', 'change', 'click'].forEach(t => f.removeEventListener(t, clear)); };
      (isField ? ['input', 'change'] : ['click', 'change']).forEach(t => f.addEventListener(t, clear));
      first ||= f;
    });
    if (first) {
      const at = first.matches(FIELD) ? first : first.querySelector('button,input,[tabindex]') || first;
      at.focus({ preventScroll: true });
      (document.getElementById(first.dataset.flNeed) || first).scrollIntoView({ block: 'nearest' });
    }
    return !first;
  }

  /* ── Tooltips ── ours instead of the browser's: after a short rest, then
     straight away while moving between neighbours. Mouse and keyboard only,
     so anything a phone needs must be in words on the page. */
  const tip = document.createElement('div');
  tip.id = 'fl-tip'; tip.setAttribute('role', 'tooltip');
  let tipFor = null, tipTimer = 0, tipGone = 0;
  const TIPPED = '[title],[data-tip]';
  function tipText(t) {
    if (t.hasAttribute('title')) {   // take it over, or the browser shows its own as well
      const text = t.getAttribute('title');
      t.removeAttribute('title');
      t.dataset.tip = text;
      if (text) t.setAttribute(t.hasAttribute('aria-label') || t.textContent.trim() ? 'aria-description' : 'aria-label', text);
    }
    return t.dataset.tip;
  }
  function showTip(t) {
    if (!t.isConnected) return;
    const text = tipText(t);
    if (!text) return;
    if (!tip.isConnected) document.body.append(tip);
    tipFor = t;
    tip.classList.toggle('quick', still.matches || Date.now() - tipGone < 400);
    tip.textContent = text;
    const r = t.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(document.documentElement.clientWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    tip.style.top = (r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8) + 'px';
    tip.classList.add('on');
  }
  function hideTip() { clearTimeout(tipTimer); if (tip.classList.contains('on')) tipGone = Date.now(); tip.classList.remove('on'); tipFor = null; }
  document.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse') return;
    const t = e.target.closest?.(TIPPED);
    if (t === tipFor && t) return;
    hideTip();
    if (!t || t.tagName === 'IFRAME') return;
    tipText(t);
    tipTimer = setTimeout(showTip, Date.now() - tipGone < 400 ? 0 : 300, t);
  });
  document.documentElement.addEventListener('pointerleave', hideTip);
  document.addEventListener('focusin', e => { hideTip(); const t = e.target.closest?.(TIPPED); if (t && e.target.matches('button:focus-visible,a:focus-visible,[role=button]:focus-visible')) showTip(t); });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('pointerdown', hideTip, true);
  document.addEventListener('scroll', hideTip, { capture: true, passive: true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideTip(); }, true);

  /* ── One thing in the spotlight ── a box opens: its first empty field is
     ready to type in, and closing it goes back to where you were. */
  const BOXES = '[id$="modal-overlay"],.modal-backdrop,#panel';
  let lastOutside = null;
  document.addEventListener('focusin', e => { if (!e.target.closest?.(BOXES + ',#am-find')) lastOutside = e.target; });
  function boxOpened(o) {
    o.classList.remove('fl-1', 'fl-2', 'fl-3');
    o.classList.add('fl-stage', 'fl-' + level('box-' + o.id));
    o._from = lastOutside;
    if (!mouse.matches) return;   // a phone would throw its keyboard up
    requestAnimationFrame(() => {
      const box = o.firstElementChild;
      if (!box || !o.classList.contains('open') || o.contains(document.activeElement)) return;
      // Whatever comes first: a box to type in, or something to choose.
      const first = [...box.querySelectorAll(FIELD + ',.outcome-chip')].find(f => f.offsetParent && !f.disabled);
      if (first?.matches('input:not([type=checkbox]):not([type=radio]),textarea') && !first.value) { first.focus({ preventScroll: true }); return; }
      if (!box.hasAttribute('tabindex')) box.tabIndex = -1;
      box.focus({ preventScroll: true });
    });
  }
  function boxClosed(o) {
    const a = document.activeElement, from = o._from;
    if ((!a || a === document.body || o.contains(a)) && from?.isConnected && from.offsetParent) from.focus({ preventScroll: true });
  }
  document.addEventListener('DOMContentLoaded', () => document.querySelectorAll(BOXES).forEach(o => {
    let open = o.classList.contains('open');
    if (open) boxOpened(o);
    new MutationObserver(() => {
      const now = o.classList.contains('open');
      if (now === open) return;
      open = now;
      if (now) boxOpened(o); else boxClosed(o);
    }).observe(o, { attributes: true, attributeFilter: ['class'] });
  }));

  /* ── A soft edge at the end of a list (computers; phones do it themselves) ──
     Only where the wheel has nothing else to scroll, so it never holds the page. */
  const LISTS = '.board-col-b,.leads-sidebar,.modal-body,.cm-body,#cal-pop,#am-res,.pform-body,.act-table-wrap,.pm-list';
  const pulled = new WeakSet();
  const moves = (n, d) => n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY) && (d < 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1);
  function softEdge(s) {
    pulled.add(s);
    let y = 0, timer = 0;
    s.addEventListener('wheel', e => {
      const d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1);
      if (!d || e.ctrlKey || still.matches || Math.abs(e.deltaX) > Math.abs(d) || s.scrollHeight <= s.clientHeight + 1) return;
      for (let n = e.target; n && n !== s.parentElement; n = n.parentElement) if (moves(n, d)) return;
      const page = document.scrollingElement, held = getComputedStyle(s).overscrollBehaviorY === 'contain' || s.closest(BOXES + ',#am-find');
      if (!held && (d < 0 ? page.scrollTop > 0 : page.scrollTop + innerHeight < page.scrollHeight - 1)) return;
      e.preventDefault();
      y -= d * .2 * (1 - Math.min(Math.abs(y) / 40, 1));
      s.classList.add('fl-pull'); s.classList.remove('fl-back');
      s.style.setProperty('--fl-y', y.toFixed(1) + 'px');
      clearTimeout(timer);
      timer = setTimeout(() => {
        y = 0; s.classList.add('fl-back'); s.style.setProperty('--fl-y', '0px');
        timer = setTimeout(() => { s.classList.remove('fl-pull', 'fl-back'); s.style.removeProperty('--fl-y'); }, 430);
      }, 90);
    }, { passive: false });
  }
  document.addEventListener('pointerover', e => { const s = e.pointerType === 'mouse' && e.target.closest?.(LISTS); if (s && !pulled.has(s)) softEdge(s); });

  /* ── Come back where you left ──
     Lists fill in a moment after the page does, so keep trying until there is
     enough page to scroll. The person touching anything stops it at once. */
  let stopGoing = null;
  function goTo(y) {
    stopGoing?.();
    const at = () => Math.abs(scrollY - y) < 2;
    window.scrollTo(0, y);
    if (!y) return;
    const until = Date.now() + 8000, EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    let steady = 0;
    const timer = setInterval(() => {
      if (at()) steady++; else { steady = 0; window.scrollTo(0, y); }
      if (steady > 15 || Date.now() > until) stopGoing?.();
    }, 100);
    const stop = () => { clearInterval(timer); EVENTS.forEach(t => window.removeEventListener(t, stop, true)); if (stopGoing === stop) stopGoing = null; };
    stopGoing = stop;
    EVENTS.forEach(t => window.addEventListener(t, stop, { capture: true, passive: true }));
  }
  const spotKey = () => 'fl-spot:' + location.pathname.split('/').pop() + location.search + location.hash;
  try { history.scrollRestoration = 'manual'; } catch { /* the browser's own way then */ }
  window.addEventListener('pagehide', () => { try { sessionStorage.setItem(spotKey(), String(Math.round(scrollY))); } catch { /* not remembered */ } });
  const came = performance.getEntriesByType('navigation')[0]?.type;
  if (came === 'back_forward' || came === 'reload') {
    let y = 0;
    try { y = Number(sessionStorage.getItem(spotKey())) || 0; } catch { /* start at the top */ }
    if (y) document.addEventListener('DOMContentLoaded', () => goTo(y));
  }

  return { TICK, level, glow, saved, ok, good, busy, grow, wipe, why, problem, check, goTo, hideTip };
})();
