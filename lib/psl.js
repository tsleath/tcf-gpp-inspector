// Lightweight registrable-domain (eTLD+1) helper.
// Not a full Public Suffix List: covers common multi-part country suffixes and
// shared-hosting suffixes where the subdomain identifies the owner.

const MULTI_PART = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'ltd.uk', 'plc.uk', 'me.uk', 'net.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'org.nz', 'net.nz',
  'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'co.in', 'net.in', 'org.in', 'com.br', 'net.br',
  'com.mx', 'com.ar', 'com.tr', 'com.cn', 'net.cn', 'org.cn', 'com.hk', 'com.sg',
  'com.my', 'co.za', 'co.id', 'co.il', 'co.th', 'com.tw', 'com.pl', 'com.ua', 'com.ru',
  'co.at', 'or.at', 'com.es', 'com.pt', 'com.co', 'com.pe', 'com.vn', 'com.ph',
  'com.sa', 'com.eg', 'co.ke', 'com.ng', 'com.uy', 'com.gr', 'com.ro', 'com.cy'
]);

const SHARED_HOSTING = [
  's3.amazonaws.com', 'amazonaws.com', 'cloudfront.net', 'appspot.com', 'herokuapp.com',
  'github.io', 'netlify.app', 'vercel.app', 'azurewebsites.net', 'blob.core.windows.net',
  'web.app', 'firebaseapp.com', 'pages.dev', 'workers.dev', 'azureedge.net', 'b-cdn.net'
];

export function registrableDomain(host) {
  host = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!host || /^[\d.]+$/.test(host) || host.includes(':')) return host; // IPs
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  for (const suffix of SHARED_HOSTING) {
    if (host.endsWith('.' + suffix)) {
      // AWS hosts mix bucket, service and region labels: treat the full host as the owner.
      if (suffix.endsWith('amazonaws.com')) return host;
      return parts.slice(-(suffix.split('.').length + 1)).join('.');
    }
  }
  const last2 = parts.slice(-2).join('.');
  return MULTI_PART.has(last2) ? parts.slice(-3).join('.') : last2;
}

export function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

export function domainOf(url) {
  return registrableDomain(hostOf(url));
}
