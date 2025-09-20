const radios = document.querySelectorAll('input[name="policy"]');
const statusEl = document.getElementById('status');
const listEl = document.getElementById('list');
const emailInput = document.getElementById('email');
const addBtn = document.getElementById('add');
const detectedEl = document.getElementById('detected');
const rerunBtn = document.getElementById('rerun');
const manualInput = document.getElementById('manual');
const saveManualBtn = document.getElementById('saveManual');
const listTitle = document.getElementById('listTitle');

function safeApplyPolicyPing() {
  try {
    chrome.runtime.sendMessage({ type: 'applyPolicy' }, () => { void chrome.runtime.lastError; });
  } catch (e) { /* ignore */ }
}

function setStatus(msg) { statusEl.textContent = msg; }

function renderList(emails) {
  listEl.innerHTML = '';
  const frag = document.createDocumentFragment();
  emails.forEach((em, idx) => {
    const div = document.createElement('span');
    div.className = 'pill';
    div.textContent = em + ' ';
    const btn = document.createElement('button');
    btn.textContent = '삭제';
    btn.onclick = () => {
      const next = emails.filter((_, i) => i !== idx);
      chrome.storage.local.set({ listEmails: next }, () => {
        setStatus('삭제됨');
        renderList(next);
        safeApplyPolicyPing();
      });
    };
    div.appendChild(btn);
    frag.appendChild(div);
  });
  listEl.appendChild(frag);
}

async function detectAccount() {
  detectedEl.textContent = '감지 중…';
  try {
    const urls = [
      'https://accounts.google.com/ListAccounts?gpsia=1&source=durationsignin',
      'https://accounts.google.com/ListAccounts?json=standard'
    ];
    for (const u of urls) {
      const resp = await fetch(u, { credentials: 'include' });
      if (!resp.ok) continue;
      let text = await resp.text();
      if (text.startsWith(")]}'")) text = text.slice(5);
      let data; try { data = JSON.parse(text); } catch (e) { continue; }
      if (data && Array.isArray(data.accounts)) {
        const idx = (typeof data.default_account_index === 'number') ? data.default_account_index : 0;
        detectedEl.textContent = data.accounts[idx]?.email || '감지 실패';
        return;
      }
      if (Array.isArray(data) && Array.isArray(data[1]) && Array.isArray(data[1][0])) {
        detectedEl.textContent = data[1][0][0] || '감지 실패';
        return;
      }
    }
    chrome.identity.getProfileUserInfo((info) => {
      detectedEl.textContent = (info && info.email) ? `${info.email} (프로필 기반 추정)` : '감지 실패';
    });
  } catch (e) {
    detectedEl.textContent = '감지 실패';
  }
}

function syncUIByMode(mode) {
  listTitle.textContent = (mode === 'emailBlocklist') ? '차단 이메일 목록(블랙리스트)' : '허용 이메일 목록(화이트리스트)';
}

function load() {
  chrome.storage.local.get({ listEmails: [], policyMode: 'emailAllowlist', manualEmail: '' }, (res) => {
    renderList(res.listEmails);
    Array.from(radios).forEach(r => { r.checked = (r.value === res.policyMode); });
    manualInput.value = res.manualEmail || '';
    syncUIByMode(res.policyMode);
  });
  detectAccount();
}

addBtn.addEventListener('click', () => {
  const em = (emailInput.value || '').trim();
  if (!em) return;
  chrome.storage.local.get({ listEmails: [] }, (res) => {
    const next = Array.from(new Set([...res.listEmails, em]));
    chrome.storage.local.set({ listEmails: next }, () => {
      setStatus('추가됨');
      renderList(next);
      emailInput.value = '';
      safeApplyPolicyPing();
    });
  });
});

Array.from(radios).forEach(r => r.addEventListener('change', () => {
  chrome.storage.local.set({ policyMode: r.value }, () => {
    setStatus('정책 저장됨');
    syncUIByMode(r.value);
    safeApplyPolicyPing();
  });
}));

rerunBtn.addEventListener('click', detectAccount);

saveManualBtn.addEventListener('click', () => {
  const em = (manualInput.value || '').trim();
  chrome.storage.local.set({ manualEmail: em }, () => {
    setStatus('수동 이메일 저장됨');
    safeApplyPolicyPing();
  });
});

document.addEventListener('DOMContentLoaded', load);