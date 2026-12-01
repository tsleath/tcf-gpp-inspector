// Isolated-world bridge: forwards CMP signals from content-main.js to the
// service worker, and answers popup requests (DOM scan / CMP refresh).
window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.__tcfGppInspector !== true) return;
  try {
    chrome.runtime.sendMessage({ type: 'cmpSignal', kind: e.data.kind, data: e.data.data, ts: Date.now() }).catch(() => {});
  } catch (err) { /* extension reloaded: ignore */ }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'refreshCmp') {
    window.postMessage({ __tcfGppInspectorRefresh: true }, '*');
    sendResponse({ ok: true });
    return;
  }
  if (msg?.type === 'scanDom') {
    // "Page code" view: every external URL referenced by the DOM plus the
    // browser's resource timing list (covers anything loaded before the
    // extension started listening).
    const urls = new Set();
    const sel = 'script[src],iframe[src],img[src],link[href],source[src],video[src],audio[src],embed[src],object[data]';
    document.querySelectorAll(sel).forEach((el) => {
      const u = el.src || el.href || el.data;
      if (typeof u === 'string' && /^https?:/i.test(u)) urls.add(u);
    });
    try { performance.getEntriesByType('resource').forEach((r) => urls.add(r.name)); } catch (err) { /* ignore */ }
    sendResponse({ urls: [...urls].slice(0, 3000) });
  }
});
