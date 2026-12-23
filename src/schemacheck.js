// Schema validation (#341): checks a model against the IFC schema with ifcopenshell.validate in the
// Python worker (schemacheck.py), optionally with the EXPRESS rules (WHERE and global rules). The
// findings come back per rule; here they get a severity and who should fix them, and go to CSV/HTML.
import { t, fmtNum } from './i18n.js';
import { getPythonConfig } from './config.js';
import { csvRow } from './csv.js';
import { escXml } from './format.js';
import SV_PY from './schemacheck.py?raw';

/** Per category: severity and who usually has to fix it (tool = the authoring tool's IFC export,
 * model = the modeller, in the model's content). */
export const SV_CATS = {
  syntax: ['error', 'tool'], ref: ['error', 'tool'], type: ['error', 'tool'], count: ['error', 'tool'],
  required: ['error', 'tool'], abstract: ['error', 'tool'], derived: ['error', 'tool'], guid: ['error', 'tool'],
  guidDup: ['error', 'model'], inverse: ['warning', 'model'], where: ['warning', 'model'], global: ['warning', 'model'],
  app: ['warning', 'tool'], header: ['warning', 'tool'], other: ['warning', 'tool'],
};
const SEV_ORDER = { error: 0, warning: 1, info: 2 };

/** The Python code that validates /tmp/validate.ifc (written with the run) and returns the findings. */
export function svCode(rules) {
  const pkgs = JSON.stringify(getPythonConfig().rulePackages || ['pytest']);
  return `${SV_PY}
import os, js, importlib.util
from pyodide.ffi import to_js
_sv_rules = ${rules ? 'True' : 'False'}
if _sv_rules and importlib.util.find_spec("_pytest") is None:
    import pyodide_js
    print("Loading pytest for the EXPRESS rules…")
    await pyodide_js.loadPackage(to_js(${pkgs}))

def _sv_progress(phase, frac):
    js.postMessage(to_js({"type": "status", "key": "sv.progress." + phase, "vars": {"pct": round(frac * 100)}}, dict_converter=js.Object.fromEntries))

try:
    app._result = schema_check_json("/tmp/validate.ifc", _sv_rules, _sv_progress)
finally:
    os.remove("/tmp/validate.ifc")
`;
}

/** Validates one model. python: the PythonPanel. Returns the report ({schema, groups, …}) or null. */
export async function runSchemaCheck(python, model, { rules = false } = {}) {
  const bytes = await model.getBytes();
  const res = await python.runCodeResult(svCode(rules), { title: t('sv.running', { name: model.name }), files: [{ path: '/tmp/validate.ifc', text: bytes }] });
  return res ? JSON.parse(res.result) : null;
}

/** The groups of a report with severity, who and a title, errors first, then by count. */
export function svGroups(report) {
  return (report?.groups || []).map((g) => {
    const [sev, who] = SV_CATS[g.cat] || SV_CATS.other;
    return { ...g, sev: g.level === 'info' ? 'info' : sev, who, title: t(`sv.cat.${g.cat}`) + (g.rule ? ` – ${g.rule}` : '') };
  }).sort((a, b) => SEV_ORDER[a.sev] - SEV_ORDER[b.sev] || (a.who < b.who ? -1 : a.who > b.who ? 1 : 0) || b.count - a.count);
}

/** Findings per severity and per responsible party: {error, warning, info, tool, model}. */
export function svCounts(groups) {
  const c = { error: 0, warning: 0, info: 0, tool: 0, model: 0 };
  for (const g of groups) { c[g.sev] += g.count; c[g.who] += g.count; }
  return c;
}

