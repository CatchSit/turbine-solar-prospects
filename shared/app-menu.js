// The one main menu, on every page, plus "Find a customer" (Ctrl K).
//
// Load it straight after #top-nav, with shared/manager-config.js before it.
// #top-nav stays in each page (its sign-out button and link ids are still
// used by the page scripts) but is hidden while the menu shows.
//
// On a computer the menu rests as icons and opens over the page when the mouse
// reaches it; the round button on its edge keeps it open (remembered). It is
// always drawn full width and trimmed with clip-path, so nothing inside it
// moves when it opens. --am-w is the room the page leaves for it.
//
// What a person sees here is for tidiness only: the database decides what
// they can actually read (is_manager / is_accounts / RLS).
//
// A page can offer two things so clicks don't reload it:
//   window.menuGo(key)       show that part of this page; return true if done
//   window.menuOpenLead(id)  open that lead here; return true if done
// and calls AppMenu.setActive(key) when it changes view by itself.
const AppMenu = (() => {
  const AUTH_KEY = 'sb-gkvropheqktytghmiwgp-auth-token';
  const PIN_KEY = 'am-pin', OVER_KEY = 'am-over';
  const RECENT_KEY = 'crm-recent-leads';   // lead ids only, no customer details
  const FIND_MAX_AGE = 60000;

  const ICONS = {
    leads: 'M4 6h16M4 12h16M4 18h10', calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', pipeline: 'M5 20V11M12 20V4M19 20v-6',
    money: 'M16 7a4 4 0 0 0-7 3v9M6 13h8M6 19h11', marketing: 'M4 10v4l11 5V5zM18 9a4 4 0 0 1 0 6',
    system: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1',
    find: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20', map: 'M9 4L3 6.5v13L9 17l6 3 6-2.5v-13L15 7zM9 4v13M15 7v13',
    houses: 'M3 11l6-6 6 6M5 9.5V20h8V9.5M15 11h6v9h-8M17.5 14.5h1', monitoring: 'M3 12h4l3-7 4 14 3-7h4', out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  };
  const icon = k => `<svg class="am-i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[k]}"/></svg>`;

  // key = the link itself, so it is also the address to go to.
  const LEADS = ['crm.html#leads', 'Leads', 'leads'], CALENDAR = ['crm.html#calendar', 'Calendar', 'calendar'];
  const HOUSES = ['house-map.html', 'Houses', 'houses'];
  const PIPELINE = ['home.html#pipeline', 'Pipeline', 'pipeline'];
  const MAP = ['index.html', 'Find prospects (map)', 'map'], MONITORING = ['monitoring.html', 'Monitoring', 'monitoring'];
  const MINE = ['commission.html', 'My commission', 'money'];

  function itemsFor(user) {
    if (isAdmin(user)) return [LEADS, HOUSES, CALENDAR, PIPELINE,
      { key: 'money', name: 'Money', items: [['invoices.html', 'Invoices'], ['home.html#costs', 'Costs to come'], ['home.html#commission', 'Commission'], ['commission.html', 'My commission'], ['prices.html', 'Prices']] },
      { key: 'marketing', name: 'Marketing', items: [['home.html#marketing', 'Marketing & analytics'], ['home.html#proposals', 'Proposals'], MAP] },
      { key: 'system', name: 'System', items: [['home.html#activity', 'Team activity'], ['home.html#complaints', 'Complaints'], MONITORING, ['home.html#api', 'API usage'], ['home.html#health', 'System health'], ['home.html#tools', 'Tools'], ['home.html#audit', 'Audit log'], ['crm.html#settings', 'Settings']] }];
    if (canDoCosts(user)) return [LEADS, HOUSES, CALENDAR, PIPELINE,
      { key: 'money', name: 'Money', items: [['invoices.html', 'Invoices'], ['home.html#costs', 'Costs to come'], ['prices.html', 'Prices']] }];
    return [LEADS, HOUSES, CALENDAR, MINE, MAP, MONITORING];
  }

  const CSS = `
  body.has-menu{padding-left:var(--am-w)}
  body.has-menu #top-nav{display:none}
  #app-menu{position:fixed;inset:0 auto 0 0;width:218px;z-index:70;background:#13271d;border-right:1px solid #294236;color:#b4c6bb;display:flex;flex-direction:column;padding:12px 8px;overflow-y:auto;font-size:14px;line-height:1.45;scrollbar-width:thin;scrollbar-color:#294236 transparent}
  #app-menu *,#am-find *{box-sizing:border-box}
  #app-menu a,#app-menu button{font:inherit;color:inherit;text-decoration:none;background:none;border:0;cursor:pointer;text-align:left}
  .am-brand{display:block;text-align:center;padding:2px 0 14px!important}.am-brand img{width:158px;height:auto;display:block;margin:auto}
  .am-i{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
  #app-menu .am-find{display:flex;align-items:center;gap:9px;margin:0 0 12px;padding:8px 11px;border-radius:9px;background:#1f3a2c;color:#c9d8cf}
  #app-menu .am-find:hover{background:#294a39;color:#fff}.am-find .am-i{width:17px;height:17px}.am-find span{flex:1;white-space:nowrap}
  #app-menu .am-nav{display:flex;align-items:center;gap:11px;width:100%;padding:9px 12px;margin-bottom:4px;border-radius:10px;font-weight:500}
  #app-menu .am-nav:hover{color:#fff}#app-menu .am-nav.on{background:#25523b;color:#fff;font-weight:600}
  #app-menu hr{border:0;border-top:1px solid #294236;margin:6px 8px 10px;width:auto}
  .am-sub{display:none;padding:0 0 6px 31px}.am-sub.open{display:block}
  #app-menu .am-sub a{display:block;padding:6px 12px;border-radius:8px;font-size:13.5px}#app-menu .am-sub a:hover,#app-menu .am-sub a.on{color:#fff}#app-menu .am-sub a.on{font-weight:600}
  .am-foot{margin-top:auto;padding:14px 12px 4px;font-size:12.5px}.am-foot b{display:block;font-weight:500;overflow-wrap:anywhere}#app-menu .am-out{padding:4px 0;text-decoration:underline;text-underline-offset:3px}#app-menu .am-out:hover{color:#fff}
  #app-menu .am-out-sheet,.am-ff,.am-pill,.am-mini,#am-edge,#am-sh{display:none}
  #app-menu :focus-visible,.am-ff:focus-visible{outline:2px solid #7fd3a4;outline-offset:2px}
  #am-find{position:fixed;inset:0;background:rgba(13,24,18,.42);z-index:2600;padding:11vh 16px 0;color:#14201a;font-size:14px;line-height:1.45}#am-find[hidden]{display:none}
  .am-fb{max-width:620px;margin:auto;background:#fff;border-radius:14px;box-shadow:0 24px 60px rgba(13,24,18,.34);overflow:hidden}
  .am-fb input{width:100%;border:0;border-bottom:1px solid #dfe5e0;padding:16px 18px;font:inherit;font-size:17px!important;outline:0;background:#fff;color:inherit}
  #am-res{max-height:56vh;overflow:auto;padding:6px}#am-res h3{font-size:13px;font-weight:500;color:#56635b;padding:8px 12px 4px;margin:0}
  #am-res .hit{display:flex;width:100%;gap:8px;align-items:center;text-align:left;padding:10px 12px;border-radius:9px;cursor:pointer}#am-res .hit:hover{background:#eff3ef}#am-res .hit.on{background:#e0f1e7}
  #am-res b{font-weight:600;display:block;overflow-wrap:anywhere}#am-res small{color:#56635b;font-size:12.5px}#am-res .st{margin-left:auto;flex:none;background:#eff3ef;border-radius:7px;padding:3px 9px;font-size:12.5px;color:#56635b}
  #am-res .none{padding:22px 14px;color:#56635b;text-align:center}
  @media(min-width:761px){
    body.has-menu{--am-w:60px;--am-t:.46s cubic-bezier(.22,.9,.3,1)}body.has-menu.am-pin{--am-w:218px}
    #app-menu{border:0;clip-path:inset(0 158px 0 0);transition:clip-path var(--am-t)}
    body:is(.am-pin,.am-peek) #app-menu{clip-path:inset(0)}
    body.am-peek #app-menu{z-index:1500}
    #app-menu :is(.am-nav,.am-find,.am-brand,.am-sub a){position:relative}#app-menu span{white-space:nowrap}
    #app-menu :is(span,.am-foot b,.am-out){transition:opacity .22s,transform var(--am-t)}
    body:not(.am-pin,.am-peek) #app-menu :is(span,.am-foot b,.am-out){opacity:0;transform:translateX(-14px)}
    /* backgrounds are their own layer, trimmed to the icon while the menu is shut */
    #app-menu .am-nav.on,#app-menu .am-find,#app-menu .am-find:hover{background:none}
    #app-menu :is(.am-nav,.am-find)::before,.am-pill{content:"";display:block;position:absolute;inset:0;z-index:-1;border-radius:10px;clip-path:inset(0 calc(100% - 44px) 0 0 round 12px);transition:clip-path var(--am-t),background .2s}
    body:is(.am-pin,.am-peek) #app-menu :is(.am-nav,.am-find)::before,body:is(.am-pin,.am-peek) .am-pill{clip-path:inset(0 0 0 0 round 10px)}
    #app-menu .am-nav:hover::before{background:#1d3a2b}#app-menu .am-find::before{background:#1f3a2c}#app-menu .am-find:hover::before{background:#294a39}.am-pill{background:#25523b}
    #app-menu .am-find{padding-left:13px}
    .am-brand img{transition:opacity .25s,transform var(--am-t)}.am-mini{display:block;position:absolute;left:0;top:32px;width:44px;height:38px;background:url(img/turbine-logo-on-dark.png) 50% 0/94px auto no-repeat;opacity:0;transform:scale(.5) rotate(-120deg);transition:opacity .25s,transform var(--am-t)}
    body:not(.am-pin,.am-peek) .am-brand img{opacity:0;transform:translateX(-64px) scale(.4)}body:not(.am-pin,.am-peek) .am-mini{opacity:1;transform:none}
    .am-sub a::before{content:"";position:absolute;left:-11px;top:50%;width:5px;height:5px;margin-top:-2px;border-radius:50%;background:#44604f}.am-sub a.on::before{background:#7fd3a4}
    #am-sh{display:block;position:fixed;inset:0 auto 0 0;width:214px;z-index:1499;box-shadow:0 0 70px rgba(13,24,18,.55);opacity:0;pointer-events:none;transform:translateX(-158px);transition:opacity .3s,transform var(--am-t)}body.am-peek #am-sh{opacity:1;transform:none}
    #am-edge{display:grid;place-items:center;position:fixed;z-index:1501;left:204px;top:96px;width:28px;height:28px;padding:0;border:1px solid #d5ddd7;border-radius:50%;background:#fff;color:#17693e;box-shadow:0 3px 10px rgba(13,24,18,.2);cursor:pointer;opacity:0;visibility:hidden;transform:translateX(-158px);transition:opacity .2s,visibility .2s,transform var(--am-t),box-shadow .2s}
    body.am-pin #am-edge{z-index:71}body.has-menu:is(.am-pin,.am-peek) #am-edge{opacity:1;visibility:visible;transform:none}
    #am-edge:hover{box-shadow:0 4px 16px rgba(13,24,18,.34)}#am-edge:focus-visible{outline:2px solid #2ba45e;outline-offset:2px}
    #am-edge svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}#am-edge .b,body.am-pin #am-edge .a{display:none}body.am-pin #am-edge .b{display:block}
    body.am-still :is(#app-menu,#app-menu *,#app-menu *::before,#am-sh,#am-edge){transition:none!important}
  }
  @media(prefers-reduced-motion:reduce){#app-menu,#app-menu *,#app-menu *::before,#am-sh,#am-edge{transition:none!important}}
  @media(max-width:760px){
    body.has-menu{--am-w:0px;--am-bar:60px;padding-bottom:calc(var(--am-bar) + env(safe-area-inset-bottom))}
    #app-menu{inset:auto 0 0 0;width:100%;flex-direction:row;overflow:visible;padding:5px 6px calc(5px + env(safe-area-inset-bottom));border:0;border-top:1px solid #294236}
    .am-brand,#app-menu hr,#app-menu .am-find,.am-foot{display:none!important}
    #app-menu .am-nav{flex:1;min-width:0;flex-direction:column;gap:2px;padding:6px 0;margin:0;font-size:clamp(9.5px,2.8vw,11.5px);text-align:center;line-height:1.25}
    #app-menu .am-nav span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .am-sub.open{display:none}.am-sub.sheet{display:block;position:absolute;left:8px;right:8px;bottom:calc(100% + 8px);background:#13271d;border:1px solid #294236;border-radius:14px;padding:8px;box-shadow:0 12px 34px rgba(13,24,18,.35);max-height:65vh;overflow:auto}
    #app-menu .am-sub a,#app-menu .am-out-sheet{display:block;width:100%;padding:12px 14px;font-size:15px}
    #app-menu .am-out-sheet{border-top:1px solid #294236;margin-top:4px}
    .am-ff{display:grid;place-items:center;position:fixed;right:14px;bottom:calc(74px + env(safe-area-inset-bottom));width:50px;height:50px;border:0;border-radius:50%;background:#17693e;color:#fff;box-shadow:0 6px 18px rgba(13,24,18,.3);z-index:69;cursor:pointer}
    #am-find{padding-top:12px}
  }
  @media print{#app-menu,.am-ff,#am-find,#am-edge,#am-sh{display:none!important}body.has-menu{padding:0!important}}`;

  // The signed-in person, read from the saved sign-in so the menu is there on
  // first paint. The page still checks the session properly.
  function savedUser() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY))?.user || null; } catch { return null; }
  }
  const isTurbine = u => !!u?.email?.toLowerCase().endsWith('@turbineenergyuk.co.uk');
  const file = () => location.pathname.split('/').pop() || 'index.html';
  const homeSection = () => { try { return localStorage.getItem('mh-section'); } catch { return null; } };
  function keyFromAddress() {
    const f = file(), h = location.hash.slice(1);
    if (f === 'crm.html') return h === 'calendar' ? 'crm.html#calendar' : 'crm.html#leads';
    if (f === 'home.html') return 'home.html#' + (h || homeSection() || 'pipeline');
    return f;
  }

  const PILL = '<i class="am-pill"></i>';
  let el = null, user = null, active = keyFromAddress();

  function render() {
    user = savedUser();
    const show = isTurbine(user);
    document.body.classList.toggle('has-menu', show);
    if (el) el.hidden = !show;
    if (!show) { el?.replaceChildren(); return; }
    if (!el) build();
    const from = el.querySelector('.am-pill')?.getBoundingClientRect().top;
    const e = escapeText;
    const link = ([key, name], cls = '', ic = '') => `<a href="${key}" class="${cls}${key === active ? ' on' : ''}"${key === active ? ' aria-current="page"' : ''}>${ic ? (key === active ? PILL : '') + icon(ic) : ''}<span>${e(name)}</span></a>`;
    const items = itemsFor(user);
    const outSheet = '<button type="button" class="am-out-sheet" data-am-out>Sign out</button>';
    const lastGroup = items.filter(i => i.items).pop();
    let ruled = false;
    el.innerHTML = `<a class="am-brand" href="crm.html#leads" aria-label="Turbine Energy, leads"><img src="img/turbine-logo-on-dark.png" alt="" width="158" height="95"><i class="am-mini"></i></a>
      <button type="button" class="am-find" data-am-find>${icon('find')}<span>Find a customer</span></button>` +
      items.map(i => {
        if (!i.items) return link(i, 'am-nav', i[2]);
        const has = i.items.some(([k]) => k === active);
        const rule = ruled ? '' : '<hr>'; ruled = true;
        return `${rule}<button type="button" class="am-nav${has ? ' on' : ''}" data-am-group="${i.key}" aria-expanded="${has}" aria-controls="am-sub-${i.key}">${has ? PILL : ''}${icon(i.key)}<span>${i.name}</span></button>
          <div class="am-sub${has ? ' open' : ''}" id="am-sub-${i.key}">${i.items.map(x => link(x)).join('')}${i === lastGroup ? outSheet : ''}</div>`;
      }).join('') +
      (lastGroup ? '' : `<button type="button" class="am-nav am-out-bar" data-am-out>${icon('out')}<span>Sign out</span></button>`) +
      `<div class="am-foot"><b>${e(user.user_metadata?.full_name || user.user_metadata?.name || user.email)}</b>${lastGroup ? '<button type="button" class="am-out" data-am-out>Sign out</button>' : ''}</div>`;
    // The green highlight glides to its new place.
    const pill = el.querySelector('.am-pill'), by = pill && from ? from - pill.getBoundingClientRect().top : 0;
    if (by && !stillLook()) pill.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.3,1.18,.4,1)' });
  }
  const escapeText = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function setActive(key) { if (key !== active) { active = key; render(); } }
  const isPhone = () => matchMedia('(max-width: 760px)').matches;
  const stillLook = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── Opening and keeping open (computers only; phones have the bottom bar) ── */
  const on = c => document.body.classList.contains(c);
  let peekTimer = null, edge = null;
  function peek(open) {
    clearTimeout(peekTimer);
    if (on('am-pin') || isPhone()) open = false;
    document.body.classList.toggle('am-peek', open);
  }
  function peekSoon(open) { clearTimeout(peekTimer); peekTimer = setTimeout(() => peek(open), open ? 70 : 220); }
  function edgeLabel() {
    const t = on('am-pin') ? 'Let the menu close' : 'Keep the menu open';
    edge.setAttribute('aria-label', t); edge.title = t;
    edge.setAttribute('aria-pressed', on('am-pin'));
  }
  // The page is put in its new place once, then slid there, so long lists stay smooth.
  function pin(keep) {
    const body = document.body, was = parseFloat(getComputedStyle(body).paddingLeft);
    clearTimeout(peekTimer);
    body.classList.toggle('am-pin', keep);
    body.classList.remove('am-peek');
    try { if (keep) localStorage.setItem(PIN_KEY, '1'); else localStorage.removeItem(PIN_KEY); } catch { /* not remembered */ }
    edgeLabel();
    const by = was - parseFloat(getComputedStyle(body).paddingLeft);
    window.dispatchEvent(new Event('resize'));   // maps measure themselves again
    if (!by || stillLook()) return;
    const root = document.documentElement;
    root.style.overflowX = 'clip';
    const moves = [...body.children].filter(x => x !== el && x.offsetParent).map(x => x.animate([{ transform: `translateX(${by}px)` }, { transform: 'none' }], { duration: 460, easing: 'cubic-bezier(.22,.9,.3,1)' }).finished);
    Promise.allSettled(moves).then(() => { root.style.overflowX = ''; });
  }
  function wireOpening() {
    const mouse = e => e.pointerType !== 'touch', inside = n => el.contains(n) || edge.contains(n);
    el.addEventListener('pointerenter', e => { if (mouse(e)) peekSoon(true); });
    edge.addEventListener('pointerenter', () => clearTimeout(peekTimer));
    [el, edge].forEach(x => x.addEventListener('pointerleave', e => { if (mouse(e)) peekSoon(false); }));
    edge.addEventListener('click', () => pin(!on('am-pin')));
    // Keyboard: open while the focus is in the menu.
    el.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) peek(true); });
    [el, edge].forEach(x => x.addEventListener('focusout', e => { if (e.relatedTarget && !inside(e.relatedTarget)) peek(false); }));
    // Touch screens: the first tap opens it, the second one chooses.
    el.addEventListener('click', e => {
      if (e.pointerType !== 'touch' || isPhone() || on('am-pin') || on('am-peek')) return;
      e.preventDefault(); e.stopPropagation(); peek(true);
    }, true);
    document.addEventListener('pointerdown', e => { if (on('am-peek') && !inside(e.target)) peek(false); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && on('am-peek')) peek(false);
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b' && !isPhone() && !e.target.closest?.('input, textarea, select, [contenteditable]')) { e.preventDefault(); pin(!on('am-pin')); }
    });
    // Came here by pressing a menu link: the mouse is still on the menu, so it stays open.
    window.addEventListener('pagehide', () => { try { if (on('am-peek')) sessionStorage.setItem(OVER_KEY, Date.now()); } catch { /* starts shut */ } });
    window.addEventListener('pageshow', e => { if (e.persisted) peek(false); });
    let over = 0;
    try { over = Number(sessionStorage.getItem(OVER_KEY)); sessionStorage.removeItem(OVER_KEY); if (localStorage.getItem(PIN_KEY)) document.body.classList.add('am-pin'); } catch { /* starts shut */ }
    edgeLabel();
    document.body.classList.add('am-still');
    if (Date.now() - over < 8000) {
      peek(true);
      document.addEventListener('pointermove', e => { if (!inside(e.target)) peekSoon(false); }, { once: true });
    }
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('am-still')));
  }
  function closeSheets() { el?.querySelectorAll('.am-sub.sheet').forEach(s => s.classList.remove('sheet')); }

  function build() {
    el = document.createElement('nav');
    el.id = 'app-menu';
    el.setAttribute('aria-label', 'Main menu');
    const ff = document.createElement('button');
    ff.type = 'button'; ff.className = 'am-ff'; ff.dataset.amFind = '';
    ff.setAttribute('aria-label', 'Find a customer');
    ff.innerHTML = icon('find');
    const find = document.createElement('div');
    find.id = 'am-find'; find.hidden = true;
    find.innerHTML = `<div class="am-fb" role="dialog" aria-modal="true" aria-label="Find a customer">
      <input id="am-q" placeholder="Name, address, postcode, phone or quote" aria-label="Find a customer" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="am-res">
      <div id="am-res" role="listbox"></div></div>`;
    document.body.prepend(el);
    edge = document.createElement('button');
    edge.type = 'button'; edge.id = 'am-edge';
    edge.innerHTML = '<svg class="a" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/></svg><svg class="b" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
    const shade = document.createElement('div');
    shade.id = 'am-sh';
    el.after(edge, shade);
    document.body.append(ff, find);
    wire(find);
    wireOpening();
    // Fetch a page's file when the mouse rests on its link, so it opens sooner.
    if (HTMLScriptElement.supports?.('speculationrules')) {
      const s = document.createElement('script');
      s.type = 'speculationrules';
      s.textContent = JSON.stringify({ prefetch: [{ where: { selector_matches: '#app-menu a' }, eagerness: 'moderate' }] });
      document.head.append(s);
    }
  }

  function signOut() {
    clearSaved();
    document.getElementById('sign-out-btn')?.click();
  }
  // Customer details kept for this tab only (see crm.html's saved leads list).
  function clearSaved() {
    try { Object.keys(sessionStorage).filter(k => k.startsWith('crm-saved-')).forEach(k => sessionStorage.removeItem(k)); } catch { /* storage blocked */ }
  }

  /* ── Find a customer ── */
  let people = null, peopleAt = 0, loading = null, hits = [], at = 0, lastFocus = null;

  function needStages() {
    if (typeof CONTACT_OUTCOME !== "undefined") return Promise.resolve();
    return new Promise(done => { const s = document.createElement('script'); s.src = "shared/contact-outcome-config.js"; s.onload = s.onerror = done; document.head.append(s); });
  }
  function load() {
    if (loading) return loading;
    if (people && Date.now() - peopleAt < FIND_MAX_AGE) return Promise.resolve();
    loading = (async () => {
      const [{ data, error }] = await Promise.all([
        db.from('prospects')
          .select('id, customer_name, address, postcode, contact_phone, contact_email, quote_options(label, deleted_at), prospect_contacts(outcome, contacted_at, deleted_at)')
          .eq('source', 'manual').is('deleted_at', null).order('created_at', { ascending: false }),
        needStages(),
      ]);
      if (error) throw error;
      people = data.map(p => {
        const pc = (p.postcode || '').toLowerCase(), phone = (p.contact_phone || '').replace(/\D/g, '');
        const last = (p.prospect_contacts || []).filter(c => !c.deleted_at).sort((a, b) => a.contacted_at < b.contacted_at ? 1 : -1)[0];
        const st = last ? CONTACT_OUTCOME[last.outcome]?.stage : null;
        return {
          id: p.id, name: p.customer_name || 'Unnamed lead', where: [p.address, p.postcode].filter(Boolean).join(', '),
          closed: typeof st === 'string', stage: !last ? 'Not contacted' : typeof st === 'number' ? LEAD_STAGES[st] : st === 'later' ? 'Not now' : st === 'bad' ? 'Bad lead' : st ? 'Closed' : '',
          n: (p.customer_name || '').toLowerCase(),
          main: [p.customer_name, p.address, pc, pc.replace(/\s/g, ''), p.contact_phone, phone, phone.replace(/^44/, '0'), p.contact_email].filter(Boolean).join(' ').toLowerCase(),
          quotes: (p.quote_options || []).filter(q => !q.deleted_at).map(q => q.label || '').join(' ').toLowerCase(),
        };
      });
      peopleAt = Date.now();
    })().finally(() => { loading = null; });
    return loading;
  }
  function recentIds() { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } }
  function noteOpened(id) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentIds().filter(x => x !== id)].slice(0, 8))); } catch { /* not remembered */ }
  }

  function showResults() {
    const box = document.getElementById('am-res'), raw = document.getElementById('am-q').value.trim().toLowerCase();
    if (!people) { box.innerHTML = '<div class="none">Loading customers…</div>'; return; }
    const words = raw.split(/\s+/).filter(Boolean);
    const digits = raw.replace(/[\s()+-]/g, ''), isPhoneNo = /^\d{4,}$/.test(digits);
    const score = p => {
      if (isPhoneNo && p.main.includes(digits)) return 7;
      if (!words.every(w => p.main.includes(w) || p.quotes.includes(w))) return 0;
      return (p.n.startsWith(raw) ? 8 : p.n.includes(raw) ? 6 : words.every(w => p.main.includes(w)) ? 4 : 2) + (p.closed ? 0 : 1);
    };
    hits = words.length ? people.map(p => [score(p), p]).filter(x => x[0]).sort((a, b) => b[0] - a[0]).slice(0, 8).map(x => x[1])
      : recentIds().map(id => people.find(p => p.id === id)).filter(Boolean);
    at = Math.min(at, Math.max(0, hits.length - 1));
    const e = escapeText;
    box.innerHTML = (words.length ? '' : hits.length ? '<h3>Opened lately</h3>' : '<div class="none">Start typing. Works from every page.</div>') +
      hits.map((p, i) => `<div role="option" id="am-h${i}" aria-selected="${i === at}" class="hit${i === at ? ' on' : ''}" data-am-hit="${e(p.id)}"><span><b>${e(p.name)}</b><small>${e(p.where)}</small></span>${p.stage ? `<span class="st">${e(p.stage)}</span>` : ''}</div>`).join('') +
      (words.length && !hits.length ? '<div class="none">Nobody matches that. Try part of the name or postcode.</div>' : '');
    document.getElementById('am-q').setAttribute('aria-activedescendant', hits.length ? 'am-h' + at : '');
    box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  function refreshPeople() {
    load().then(showResults, err => {
      console.error('Find a customer:', err);
      if (!people) document.getElementById('am-res').innerHTML = '<div class="none">Couldn\'t load the customers. Close this and try again.</div>';
    });
  }
  // Not over an open form: jumping to another customer would lose what's typed.
  const formOpen = () => !!document.querySelector('[id$="modal-overlay"].open, .modal-backdrop.open, #panel.open');
  function openFind() {
    if (!isTurbine(user) || formOpen()) return;
    lastFocus = document.activeElement;
    closeSheets();
    document.getElementById('am-find').hidden = false;
    const q = document.getElementById('am-q');
    q.value = ''; at = 0;
    showResults();
    q.focus();
    refreshPeople();
  }
  function closeFind(refocus = true) {
    document.getElementById('am-find').hidden = true;
    if (refocus) lastFocus?.focus?.();
  }
  function openLead(id) {
    closeFind(false);
    if (window.menuOpenLead?.(id)) return;
    location.href = 'crm.html?lead=' + encodeURIComponent(id);
  }

  function wire(find) {
    document.addEventListener('click', e => {
      if (e.target.closest('[data-am-find]')) { openFind(); return; }
      if (e.target.closest('[data-am-out]')) { signOut(); return; }
      const hit = e.target.closest('[data-am-hit]');
      if (hit) { openLead(hit.dataset.amHit); return; }
      if (e.target === find) { closeFind(); return; }
      const g = e.target.closest('[data-am-group]');
      if (g) {
        const sub = document.getElementById('am-sub-' + g.dataset.amGroup);
        if (isPhone()) { const was = sub.classList.contains('sheet'); closeSheets(); sub.classList.toggle('sheet', !was); g.setAttribute('aria-expanded', String(!was)); }
        else g.setAttribute('aria-expanded', String(sub.classList.toggle('open')));
        return;
      }
      closeSheets();
      const a = e.target.closest('#app-menu a');
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button) return;
      const key = a.getAttribute('href');
      if (key.split('#')[0] === file() && window.menuGo?.(key)) e.preventDefault();
    });
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); if (find.hidden) openFind(); else closeFind(); return; }
      if (find.hidden) { if (e.key === 'Escape') closeSheets(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
      else if (e.key === 'Tab') { e.preventDefault(); document.getElementById('am-q').focus(); }
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length) { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; showResults(); }
      else if (e.key === 'Enter' && hits[at]) { e.preventDefault(); openLead(hits[at].id); }
    }, true);
    document.getElementById('am-q').addEventListener('input', () => { at = 0; showResults(); });
  }

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  render();

  document.addEventListener('DOMContentLoaded', () => {
    if (typeof db === 'undefined') return;
    db.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') clearSaved();
      if (!!session !== document.body.classList.contains('has-menu') || session?.user?.email !== user?.email) render();
    });
    // Have the names ready before anyone presses Ctrl K, once the page itself has loaded.
    window.addEventListener('load', () => setTimeout(() => { if (isTurbine(user)) load().catch(() => {}); }, 2500));
  });

  return { setActive, noteOpened, openFind };
})();
