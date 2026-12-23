// Schema validation (#341): Tools → Schema validation. Runs ../schemacheck.js in the Python worker
// (progress in the dialog, Cancel stops the worker), lists the findings per rule with severity and who
// should fix them; a finding selects its element; CSV, HTML and a BCF issue per rule.
import { t, fmtNum, getLang } from '../i18n.js';
import { runSchemaCheck, svGroups, svCounts, svItemText, svMsg, svCsv, svHtml } from '../schemacheck.js';
import { reportLogo } from '../logo.js';
import { today } from '../format.js';
import { $, ICONS, download, h, state, toast, viewer } from './core.js';
import { applySelection, fitSelection, issues } from '../main.js';
import { python } from './python.js';

let res = null; // {model, report, at}
let running = false;
const open = new Set();
const ICON = { error: ICONS.error, warning: ICONS.warn, info: ICONS.info };
/** The latest schema validation (for tests). */
export const svState = () => res;

export function openSchemaDialog() {
  if (!viewer.models.length) return toast(t('msg.loadFirst'));
  const sel = $('#sv-model'), keep = sel.value;
  sel.replaceChildren(...viewer.models.map((m) => h('option', { value: String(m.uid), text: m.name })));
  const pick = res?.model && viewer.models.includes(res.model) ? res.model : state.active?.model || [...state.selection.keys()][0] || viewer.models[0];
  sel.value = viewer.models.some((m) => String(m.uid) === keep) ? keep : String(pick.uid);
  if (res && !viewer.models.includes(res.model)) res = null;
  render();
  $('#sv-dialog').showModal();
}

function progress(text, pct = null) {
  const p = $('#sv-progress');
  p.hidden = text === null;
  $('#sv-progress-text').textContent = text || '';
  const bar = $('#sv-progress-bar');
  if (pct === null) bar.removeAttribute('value'); else bar.value = pct;
}

python.engine.addEventListener('status', ({ key, vars }) => {
  if (!running) return;
  progress(t(key, vars), key.startsWith('sv.progress') ? vars?.pct ?? null : null);
});

export async function runSchema() {
  if (running) return;
  const model = viewer.models.find((m) => String(m.uid) === $('#sv-model').value);
  if (!model) return;
  running = true;
  $('[data-action="sv-run"]').disabled = true;
  $('[data-action="sv-cancel"]').hidden = false;
  progress(t('sv.running', { name: model.name }));
  try {
    const report = await runSchemaCheck(python, model, { rules: $('#sv-rules').checked });
    if (report) { res = { model, report, at: new Date() }; open.clear(); } else if (running) toast(t('sv.failed'));
  } catch (e) {
    console.error(e);
    toast(t('sv.failed'));
  } finally {
    running = false;
    $('[data-action="sv-run"]').disabled = false;
    $('[data-action="sv-cancel"]').hidden = true;
    progress(null);
  }
  render();
}

export function cancelSchema() {
  if (!running) return;
  running = false;
  python.engine.stop(); // the worker is ended: Python is loaded again next time
  toast(t('sv.cancelled'), true);
}

function select(model, items, zoom = false) {
  state.selection.clear();
  state.active = null;
  const ids = new Set(items.map((x) => x.el).filter((id) => id != null));
  if (ids.size) state.selection.set(model, ids);
  applySelection();
  if (zoom && ids.size) fitSelection();
}

function render() {
  const box = $('#sv-results');
  if (!res) { box.replaceChildren(); return; }
  const { model, report } = res, groups = svGroups(report), c = svCounts(groups);
  box.replaceChildren(
    h('p', { class: 'small', text: `${model.name} · ${report.schema}${report.rules ? ` · ${t('sv.rules')}` : ''} – ${groups.length ? t('sv.summary', { errors: fmtNum(c.error), warnings: fmtNum(c.warning), tool: fmtNum(c.tool), model: fmtNum(c.model) }) : t('sv.clean')}` }),
    h('div', { class: 'qc-list' }, groups.map((g) => {
      const key = `${g.cat}|${g.rule}`, isOpen = open.has(key), canSel = g.items.some((x) => x.el != null);
      const head = h('button', { class: `qc-head ${g.sev}`, 'aria-expanded': String(isOpen), onclick: () => { if (open.has(key)) open.delete(key); else open.add(key); render(); } },
        h('span', { class: 'qc-icon', html: ICON[g.sev] }),
        h('span', { class: 'qc-name', text: g.title }),
        h('span', { class: 'sv-who', text: t(`sv.who.${g.who}`) }),
        h('span', { class: 'qc-count', text: fmtNum(g.count) }));
      const body = isOpen ? h('div', { class: 'qc-body' },
        h('p', { class: 'muted small', text: t(`sv.cat.${g.cat}Help`) }),
        canSel ? h('div', { class: 'card-btns' },
          h('button', { class: 'btn xs', text: t('cor.select'), onclick: () => select(model, g.items) }),
          h('button', { class: 'btn xs', text: t('qc.issue'), onclick: () => toIssue(g) })) : null,
        h('ul', { class: 'qc-items' }, g.items.slice(0, 300).map((x) => h('li', { title: x.msg || '' },
          x.el != null ? h('a', { href: '#', text: svItemText(x), onclick: (e) => { e.preventDefault(); select(model, [x], true); } }) : h('span', { text: svItemText(x) }),
          h('span', { class: 'muted', text: ` · ${svMsg(x, 140)}` })))),
        g.count > 300 ? h('p', { class: 'muted small', text: t('rep.more', { n: fmtNum(g.count - Math.min(300, g.items.length)) }) }) : null) : null;
      return h('div', { class: 'qc-check' }, head, body);
    })));
}

const base = () => `schema-validation-${res.model.name.replace(/\.[^.]+$/, '')}-${today()}`;
export function svCsvDownload() { if (res) download(`${base()}.csv`, svCsv(res.model.name, res.report), 'text/csv'); }
export function svHtmlDownload() { if (res) download(`${base()}.html`, svHtml(res.model.name, res.report, { logo: reportLogo(), lang: getLang(), at: res.at }), 'text/html'); }

/** One BCF issue for a rule: its elements selected (in the viewpoint), the findings in the description. */
async function toIssue(g, quiet = false) {
  select(res.model, g.items.slice(0, 500), true);
  await new Promise((r) => setTimeout(r, 600));
  issues.create({
    title: `${t('sv.issuePrefix')}: ${g.title} (${g.count})`,
    description: `${t(`sv.sev.${g.sev}`)} · ${t(`sv.who.${g.who}`)}\n${t(`sv.cat.${g.cat}Help`)}\n\n${g.items.slice(0, 30).map((x) => `- ${svItemText(x)}: ${svMsg(x, 160)}`).join('\n')}${g.count > 30 ? `\n${t('rep.more', { n: g.count - 30 })}` : ''}`,
    type: 'Issue', priority: g.sev === 'error' ? 'High' : 'Normal', assignedTo: '',
  });
  if (!quiet) toast(t('bcf.created'), true);
}

/** A BCF issue for every rule with findings. */
export async function svIssues() {
  if (!res) return;
  const groups = svGroups(res.report);
  for (const g of groups) await toIssue(g, true);
  toast(t('sv.issuesCreated', { n: groups.length }), true);
}
