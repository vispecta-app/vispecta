// Export → 3D mesh (#377): the visible elements as GLB, glTF or STL, for game engines, web viewers,
// AR and 3D printing. The dialog shows the size before the export runs.
import { t, fmtNum } from '../i18n.js';
import { guidOf } from '../bcf.js';
import { fmtBytes, today } from '../format.js';
import { buildMeshScene, meshStats, sizeEstimate } from '../meshexport.js';
import { ICONS, download, h, toast, viewer, withLoading } from './core.js';

const BIG = 300e6; // above this the dialog warns that the export takes a while and much memory

const pause = () => new Promise((r) => setTimeout(r, 0));

export function openMeshExport() {
  const models = viewer.models.filter((m) => m.visible);
  if (!models.length) return toast(t('msg.loadFirst'));
  const stats = meshStats(models);
  if (!stats.elements) return toast(t('mx.empty'));

  const fmt = h('select', { id: 'mx-fmt' },
    h('option', { value: 'glb', text: 'GLB (glTF binary)' }),
    h('option', { value: 'gltf', text: 'glTF (JSON)' }),
    h('option', { value: 'stl', text: 'STL' }));
  const perElement = h('input', { type: 'checkbox', id: 'mx-per', checked: true });
  const local = h('input', { type: 'checkbox', id: 'mx-local', checked: true });
  const zUp = h('input', { type: 'checkbox', id: 'mx-zup' });
  const size = h('p', { class: 'muted small', id: 'mx-size' });
  const show = () => {
    const stl = fmt.value === 'stl';
    perElement.disabled = stl; // STL has neither nodes nor colours
    const n = sizeEstimate(stats, fmt.value);
    size.textContent = t('mx.size', { elements: fmtNum(stats.elements), triangles: fmtNum(stats.triangles), size: fmtBytes(n) }) + (n > BIG ? ` ${t('mx.big')}` : '');
  };
  fmt.addEventListener('change', () => { zUp.checked = fmt.value === 'stl'; show(); }); // slicers expect Z up, glTF Y up
  show();

  async function run() {
    const kind = fmt.value;
    let res;
    try {
      res = await withLoading(async (progress) => {
        const { group, triangles, offset } = await buildMeshScene(models, {
          referenceMatrix: viewer.referenceMatrix, perElement: kind !== 'stl' && perElement.checked, localOrigin: local.checked, zUp: zUp.checked,
          describe: (m, id) => {
            const guid = guidOf(m, id), cls = m.typeName(id);
            return { name: m.nameOf(id) || guid || `${cls} #${id}`, extras: { GlobalId: guid, class: cls, model: m.displayName } };
          },
          onModel: async (k) => { progress(t('mx.working'), k / models.length * 0.6); await pause(); },
        });
        progress(t('mx.writing'), 0.7);
        await pause();
        if (kind === 'stl') {
          const { STLExporter } = await import('three/addons/exporters/STLExporter.js');
          const dv = new STLExporter().parse(group, { binary: true });
          // the 80-byte header holds the offset (it must not start with "solid", or readers take it for ASCII)
          const head = new TextEncoder().encode(`Vispecta, offset ${offset.join(' ')} m, ${zUp.checked ? 'Z' : 'Y'} up`.slice(0, 80));
          new Uint8Array(dv.buffer, dv.byteOffset, 80).set(head);
          return { data: dv.buffer, triangles, offset };
        }
        const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
        const out = await new GLTFExporter().parseAsync(group, { binary: kind === 'glb' });
        return { data: kind === 'glb' ? out : JSON.stringify(out), triangles, offset };
      });
    } catch (e) { console.error(e); return toast(t('mx.failed', { error: e.message || e })); }
    const name = (models[0].displayName || 'model').replace(/\.ifc$/i, '').replace(/[^\w\-æøåÆØÅäöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '_') || 'model';
    const type = { glb: 'model/gltf-binary', gltf: 'model/gltf+json', stl: 'model/stl' }[kind];
    download(`${name}-${today()}.${kind}`, res.data, type);
    dialog.close();
    const off = res.offset.some((x) => x) ? ` ${t('mx.offset', { x: res.offset[0], y: res.offset[1], z: res.offset[2] })}` : '';
    toast(t('mx.done', { triangles: fmtNum(res.triangles) }) + off, true);
  }

  document.getElementById('mesh-export-dialog')?.remove();
  const chk = (box, key) => h('label', { class: 'chk' }, box, ` ${t(key)}`);
  const dialog = h('dialog', { id: 'mesh-export-dialog', 'aria-labelledby': 'mx-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'mx-title', text: t('mx.title') }),
    h('p', { class: 'muted small', text: t('mx.intro') }),
    h('label', { class: 'field' }, h('span', { text: t('mx.format') }), fmt),
    chk(perElement, 'mx.perElement'), chk(local, 'mx.local'), chk(zUp, 'mx.zUp'),
    size,
    h('div', { class: 'dialog-btns' }, h('button', { class: 'btn primary', id: 'mx-run', text: t('mx.run'), onclick: run })));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
