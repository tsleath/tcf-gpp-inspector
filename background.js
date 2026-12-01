// Service worker: records every third-party request per tab, stores CMP
// signals from the content scripts, and maintains IAB reference data.
import { registrableDomain } from './lib/psl.js';
import { extractSignals, bodyText, emptySignals } from './lib/signals.js';
import { GVL_URL, CMP_LIST_URL, slimGvl, slimCmpList, disclosureDomains, weakDomains, finaliseIndex } from './lib/gvl.js';

const DAY = 86400000;
const MAX_VALUES = 5;

// ---------------------------------------------------------------- tab state
const mem = new Map();
const loading = new Map();
const domSeen = new Map();
const dirty = new Set();
let flushTimer = null;
const skey = (id) => `tab:${id}`;

function newState(tabId, url) {
  let host = '';
  try { host = new URL(url).hostname; } catch { /* ignore */ }
  return {
    tabId, pageUrl: url || '', pageHost: host, pageDomain: registrableDomain(host), startedAt: Date.now(),
    domains: {},
    cmp: { tcfPing: null, tcfEvents: [], decisionTs: null, decisionType: null, gppPing: null, gppEvents: [], usp: null, gpc: null, errors: [] }
  };
}

async function loadState(tabId) {
  const o = await chrome.storage.session.get(skey(tabId));
  let s = o[skey(tabId)];
  if (!s) {
    let url = '';
    try { url = (await chrome.tabs.get(tabId)).url || ''; } catch { /* tab gone */ }
    s = newState(tabId, url);
  }
  if (!mem.has(tabId)) mem.set(tabId, s);
  return mem.get(tabId);
}

function getState(tabId) {
  if (mem.has(tabId)) return Promise.resolve(mem.get(tabId));
  if (!loading.has(tabId)) loading.set(tabId, loadState(tabId).finally(() => loading.delete(tabId)));
  return loading.get(tabId);
}

function markDirty(tabId) {
  dirty.add(tabId);
  if (!flushTimer) flushTimer = setTimeout(flush, 400);
}

async function flush() {
  flushTimer = null;
  const out = {};
  for (const id of dirty) if (mem.has(id)) out[skey(id)] = mem.get(id);
  dirty.clear();
  try { await chrome.storage.session.set(out); } catch (e) { console.warn('[TCF/GPP] state save failed', e); }
}

function setBadge(tabId, n) {
  chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#3b3f5c' }).catch(() => {});
}

const pushUnique = (arr, v, max) => { if (!arr.includes(v) && arr.length < max) arr.push(v); };

function recordRequest(s, url, type, ts, body, source) {
  let u;
  try { u = new URL(url); } catch { return; }
  if (!/^(https?|wss?):$/.test(u.protocol)) return;
  const host = u.hostname;
  const dom = registrableDomain(host);
  if (!dom || !s.pageDomain || dom === s.pageDomain) return;

  let d = s.domains[dom];
  if (!d) {
    d = s.domains[dom] = {
      domain: dom, hosts: [], count: 0, domRefs: 0, firstTs: null, lastTs: null, types: {}, samples: [],
      sig: emptySignals(), reqWithTc: 0, reqWithGpp: 0, reqWithUsp: 0
    };
    setBadge(s.tabId, Object.keys(s.domains).length);
  }
  pushUnique(d.hosts, host, 20);
  if (source === 'net') {
    d.count++;
    d.firstTs = d.firstTs == null ? ts : Math.min(d.firstTs, ts);
    d.lastTs = Math.max(d.lastTs || 0, ts);
    d.types[type] = (d.types[type] || 0) + 1;
  } else {
    d.domRefs++;
  }
  pushUnique(d.samples, url.slice(0, 600), 6);

  const sig = extractSignals(url, body);
  for (const k of Object.keys(sig)) for (const v of sig[k]) pushUnique(d.sig[k], v, MAX_VALUES);
  if (sig.tc.length) d.reqWithTc++;
  if (sig.gpp.length) d.reqWithGpp++;
  if (sig.usp.length) d.reqWithUsp++;
  markDirty(s.tabId);
}

function recordCmp(s, kind, data, ts) {
  const c = s.cmp;
  const trim = (arr, n) => { if (arr.length > n) arr.splice(0, arr.length - n); };
  switch (kind) {
    case 'tcfPing': c.tcfPing = { ...data, ts }; break;
    case 'tcfEvent': {
      if (!c.decisionTs && ['tcloaded', 'useractioncomplete'].includes(data?.eventStatus)) {
        c.decisionTs = ts;
        c.decisionType = data.eventStatus;
      }
      const last = c.tcfEvents[c.tcfEvents.length - 1];
      if (last && last.eventStatus === data?.eventStatus && last.tcString === data?.tcString && last.gdprApplies === data?.gdprApplies) break;
      c.tcfEvents.push({ ...data, ts });
      trim(c.tcfEvents, 10);
      break;
    }
    case 'gppPing': c.gppPing = { ...data, ts }; break;
    case 'gppEvent':
      c.gppEvents.push({ eventName: data?.eventName, ts });
      trim(c.gppEvents, 10);
      if (data?.pingData) c.gppPing = { ...data.pingData, ts };
      break;
    case 'usp': c.usp = data; break;
    case 'gpc': c.gpc = data; break;
    case 'error': c.errors.push({ ...data, ts }); trim(c.errors, 5); break;
    default: return;
  }
  markDirty(s.tabId);
}

