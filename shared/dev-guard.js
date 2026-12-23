// Dev copy safety lock. Does nothing on the live site.
//
// On this computer (localhost / 127.0.0.1) the CRM pages still read the LIVE
// database, so anything that would change it is refused here: saves, deletes,
// uploads, emails, texts and paid lookups. Only the reads listed below pass.
// Must stay the first script on every page, before supabase-js, which picks
// up window.fetch when it makes its client.
//
// When Dev gets a database of its own, swap the project address on this host
// instead of loosening this list.
(function () {
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;

  const LIVE_HOST = 'gkvropheqktytghmiwgp.supabase.co';
  // Database functions the pages call that only read.
  const READ_RPC = ['is_manager', 'is_accounts', 'commission_my_jobs', 'commission_review', 'manager_system_stats'];

  function allowed(method, path) {
    if (path.startsWith('/functions/')) return false;          // emails, texts, paid lookups
    if (path.startsWith('/auth/v1/')) {                        // sign in, refresh, sign out
      return method === 'GET' || /^\/auth\/v1\/(token|logout)$/.test(path);
    }
    if (method === 'GET' || method === 'HEAD') return true;
    if (method !== 'POST') return false;
    const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(path);
    if (rpc) return READ_RPC.includes(rpc[1]);
    return /^\/storage\/v1\/object\/(sign|list)\//.test(path); // view links and file lists
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const isReq = input instanceof Request;
    const url = new URL(isReq ? input.url : String(input), location.href);
    const method = String(init?.method || (isReq ? input.method : 'GET')).toUpperCase();
    if (url.hostname !== LIVE_HOST || allowed(method, url.pathname)) return realFetch(input, init);
    console.warn('Dev copy: blocked', method, url.pathname);
    tell('Dev copy: not saved. Nothing was changed in the live CRM.');
    return Promise.resolve(new Response(
      JSON.stringify({ message: 'Dev copy: changes are switched off, so nothing was saved.', code: 'DEV_LOCKED' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }));
  };

  // The label also shows what happened, so a refused save is never mistaken for a real one.
  let label, timer;
  const REST = 'DEV COPY: real data, saving is off';
  function tell(text) {
    if (!label) return;
    label.textContent = text;
    label.style.background = '#a8402f';
    clearTimeout(timer);
    timer = setTimeout(() => { label.textContent = REST; label.style.background = '#5b3f8f'; }, 6000);
  }
  document.addEventListener('DOMContentLoaded', () => {
    document.title = 'DEV ' + document.title;
    label = document.createElement('div');
    label.id = 'dev-label';
    label.setAttribute('role', 'status');
    label.style.cssText = 'position:fixed;left:50%;bottom:calc(10px + var(--am-bar,0px));transform:translateX(-50%);z-index:99999;background:#5b3f8f;color:#fff;font:600 13px/1.3 Inter,system-ui,sans-serif;padding:7px 14px;border-radius:8px;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.25)';
    label.textContent = REST;
    document.body.appendChild(label);
  });
  window.TURBINE_DEV = true;
})();
