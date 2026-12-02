// Turns captured tab state + IAB reference data into per-domain TCF / GPP statuses.
import { decodeTcString, looksLikeTcString, looksLikeGppString, isMacro } from './tcstring.js';

// Consent platforms: they run the consent flow, so aren't judged as vendors.
export const CMP_DOMAINS = new Set([
  'consensu.org', 'cookielaw.org', 'onetrust.com', 'onetrust.io', 'cookiebot.com', 'cookiebot.eu',
  'didomi.io', 'privacy-mgmt.com', 'sp-prod.net', 'sourcepoint.com', 'trustarc.com', 'truste.com',
  'usercentrics.eu', 'usercentrics.com', 'cookie-script.com', 'iubenda.com', 'cookieyes.com',
  'termly.io', 'consentmanager.net', 'consentframework.com', 'privacymanager.io', 'axeptio.eu',
  'ketch.com', 'ketchcdn.com', 'osano.com', 'transcend.io'
]);

// Libraries, fonts, CDNs and tag managers: not personal-data vendors in themselves.
export const INFRA_DOMAINS = new Set([
  'googleapis.com', 'gstatic.com', 'googletagmanager.com', 'jsdelivr.net', 'cloudflare.com',
  'cdnjs.com', 'unpkg.com', 'jquery.com', 'bootstrapcdn.com', 'typekit.net', 'fontawesome.com',
  'recaptcha.net', 'hcaptcha.com', 'akamaihd.net', 'akamaized.net', 'fastly.net', 'jwpcdn.com',
  'ytimg.com', 'vimeocdn.com', 'sentry.io', 'sentry-cdn.com', 'cloudinary.com', 'imgix.net'
]);

// Well-known ad domains whose vendor doesn't declare them in its storage disclosure.
// IDs checked against GVL v187 (Dec 2026). Users can add more in Options.
export const SEED_MAP = {
  'doubleclick.net': 755, 'googlesyndication.com': 755, 'googleadservices.com': 755,
  'googletagservices.com': 755, 'adtrafficquality.google': 755,
  'amazon-adsystem.com': 793, 'adsrvr.org': 21, 'criteo.net': 91
};

export const GPP_SECTIONS = {
  2: 'tcfeuv2', 5: 'tcfcav1', 6: 'uspv1', 7: 'usnat', 8: 'usca', 9: 'usva', 10: 'usco', 11: 'usut',
  12: 'usct', 13: 'usfl', 14: 'usmt', 15: 'usor', 16: 'ustx', 17: 'usde', 18: 'usia', 19: 'usne',
  20: 'usnh', 21: 'usnj', 22: 'ustn'
};
export const sectionName = (id) => GPP_SECTIONS[id] || `section ${id}`;

export const RANK = { bad: 3, warn: 2, ok: 1, na: 0 };
const R = (code, label, detail, notes = []) => ({ code, label, detail, notes });

const cmpName = (ref, id) => (id != null && ref.cmpList?.names?.[id]) || (id != null ? `CMP #${id}` : null);

// US opt-outs from GPP parsedSections (1 = opted out) or a USP string (3rd char Y).
export function gppOptOuts(parsed, uspString) {
  const out = { sale: false, sharing: false, targeted: false, sources: [] };
  if (parsed && typeof parsed === 'object') {
    for (const [name, val] of Object.entries(parsed)) {
      for (const seg of (Array.isArray(val) ? val : [val])) {
        if (!seg || typeof seg !== 'object') continue;
        const get = (k) => { const key = Object.keys(seg).find((x) => x.toLowerCase() === k.toLowerCase()); return key ? seg[key] : undefined; };
        if (get('SaleOptOut') === 1) { out.sale = true; out.sources.push(`${name}.SaleOptOut`); }
        if (get('SharingOptOut') === 1) { out.sharing = true; out.sources.push(`${name}.SharingOptOut`); }
        if (get('TargetedAdvertisingOptOut') === 1) { out.targeted = true; out.sources.push(`${name}.TargetedAdvertisingOptOut`); }
        if (get('OptOutSale') === 'Y' || get('OptOutSale') === 1) { out.sale = true; out.sources.push(`${name}.OptOutSale`); }
      }
    }
  }
  if (typeof uspString === 'string' && /^1.Y/i.test(uspString)) { out.sale = true; out.sources.push('us_privacy'); }
  out.any = out.sale || out.sharing || out.targeted;
  return out;
}

