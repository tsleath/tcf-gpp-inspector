// IAB TCF v2.x TC string decoder (core segment) plus small signal helpers.
// Spec: https://github.com/InteractiveAdvertisingBureau/GDPR-Transparency-and-Consent-Framework

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toBits(segment) {
  let bits = '';
  for (const ch of segment) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error(`invalid character "${ch}"`);
    bits += v.toString(2).padStart(6, '0');
  }
  return bits;
}

class BitReader {
  constructor(bits) { this.bits = bits; this.pos = 0; }
  int(n) {
    if (this.pos + n > this.bits.length) throw new Error('string is truncated');
    const v = parseInt(this.bits.substr(this.pos, n), 2);
    this.pos += n;
    return v;
  }
  bool() { return this.int(1) === 1; }
  field(n) {
    const set = new Set();
    for (let i = 1; i <= n; i++) if (this.bool()) set.add(i);
    return set;
  }
  letters() { return String.fromCharCode(65 + this.int(6), 65 + this.int(6)); }
}

function vendorSection(r) {
  const maxVendorId = r.int(16);
  const isRange = r.bool();
  const ids = new Set();
  if (!isRange) {
    for (let i = 1; i <= maxVendorId; i++) if (r.bool()) ids.add(i);
  } else {
    const entries = r.int(12);
    for (let i = 0; i < entries; i++) {
      const isARange = r.bool();
      const start = r.int(16);
      const end = isARange ? r.int(16) : start;
      for (let v = start; v <= end; v++) ids.add(v);
    }
  }
  return { maxVendorId, ids };
}

export function decodeTcString(tcString) {
  const core = String(tcString).split('.')[0];
  const r = new BitReader(toBits(core));
  const version = r.int(6);
  if (version !== 2) throw new Error(`unsupported TC string version ${version}`);
  return {
    version,
    created: new Date(r.int(36) * 100),
    lastUpdated: new Date(r.int(36) * 100),
    cmpId: r.int(12),
    cmpVersion: r.int(12),
    consentScreen: r.int(6),
    consentLanguage: r.letters(),
    vendorListVersion: r.int(12),
    policyVersion: r.int(6),
    isServiceSpecific: r.bool(),
    useNonStandardTexts: r.bool(),
    specialFeatureOptins: r.field(12),
    purposeConsents: r.field(24),
    purposeLI: r.field(24),
    purposeOneTreatment: r.bool(),
    publisherCC: r.letters(),
    vendorConsents: vendorSection(r),
    vendorLI: vendorSection(r)
  };
}

// v2 TC strings start with "C" (version 2 in the first 6 bits).
export function looksLikeTcString(s) {
  return typeof s === 'string' && /^C[A-Za-z0-9_-]{20,}(\.[A-Za-z0-9_-]+)*$/.test(s);
}

// GPP strings start with "D" (header type 3 in the first 6 bits).
export function looksLikeGppString(s) {
  return typeof s === 'string' && /^D[A-Za-z0-9_-]{2,}([.~][A-Za-z0-9_.-]*)*$/.test(s);
}

// Unreplaced ad-server macros, e.g. ${GDPR_CONSENT_755}, [GDPR_CONSENT], {{gpp}}, %%GPP%%
export function isMacro(s) {
  return typeof s === 'string' && /\$\{|\{\{|\[[A-Za-z_]+\]|%%[A-Za-z_]+%%|^__[A-Z_]+__$/.test(s);
}
