// Small formatting helpers shared by the exports and the UI.

/** Text for XML, SVG and HTML: & < > " escaped, and control characters XML cannot hold dropped. */
export const escXml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const pad2 = (n) => String(n).padStart(2, '0');
/** Today's local date as YYYY-MM-DD (toISOString gives the UTC date: yesterday's just after midnight). */
/** Abbreviations in bands, labels and reports (track report, profile, alignment labels): change them here. */
export const ABBR = { radius: 'R', length: 'L', cant: 'C' };

export const today = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** A file or storage size: 950 B, 12 KB, 4.2 MB, 1.3 GB (decimal units, like the operating system). */
export const fmtBytes = (n) => (!n ? '0 B' : n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`);
