// Coordinate system rules (#228): a system for new files by name, kept in this browser (not with
// the project), so the same choices need not be made again in every project.
// - remembered: the last system chosen by hand for a file name;
// - rules: file name patterns (* and ?, case ignored), e.g. "*_DKTM2*" -> EPSG:4094.
// Only for a file that does not state its system itself; a project's own choices still win.

const KEY = 'vispecta.crsRules';

export function loadRules(storage = globalThis.localStorage) {
  try {
    const x = JSON.parse(storage?.getItem(KEY) || 'null');
    return { names: x?.names && typeof x.names === 'object' ? x.names : {}, rules: Array.isArray(x?.rules) ? x.rules.filter((r) => r && typeof r.pattern === 'string') : [] };
  } catch { return { names: {}, rules: [] }; }
}

export function saveRules(r, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, JSON.stringify(r)); } catch { /* full or blocked: rules stay for this session */ }
}

/** A file name pattern with * and ? as a case-insensitive regular expression for the whole name. */
export const globRe = (p) => new RegExp(`^${p.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');

/** The system for a new file named `name`: remembered for that name, else the first matching rule; or null. */
export function ruleCrs(name, r = loadRules()) {
  if (!name) return null;
  if (r.names[name]) return r.names[name];
  for (const x of r.rules) if (x.code && x.pattern.trim() && globRe(x.pattern).test(name)) return x.code;
  return null;
}

/** Remembers a system chosen by hand for a file name; null (or the file's own) forgets it. */
export function rememberCrs(name, code, detected = null, storage = globalThis.localStorage) {
  if (!name) return;
  const r = loadRules(storage);
  if (code && code !== detected) r.names[name] = code;
  else delete r.names[name];
  saveRules(r, storage);
}
