import { summarisePage, evaluateDomain, RANK, sectionName, toCsv } from './lib/evaluate.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
let tabId = Number(params.get('tab')) || null;
if (params.get('tab')) document.body.classList.add('full');

let rows = [], page = null, ref = null, filter = 'all';
const open = new Set();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pill = (r) => `<span class="pill ${r.code}" title="${esc(r.detail)}">${esc(r.label)}</span>`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const yn = (v) => (v === true ? 'yes' : v === false ? 'no' : 'unknown');
const list = (set, max = 40) => { const a = [...set].sort((x, y) => x - y); return a.length ? a.slice(0, max).join(', ') + (a.length > max ? ` … (+${a.length - max})` : '') : 'none'; };

function showMsg(text) {
  const m = $('#msg');
  m.hidden = !text;
  m.textContent = text || '';
}

async function getTab() {
  if (tabId) return chrome.tabs.get(tabId);
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = t?.id ?? null;
  return t;
}

async function loadRef() {
  const o = await chrome.storage.local.get(['gvl', 'cmpList', 'domainIndex', 'indexStatus', 'overrides', 'exempt']);
  return {
    gvl: o.gvl, cmpList: o.cmpList, index: o.domainIndex, indexStatus: o.indexStatus || {},
    overrides: o.overrides || {}, exempt: new Set(o.exempt || [])
  };
}

async function load() {
  const notes = [];
  const tab = await getTab();
  if (!tab || !/^https?:/i.test(tab.url || '')) {
    $('#page').textContent = '';
    $('#rows').innerHTML = '<tr><td colspan="5" class="empty">Open a normal web page (http/https) to inspect it.</td></tr>';
    return;
  }
  $('#page').textContent = tab.url;
  showMsg('Collecting signals…');

  try {
    await chrome.tabs.sendMessage(tabId, { type: 'refreshCmp' });
    const r = await chrome.tabs.sendMessage(tabId, { type: 'scanDom' });
    if (r?.urls?.length) await chrome.runtime.sendMessage({ type: 'mergeDom', tabId, urls: r.urls });
  } catch {
    notes.push('The page was open before the extension loaded: reload it to capture CMP signals and every request.');
  }

  const first = !(await chrome.storage.local.get('gvl')).gvl;
  if (first) showMsg('Downloading the IAB Global Vendor List (first run)…');
  const res = await chrome.runtime.sendMessage({ type: 'ensureRefData' });
  if (res?.errors?.length) notes.push(...res.errors);
  await sleep(350); // let refreshed CMP answers land

  const state = await chrome.runtime.sendMessage({ type: 'getState', tabId });
  ref = await loadRef();
  if (!ref.gvl) notes.push('IAB vendor list unavailable: vendors cannot be identified.');
  if (ref.indexStatus.state === 'building') notes.push(`Building the domain-to-vendor index (${ref.indexStatus.done}/${ref.indexStatus.total}). Press Refresh shortly for better vendor matching.`);

  page = summarisePage(state, ref);
  rows = Object.values(state.domains || {})
    .map((d) => evaluateDomain(d, page, ref))
    .sort((a, b) => RANK[b.worst] - RANK[a.worst] || (b.d.count - a.d.count) || a.d.domain.localeCompare(b.d.domain));

  showMsg(notes.join(' '));
  renderCards();
  renderRows();
  renderFoot();
}