export function summarisePage(state, ref) {
  const c = state.cmp || {};
  const events = c.tcfEvents || [];
  const latest = [...events].reverse().find((e) => e.tcString) || events[events.length - 1] || null;
  const ping = c.tcfPing;
  let decoded = null, decodeError = null;
  if (latest?.tcString) {
    try { decoded = decodeTcString(latest.tcString); } catch (e) { decodeError = e.message; }
  }
  const cmpId = latest?.cmpId ?? ping?.cmpId ?? decoded?.cmpId ?? null;
  const tcf = {
    present: !!(ping || events.length),
    gdprApplies: latest?.gdprApplies ?? ping?.gdprApplies ?? null,
    cmpId, cmpName: cmpName(ref, cmpId),
    eventStatus: latest?.eventStatus || null,
    cmpStatus: latest?.cmpStatus || ping?.cmpStatus || null,
    displayStatus: ping?.displayStatus || null,
    policyVersion: latest?.tcfPolicyVersion ?? ping?.tcfPolicyVersion ?? decoded?.policyVersion ?? null,
    tcString: latest?.tcString || '', decoded, decodeError,
    decisionTs: c.decisionTs || null, decisionType: c.decisionType || null,
    addtlConsent: latest?.addtlConsent || ''
  };

  const g = c.gppPing || null;
  const applicable = Array.isArray(g?.applicableSections) ? g.applicableSections.filter((n) => n > 0) : [];
  const usp = c.usp?.uspString || null;
  const gpp = {
    present: !!g, version: g?.gppVersion || null, cmpId: g?.cmpId ?? null, cmpName: cmpName(ref, g?.cmpId),
    cmpStatus: g?.cmpStatus || null, signalStatus: g?.signalStatus || null,
    applicableSections: applicable, applies: applicable.length > 0,
    sectionList: Array.isArray(g?.sectionList) ? g.sectionList : [],
    gppString: g?.gppString || '', parsedSections: g?.parsedSections || null,
    optOuts: gppOptOuts(g?.parsedSections, usp)
  };
  return { url: state.pageUrl, host: state.pageHost, startedAt: state.startedAt, tcf, gpp, usp, gpc: c.gpc?.globalPrivacyControl ?? null, errors: c.errors || [] };
}

function nameMatch(domain, gvl, within) {
  const label = domain.split('.')[0];
  if (label.length < 4) return [];
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const pool = within ? within.map((id) => gvl.vendors[id]).filter(Boolean) : Object.values(gvl.vendors);
  const hits = pool.filter((v) => !v.deletedDate && norm(v.name).startsWith(label)).map((v) => v.id);
  return hits.length <= 3 ? hits : [];
}

// Several vendors may declare a partner's domain (e.g. ID-sync domains). The owner
// usually declares only a handful of domains, so prefer a clearly more specific claimant.
function mostSpecific(ids, counts) {
  const sorted = [...ids].sort((a, b) => (counts[a] || 1) - (counts[b] || 1));
  const [a, b] = sorted.map((id) => counts[id] || 1);
  return a <= 5 && b >= a * 2 ? [sorted[0]] : ids;
}

export function matchVendor(domain, ref) {
  const gvl = ref.gvl;
  if (!gvl) return { candidates: [], via: null };
  const pick = (ids, via) => ({
    via,
    candidates: ids.map((id) => gvl.vendors[id] || { id: Number(id), name: `Vendor #${id}`, missing: true, purposes: [], legIntPurposes: [] })
  });
  const override = ref.overrides?.[domain];
  if (override != null && override !== '') return pick([override], 'your mapping');
  const e = ref.index?.byDomain?.[domain];
  let ids = [], via = null;
  if (SEED_MAP[domain]) {
    ids = [SEED_MAP[domain]]; via = 'built-in list';
  } else if (e?.s?.length) {
    ids = e.s; via = 'storage disclosure';
    if (ids.length > 1 && e.w?.length) { const both = ids.filter((id) => e.w.includes(id)); if (both.length) ids = both; }
    if (ids.length > 1) ids = mostSpecific(ids, ref.index.vendorDomains || {});
  } else if (e?.w?.length) {
    ids = e.w; via = 'policy URL';
  } else {
    ids = nameMatch(domain, gvl); via = 'vendor name (low confidence)';
  }
  if (ids.length > 1) { const nm = nameMatch(domain, gvl, ids); if (nm.length) ids = nm; }
  return ids.length ? pick(ids, via) : { candidates: [], via: null };
}

