// COBie (#347): the COBie 2.4 sheets of the loaded models as tables, empty required cells marked,
// and as Excel or one HTML page.
import { t, fmtNum } from '../i18n.js';
import { buildCobie, cobieHtml } from '../cobie.js';
import { writeXlsx } from '../xlsx.js';
import { today } from '../format.js';
import { ICONS, download, h, toast, viewer, withLoading } from './core.js';

const SHOWN = 500; // rows shown per sheet; the export has all

export async function openCobieDialog() {
  const models = viewer.models.filter((m) => m.api);
  if (!models.length) return toast(t('msg.loadFirst'));
  let sheets;
  await withLoading(async (progress) => {
    progress(t('cobie.making'), 0);
    await new Promise((r) => setTimeout(r, 0));
    sheets = buildCobie(models);
  });
  if (!sheets) return;

  const pick = h('select', { id: 'cobie-sheet' }, sheets.map((s, i) => h('option', {
    value: String(i),
    text: s.missing ? t('cobie.sheetMissing', { name: s.name, n: fmtNum(s.rows.length), missing: fmtNum(s.missing) }) : t('cobie.sheet', { name: s.name, n: fmtNum(s.rows.length) }),
  })));
  const note = h('p', { class: 'muted small', id: 'cobie-note' });
  const wrap = h('div', { class: 'vol-scroll cobie-scroll' });
  const show = () => {
    const s = sheets[+pick.value];
    const rows = s.rows.slice(0, SHOWN);
    note.textContent = s.rows.length > SHOWN ? t('cobie.firstRows', { n: fmtNum(SHOWN), total: fmtNum(s.rows.length) }) : '';
    wrap.replaceChildren(h('table', { class: 'cor-table cobie-table', id: 'cobie-table' },
      h('thead', {}, h('tr', {}, s.header.map((c, i) => h('th', { class: s.required[i] ? 'req' : null, title: s.required[i] ? t('cobie.required') : null, text: s.required[i] ? `${c} *` : c })))),
      h('tbody', {}, rows.length ? rows.map((r) => h('tr', {}, r.map((v, i) => (v === '' && s.required[i]
        ? h('td', { class: 'miss', title: t('cobie.missing') })
        : h('td', { text: typeof v === 'number' ? fmtNum(v) : v })))))
        : h('tr', {}, h('td', { colspan: String(s.header.length), class: 'muted', text: t('cobie.empty') })))));
  };
  pick.addEventListener('change', show);
  show();

  const file = `cobie-${today()}`;
  const missing = sheets.reduce((n, s) => n + s.missing, 0);
  const dialog = h('dialog', { id: 'cobie-dialog', class: 'wide', 'aria-labelledby': 'cobie-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'cobie-title', text: t('cobie.title') }),
    h('p', { class: 'muted small', text: t('cobie.intro') }),
    h('p', { class: 'small', id: 'cobie-summary', text: missing ? t('cobie.summaryMissing', { n: fmtNum(missing) }) : t('cobie.summaryOk') }),
    h('label', { class: 'field' }, h('span', { text: t('cobie.sheetLabel') }), pick),
    note, wrap,
    h('div', { class: 'dialog-btns' },
      h('button', { class: 'btn', id: 'cobie-html', text: 'HTML', onclick: () => download(`${file}.html`, cobieHtml(sheets, { title: t('cobie.title'), note: models.map((m) => m.displayName).join(', ') }), 'text/html;charset=utf-8') }),
      h('button', { class: 'btn primary', id: 'cobie-xlsx', text: 'Excel', onclick: () => download(`${file}.xlsx`, writeXlsx(sheets.map((s) => ({ name: s.name, rows: [s.header, ...s.rows], required: s.required })), { title: 'COBie 2.4' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') })));
  document.getElementById('cobie-dialog')?.remove();
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
