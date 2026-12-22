// Review flags (#334): elements marked with one key during a walk-through, keyed by GlobalId, and
// sorted out afterwards (a view, BCF issues, a report). No UI here, so it can be tested in Node.

/** The flag colours (categories), as hex numbers like the element colours. */
export const FLAG_COLORS = { red: 0xe15759, orange: 0xf28e2b, yellow: 0xedc948, blue: 0x4e79a7 };

/**
 * Toggles the flag on items [{guid, model, name, cls}]: when all of them are flagged the flags go,
 * else the ones not flagged yet get one. Returns {flags (a new list), added, removed}.
 */
export function toggleFlags(flags, items, color = 'red', now = new Date().toISOString()) {
  const have = new Set(flags.map((f) => f.guid));
  const guids = new Set(items.map((x) => x.guid));
  if (guids.size && [...guids].every((g) => have.has(g))) return { flags: flags.filter((f) => !guids.has(f.guid)), added: 0, removed: guids.size };
  const fresh = [];
  for (const x of items) {
    if (have.has(x.guid)) continue;
    have.add(x.guid);
    fresh.push({ guid: x.guid, model: x.model || '', name: x.name || '', cls: x.cls || '', color, note: '', created: now });
  }
  return { flags: [...flags, ...fresh], added: fresh.length, removed: 0 };
}

/** Flags from a project or a workspace file (which can come from someone else): only the expected shape. */
export function flagsFromJSON(list) {
  const str = (x, n = 200) => (typeof x === 'string' ? x.slice(0, n) : '');
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((f) => {
    if (!f || typeof f !== 'object' || typeof f.guid !== 'string' || !f.guid || seen.has(f.guid)) return false;
    seen.add(f.guid);
    return true;
  }).map((f) => ({
    guid: str(f.guid, 64), model: str(f.model), name: str(f.name), cls: str(f.cls, 80),
    color: Object.hasOwn(FLAG_COLORS, f.color) ? f.color : 'red', note: str(f.note, 2000), created: str(f.created, 40),
  }));
}
