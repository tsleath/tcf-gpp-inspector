// Runs in the page's own JavaScript world so it can call the CMP APIs
// (__tcfapi, __gpp, __uspapi). Results are posted to content-relay.js.
(() => {
  const send = (kind, data) => {
    try {
      window.postMessage({ __tcfGppInspector: true, kind, data: JSON.parse(JSON.stringify(data ?? null)) }, '*');
    } catch (e) { /* non-serialisable data: ignore */ }
  };
  const err = (api, e) => send('error', { api, message: String((e && e.message) || e) });

  let tcfFound = false, gppFound = false, uspFound = false;

  function tcfPing() {
    try {
      window.__tcfapi('ping', 2, (p) => {
        if (!p) return;
        send('tcfPing', {
          cmpLoaded: p.cmpLoaded, cmpStatus: p.cmpStatus, displayStatus: p.displayStatus,
          gdprApplies: p.gdprApplies, cmpId: p.cmpId, cmpVersion: p.cmpVersion,
          tcfPolicyVersion: p.tcfPolicyVersion, gvlVersion: p.gvlVersion, apiVersion: p.apiVersion
        });
      });
    } catch (e) { err('__tcfapi ping', e); }
  }

  // TCF 2.2 removed getTCData, so snapshots use addEventListener (+ remove when one-off).
  function tcfListen(oneOff) {
    try {
      window.__tcfapi('addEventListener', 2, (tc, ok) => {
        if (!ok || !tc) return;
        send('tcfEvent', {
          eventStatus: tc.eventStatus, cmpStatus: tc.cmpStatus, gdprApplies: tc.gdprApplies,
          tcString: tc.tcString || '', cmpId: tc.cmpId, cmpVersion: tc.cmpVersion,
          tcfPolicyVersion: tc.tcfPolicyVersion, addtlConsent: tc.addtlConsent || '',
          isServiceSpecific: tc.isServiceSpecific, publisherCC: tc.publisherCC
        });
        if (oneOff && tc.listenerId != null) {
          try { window.__tcfapi('removeEventListener', 2, () => {}, tc.listenerId); } catch (e) { /* ignore */ }
        }
      });
    } catch (e) { err('__tcfapi addEventListener', e); }
  }

  function gppPing() {
    try {
      // GPP 1.1 answers via callback; GPP 1.0 returned the ping object directly.
      const r = window.__gpp('ping', (d) => { if (d && typeof d === 'object') send('gppPing', d); });
      if (r && typeof r === 'object' && 'gppVersion' in r) send('gppPing', r);
    } catch (e) { err('__gpp ping', e); }
  }

  function gppListen() {
    try {
      window.__gpp('addEventListener', (evt) => {
        if (evt && typeof evt === 'object') send('gppEvent', { eventName: evt.eventName, pingData: evt.pingData || null });
      });
    } catch (e) { err('__gpp addEventListener', e); }
  }

  function uspData() {
    try {
      window.__uspapi('getUSPData', 1, (d, ok) => { if (ok && d) send('usp', { uspString: d.uspString, version: d.version }); });
    } catch (e) { err('__uspapi', e); }
  }

  function check() {
    if (!tcfFound && typeof window.__tcfapi === 'function') { tcfFound = true; tcfPing(); tcfListen(false); }
    if (!gppFound && typeof window.__gpp === 'function') { gppFound = true; gppPing(); gppListen(); }
    if (!uspFound && typeof window.__uspapi === 'function') { uspFound = true; uspData(); }
    return tcfFound && gppFound && uspFound;
  }

  const sendGpc = () => send('gpc', { globalPrivacyControl: navigator.globalPrivacyControl === true });

  sendGpc();
  check();
  let ticks = 0;
  const timer = setInterval(() => { if (check() || ++ticks > 120) clearInterval(timer); }, 250); // ~30s

  // The popup asks for a fresh snapshot when it opens.
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__tcfGppInspectorRefresh !== true) return;
    check();
    sendGpc();
    if (tcfFound) { tcfPing(); tcfListen(true); }
    if (gppFound) gppPing();
    if (uspFound) uspData();
  });
})();
