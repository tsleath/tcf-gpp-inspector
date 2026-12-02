// Pulls consent signals (TCF / GPP / USP) out of request URLs and bodies.
import { looksLikeTcString, isMacro } from './tcstring.js';

// Catches query/fragment params, including inside URL-encoded redirect URLs.
const PARAM_RE = /[?&#;](gdpr|gdpr_applies|gdpr_consent|gdprconsent|consent_string|euconsent-v2|euconsent|tc_string|addtl_consent|gpp|gpp_sid|us_privacy|usp)=([^&#;"\s]*)/gi;

// OpenRTB / Prebid JSON bodies (regs.ext.gdpr, user.ext.consent, regs.gpp, regs.gpp_sid ...)
const JSON_RES = [
  [/"gdpr"\s*:\s*"?(\d)/g, 'gdpr'],
  [/"(?:consent|gdpr_consent|consent_string|consentString)"\s*:\s*"([^"]{0,4000})"/g, 'gdpr_consent'],
  [/"gpp"\s*:\s*"([^"]{0,4000})"/g, 'gpp'],
  [/"gpp_sid"\s*:\s*\[([\d,\s-]*)\]/g, 'gpp_sid'],
  [/"us_privacy"\s*:\s*"([^"]{0,10})"/g, 'us_privacy'],
  [/"addtl_consent"\s*:\s*"([^"]{0,4000})"/g, 'addtl_consent']
];

export const emptySignals = () => ({ gdpr: [], tc: [], gpp: [], gppSid: [], usp: [], ac: [] });

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

function add(sig, key, value, strict) {
  const v = String(value ?? '').trim().slice(0, 3000);
  const put = (k) => { if (!sig[k].includes(v)) sig[k].push(v); };
  switch (key) {
    case 'gdpr': case 'gdpr_applies': put('gdpr'); break;
    case 'gdpr_consent': case 'gdprconsent': case 'consent_string': case 'euconsent-v2': case 'euconsent': case 'tc_string':
      if (strict && !looksLikeTcString(v) && !isMacro(v)) return;
      put('tc'); break;
    case 'gpp': put('gpp'); break;
    case 'gpp_sid': sig.gppSid.includes(v.replace(/\s/g, '')) || sig.gppSid.push(v.replace(/\s/g, '')); break;
    case 'us_privacy': case 'usp': put('usp'); break;
    case 'addtl_consent': put('ac'); break;
    default: break;
  }
}

export function extractSignals(url, body = '') {
  const sig = emptySignals();
  const texts = new Set([url, safeDecode(url)]);
  if (body) texts.add(body);
  for (const t of texts) {
    for (const m of t.matchAll(PARAM_RE)) add(sig, m[1].toLowerCase(), safeDecode(m[2]), false);
  }
  if (body) {
    for (const [re, key] of JSON_RES) for (const m of body.matchAll(re)) add(sig, key, m[1], true);
  }
  return sig;
}

// webRequest requestBody -> searchable text (formData as a query string, raw as UTF-8).
export function bodyText(requestBody, maxBytes = 262144) {
  if (!requestBody) return '';
  try {
    if (requestBody.formData) {
      return '?' + Object.entries(requestBody.formData)
        .flatMap(([k, vals]) => vals.map((v) => `${k}=${encodeURIComponent(v)}`)).join('&');
    }
    if (requestBody.raw) {
      const chunks = [];
      let total = 0;
      for (const part of requestBody.raw) {
        if (!part.bytes || total >= maxBytes) continue;
        const bytes = new Uint8Array(part.bytes).subarray(0, maxBytes - total);
        chunks.push(bytes);
        total += bytes.length;
      }
      const all = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { all.set(c, off); off += c.length; }
      return new TextDecoder('utf-8', { fatal: false }).decode(all);
    }
  } catch { /* ignore */ }
  return '';
}
