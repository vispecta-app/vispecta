// A4 tiles (#314): the tile fields of the drawing and profile dialogs, read as a tile spec for layout().
import { t } from '../i18n.js';
import { tileGrid } from '../drawing.js';
import { $, toast } from './core.js';

const TILE_KEYS = ['cols', 'rows', 'orient', 'overlap', 'skip', 'key'];
export const tileIds = (p) => TILE_KEYS.map((k) => `${p}-tile-${k}`);
const tileSpec = (p) => {
  const v = (k) => $(`#${p}-tile-${k}`);
  const s = { cols: +v('cols').value, rows: +v('rows').value, orient: v('orient').value, overlap: Math.max(0, +v('overlap').value || 0), skipEmpty: v('skip').checked };
  // the texts of the key plan page (#313); {n} is filled in with the number of sheets printed
  const grid = t('tile.keyGrid', { cols: s.cols, rows: s.rows, orient: t(`tile.${s.orient}`), overlap: s.overlap, n: '{n}' });
  return { ...s, keyPlan: v('key').checked && { grid, note: t('tile.keyNote'), empty: t('tile.keyEmpty') } };
};
const tileOk = (s) => Number.isInteger(s.cols) && Number.isInteger(s.rows) && s.cols >= 1 && s.rows >= 1 && Math.max(s.cols, s.rows) <= 8 && Math.min(s.cols, s.rows) <= 3;
/** The paper of a dialog (prefix 'drw' or 'prof'): a size name, or the tile spec for layout() when "A4 tiles" is chosen. */
export const paperOf = (p) => ($(`#${p}-paper`).value === 'tiles' ? tileSpec(p) : $(`#${p}-paper`).value);
/**
 * Shows the tile fields of a dialog while "A4 tiles" is chosen, with the assembled size; a grid over 3 × 8
 * (either way round) or a part number is rejected: the fields go back to the last good grid.
 */
export function wireTiles(p) {
  const paper = $(`#${p}-paper`), box = $(`#${p}-tiles`);
  let good = tileOk(tileSpec(p)) ? tileSpec(p) : { cols: 2, rows: 2 };
  const update = () => {
    box.hidden = paper.value !== 'tiles';
    const s = tileSpec(p);
    if (!tileOk(s)) {
      $(`#${p}-tile-cols`).value = String(good.cols); $(`#${p}-tile-rows`).value = String(good.rows);
      toast(t('tile.bad'));
      return update();
    }
    good = s;
    const g = tileGrid(s);
    $(`#${p}-tile-info`).textContent = t('tile.size', { cols: s.cols, rows: s.rows, w: Math.round(g.W), h: Math.round(g.H) });
  };
  for (const el of [paper, ...box.querySelectorAll('input, select')]) el.addEventListener('change', update);
  update();
  return update;
}
