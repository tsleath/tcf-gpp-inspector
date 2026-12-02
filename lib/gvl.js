// IAB Global Vendor List helpers: slimming, and the domain -> vendor index.
import { registrableDomain, hostOf } from './psl.js';

export const GVL_URL = 'https://vendor-list.consensu.org/v3/vendor-list.json';
export const CMP_LIST_URL = 'https://cmplist.consensu.org/v2/cmp-list.json';

const names = (o) => Object.fromEntries(Object.values(o || {}).map((p) => [p.id, p.name]));

export function slimGvl(g) {
  const vendors = {};
  for (const v of Object.values(g.vendors || {})) {
    vendors[v.id] = {
      id: v.id,
      name: v.name,
      purposes: v.purposes || [],
      legIntPurposes: v.legIntPurposes || [],
      flexiblePurposes: v.flexiblePurposes || [],
      specialPurposes: v.specialPurposes || [],
      features: v.features || [],
      specialFeatures: v.specialFeatures || [],
      usesCookies: !!v.usesCookies,
      deletedDate: v.deletedDate || null,
      urls: [...new Set((v.urls || []).flatMap((u) => [u.privacy, u.legIntClaim]).concat(v.policyUrl || []).filter(Boolean))].slice(0, 6),
      deviceStorageDisclosureUrl: v.deviceStorageDisclosureUrl || null
    };
  }
  return {
    vendorListVersion: g.vendorListVersion,
    tcfPolicyVersion: g.tcfPolicyVersion,
    lastUpdated: g.lastUpdated,
    purposes: names(g.purposes),
    specialPurposes: names(g.specialPurposes),
    features: names(g.features),
    specialFeatures: names(g.specialFeatures),
    vendors,
    fetchedAt: Date.now()
  };
}

export function slimCmpList(c) {
  const list = Array.isArray(c.cmps) ? c.cmps : Object.values(c.cmps || {});
  return { names: Object.fromEntries(list.map((x) => [x.id, String(x.name || '').trim()])), fetchedAt: Date.now() };
}

// Domains a vendor declares in its device storage disclosure JSON.
export function disclosureDomains(json) {
  const out = new Set();
  const push = (d) => {
    if (typeof d !== 'string') return;
    d = d.trim().toLowerCase().replace(/^\*\./, '').replace(/^\./, '').replace(/^https?:\/\//, '').split('/')[0];
    if (!d || d === '*' || !d.includes('.') || d.includes('*')) return;
    out.add(registrableDomain(d));
  };
  for (const x of json?.disclosures || []) {
    push(x.domain);
    (Array.isArray(x.domains) ? x.domains : []).forEach(push);
  }
  for (const x of json?.domains || []) push(typeof x === 'string' ? x : x?.domain);
  return [...out];
}

// Weak evidence: hosts of the vendor's policy / disclosure URLs.
export function weakDomains(vendor) {
  return [...new Set([...vendor.urls, vendor.deviceStorageDisclosureUrl]
    .filter(Boolean).map((u) => registrableDomain(hostOf(u))).filter(Boolean))];
}

// strong/weak: Map<domain, Set<vendorId>>. Drops domains shared by many vendors
// (generic policy hosts, partner domains) because they don't identify anyone.
export function finaliseIndex(strong, weak, gvlVersion) {
  const byDomain = {};
  const vendorDomains = {}; // how many domains each vendor declares (lower = more specific)
  for (const ids of strong.values()) for (const id of ids) vendorDomains[id] = (vendorDomains[id] || 0) + 1;
  for (const [d, ids] of strong) if (ids.size <= 6) (byDomain[d] ||= {}).s = [...ids];
  for (const [d, ids] of weak) if (ids.size <= 2) (byDomain[d] ||= {}).w = [...ids];
  return { byDomain, vendorDomains, gvlVersion, builtAt: Date.now(), domains: Object.keys(byDomain).length };
}
