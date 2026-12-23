// The command palette's logic (#319): fuzzy search over commands, and scene queries such as
// `isolate model:track class:IfcRail` – a verb, then criteria that must all hold (AND).
// No DOM here, so it can be tested in Node.

export const VERBS = ['hide', 'show', 'isolate', 'select', 'colour'];
const KEYS = { class: 'class', model: 'model', name: 'name', filter: 'name' }; // filter:"…" = the element's name

/** True when the text is meant as a scene query (it has a `key:` criterion), not a command search. */
export const isQuery = (text) => /(^|\s)(class|model|name|filter):/i.test(text);

/**
 * Parses `verb key:value key:"value with spaces" … [#rrggbb]`.
 * Returns { verb, crit: [{key, value}], color } or { error: the part not understood }.
 */
export function parseQuery(text) {
  const tokens = [...text.trim().matchAll(/(\w+):(?:"([^"]*)"?|(\S*))|(\S+)/g)];
  const word = tokens[0]?.[4]?.toLowerCase();
  const verb = word === 'color' ? 'colour' : word;
  if (!VERBS.includes(verb)) return { error: tokens[0]?.[0] || '' };
  const crit = [];
  let color = null;
  for (const m of tokens.slice(1)) {
    if (m[4] && verb === 'colour' && /^#[0-9a-f]{6}$/i.test(m[4])) color = parseInt(m[4].slice(1), 16);
    else if (m[1] && KEYS[m[1].toLowerCase()] && (m[2] ?? m[3])) crit.push({ key: KEYS[m[1].toLowerCase()], value: (m[2] ?? m[3]).toLowerCase() });
    else return { error: m[0] };
  }
  if (!crit.length) return { error: text.trim() };
  return { verb, crit, color };
}

const bare = (cls) => cls.toLowerCase().replace(/^ifc/, '');

/** Map(model -> [ids]) of the elements matching every criterion. Models: { name, displayName, classes, nameOf(id) }. */
export function queryMatches(models, crit) {
  const out = new Map();
  for (const m of models) {
    if (!m.classes) continue; // point clouds, terrain without IFC classes
    const names = `${m.name} ${m.displayName || ''}`.toLowerCase();
    if (!crit.every((c) => c.key !== 'model' || names.includes(c.value))) continue;
    let ids = [];
    for (const [cls, list] of m.classes) if (crit.every((c) => c.key !== 'class' || bare(cls) === bare(c.value))) for (const id of list) ids.push(id); // not push(...list): over ~120k ids that overflows the stack
    for (const c of crit) if (c.key === 'name') ids = ids.filter((id) => (m.nameOf(id) || '').toLowerCase().includes(c.value));
    if (ids.length) out.set(m, ids);
  }
  return out;
}

/** Fuzzy score of a command for the search text: every word's letters in order; higher is better, -1 no match. */
export function fuzzyScore(haystack, query) {
  const hay = haystack.toLowerCase();
  let score = 0;
  for (const w of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const at = hay.indexOf(w);
    if (at >= 0) { score += at === 0 ? 3 : 2; continue; }
    let i = 0;
    for (const ch of w) { i = hay.indexOf(ch, i); if (i < 0) return -1; i++; }
    score += 1;
  }
  return score;
}
