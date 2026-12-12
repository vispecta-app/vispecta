/** CSV for Excel: ';' between fields, quotes only where needed, numbers with the given decimal sign,
 * text that Excel would read as a formula prefixed with '. */
export function csvField(v, dec = '.') {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v).replace('.', dec);
  // text starting with = + @ would be a formula in Excel: a leading ' keeps it text (not -: negative numbers)
  const s = /^[=+@]/.test(String(v)) ? `'${v}` : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One CSV line from a list of fields. */
export const csvRow = (fields, dec = '.') => fields.map((v) => csvField(v, dec)).join(';');