function renderCards() {
  const t = page.tcf, g = page.gpp, dec = t.decoded;
  const rel = (ts) => (ts ? `${((ts - page.startedAt) / 1000).toFixed(1)}s after load` : '');
  let tcf;
  if (!t.present) {
    tcf = '<p class="muted">No <code>__tcfapi</code> found on this page.</p>';
  } else {
    const status = t.gdprApplies === false ? { code: 'na', label: 'GDPR n/a' }
      : dec ? { code: 'ok', label: 'TC string present' } : { code: 'warn', label: 'No TC string yet' };
    tcf = `<h2>IAB TCF ${pill({ ...status, detail: '' })}</h2><dl class="kv">
      <dt>CMP</dt><dd>${esc(t.cmpName || 'unknown')}</dd>
      <dt>gdprApplies</dt><dd>${yn(t.gdprApplies)}</dd>
      <dt>Event / status</dt><dd>${esc(t.eventStatus || '–')} / ${esc(t.cmpStatus || '–')}</dd>
      <dt>Consent decision</dt><dd>${t.decisionType ? `${esc(t.decisionType)}, ${rel(t.decisionTs)}` : 'none yet'}</dd>
      ${dec ? `<dt>Policy / GVL version</dt><dd>v${dec.policyVersion} / ${dec.vendorListVersion}</dd>
      <dt>Purposes: consent</dt><dd>${list(dec.purposeConsents)}</dd>
      <dt>Purposes: LI</dt><dd>${list(dec.purposeLI)}</dd>
      <dt>Vendors</dt><dd>${dec.vendorConsents.ids.size} consent, ${dec.vendorLI.ids.size} LI</dd>
      <dt>TC string</dt><dd class="mono" title="${esc(t.tcString)}">${esc(t.tcString.slice(0, 48))}…</dd>` : ''}
      ${t.decodeError ? `<dt>Decode error</dt><dd>${esc(t.decodeError)}</dd>` : ''}
    </dl>`;
  }
  let gpp;
  if (!g.present) {
    gpp = `<p class="muted">No <code>__gpp</code> found on this page.</p>
      <dl class="kv"><dt>us_privacy</dt><dd>${esc(page.usp || '–')}</dd><dt>GPC</dt><dd>${yn(page.gpc)}</dd></dl>`;
  } else {
    const status = !g.applies ? { code: 'na', label: 'No applicable section' } : g.optOuts.any ? { code: 'warn', label: 'User opted out' } : { code: 'ok', label: 'Applies' };
    gpp = `<h2>IAB GPP ${pill({ ...status, detail: '' })}</h2><dl class="kv">
      <dt>CMP</dt><dd>${esc(g.cmpName || 'unknown')}</dd>
      <dt>Version / signal</dt><dd>${esc(g.version || '–')} / ${esc(g.signalStatus || '–')}</dd>
      <dt>Applicable sections</dt><dd>${g.applicableSections.length ? g.applicableSections.map((s) => `${sectionName(s)} (${s})`).join(', ') : 'none'}</dd>
      <dt>Sections in string</dt><dd>${g.sectionList.map(sectionName).join(', ') || '–'}</dd>
      <dt>Opt-outs</dt><dd>sale ${g.optOuts.sale ? 'Y' : 'N'}, sharing ${g.optOuts.sharing ? 'Y' : 'N'}, targeted ads ${g.optOuts.targeted ? 'Y' : 'N'}</dd>
      <dt>us_privacy / GPC</dt><dd>${esc(page.usp || '–')} / ${yn(page.gpc)}</dd>
      <dt>GPP string</dt><dd class="mono" title="${esc(g.gppString)}">${esc(g.gppString.slice(0, 48) || '–')}${g.gppString.length > 48 ? '…' : ''}</dd>
    </dl>`;
  }
  $('#cards').innerHTML = `<div class="card">${tcf.startsWith('<p') ? '<h2>IAB TCF</h2>' + tcf : tcf}</div>
    <div class="card">${gpp.startsWith('<p') ? '<h2>IAB GPP</h2>' + gpp : gpp}</div>`;
}

function visible() {
  const q = $('#q').value.trim().toLowerCase();
  return rows.filter((r) => {
    if (filter === 'issues' && !['bad', 'warn'].includes(r.worst)) return false;
    if (filter === 'vendor' && r.cat !== 'vendor') return false;
    if (filter === 'unmapped' && r.cat !== 'unmapped') return false;
    if (!q) return true;
    return r.d.domain.includes(q) || r.d.hosts.some((h) => h.includes(q)) || r.match.candidates.some((v) => v.name.toLowerCase().includes(q) || String(v.id) === q);
  });
}

