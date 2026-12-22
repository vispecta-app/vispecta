// IDS (Information Delivery Specification) checking with IfcOpenShell's ifctester, run in the
// Python worker. Results are listed per specification; failing elements can be selected,
// coloured and exported.
import { t, fmtNum } from './i18n.js';
import { getPythonConfig } from './config.js';
import { csvRow } from './csv.js';
import { valueText } from './idsdoc.js';
import { escXml, fmtBytes } from './format.js';

export const IDS_COLORS = { pass: 0x2fb344, fail: 0xe03131 };
/** Colour-blind friendly (Okabe-Ito): blue = passes, vermilion = fails. */
export function setIdsColors(cvd) { Object.assign(IDS_COLORS, cvd ? { pass: 0x0072b2, fail: 0xd55e00 } : { pass: 0x2fb344, fail: 0xe03131 }); }

/** Example IDS files shipped with the app (public/examples/ids). */
export const IDS_EXAMPLES = [
  { file: '01-basic-information.ids', key: 'basic' },
  { file: '02-wall-and-slab-properties.ids', key: 'props' },
  { file: '03-materials-and-classification.ids', key: 'mat' },
  { file: '04-rail-infrastructure.ids', key: 'rail' },
];

/** Python code that validates the model with the given key against /tmp/check.ids. */
function idsCode(key) {
  const wheels = JSON.stringify(getPythonConfig().idsWheels || []);
  return `
import json, importlib.util
if importlib.util.find_spec("ifctester") is None:
    import micropip
    print("Installing ifctester…")
    await micropip.install(${wheels}, deps=False)
import ifctester, ifctester.ids, ifctester.reporter

_specs = ifctester.ids.open("/tmp/check.ids")
_specs.validate(_files[${JSON.stringify(String(key))}])
_data = ifctester.reporter.Json(_specs).report()

def _ent(e):
    return {"id": int(e.get("id") or 0), "gid": e.get("global_id"), "name": e.get("name"), "cls": e.get("class"), "reason": e.get("reason")}

_out = {"title": _data.get("title"), "status": bool(_data.get("status")), "specs": []}
for _s in _data["specifications"]:
    _failed = {}
    _reqs = []
    for _ri, _r in enumerate(_s.get("requirements") or []):
        _reqs.append({"description": _r.get("description"), "status": bool(_r.get("status")), "fail": _r.get("total_fail", 0), "type": _r.get("facet_type")})
        for _e in _r.get("failed_entities") or []:
            _x = _ent(_e)
            _why = _x.pop("reason")
            _y = _failed.setdefault(_x["id"], dict(_x, reasons=[], reqs=[]))
            _y["reasons"].append(_why)
            _y["reqs"].append(_ri)
    _applicable = []
    for _e in _s.get("applicable_entities") or []:
        _el = _e.get("element") if isinstance(_e, dict) else _e
        try:
            _applicable.append(int(_el.id()))
        except Exception:
            pass
    _out["specs"].append({
        "name": _s.get("name"), "description": _s.get("description"), "instructions": _s.get("instructions"),
        "status": bool(_s.get("status")), "skipped": bool(_s.get("is_skipped")),
        "applicable": _s.get("total_applicable", 0), "pass": _s.get("total_applicable_pass", 0), "fail": _s.get("total_applicable_fail", 0),
        "cardinality": _s.get("cardinality"), "requirements": _reqs, "failed": list(_failed.values()), "applicableIds": _applicable,
    })
print(f"IDS: {sum(1 for s in _out['specs'] if s['status'])} / {len(_out['specs'])} specifications passed")
app._result = json.dumps(_out)
del _specs, _data
`;
}

/**
 * Runs an IDS check for the given models. Returns [{model, report}] or null.
 * python: the PythonPanel (its worker runs the check).
 */
export async function runIdsCheck(python, models, idsText, idsName) {
  const results = [];
  for (const m of models) {
    const res = await python.runCodeResult(idsCode(m.uid), {
      title: t('ids.running', { name: m.name, ids: idsName }),
      files: [{ path: '/tmp/check.ids', text: idsText }],
    });
    if (!res) return null;
    results.push({ model: m, report: JSON.parse(res.result) });
  }
  return results;
}

/** The failing elements of a specification, or of one of its requirements (#376). */
export const failedOf = (s, req = null) => (req === null ? s.failed : s.failed.filter((f) => f.reqs?.includes(req)));

/** Colours passing elements green and failing elements red for one specification (or all), or one requirement. */
export function colorIdsResult(entry, specIndex = null, req = null) {
  const { model, report } = entry;
  const colors = new Map();
  const specs = specIndex === null ? report.specs : [report.specs[specIndex]];
  for (const s of specs) {
    const failed = new Set(failedOf(s, req).map((f) => f.id));
    for (const id of s.applicableIds) if (!failed.has(id) && !colors.has(id)) colors.set(id, IDS_COLORS.pass);
  }
  for (const s of specs) for (const f of failedOf(s, req)) colors.set(f.id, IDS_COLORS.fail);
  model.setElementColors(colors);
}

