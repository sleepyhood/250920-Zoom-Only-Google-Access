const RULESET_ID = "block_gsuite";
const CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5분 주기 재확인

// ===== Storage helpers =====
function getPolicy() {
  return new Promise((resolve) => {
    chrome.storage.local.get({
      listEmails: [], // allowlist 또는 blocklist로 재사용
      policyMode: "emailAllowlist", // emailAllowlist | emailBlocklist | alwaysAllow | alwaysBlock
      manualEmail: "" // 감지 실패시 사용할 수 있는 수동 이메일
    }, (res) => resolve(res));
  });
}

function updateRulesetEnabled(shouldEnable) {
  return chrome.declarativeNetRequest.updateEnabledRulesets(
    shouldEnable
      ? { enableRulesetIds: [RULESET_ID], disableRulesetIds: [] }
      : { enableRulesetIds: [], disableRulesetIds: [RULESET_ID] }
  );
}

// ===== Google account detection =====
async function fetchDefaultGoogleEmail() {
  const urls = [
    "https://accounts.google.com/ListAccounts?gpsia=1&source=durationsignin",
    "https://accounts.google.com/ListAccounts?json=standard"
  ];
  for (const u of urls) {
    try {
      const resp = await fetch(u, { credentials: "include" });
      if (!resp.ok) continue;
      let text = await resp.text();
      if (text.startsWith(")]}'")) text = text.slice(5); // XSSI prefix 제거
      let data; try { data = JSON.parse(text); } catch (e) { continue; }
      if (data && Array.isArray(data.accounts)) {
        const idx = (typeof data.default_account_index === 'number') ? data.default_account_index : 0;
        return data.accounts[idx]?.email || null;
      }
      if (Array.isArray(data) && Array.isArray(data[1]) && Array.isArray(data[1][0])) {
        return data[1][0][0] || null; // 첫 계정의 이메일
      }
    } catch (e) { /* 계속 시도 */ }
  }
  try {
    const info = await new Promise((resolve) => chrome.identity.getProfileUserInfo(resolve));
    if (info && info.email) return info.email;
  } catch (e) {}
  return null;
}

async function resolveCurrentEmail(policy) {
  const detected = await fetchDefaultGoogleEmail();
  return detected || (policy.manualEmail?.trim() || null);
}

async function applyPolicy() {
  const policy = await getPolicy();
  const { policyMode, listEmails } = policy;

  if (policyMode === "alwaysAllow") { await updateRulesetEnabled(false); return; }
  if (policyMode === "alwaysBlock") { await updateRulesetEnabled(true); return; }

  const email = await resolveCurrentEmail(policy);
  const norm = (s) => (s||"").toLowerCase().trim();

  if (!email) {
    // 🔴 여기! 감지 실패 시 기본값
    const shouldBlockDefault = (policyMode === "emailAllowlist"); // allowlist는 실패=차단, blocklist는 실패=허용
    await updateRulesetEnabled(shouldBlockDefault);
    return;
  }

  const inList = policy.listEmails.map(norm).includes(norm(email));
  const shouldBlock = (policyMode === "emailAllowlist") ? !inList : inList;
  await updateRulesetEnabled(shouldBlock);
}

// ===== Event wiring =====
chrome.runtime.onInstalled.addListener(() => { applyPolicy(); });
chrome.runtime.onStartup.addListener(() => { applyPolicy(); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.listEmails || changes.policyMode || changes.manualEmail)) {
    applyPolicy();
  }
});

chrome.cookies.onChanged.addListener((changeInfo) => {
  const d = changeInfo.cookie?.domain || "";
  if (d.includes(".google.") || d.includes("accounts.google.com")) {
    setTimeout(applyPolicy, 1500);
  }
});

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  try {
    const url = new URL(details.url);
    if (["mail.google.com", "drive.google.com"].includes(url.hostname)) {
      applyPolicy();
    }
  } catch {}
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'applyPolicy') {
    applyPolicy().finally(() => { try { sendResponse(); } catch (e) {} });
    return true; // async response
  }
  try { sendResponse(); } catch (e) {}
  return false;
});


function norm(s){ return (s||"").toLowerCase().trim(); }
function getPolicy(){
  return new Promise(r => chrome.storage.local.get({
    listEmails: [],                   // 화이트/블랙 공용
    policyMode: "emailBlocklist",     // emailAllowlist | emailBlocklist | alwaysAllow | alwaysBlock
    manualEmail: ""
  }, r));
}
async function shouldBlockForEmail(email, policy){
  const { policyMode, listEmails } = policy;
  if (policyMode === "alwaysAllow") return false;
  if (policyMode === "alwaysBlock") return true;
  if (!email) return (policyMode === "emailAllowlist"); // 감지 실패: 화이트=차단 / 블랙=허용
  const inList = (listEmails||[]).map(norm).includes(norm(email));
  return (policyMode === "emailAllowlist") ? !inList : inList;
}
function norm(s){ return (s||"").toLowerCase().trim(); }
async function shouldBlockForEmail(email, policy){
  const { policyMode, listEmails } = policy;
  if (policyMode === "alwaysAllow") return false;
  if (policyMode === "alwaysBlock") return true;
  if (!email) return (policyMode === "emailAllowlist"); // 실패=allowlist는 차단, blocklist는 허용
  const inList = (listEmails||[]).map(norm).includes(norm(email));
  return (policyMode === "emailAllowlist") ? !inList : inList;
}

async function handleReportedEmail(tabId, email){
  const policy = await getPolicy();
  const block = await shouldBlockForEmail(email || policy.manualEmail, policy);
  if (block) {
    try { chrome.tabs.update(tabId, { url: chrome.runtime.getURL("blocked.html") }); } catch {}
  }
}

// 콘텐츠 스크립트가 이메일을 보고하면 즉시 판정
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "reportEmail" && sender.tab?.id) {
    (async () => {
      const policy = await getPolicy();
      const block = await shouldBlockForEmail(msg.email || policy.manualEmail, policy);
      if (block) {
        // 스텔스 차단 지시
        try { await chrome.tabs.sendMessage(sender.tab.id, { type: "stealthBlock" }); } catch(e) {
          try {
            await chrome.scripting.executeScript({ target: { tabId: sender.tab.id }, files: ["stealth.js"] });
            await chrome.tabs.sendMessage(sender.tab.id, { type: "stealthBlock" });
          } catch { /* 최후수단: 원래 로직 유지하려면 blocked.html로 보낼 수 있음 */ }
        }
      }
    })().finally(() => { try { sendResponse(); } catch{} });
    return true;
  }
  if (msg?.type === "applyPolicy") { try { sendResponse(); } catch{}; return false; }
  try { sendResponse(); } catch{}
  return false;
});

chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId !== 0) return;            // ① 메인 프레임만
  try {
    const h = new URL(d.url).hostname;
    const hit =
      h === "mail.google.com" ||
      h === "drive.google.com" ||
      h === "docs.google.com" ||
      h === "calendar.google.com" ||
      h === "contacts.google.com" ||
      h === "keep.google.com" ||
      h === "photos.google.com" ||
      h === "photos.app.goo.gl" ||
      h === "myaccount.google.com" ||
      h === "myactivity.google.com" ||
      h === "takeout.google.com" ||
      h === "youtube.com" || h.endsWith(".youtube.com");

    if (hit) {
      // ② Promise/콜백 양쪽 안전 처리
      try { chrome.tabs.sendMessage(d.tabId, { type: "stealthWarmup" }, () => void chrome.runtime.lastError); }
      catch (_) {}
    }
  } catch {}
});