function legalBasis(v, dec) {
  if (v.missing) return { ok: false, label: 'Not in GVL', text: `Vendor #${v.id} is not in the current Global Vendor List.` };
  if (v.deletedDate) return { ok: false, label: 'Removed from GVL', text: `${v.name} was removed from the GVL on ${v.deletedDate.slice(0, 10)}.` };
  const vc = dec.vendorConsents.ids.has(v.id);
  const vli = dec.vendorLI.ids.has(v.id);
  const cP = vc ? v.purposes.filter((p) => dec.purposeConsents.has(p)) : [];
  const liP = vli ? v.legIntPurposes.filter((p) => dec.purposeLI.has(p)) : [];
  const missing = v.purposes.filter((p) => !cP.includes(p));
  const specialOnly = !v.purposes.length && !v.legIntPurposes.length;
  const ok = cP.length > 0 || liP.length > 0 || specialOnly;
  const label = specialOnly ? 'Special purposes' : cP.length ? (missing.length ? 'Partial consent' : 'Consent') : liP.length ? 'Legit. interest' : 'No legal basis';
  const parts = [
    `Vendor consent: ${vc ? 'yes' : 'no'}; vendor LI: ${vli ? 'yes' : 'no'}.`,
    cP.length ? `Consented purposes: ${cP.join(', ')}.` : '',
    liP.length ? `LI purposes: ${liP.join(', ')}.` : '',
    missing.length && cP.length ? `Declared consent purposes not granted: ${missing.join(', ')}.` : ''
  ];
  const noStorage = ok && v.usesCookies && v.purposes.includes(1) && !cP.includes(1);
  return { ok, vc, vli, cP, liP, label, noStorage, text: parts.filter(Boolean).join(' ') };
}

function passed(d, key, valid) {
  const vals = d.sig?.[key] || [];
  return { valid: vals.filter(valid), macros: vals.filter(isMacro), empty: vals.some((v) => v === '') };
}

function category(domain, ref) {
  if (ref.exempt?.has(domain)) return 'exempt';
  if (CMP_DOMAINS.has(domain)) return 'cmp';
  if (INFRA_DOMAINS.has(domain)) return 'infra';
  return null;
}

function evalTcf(d, cat, match, page) {
  const t = page.tcf;
  const tc = passed(d, 'tc', looksLikeTcString);
  const notes = [];
  if (tc.macros.length) notes.push(`Unreplaced consent macro on requests: ${tc.macros[0]}`);
  if (d.sig?.gdpr?.includes('1') && !tc.valid.length) notes.push('gdpr=1 sent without a TC string.');
  if (tc.valid.length) notes.push(`TC string sent on ${d.reqWithTc} request(s).`);

  if (cat === 'cmp') return R('na', 'CMP', 'Consent management platform.', notes);
  if (cat === 'infra' || cat === 'exempt') return R('na', 'Exempt', 'Infrastructure / exempt domain: not assessed as a TCF vendor.', notes);
  if (!t.present) return R('na', 'No TCF CMP', 'No __tcfapi found on this page.', notes);
  if (t.gdprApplies === false) return R('na', 'GDPR n/a', 'The CMP reports gdprApplies = false for this user.', notes);
  if (cat === 'unmapped') return R('warn', 'Unmapped', 'Not matched to an IAB GVL vendor. If it processes personal data it needs a legal basis: check manually or map it in Options.', notes);

  const firedBefore = t.decisionTs && d.firstTs && d.firstTs < t.decisionTs;
  if (!t.decoded) {
    if (t.decodeError) return R('warn', 'Unreadable', `The page's TC string could not be decoded (${t.decodeError}).`, notes);
    if (d.count > 0) return R('bad', 'Fired, no consent', 'This vendor made requests but the CMP has not produced a TC string (no consent decision yet).', notes);
    return R('warn', 'Awaiting consent', 'No consent decision has been made yet.', notes);
  }

  const evals = match.candidates.map((v) => ({ v, b: legalBasis(v, t.decoded) }));
  if (match.via?.includes('low confidence')) notes.push('Matched by vendor name only: verify the mapping.');
  if (evals.length > 1) {
    const text = evals.map(({ v, b }) => `${v.name} (#${v.id}): ${b.label}`).join('; ');
    return R(evals.some((x) => x.b.ok) ? 'warn' : 'bad', 'Ambiguous', `Domain claimed by several vendors. ${text}`, notes);
  }
  const { v, b } = evals[0];

  // Does each TC string sent on this vendor's requests grant it consent / LI?
  for (const s of tc.valid) {
    if (s === t.tcString) continue;
    try {
      const sb = legalBasis(v, decodeTcString(s));
      if (!sb.ok) notes.push('A TC string sent on its requests does not grant this vendor consent or LI (stale or different string).');
    } catch { notes.push('A TC string sent on its requests could not be decoded.'); }
  }

  if (!b.ok) return R('bad', b.label, `${b.text}${d.count ? ' It still made requests.' : ''}`, notes);
  if (firedBefore && t.decisionType === 'useractioncomplete') {
    return R('warn', 'Pre-consent call', `${b.text} But its first request came ${((t.decisionTs - d.firstTs) / 1000).toFixed(1)}s before the user made their choice.`, notes);
  }
  if (firedBefore) notes.push(`First request came ${((t.decisionTs - d.firstTs) / 1000).toFixed(1)}s before the CMP signalled stored consent (tcloaded).`);
  if (b.noStorage) return R('warn', 'No P1 consent', `${b.text} No Purpose 1 consent, so it must not store or read cookies.`, notes);
  return R('ok', b.label, b.text, notes);
}

