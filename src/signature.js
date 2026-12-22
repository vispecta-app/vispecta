// Digital signatures of an IFC (STEP) file (#348): the SIGNATURE sections of ISO 10303-21:2016 after
// END-ISO-10303-21;, each a detached CMS/PKCS #7 SignedData in base64. Each signature covers the file from
// "ISO-10303-21;" up to its own SIGNATURE keyword, control characters (line breaks) left out, so a later
// signature also covers the earlier ones. Checked offline with WebCrypto: the file is unchanged since it
// was signed with the key of the certificate inside the signature. The certificate itself is not checked
// against a trusted root or a revocation list.

const latin1 = new TextDecoder('latin1');

/**
 * The SIGNATURE sections at the end of the file: [{ at, base64 }], `at` = byte offset of the keyword.
 * Only the last 256 KB are searched: the sections come after the exchange structure.
 */
export function findSignatures(bytes) {
  const from = Math.max(0, bytes.length - 262144);
  const tail = latin1.decode(bytes.subarray(from));
  const end = tail.lastIndexOf('END-ISO-10303-21');
  if (end < 0) return [];
  const out = [];
  for (const m of tail.slice(end).matchAll(/SIGNATURE\s*;?([A-Za-z0-9+/=\s]*?)ENDSEC\s*;/g)) {
    out.push({ at: from + end + m.index, base64: m[1].replace(/\s+/g, '') });
  }
  return out;
}

/**
 * Checks every signature of the file. Returns [{ status: 'valid'|'invalid'|'unknown', reason?, signer,
 * issuer, notBefore, notAfter, signingTime }]; empty for an unsigned file.
 * shortcut: hashes a full copy of the file in memory (WebCrypto has no streaming digest); fine up to a few hundred MB.
 */
export async function verifySignatures(bytes) {
  const sigs = findSignatures(bytes);
  if (!sigs.length) return [];
  const start = latin1.decode(bytes.subarray(0, 4096)).indexOf('ISO-10303-21');
  // the signed text: the file without control characters (CR, LF, tab …), up to the last signature
  const text = new Uint8Array(sigs[sigs.length - 1].at - start);
  const ends = []; // length of the signed text at each signature
  let n = 0, s = 0;
  for (let i = start; ; i++) {
    while (s < sigs.length && i === sigs[s].at) { ends.push(n); s++; }
    if (s === sigs.length) break;
    const b = bytes[i];
    if (b >= 0x20 && b !== 0x7f) text[n++] = b;
  }
  return Promise.all(sigs.map((s, i) => verifyOne(s.base64, text.subarray(0, ends[i])).catch((e) => ({ status: 'unknown', reason: e.message }))));
}

const OID = {
  signedData: '1.2.840.113549.1.7.2', messageDigest: '1.2.840.113549.1.9.4', signingTime: '1.2.840.113549.1.9.5',
  rsa: '1.2.840.113549.1.1.1', ec: '1.2.840.10045.2.1', cn: '2.5.4.3', o: '2.5.4.10',
};
const HASH = { '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512' };
const CURVE = { '1.2.840.10045.3.1.7': ['P-256', 32], '1.3.132.0.34': ['P-384', 48], '1.3.132.0.35': ['P-521', 66] };

async function verifyOne(base64, content) {
  let der;
  try { der = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)); } catch { throw new Error('not base64'); }
  const ci = kids(der, node(der, 0));
  if (oid(der, ci[0]) !== OID.signedData) throw new Error('not a CMS SignedData');
  const sd = kids(der, kids(der, ci[1])[0]);
  const signerInfo = kids(der, sd[sd.length - 1])[0];
  if (!signerInfo) throw new Error('no signer');
  const certs = sd.find((x) => x.tag === 0xa0) ? kids(der, sd.find((x) => x.tag === 0xa0)).map((c) => readCert(der, c)) : [];
  const si = kids(der, signerInfo);
  // the signer: issuer + serial number (or the only certificate, for a subject key identifier)
  const sid = si[1];
  let cert = certs.length === 1 ? certs[0] : null;
  if (sid.tag === 0x30) {
    const [iss, ser] = kids(der, sid);
    cert = certs.find((c) => same(c.issuerDer, der.subarray(iss.start, iss.end)) && same(c.serial, der.subarray(ser.body, ser.end))) || null;
  }
  if (!cert) throw new Error('signer certificate missing');
  const info = { signer: cert.subject, issuer: cert.issuer, notBefore: cert.notBefore, notAfter: cert.notAfter, signingTime: null };
  const hash = HASH[oid(der, kids(der, si[2])[0])];
  if (!hash) return { ...info, status: 'unknown', reason: 'digest algorithm' };
  let k = 3, signed = content;
  if (si[k].tag === 0xa0) {
    // signed attributes: their digest of the file must match, and the signature is over the attributes (as a SET)
    const attrs = si[k++];
    const digest = new Uint8Array(await crypto.subtle.digest(hash, content));
    let md = null;
    for (const a of kids(der, attrs)) {
      const [type, values] = kids(der, a);
      const v = kids(der, values)[0];
      if (oid(der, type) === OID.messageDigest) md = der.subarray(v.body, v.end);
      if (oid(der, type) === OID.signingTime) info.signingTime = time(der, v);
    }
    if (!md || !same(md, digest)) return { ...info, status: 'invalid' };
    signed = der.slice(attrs.start, attrs.end);
    signed[0] = 0x31;
  }
  const sig = der.subarray(si[k + 1].body, si[k + 1].end);
  const spki = kids(der, cert.spkiNode);
  const alg = kids(der, spki[0]);
  const keyOid = oid(der, alg[0]);
  let algo, sigBytes = sig;
  if (keyOid === OID.rsa) algo = { name: 'RSASSA-PKCS1-v1_5', hash };
  else if (keyOid === OID.ec && CURVE[oid(der, alg[1])]) {
    const [namedCurve, size] = CURVE[oid(der, alg[1])];
    algo = { name: 'ECDSA', namedCurve, hash };
    sigBytes = ecdsaRaw(sig, size);
  } else return { ...info, status: 'unknown', reason: 'key algorithm' };
  const key = await crypto.subtle.importKey('spki', der.slice(cert.spkiNode.start, cert.spkiNode.end), algo, false, ['verify']);
  const ok = await crypto.subtle.verify(algo, key, sigBytes, signed);
  return { ...info, status: ok ? 'valid' : 'invalid' };
}

