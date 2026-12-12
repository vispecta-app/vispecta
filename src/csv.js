/** CSV for Excel: ';' between fields, quotes only where needed, numbers with the given decimal sign. */
export function csvField(v, dec = '.') {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v).replace('.', dec);
  const s = String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One CSV line from a list of fields. */
export const csvRow = (fields, dec = '.') => fields.map((v) => csvField(v, dec)).join(';');