chrome.webRequest.onBeforeRequest.addListener((details) => {
  const { tabId } = details;
  if (tabId < 0) return;
  if (details.type === 'main_frame') {
    mem.set(tabId, newState(tabId, details.url));
    domSeen.delete(tabId);
    markDirty(tabId);
    setBadge(tabId, 0);
    return;
  }
  const body = details.method === 'GET' ? '' : bodyText(details.requestBody);
  getState(tabId).then((s) => recordRequest(s, details.url, details.type, details.timeStamp, body, 'net'));
}, { urls: ['<all_urls>'] }, ['requestBody']);

chrome.tabs.onRemoved.addListener((tabId) => {
  mem.delete(tabId);
  domSeen.delete(tabId);
  chrome.storage.session.remove(skey(tabId)).catch(() => {});
});

// ------------------------------------------------------------ reference data
async function fetchJson(url, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-cache', credentials: 'omit' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

let building = false;

async function buildIndex() {
  if (building) return;
  building = true;
  try {
    const { gvl } = await chrome.storage.local.get('gvl');
    if (!gvl) throw new Error('vendor list not loaded');
    const vendors = Object.values(gvl.vendors).filter((v) => !v.deletedDate);
    const strong = new Map();
    const weak = new Map();
    const add = (map, d, id) => { if (d) (map.get(d) || map.set(d, new Set()).get(d)).add(id); };
    for (const v of vendors) for (const d of weakDomains(v)) add(weak, d, v.id);

    const queue = vendors.filter((v) => v.deviceStorageDisclosureUrl);
    const total = queue.length;
    let done = 0;
    const status = (state) => chrome.storage.local.set({ indexStatus: { state, done, total, updatedAt: Date.now() } });
    await status('building');
    const worker = async () => {
      while (queue.length) {
        const v = queue.shift();
        try {
          for (const d of disclosureDomains(await fetchJson(v.deviceStorageDisclosureUrl, 8000))) add(strong, d, v.id);
        } catch { /* unreachable disclosure: skip */ }
        done++;
        if (done % 20 === 0) await status('building'); // also keeps the worker alive
      }
    };
    await Promise.all(Array.from({ length: 12 }, worker));
    await chrome.storage.local.set({ domainIndex: finaliseIndex(strong, weak, gvl.vendorListVersion) });
    await status('ready');
  } catch (e) {
    await chrome.storage.local.set({ indexStatus: { state: 'error', error: String(e.message || e), updatedAt: Date.now() } });
  } finally {
    building = false;
  }
}

async function ensureRefData(force = false) {
  const errors = [];
  const o = await chrome.storage.local.get(['gvl', 'cmpList', 'domainIndex', 'indexStatus']);
  if (force || !o.gvl || Date.now() - o.gvl.fetchedAt > 7 * DAY) {
    try { await chrome.storage.local.set({ gvl: slimGvl(await fetchJson(GVL_URL, 30000)) }); } catch (e) { errors.push(`Vendor list: ${e.message}`); }
  }
  if (force || !o.cmpList || Date.now() - o.cmpList.fetchedAt > 7 * DAY) {
    try { await chrome.storage.local.set({ cmpList: slimCmpList(await fetchJson(CMP_LIST_URL, 20000)) }); } catch (e) { errors.push(`CMP list: ${e.message}`); }
  }
  const st = o.indexStatus || {};
  const stale = force || !o.domainIndex || Date.now() - (o.domainIndex.builtAt || 0) > 14 * DAY;
  const stuck = st.state === 'building' && Date.now() - (st.updatedAt || 0) > 120000;
  if (!building && (stale || stuck)) buildIndex(); // runs in the background
  return { errors };
}

chrome.runtime.onInstalled.addListener(() => {
  ensureRefData();
  chrome.alarms.create('refresh-ref-data', { periodInMinutes: 24 * 60 });
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'refresh-ref-data') ensureRefData(); });

// ------------------------------------------------------------------ messages
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg?.type) {
    case 'cmpSignal':
      if (sender.tab?.id != null && sender.frameId === 0) {
        getState(sender.tab.id).then((s) => recordCmp(s, msg.kind, msg.data, msg.ts));
      }
      return false;
    case 'mergeDom':
      getState(msg.tabId).then((s) => {
        const seen = domSeen.get(msg.tabId) || domSeen.set(msg.tabId, new Set()).get(msg.tabId);
        for (const u of msg.urls || []) {
          if (seen.has(u)) continue;
          seen.add(u);
          recordRequest(s, u, 'dom', null, '', 'dom');
        }
        sendResponse({ ok: true });
      });
      return true;
    case 'getState':
      getState(msg.tabId).then(sendResponse);
      return true;
    case 'ensureRefData':
      ensureRefData(!!msg.force).then(sendResponse, (e) => sendResponse({ errors: [String(e)] }));
      return true;
    case 'resetTab':
      chrome.tabs.get(msg.tabId).then((t) => {
        mem.set(msg.tabId, newState(msg.tabId, t.url));
        domSeen.delete(msg.tabId);
        markDirty(msg.tabId);
        setBadge(msg.tabId, 0);
        sendResponse({ ok: true });
      }, () => sendResponse({ ok: false }));
      return true;
    default:
      return false;
  }
});
