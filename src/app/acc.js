// Open from Autodesk Construction Cloud (#42): sign in, pick hub, project, folder, files and
// versions; the files are downloaded into the browser and opened like local files.
import * as acc from '../acc.js';
import { t, fmtNum } from '../i18n.js';
import { fmtBytes } from '../format.js';
import { ICONS, h, toast, withLoading } from './core.js';
import { openFiles } from './files.js';

// what openFiles() can open (the file input's list)
const OPENABLE = () => new RegExp(`(${document.querySelector('#file-input').accept.split(',').map((e) => `\\${e}`).join('|')})$`, 'i');
const verText = (v) => [v.number != null ? `v${v.number}` : '', v.date ? new Date(v.date).toLocaleDateString() : '', v.size ? fmtBytes(v.size) : ''].filter(Boolean).join(' · ');

let place = { hub: '', project: '', path: [] }; // kept while the tab is open

export function openAccDialog() {
  document.getElementById('acc-dialog')?.remove();
  const body = h('div', { id: 'acc-body' });
  const status = h('p', { class: 'muted small', id: 'acc-status', role: 'status' });
  const dialog = h('dialog', { id: 'acc-dialog', class: 'wide', 'aria-labelledby': 'acc-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'acc-title', text: t('acc.title') }),
    h('p', { class: 'muted small', text: t('acc.privacy') }),
    body, status);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();

  const fail = (e) => {
    if (!acc.signedIn()) return render();
    status.textContent = e.status === 403 ? t('acc.forbidden') : t('acc.error', { msg: e.message });
  };

  function render() {
    status.textContent = '';
    if (!acc.signedIn()) return renderSignIn();
    renderBrowser().catch(fail);
  }

  function renderSignIn() {
    const id = h('input', { id: 'acc-client-id', type: 'text', value: acc.clientId(), spellcheck: 'false', autocomplete: 'off' });
    const signIn = h('button', {
      class: 'btn primary', id: 'acc-sign-in', text: t('acc.signIn'),
      onclick: async () => {
        if (id.value.trim() !== acc.clientId()) acc.setClientId(id.value);
        if (!acc.clientId()) { status.textContent = t('acc.needId'); return id.focus(); }
        status.textContent = t('acc.signingIn');
        try { await acc.signIn(); render(); } catch (e) { status.textContent = e.message === 'popup blocked' ? t('acc.popupBlocked') : t('acc.error', { msg: e.message }); }
      },
    });
    body.replaceChildren(
      h('label', { class: 'field' }, h('span', { text: t('acc.clientId') }), id),
      h('p', { class: 'muted small', text: t('acc.clientIdHint', { url: acc.redirectUri() }) }),
      h('div', { class: 'dialog-btns' }, signIn));
  }

  async function renderBrowser() {
    const hubSel = h('select', { id: 'acc-hub', 'aria-label': t('acc.hub') });
    const projSel = h('select', { id: 'acc-project', 'aria-label': t('acc.project') });
    const crumbs = h('div', { class: 'acc-path', id: 'acc-path' });
    const rows = h('div', { class: 'vol-scroll acc-list', id: 'acc-list' });
    const open = h('button', { class: 'btn primary', id: 'acc-open', text: t('acc.open'), disabled: true });
    const out = h('button', { class: 'btn', id: 'acc-sign-out', text: t('acc.signOut'), onclick: () => { acc.signOut(); place = { hub: '', project: '', path: [] }; render(); } });
    body.replaceChildren(
      h('div', { class: 'set-row' }, h('label', { class: 'field' }, h('span', { text: t('acc.hub') }), hubSel), h('label', { class: 'field' }, h('span', { text: t('acc.project') }), projSel)),
      crumbs, rows, h('div', { class: 'dialog-btns' }, out, open));

    const fill = (sel, items, current) => {
      sel.replaceChildren(...items.map((x) => h('option', { value: x.id, text: x.name })));
      sel.value = items.some((x) => x.id === current) ? current : items[0]?.id || '';
    };
    const picked = new Map(); // item id -> { name, version select }
    const updateOpen = () => { open.disabled = !picked.size; open.textContent = picked.size > 1 ? t('acc.openN', { n: fmtNum(picked.size) }) : t('acc.open'); };

    const showFolder = async () => {
      picked.clear(); updateOpen();
      rows.replaceChildren(h('p', { class: 'muted small', text: t('acc.loading') }));
      const top = { id: '', name: projSel.selectedOptions[0]?.textContent || '' };
      const path = [top, ...place.path];
      crumbs.replaceChildren(...path.flatMap((f, i) => [i ? ' / ' : '', h('button', { class: 'link', text: f.name, onclick: () => { place.path = place.path.slice(0, i); showFolder().catch(fail); } })]));
      const entries = place.path.length
        ? await acc.folderContents(place.project, place.path.at(-1).id)
        : await acc.topFolders(place.hub, place.project);
      const ok = OPENABLE();
      rows.replaceChildren(...(entries.length ? entries.map((e) => {
        if (e.folder) return h('button', { class: 'acc-row acc-folder', onclick: () => { place.path.push(e); showFolder().catch(fail); } }, h('span', { text: `▸ ${e.name}` }));
        const can = ok.test(e.name) && e.tip?.storage;
        const ver = h('select', { class: 'acc-ver', 'aria-label': t('acc.version'), disabled: !can }, e.tip ? h('option', { value: e.tip.id, text: verText(e.tip) }) : null);
        const vers = e.tip ? [e.tip] : [];
        ver.addEventListener('focus', async () => {
          if (ver.dataset.all) return;
          ver.dataset.all = '1';
          try {
            const all = await acc.versions(place.project, e.id);
            vers.splice(0, vers.length, ...all);
            ver.replaceChildren(...all.map((v) => h('option', { value: v.id, text: verText(v) })));
          } catch (err) { fail(err); }
        }, { once: true });
        const box = h('input', { type: 'checkbox', disabled: !can, onchange: () => { if (box.checked) picked.set(e.id, { name: e.name, ver, vers }); else picked.delete(e.id); updateOpen(); } });
        return h('label', { class: `acc-row${can ? '' : ' muted'}`, title: can ? null : t('acc.notOpenable') }, box, h('span', { class: 'acc-name', text: e.name }), ver);
      }) : [h('p', { class: 'muted small', text: t('acc.empty') })]));
    };

    open.onclick = async () => {
      const jobs = [...picked.values()];
      const files = [];
      const done = await withLoading(async (progress) => {
        for (const [i, j] of jobs.entries()) {
          const v = j.vers.find((x) => x.id === j.ver.value) || j.vers[0];
          progress(t('acc.downloading', { name: j.name }), i / jobs.length);
          const data = await acc.download(v, (f) => progress(t('acc.downloading', { name: j.name }), (i + f) / jobs.length));
          files.push(new File([data], j.name));
        }
        return true;
      }).catch((e) => { fail(e); return false; });
      if (!done) return;
      dialog.close();
      await openFiles(files);
      toast(t('acc.opened', { n: fmtNum(files.length) }), true);
    };

    const hubs = await acc.hubs();
    if (!hubs.length) { rows.replaceChildren(h('p', { class: 'muted small', text: t('acc.noHubs') })); return; }
    fill(hubSel, hubs, place.hub);
    const loadProjects = async () => {
      place.hub = hubSel.value;
      fill(projSel, await acc.projects(place.hub), place.project);
      if (place.project !== projSel.value) place.path = [];
      place.project = projSel.value;
      if (place.project) await showFolder(); else rows.replaceChildren(h('p', { class: 'muted small', text: t('acc.empty') }));
    };
    hubSel.addEventListener('change', () => { place.project = ''; loadProjects().catch(fail); });
    projSel.addEventListener('change', () => { place.project = projSel.value; place.path = []; showFolder().catch(fail); });
    await loadProjects();
  }

  render();
}