/** CSV with one row per failing element and requirement. */
export function idsCsv(results) {
  const rows = [[t('csv.model'), t('ids.spec'), t('ids.statusCol'), 'GlobalId', t('csv.class'), t('csv.name'), t('ids.reason')]];
  for (const { model, report } of results) {
    for (const s of report.specs) {
      if (!s.failed.length) rows.push([model.name, s.name, s.status ? t('ids.pass') : t('ids.fail'), '', '', '', '']);
      for (const f of s.failed) rows.push([model.name, s.name, t('ids.fail'), f.gid, f.cls, f.name, f.reasons.join(' | ')]);
    }
  }
  return '﻿' + rows.map((r) => csvRow(r)).join('\r\n');
}

export function specSummary(s) {
  if (s.skipped) return t('ids.skipped');
  // "prohibited": the applicable elements must not exist; "required": at least one must exist
  if (s.cardinality === 'prohibited') return s.applicable ? t('ids.prohibitedFound', { n: fmtNum(s.applicable) }) : t('ids.prohibitedNone');
  if (!s.applicable) return s.cardinality === 'required' ? t('ids.requiredNone') : t('ids.noneApplicable');
  return t('ids.specCounts', { pass: fmtNum(s.pass), fail: fmtNum(s.fail), total: fmtNum(s.applicable) });
}

// ------------------------------------------------------------------ reading the IDS and its results (#376)
/** A value of an IDS facet (from readIds) in plain words: "A", "A | B", "pattern x", "≥ 1 ≤ 2". */
export function valueLabel(v) {
  if (!v) return '';
  const { mode, text } = valueText(v);
  if (mode === 'pattern') return t('ids.v.pattern', { v: text });
  if (mode === 'range') { const [lo, hi] = text.split('..'); return [lo && `≥ ${lo}`, hi && `≤ ${hi}`].filter(Boolean).join(' '); }
  return text;
}

/** A facet as {type, name, value}: its kind in words, what it is about and the value it asks for. */
export function facetText(f) {
  const p = f.parts, v = (k) => valueLabel(p[k]);
  const name = {
    entity: [v('name'), v('predefinedType')].filter(Boolean).join('.'),
    partOf: [v('name'), v('predefinedType')].filter(Boolean).join('.'),
    attribute: v('name'),
    property: [v('propertySet'), v('baseName')].filter(Boolean).join('.'),
    classification: v('system'),
    material: '',
  }[f.type];
  const value = { attribute: v('value'), property: v('value'), classification: v('value'), material: v('value') }[f.type] || '';
  return { type: t(`ids.f.${f.type}`), name, value };
}

/** What a requirement facet expects of an element, in words. */
export function expectedText(f) {
  const card = f.type === 'entity' ? 'required' : f.attrs.cardinality || 'required';
  if (card === 'prohibited') return t('ids.absent');
  const { name, value } = facetText(f);
  return value || (f.type === 'entity' || f.type === 'partOf' ? name : t('ids.present'));
}

/** ifctester checks requirement facets grouped by type, the types in the order they first appear. */
export function testerOrder(facets) {
  const types = [...new Set(facets.map((f) => f.type))];
  return types.flatMap((ty) => facets.filter((f) => f.type === ty));
}

/** The value in the first "quotes" of an ifctester reason, or null when it names none (the value is missing). */
export function actualOf(reason) {
  const m = /"([^"]*)"/.exec(reason || '');
  return m ? m[1] : null;
}

/**
 * One row per failing element and failing requirement of a specification: {f, req, cls, name, prop, exp, act}.
 * facets: the specification's requirement facets from the IDS file (readIds), or null.
 */
export function failRows(sp, facets = null) {
  const order = facets ? testerOrder(facets) : [];
  const about = sp.requirements.map((r, i) => {
    const f = order[i];
    if (!f || f.type.toLowerCase() !== String(r.type || '').toLowerCase()) return { prop: '', exp: r.description || '' };
    const x = facetText(f);
    // a class or a container is the expected value itself; other facets name what they are about
    // a prohibited facet that fails is there; its reason quotes no value
    if (f.attrs.cardinality === 'prohibited') return { prop: [x.type, x.name].filter(Boolean).join(' '), exp: t('ids.absent'), there: true };
    return { prop: f.type === 'entity' || f.type === 'partOf' ? x.type : [x.type, x.name].filter(Boolean).join(' '), exp: expectedText(f) };
  });
  const rows = [];
  for (const f of sp.failed) {
    (f.reqs || f.reasons.map(() => null)).forEach((req, k) => {
      const a = req === null ? { prop: '', exp: '' } : about[req] || { prop: '', exp: '' };
      const act = actualOf(f.reasons[k]);
      rows.push({ f, req, cls: f.cls || '', name: f.name || f.gid || '', prop: a.prop, exp: a.exp, act: act ?? t(a.there ? 'ids.present' : 'ids.missing'), reason: f.reasons[k] || '' });
    });
  }
  return rows;
}