function detailHtml(r) {
  const d = r.d;
  const gvl = ref.gvl;
  const purposeNames = (ids) => ids.map((p) => `${p} ${gvl?.purposes?.[p] ? '(' + esc(gvl.purposes[p]) + ')' : ''}`).join('; ') || 'none';
  const vendors = r.match.candidates.map((v) => `<p><b>${esc(v.name)}</b> (GVL #${v.id}), matched via ${esc(r.match.via)}.<br>
      Consent purposes: ${purposeNames(v.purposes || [])}<br>LI purposes: ${purposeNames(v.legIntPurposes || [])}</p>`).join('');
  const notes = [...r.tcf.notes, ...r.gpp.notes];
  const first = d.firstTs ? `${((d.firstTs - page.startedAt) / 1000).toFixed(1)}s after navigation` : 'only seen in page code';
  const types = Object.entries(d.types || {}).map(([k, v]) => `${k} ${v}`).join(', ');
  return `<td colspan="5" class="detail">
    <h3>TCF</h3><p>${pill(r.tcf)} ${esc(r.tcf.detail)}</p>
    <h3>GPP</h3><p>${pill(r.gpp)} ${esc(r.gpp.detail)}</p>
    ${notes.length ? `<h3>Notes</h3><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    ${vendors ? `<h3>Vendor</h3>${vendors}` : ''}
    <h3>Traffic</h3><p>${d.count} network request(s)${types ? ` (${esc(types)})` : ''}, ${d.domRefs} page-code reference(s). First request: ${first}.</p>
    <p>Hosts: ${d.hosts.map(esc).join(', ')}</p>
    <h3>Signals sent</h3>
    <p>gdpr: ${esc(d.sig.gdpr.join(', ') || '–')} · TC string: ${d.sig.tc.length ? d.sig.tc.map((s) => `<span class="mono">${esc(s.slice(0, 40))}${s.length > 40 ? '…' : ''}</span>`).join(', ') : '–'}</p>
    <p>gpp: ${d.sig.gpp.length ? d.sig.gpp.map((s) => `<span class="mono">${esc(s.slice(0, 40))}${s.length > 40 ? '…' : ''}</span>`).join(', ') : '–'} · gpp_sid: ${esc(d.sig.gppSid.join(' | ') || '–')} · us_privacy: ${esc(d.sig.usp.join(', ') || '–')}</p>
    <h3>Sample URLs</h3>${d.samples.map((u) => `<div class="url">${esc(u)}</div>`).join('')}
  </td>`;
}

function renderRows() {
  const vis = visible();
  const count = (c) => rows.filter((r) => r.worst === c).length;
  $('#counts').textContent = `${rows.length} domains · ${count('bad')} fail · ${count('warn')} review · ${count('ok')} pass`;
  if (!vis.length) {
    $('#rows').innerHTML = `<tr><td colspan="5" class="empty">${rows.length ? 'No domains match this filter.' : 'No third-party requests captured yet. Reload the page with the extension enabled.'}</td></tr>`;
    return;
  }
  const catTag = { cmp: 'CMP', infra: 'infra', exempt: 'exempt', unmapped: 'unmapped' };
  $('#rows').innerHTML = vis.map((r) => {
    const d = r.d;
    const vendor = r.match.candidates.length
      ? r.match.candidates.map((v) => `${esc(v.name)} <span class="muted">#${v.id}</span>`).join('<br>')
      : '<span class="muted">–</span>';
    const main = `<tr class="row" data-d="${esc(d.domain)}">
      <td><span class="dom">${esc(d.domain)}</span>${catTag[r.cat] ? `<span class="tag">${catTag[r.cat]}</span>` : ''}
        ${d.hosts.length > 1 ? `<div class="muted">${d.hosts.length} hosts</div>` : ''}</td>
      <td>${vendor}</td>
      <td class="num">${d.count}${d.domRefs && !d.count ? '<div class="muted">code</div>' : ''}</td>
      <td>${pill(r.tcf)}</td>
      <td>${pill(r.gpp)}</td></tr>`;
    return open.has(d.domain) ? main + `<tr class="detail">${detailHtml(r)}</tr>` : main;
  }).join('');
}

function renderFoot() {
  const g = ref.gvl;
  const idx = ref.index;
  const st = ref.indexStatus;
  $('#foot').textContent = [
    g ? `GVL v${g.vendorListVersion} (${Object.keys(g.vendors).length} vendors)` : 'GVL not loaded',
    idx ? `domain index: ${idx.domains} domains` : 'domain index: not built',
    st.state === 'building' ? `building ${st.done}/${st.total}` : st.state === 'error' ? `index error: ${st.error}` : '',
    'Statuses are indicative checks from client-side signals, not legal advice.'
  ].filter(Boolean).join(' · ');
}

$('#rows').addEventListener('click', (e) => {
  const tr = e.target.closest('tr.row');
  if (!tr) return;
  const d = tr.dataset.d;
  open.has(d) ? open.delete(d) : open.add(d);
  renderRows();
});
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  filter = b.dataset.f;
  document.querySelectorAll('#filters button').forEach((x) => x.classList.toggle('on', x === b));
  renderRows();
});
$('#q').addEventListener('input', renderRows);
$('#refresh').addEventListener('click', load);
$('#reset').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'resetTab', tabId });
  open.clear();
  await load();
  showMsg('Cleared. Reload the page to capture a fresh run (including pre-consent requests).');
});
$('#options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('#expand').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?tab=${tabId}`) }));
$('#export').addEventListener('click', () => {
  if (!rows.length) return;
  const blob = new Blob([toCsv(rows, page)], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tcf-gpp-${(page.host || 'page').replace(/[^a-z0-9.-]/gi, '_')}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

load().catch((e) => showMsg(`Error: ${e.message}`));
