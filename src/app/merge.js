import { afterModelsChanged, loadBytes, unitLabel } from './files.js';
// Merging and splitting IFC files (#119, #129).
import { fmtNum, t } from '../i18n.js';
import { mergeIfcBlobs } from '../merge.js';
import { splitIfcBlob } from '../split.js';
import { $, $$, download, h, state, toast, viewer, withLoading } from './core.js';
import { modelTitle } from './browser.js';


// ======================================================================== merge
export function openMergeDialog() {
  if (viewer.models.length < 2) return toast(t('merge.needTwo'));
  const list = $('#merge-models');
  list.replaceChildren(...viewer.models.map((m) => h('label', { class: 'chk' },
    h('input', { type: 'checkbox', value: String(m.uid), checked: true }),
    h('span', { text: `${modelTitle(m)} · ${m.schema}` }))));
  $('#merge-dialog').showModal();
}

export async function runMerge() {
  const uids = $$('#merge-models input:checked').map((i) => +i.value);
  const models = viewer.models.filter((m) => uids.includes(m.uid));
  if (models.length < 2) return toast(t('merge.needTwo'));
  // The merged file gets the length unit of the first file. Files whose geometry is in different
  // units cannot be combined correctly in the text; a file whose unit was corrected should not be first.
  const shown = new Set(models.map((m) => +m.shownLengthScale.toPrecision(6)));
  if (shown.size > 1 && !confirm(t('units.mergeDiffer', { units: [...shown].map(unitLabel).join(' / ') }))) return;
  if (models[0].unitFix !== 1) {
    const i = models.findIndex((m) => m.unitFix === 1 && +m.shownLengthScale.toPrecision(6) === +models[0].shownLengthScale.toPrecision(6));
    if (i > 0) models.unshift(...models.splice(i, 1));
  }
  const name = ($('#merge-name').value.trim() || 'merged.ifc').replace(/(\.ifc)?$/i, '.ifc');
  const replace = $('#merge-replace').checked;
  const dl = $('#merge-download').checked;
  $('#merge-dialog').close();
  // Streamed merge on the STEP text (merge.js): fast and needs little memory, also for large models
  let res;
  try {
    const sources = [];
    for (const m of models) sources.push({ name: m.name, blob: (await m.sourceFile()) || new Blob([await m.getBytes()]) });
    res = await withLoading((progress) => mergeIfcBlobs(sources, (f, file) => progress(t('merge.progress', { name: file || '' }), f)));
  } catch (e) {
    console.error(e);
    toast(t('merge.failed', { error: e.message || e }));
    return;
  }
  if (dl) download(name, res.blob, 'application/x-step');
  // The source models are removed only once the merged model is open (#149): removed first, a
  // merged model that could not be opened (e.g. out of memory) took the sources and their edits
  // with it. The merged file is then not lost either: it is downloaded, unless it already was.
  try {
    await loadBytes(name, res.blob);
  } catch (e) {
    console.error(e);
    if (!dl) download(name, res.blob, 'application/x-step');
    toast(t('merge.openFailed', { name, error: e.message || e }));
    return;
  }
  if (replace) {
    for (const m of models) {
      state.selection.delete(m);
      if (state.active?.model === m) state.active = null;
      viewer.removeModel(m);
    }
    afterModelsChanged();
  }
  viewer.fitAll();
  toast(t('merge.doneMsg', { n: models.length, entities: fmtNum(res.entities), combined: res.combined }), true);
}

// ======================================================================== split (#129)
/** The elements to write per model: the selection, or what is visible. */
function splitSets(what) {
  const out = new Map();
  if (what === 'selected') {
    for (const [m, set] of state.selection) if (set.size && m.getBytes) out.set(m, new Set(set));
  } else {
    for (const m of viewer.models) {
      if (!m.getBytes || !m.visible) continue;
      const ids = new Set([...m.elementIds].filter((id) => !m.isHidden(id)));
      if (ids.size) out.set(m, ids);
    }
  }
  return out;
}

export function openSplitDialog() {
  if (!viewer.models.some((m) => m.getBytes)) return toast(t('split.noModels'));
  const count = (map) => [...map.values()].reduce((n, s) => n + s.size, 0);
  const sel = count(splitSets('selected')), vis = count(splitSets('visible'));
  $('#split-n-sel').textContent = t('split.selected', { n: fmtNum(sel) });
  $('#split-n-vis').textContent = t('split.visible', { n: fmtNum(vis) });
  const radios = $$('input[name="split-what"]');
  radios[0].disabled = !sel;
  radios[sel ? 0 : 1].checked = true;
  $('#split-dialog').showModal();
}

export async function runSplit() {
  const what = $('input[name="split-what"]:checked')?.value || 'selected';
  const sets = splitSets(what);
  if (!sets.size) return toast(t(what === 'selected' ? 'msg.selectFirst' : 'split.nothing'));
  const suffix = $('#split-suffix').value.trim();
  const dl = $('#split-download').checked, open = $('#split-open').checked;
  $('#split-dialog').close();
  const results = [];
  try {
    await withLoading(async (progress) => {
      let i = 0;
      for (const [m, ids] of sets) {
        // as merge: the original file unless properties were edited in the viewer
        const blob = (await m.sourceFile()) || new Blob([await m.getBytes()]);
        const res = await splitIfcBlob(blob, ids, (f) => progress(t('split.progress', { name: modelTitle(m) }), (i + f) / sets.size), what === 'visible' ? m.hidden : undefined);
        results.push({ name: `${m.name.replace(/\.ifc$/i, '')}${suffix}.ifc`, ...res });
        i++;
      }
    });
  } catch (e) {
    console.error(e);
    return toast(t('split.failed', { error: e.message || e }));
  }
  for (const r of results) {
    if (dl) download(r.name, r.blob, 'application/x-step');
    if (open) {
      try { await loadBytes(r.name, r.blob); } catch (e) { console.error(e); toast(t('msg.loadFailed', { name: r.name, error: e.message || e })); }
    }
  }
  toast(t('split.doneMsg', { n: fmtNum(results.reduce((a, r) => a + r.products, 0)), files: results.length }), true);
}