/** Rows that match a search text (in any column), sorted by a column; dir 1 or -1. */
export function filterRows(rows, { req = null, q = '', sort = null, dir = 1 } = {}) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  let out = rows.filter((r) => (req === null || r.req === req) && words.every((w) => `${r.cls} ${r.name} ${r.f.gid} ${r.prop} ${r.exp} ${r.act}`.toLowerCase().includes(w)));
  if (sort) out = out.sort((a, b) => dir * String(a[sort]).localeCompare(String(b[sort]), undefined, { numeric: true }));
  return out;
}

/** The IDS file in plain words, for reading it before checking: [{name, description, versions, when, applies, requires}]. */
export function idsOverview(doc) {
  return doc.specs.map((s, i) => {
    const min = s.applicabilityAttrs.minOccurs ?? '0', max = s.applicabilityAttrs.maxOccurs ?? 'unbounded';
    const when = max === '0' ? t('ids.ov.specProhibited') : +min > 0 ? t('ids.ov.specRequired') : t('ids.ov.specOptional');
    const line = (f) => { const x = facetText(f); return [x.type, x.name, x.value && (/^[≥≤]/.test(x.value) ? x.value : `= ${x.value}`)].filter(Boolean).join(' '); };
    return {
      name: s.attrs.name || `#${i + 1}`, description: s.attrs.description || '', instructions: s.attrs.instructions || '',
      versions: s.attrs.ifcVersion || '', when,
      applies: s.applicability.map(line),
      requires: s.requirements.map((f) => `${line(f)} – ${t(`ids.ov.${f.type === 'entity' ? 'required' : f.attrs.cardinality || 'required'}`)}`),
    };
  });
}

/** The check as a stand-alone HTML report (print it for a PDF), with the report logo (#339). */
export function idsHtml(results, { name, facets = null, logo = null, lang = 'en', at = new Date() } = {}) {
  const e = (x) => escXml(String(x ?? ''));
  const cols = [t('csv.class'), t('csv.name'), 'GlobalId', t('ids.col.prop'), t('ids.col.exp'), t('ids.col.act')];
  const body = results.map(({ model, report, fileSize }) => {
    const passed = report.specs.filter((s) => s.status).length;
    const specs = report.specs.map((sp, i) => {
      const rows = failRows(sp, facets?.[i] || null);
      return `<h3 class="${sp.status ? 'ok' : 'bad'}">${sp.status ? '✓' : '✗'} ${e(sp.name || `#${i + 1}`)}</h3>
<p>${e(specSummary(sp))}${sp.description ? `<br>${e(sp.description)}` : ''}</p>
${sp.requirements.length ? `<ul>${sp.requirements.map((r) => `<li class="${r.status ? 'ok' : 'bad'}">${r.status ? '✓' : '✗'} ${e(r.description)}${r.fail ? ` (${fmtNum(r.fail)})` : ''}</li>`).join('')}</ul>` : ''}
${rows.length ? `<table><tr>${cols.map((c) => `<th>${e(c)}</th>`).join('')}</tr>${rows.map((r) => `<tr><td>${e(r.cls)}</td><td>${e(r.name)}</td><td>${e(r.f.gid)}</td><td>${e(r.prop)}</td><td>${e(r.exp)}</td><td>${e(r.act)}</td></tr>`).join('')}</table>` : ''}`;
    }).join('\n');
    return `<h2>${e(model.name)}</h2><p>${e([model.schema, fileSize ? fmtBytes(fileSize) : ''].filter(Boolean).join(' · '))} – ${e(t('ids.modelSummary', { pass: passed, total: report.specs.length }))}</p>\n${specs}`;
  }).join('\n');
  return `<!DOCTYPE html>
<html lang="${e(lang)}"><head><meta charset="utf-8"><title>${e(t('ids.title'))} – ${e(name)}</title>
<style>body{font:14px/1.4 system-ui,sans-serif;margin:2em;color:#222}header{display:flex;justify-content:space-between;align-items:flex-start;gap:1em}header img{max-height:60px;max-width:220px}table{border-collapse:collapse;margin:.5em 0 1.5em;font-size:12px}th,td{border:1px solid #ccc;padding:3px 6px;text-align:left;vertical-align:top}th{background:#f3f4f6}.ok{color:#2b8a3e}.bad{color:#c92a2a}ul{list-style:none;padding-left:0}@media print{h2{break-before:page}h2:first-of-type{break-before:auto}tr{break-inside:avoid}}</style></head><body>
<header><div><h1>${e(t('ids.title'))}</h1><p>${e(name)} · ${e(at.toLocaleString(lang))}</p></div>${logo ? `<img src="${e(logo.dataUrl)}" alt="">` : ''}</header>
${body}
</body></html>`;
}