function evalGpp(d, cat, page) {
  const g = page.gpp;
  const gp = passed(d, 'gpp', looksLikeGppString);
  const sids = (d.sig?.gppSid || []).filter((s) => s && !isMacro(s));
  const uspOptOut = (d.sig?.usp || []).some((s) => /^1.Y/i.test(s));
  const notes = [];
  if (gp.macros.length) notes.push(`Unreplaced GPP macro on requests: ${gp.macros[0]}`);
  if ((d.sig?.usp || []).length) notes.push(`us_privacy sent: ${d.sig.usp.join(', ')}`);

  if (cat === 'cmp') return R('na', 'CMP', 'Consent management platform.', notes);
  if (cat === 'infra' || cat === 'exempt') return R('na', 'Exempt', 'Infrastructure / exempt domain.', notes);
  if (!g.present) return R('na', 'No GPP CMP', gp.valid.length ? 'A GPP string was sent but the page has no __gpp API.' : 'No __gpp found on this page.', notes);
  if (!g.applies) return R('na', 'GPP n/a', 'The CMP reports no applicable GPP sections for this user.', notes);

  const opt = g.optOuts;
  if (gp.valid.length) {
    if (g.gppString && !gp.valid.includes(g.gppString)) notes.push("GPP string on requests differs from the page's current string.");
    if (!sids.length) return R('warn', 'gpp_sid missing', 'GPP string sent without gpp_sid, so the vendor cannot tell which section applies.', notes);
    const sentSids = sids.flatMap((s) => s.split(',').map(Number));
    if (!sentSids.some((n) => g.applicableSections.includes(n))) {
      return R('warn', 'SID mismatch', `gpp_sid ${sids.join(' | ')} does not include an applicable section (${g.applicableSections.join(', ')}).`, notes);
    }
    return R('ok', opt.any ? 'Opt-out passed' : 'Signal passed', `GPP string sent on ${d.reqWithGpp} request(s), gpp_sid ${sids.join(' | ')}.`, notes);
  }
  if (gp.macros.length) return R('warn', 'Macro unreplaced', 'A GPP macro reached the vendor unreplaced.', notes);
  if (opt.any && d.count > 0 && !uspOptOut) {
    return R(cat === 'vendor' ? 'bad' : 'warn', 'Opt-out not passed', `The user has opted out (${opt.sources.join(', ')}) but no GPP / USP signal was seen on this vendor's requests.`, notes);
  }
  return R('warn', 'Not on requests', "No gpp / gpp_sid seen on this domain's requests. It may read __gpp in the page or receive the signal server-side.", notes);
}

export function evaluateDomain(d, page, ref) {
  let cat = category(d.domain, ref);
  let match = { candidates: [], via: null };
  if (!cat) {
    match = matchVendor(d.domain, ref);
    cat = match.candidates.length ? 'vendor' : 'unmapped';
  }
  const tcf = evalTcf(d, cat, match, page);
  const gpp = evalGpp(d, cat, page);
  const worst = RANK[tcf.code] >= RANK[gpp.code] ? tcf.code : gpp.code;
  return { d, cat, match, tcf, gpp, worst };
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows, page) {
  const head = ['page', 'domain', 'category', 'vendor_ids', 'vendor_names', 'match_via', 'requests', 'dom_refs',
    'first_request_ms_after_load', 'tcf_status', 'tcf_detail', 'gpp_status', 'gpp_detail', 'notes', 'hosts',
    'tc_string_sent', 'gpp_sent', 'gpp_sid', 'us_privacy'];
  const lines = [head.join(',')];
  for (const r of rows) {
    const d = r.d;
    lines.push([
      page.url, d.domain, r.cat, r.match.candidates.map((v) => v.id).join(' '), r.match.candidates.map((v) => v.name).join(' | '),
      r.match.via || '', d.count, d.domRefs, d.firstTs ? Math.round(d.firstTs - page.startedAt) : '',
      `${r.tcf.code}: ${r.tcf.label}`, r.tcf.detail, `${r.gpp.code}: ${r.gpp.label}`, r.gpp.detail,
      [...r.tcf.notes, ...r.gpp.notes].join(' '), d.hosts.join(' '),
      d.sig.tc.length ? 'yes' : 'no', d.sig.gpp.length ? 'yes' : 'no', d.sig.gppSid.join(' | '), d.sig.usp.join(' | ')
    ].map(csvCell).join(','));
  }
  return lines.join('\n');
}
