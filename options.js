const $ = (s) => document.querySelector(s);

async function showStatus() {
  const o = await chrome.storage.local.get(['gvl', 'cmpList', 'domainIndex', 'indexStatus']);
  const st = o.indexStatus || {};
  const when = (ts) => (ts ? new Date(ts).toLocaleString() : 'never');
  $('#status').textContent = [
    o.gvl ? `Global Vendor List v${o.gvl.vendorListVersion}: ${Object.keys(o.gvl.vendors).length} vendors, fetched ${when(o.gvl.fetchedAt)}` : 'Global Vendor List: not loaded',
    o.cmpList ? `CMP list: ${Object.keys(o.cmpList.names).length} CMPs, fetched ${when(o.cmpList.fetchedAt)}` : 'CMP list: not loaded',
    o.domainIndex ? `Domain index: ${o.domainIndex.domains} domains, built ${when(o.domainIndex.builtAt)}` : 'Domain index: not built',
    st.state === 'building' ? `Building index: ${st.done}/${st.total} vendor disclosures fetched` : '',
    st.state === 'error' ? `Index error: ${st.error}` : ''
  ].filter(Boolean).join('\n');
  return st.state === 'building';
}

async function load() {
  const o = await chrome.storage.local.get(['overrides', 'exempt']);
  $('#overrides').value = JSON.stringify(o.overrides || {}, null, 2);
  $('#exempt').value = (o.exempt || []).join('\n');
  showStatus();
  setInterval(showStatus, 1500);
}

$('#save').addEventListener('click', async () => {
  const overrides = {};
  try {
    const raw = JSON.parse($('#overrides').value || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('must be a JSON object');
    for (const [k, v] of Object.entries(raw)) {
      if (!Number.isInteger(Number(v)) || Number(v) <= 0) throw new Error(`"${k}" must map to a numeric vendor ID`);
      overrides[k.trim().toLowerCase()] = Number(v);
    }
  } catch (e) {
    $('#saveMsg').textContent = `Mappings not saved: ${e.message}`;
    return;
  }
  const exempt = $('#exempt').value.split(/\s+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  await chrome.storage.local.set({ overrides, exempt });
  $('#saveMsg').textContent = 'Saved.';
});

$('#rebuild').addEventListener('click', async () => {
  $('#rebuildMsg').textContent = 'Refreshing…';
  const r = await chrome.runtime.sendMessage({ type: 'ensureRefData', force: true });
  $('#rebuildMsg').textContent = r?.errors?.length ? r.errors.join('; ') : 'Vendor list refreshed; index is rebuilding in the background.';
  showStatus();
});

load();