/** One line of a finding: "#12 IfcWall 'Name' · GlobalId → IfcWall #17". */
export function svItemText(x) {
  return [`#${x.id} ${x.cls || ''}`.trim(), x.name ? `'${x.name}'` : '', x.gid ? `· ${x.gid}` : '', x.elCls ? `→ ${x.elCls} #${x.el}` : ''].filter(Boolean).join(' ');
}
/** The message of a finding on one line. */
export const svMsg = (x, n = 200) => { const s = String(x.msg || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

export function svCsv(modelName, report) {
  const rows = [['severity', 'responsible', 'check', 'rule', 'model', 'id', 'class', 'guid', 'name', 'element id', 'element class', 'element guid', 'message']];
  for (const g of svGroups(report)) {
    for (const x of g.items) rows.push([g.sev, t(`sv.who.${g.who}`), t(`sv.cat.${g.cat}`), g.rule || '', modelName, x.id || '', x.cls || '', x.gid || '', x.name || '', x.el ?? '', x.elCls || x.cls || '', x.elGid || x.gid || '', svMsg(x, 2000)]);
    if (g.count > g.items.length) rows.push([g.sev, t(`sv.who.${g.who}`), t(`sv.cat.${g.cat}`), g.rule || '', modelName, '', '', '', '', '', '', '', t('rep.more', { n: g.count - g.items.length })]);
  }
  return `﻿${rows.map((r) => csvRow(r)).join('\r\n')}\r\n`;
}

export function svHtml(modelName, report, { logo = null, lang = 'en', at = new Date() } = {}) {
  const e = (x) => escXml(String(x ?? ''));
  const groups = svGroups(report), c = svCounts(groups);
  const body = groups.map((g) => `<h3 class="${g.sev}">${e(g.title)} (${fmtNum(g.count)})</h3>
<p>${e(t(`sv.sev.${g.sev}`))} · ${e(t(`sv.who.${g.who}`))} – ${e(t(`sv.cat.${g.cat}Help`))}</p>
<table><tr><th>#</th><th>${e(t('csv.class'))}</th><th>${e(t('csv.name'))}</th><th>GlobalId</th><th>${e(t('sv.element'))}</th><th>${e(t('sv.message'))}</th></tr>${g.items.map((x) => `<tr><td>${e(x.id)}</td><td>${e(x.cls)}</td><td>${e(x.name)}</td><td>${e(x.gid)}</td><td>${x.elCls ? `${e(x.elCls)} #${e(x.el)} ${e(x.elGid)}` : ''}</td><td>${e(svMsg(x, 400))}</td></tr>`).join('')}</table>
${g.count > g.items.length ? `<p>${e(t('rep.more', { n: fmtNum(g.count - g.items.length) }))}</p>` : ''}`).join('\n');
  return `<!DOCTYPE html>
<html lang="${e(lang)}"><head><meta charset="utf-8"><title>${e(t('sv.title'))} – ${e(modelName)}</title>
<style>body{font:14px/1.4 system-ui,sans-serif;margin:2em;color:#222}header{display:flex;justify-content:space-between;align-items:flex-start;gap:1em}header img{max-height:60px;max-width:220px}table{border-collapse:collapse;margin:.5em 0 1.5em;font-size:12px}th,td{border:1px solid #ccc;padding:3px 6px;text-align:left;vertical-align:top}th{background:#f3f4f6}.error{color:#c92a2a}.warning{color:#b35c00}.ok{color:#2b8a3e}@media print{tr{break-inside:avoid}}</style></head><body>
<header><div><h1>${e(t('sv.title'))}</h1><p>${e(modelName)} · ${e(report.schema)} · ${e(at.toLocaleString(lang))}${report.rules ? ` · ${e(t('sv.rules'))}` : ''}</p></div>${logo ? `<img src="${e(logo.dataUrl)}" alt="">` : ''}</header>
<p${groups.length ? '' : ' class="ok"'}>${e(groups.length ? t('sv.summary', { errors: fmtNum(c.error), warnings: fmtNum(c.warning), tool: fmtNum(c.tool), model: fmtNum(c.model) }) : t('sv.clean'))}</p>
${body}
</body></html>`;
}
