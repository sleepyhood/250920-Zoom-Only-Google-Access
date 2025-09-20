// probe.js — Gmail/Drive/Accounts 탭에서 이메일을 DOM에서 찾아 백그라운드로 보고
(function(){
  const MAX_WAIT_MS = 15000;
  const started = Date.now();

  function extractEmail(){
    const bag = [];
    document.querySelectorAll('[aria-label*="@"]').forEach(el => bag.push(el.getAttribute('aria-label')));
    document.querySelectorAll('[title*="@"]').forEach(el => bag.push(el.getAttribute('title')));
    document.querySelectorAll('a,button,div,span').forEach(el => {
      const t = (el.textContent||'').trim();
      if (t.includes('@')) bag.push(t);
    });
    const m = bag.join(' ').match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/);
    return m ? m[0] : null;
  }

  function report(email){ try { chrome.runtime.sendMessage({ type:'reportEmail', email }); } catch(e) {} }

  const now = extractEmail();
  if (now) { report(now); return; }

  const mo = new MutationObserver(() => {
    const e = extractEmail();
    if (e) { report(e); mo.disconnect(); }
    else if (Date.now() - started > MAX_WAIT_MS) { report(null); mo.disconnect(); }
  });
  mo.observe(document.documentElement, { subtree:true, childList:true, attributes:true, characterData:true });

  setTimeout(() => { try { mo.disconnect(); } catch {} }, MAX_WAIT_MS + 1000);
})();