// --- a minimal DER reader (definite lengths only) ---

function node(b, pos) {
  const tag = b[pos];
  let len = b[pos + 1], p = pos + 2;
  if (len === 0x80) throw new Error('BER indefinite length');
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = len * 256 + b[p++]; }
  if (p + len > b.length) throw new Error('DER past the end');
  return { tag, start: pos, body: p, end: p + len };
}
function kids(b, n) {
  const out = [];
  for (let p = n.body; p < n.end;) { const c = node(b, p); out.push(c); p = c.end; }
  return out;
}
function oid(b, n) {
  if (n?.tag !== 0x06) return null;
  const first = b[n.body];
  const parts = [Math.min(2, Math.floor(first / 40)), first - 40 * Math.min(2, Math.floor(first / 40))];
  for (let p = n.body + 1, v = 0; p < n.end; p++) { v = v * 128 + (b[p] & 0x7f); if (!(b[p] & 0x80)) { parts.push(v); v = 0; } }
  return parts.join('.');
}
function same(a, b) { return a.length === b.length && a.every((x, i) => x === b[i]); }
function str(b, n) { return n.tag === 0x1e ? new TextDecoder('utf-16be').decode(b.subarray(n.body, n.end)) : new TextDecoder().decode(b.subarray(n.body, n.end)); }
function time(b, n) {
  const s = latin1.decode(b.subarray(n.body, n.end));
  const full = n.tag === 0x17 ? (+s.slice(0, 2) < 50 ? '20' : '19') + s : s; // UTCTime has a 2-digit year
  return new Date(`${full.slice(0, 4)}-${full.slice(4, 6)}-${full.slice(6, 8)}T${full.slice(8, 10)}:${full.slice(10, 12)}:${full.slice(12, 14)}Z`);
}
/** A name as "common name, organisation" (or its first value). */
function name(b, n) {
  const vals = {};
  for (const rdn of kids(b, n)) for (const atv of kids(b, rdn)) { const [t, v] = kids(b, atv); vals[oid(b, t)] ??= str(b, v); }
  return [vals[OID.cn], vals[OID.o]].filter(Boolean).join(', ') || Object.values(vals)[0] || '';
}
function readCert(b, c) {
  const tbs = kids(b, kids(b, c)[0]);
  const i = tbs[0].tag === 0xa0 ? 1 : 0; // [0] version is optional
  const [nb, na] = kids(b, tbs[i + 3]);
  return {
    serial: b.subarray(tbs[i].body, tbs[i].end), issuerDer: b.subarray(tbs[i + 2].start, tbs[i + 2].end),
    issuer: name(b, tbs[i + 2]), notBefore: time(b, nb), notAfter: time(b, na), subject: name(b, tbs[i + 4]), spkiNode: tbs[i + 5],
  };
}
/** ECDSA-Sig-Value (DER SEQUENCE of r, s) → r‖s as WebCrypto wants it. */
function ecdsaRaw(sig, size) {
  const [r, s] = kids(sig, node(sig, 0));
  const out = new Uint8Array(2 * size);
  for (const [k, n] of [[0, r], [1, s]]) {
    let v = sig.subarray(n.body, n.end);
    while (v.length > size && v[0] === 0) v = v.subarray(1);
    out.set(v, (k + 1) * size - v.length);
  }
  return out;
}
