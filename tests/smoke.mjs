// Smoke test (#57): opens the built site (dist/) in headless Chromium and goes through the main paths.
// Fails on a page error, a console error or an unexpected result. About a minute.
//
//   npm run build:app && npm run test:smoke
//
// Needs Chromium for Playwright: `npx playwright install chromium` (CI: `--with-deps`).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.DEBUG ||= 'pw:browser'; // TEMP: browser output in CI, to find a crash
const { chromium } = await import('playwright');
import { validateXML } from 'xmllint-wasm';
import { writeArrayBuffer } from 'geotiff';
import proj4 from 'proj4';
import { stationAt, sAtStation, stationMarks, stationJumps, heightAt, verticalElements } from '../src/alignment-math.js';
import { readLandXmlAlignments } from '../src/landxml-alignment.js';
import { csvRow } from '../src/csv.js';
import { parseStationList, stationSetCsv } from '../src/stationsets.js';
import { toggleFlags, flagsFromJSON } from '../src/flags.js';
import { crossFilter, chartBars, toggleFilter, dueBucket, issuesOverTime } from '../src/dashboard.js';
import { boreholeLog, strataGroups } from '../src/geotech.js';
import { buildSchedule, stateAt, parseDate } from '../src/schedule.js';
import { layerMesh, parseOffsets } from '../src/sublayer.js';
import { geoAffine } from '../src/raster.js';
import { tileBlock, toMercator, drawBlock } from '../src/basemap.js';
import { polygonRegions, stationRegions, makeBoundary, clipSums, clipShares } from '../src/clip.js';
import { fingerprint } from '../src/store.js';
import { profileSheets, seriesBounds, tileGrid, layout, toPdfPages, toDxf } from '../src/drawing.js';
import { parseLayerMap, simplifyLine, aciOf } from '../src/dxflayers.js';
import { envelope } from '../src/silhouette.js';
import { projectEdges } from '../src/hiddenline.js';
import { planSheets, sheetSection, sectionInPlan } from '../src/plansheets.js';
import { TITLE_BLOCKS, parseTitleBlocks, titleBlocksJson, sheetPdf, scalesText } from '../src/sheets.js';
import { cutStrata, drawingForm, hatchOf, stratumLabels } from '../src/drawing.js';
import { meshEdges } from '../src/edges.js';
import { profileBands, topAlong } from '../src/profilebands.js';
import { noteAt as profNoteAt, notesFromJSON, profileNoteMarks } from '../src/profilenotes.js';
import { parseQuery, queryMatches, fuzzyScore } from '../src/scenequery.js';
import { comboOf, actionFor, conflictOf, effectiveKeys, keysFromJSON } from '../src/shortcuts.js';
import { TEMPLATE as IDS_TEMPLATE, tableToSpecs, specsToTable, parseCsv, readCsvText } from '../src/idstable.js';
import { parseRules, matchRules, templateCsv } from '../src/rules.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.txt': 'text/plain', '.xml': 'application/xml', '.ico': 'image/x-icon', '.ifc': 'application/x-step', '.laz': 'application/octet-stream' };

// a static server like GitHub Pages: files, directory index, 404.html for anything else
function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let f = path.join(DIST, p);
    if (!f.startsWith(DIST)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    let status = 200;
    if (!fs.existsSync(f)) { f = path.join(DIST, '404.html'); status = 404; }
    res.writeHead(status, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const results = [];
let failed = false;
function check(name, ok, detail = '') {
  results.push(`${ok ? '✓' : '✗'} ${name}${detail ? ` – ${detail}` : ''}`);
  console.log(results.at(-1));
  if (!ok) failed = true;
}

async function newPage(browser, base, errors) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  // keep every toast message, also the ones that are gone again
  await page.addInitScript(() => {
    window.__toasts = [];
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList?.contains('toast')) window.__toasts.push(n.textContent); })
      .observe(document, { childList: true, subtree: true });
    try { localStorage.setItem('onlineifc.lang', 'en'); } catch { /* ignore */ }
  });
  await page.goto(`${base}/?app`);
  await page.waitForFunction(() => window.onlineIfc?.viewer);
  return page;
}
const idle = (page) => page.waitForFunction(() => document.querySelector('#loading')?.hidden !== false && !window.onlineIfc?.viewer?.flying);
const toasts = (page) => page.evaluate(() => window.__toasts.slice());

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('dist/ is missing – run `npm run build:app` first');
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errors = [];
  const t0 = Date.now();
  try {
    // ---------------------------------------------------------------- languages: every text in every language
    // (checked here in Node: the language files are plain modules; a key missing in Hindi falls back to English)
    const { _dicts } = await import('../src/i18n.js');
    const en = _dicts.en;
    const marks = (s, re) => (String(s).match(re) || []).sort().join(' ');
    const vars = { n: 2, w: 10, h: 20, c: 2, p: 5, f: 8, crs: 'EPSG:25832', cut: 1, fill: 2, net: 1, area: 3, ex: 'a', de: 'b', g: 1 };
    const langs = [];
    let complete = true;
    for (const l of ['da', 'de', 'sv', 'nb', 'nl', 'fr', 'es', 'hi']) {
      const d = (await import(`../src/i18n/${l}.js`)).default;
      const missing = Object.keys(en).filter((k) => !(k in d));
      const bad = Object.entries(d).filter(([k, v]) => !(k in en) || (typeof v === 'function') !== (typeof en[k] === 'function')
        || (typeof v === 'function' ? typeof v(vars) !== 'string' || v(vars).includes('undefined')
          : marks(v, /\{\w+\}/g) !== marks(en[k], /\{\w+\}/g) || marks(v, /<[^>]+>/g) !== marks(en[k], /<[^>]+>/g))).map(([k]) => k);
      if (bad.length || (missing.length && l !== 'hi')) complete = false;
      langs.push(`${l} ${Object.keys(d).length - bad.length}/${Object.keys(en).length}${bad.length ? ` (wrong: ${bad.slice(0, 3).join(', ')})` : ''}`);
    }
    check('translations: every key, the same {placeholders} and HTML as English', complete, langs.join(' · '));

    // ---------------------------------------------------------------- sample scene
    const page = await newPage(browser, base, errors);
    // web-ifc (3.5 MB of JavaScript) is loaded with the first model, not with the start screen (code review, C)
    await page.waitForTimeout(500);
    const startJs = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name.split('/').pop()).filter((n) => /\.js$/.test(n)));
    check('start screen without web-ifc', startJs.length > 0 && !startJs.some((n) => /web-ifc/.test(n)), startJs.join(', '));
    // the coordinate system overview is in Settings, also before any file is open (#268)
    await page.click('#settings-btn');
    await page.click('[data-action="crs-overview"]');
    const crsFromSettings = await page.evaluate(() => ({ crs: !!document.querySelector('#crs-dialog[open]'), settings: document.querySelector('#settings-dialog').open }));
    await page.evaluate(() => document.querySelector('#crs-dialog')?.close());
    check('Settings opens the coordinate system overview before a file is open (#268)', crsFromSettings.crs && !crsFromSettings.settings, JSON.stringify(crsFromSettings));
    // the other languages are a small file each, loaded when chosen
    await page.selectOption('#lang-select', 'sv');
    await page.waitForFunction(() => document.documentElement.lang === 'sv');
    const svLang = await page.evaluate(() => ({
      open: document.querySelector('[data-i18n="tb.open"]').textContent,
      files: performance.getEntriesByType('resource').map((e) => e.name.split('/').pop()).filter((n) => /^(da|de|hi|sv|nb|nl|fr|es)-[\w-]+\.js$/.test(n)),
    }));
    await page.selectOption('#lang-select', 'en');
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    const backEn = await page.evaluate(() => document.querySelector('[data-i18n="tb.open"]').textContent);
    check('language: Swedish loaded when chosen (not before), and back to English',
      !startJs.some((n) => /^(da|de|hi|sv|nb|nl|fr|es)-/.test(n)) && svLang.open === 'Öppna IFC' && svLang.files.length === 1 && /^sv-/.test(svLang.files[0]) && backEn === 'Open IFC',
      JSON.stringify({ ...svLang, backEn }));
    // widest language: the toolbar fits without scrolling, and the last left tab ends before the collapse button
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.selectOption('#lang-select', 'nl');
    await page.waitForFunction(() => document.documentElement.lang === 'nl');
    const nl = await page.evaluate(async () => {
      const bar = document.querySelector('header.toolbar'), tabs = document.querySelector('.tabs');
      tabs.scrollLeft = 9999;
      await new Promise((r) => setTimeout(r, 100));
      return { bar: bar.scrollWidth <= bar.clientWidth, fade: tabs.classList.contains('more-left') && !tabs.classList.contains('more-right'),
        end: Math.round([...tabs.querySelectorAll('.tab')].at(-1).getBoundingClientRect().right) <= Math.round(tabs.querySelector('.panel-collapse').getBoundingClientRect().left) };
    });
    check('1280 px, Dutch: toolbar without sideways scroll; last tab readable after scrolling, edge fade follows', nl.bar && nl.fade && nl.end, JSON.stringify(nl));
    await page.selectOption('#lang-select', 'en');
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.click('header.toolbar [data-action="projects"]');
    const home = await page.evaluate(() => { const d = document.querySelector('#projects-dialog'), b = document.querySelector('header.toolbar [data-action="projects"]'); const r = { open: d.open, title: b.title, aria: b.getAttribute('aria-label') }; d.close(); return r; });
    check('toolbar Home button opens My projects (title and aria-label set)', home.open && home.title === 'My projects' && home.aria === 'My projects', JSON.stringify(home));
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.click('[data-sample="scene"]');
    await page.waitForFunction(() => window.onlineIfc.viewer.models.length === 11, null, { timeout: 180000 });
    await idle(page);
    const info = await page.evaluate(() => ({
      models: window.onlineIfc.viewer.models.length,
      elements: window.onlineIfc.viewer.models.reduce((n, m) => n + m.elementIds.size, 0),
      alignments: window.onlineIfc.viewer.models.flatMap((m) => m.alignments || []).map((a) => a.name),
      sources: [...new Set(window.onlineIfc.viewer.models.map((m) => m.geometrySource))].join(','),
    }));
    check('sample scene: 11 models', info.models === 11, `${info.elements} elements`);
    check('IFC geometry built in a worker (#58)', /worker|cache/.test(info.sources) && !/main/.test(info.sources), info.sources);
    check('sample scene: alignments Track and Road', info.alignments.includes('Track') && info.alignments.includes('Road'), info.alignments.join(', '));
    // the picking index (BVH) comes from the IFC worker, and picks exactly like three.js without one
    const bvh = await page.evaluate(() => {
      const v = window.onlineIfc.viewer, rect = v.renderer.domElement.getBoundingClientRect();
      let buckets = 0, fromWorker = 0;
      for (const m of v.models) for (const b of m.buckets) { if (b.inst) continue; buckets++; if (b.bvh) fromWorker++; } // (instanced: built on first pick, #60)
      let same = 0, hits = 0, n = 0;
      for (let i = 0; i < 20; i++) for (let j = 0; j < 15; j++) {
        const x = rect.left + (i + 0.5) * rect.width / 20, y = rect.top + (j + 0.5) * rect.height / 15;
        const h = v.pick(x, y);
        v.raycaster.setFromCamera({ x: ((x - rect.left) / rect.width) * 2 - 1, y: -((y - rect.top) / rect.height) * 2 + 1 }, v.camera);
        const meshes = []; for (const m of v.models) if (m.visible) for (const b of m.buckets) if (b.mesh.visible) meshes.push(b.mesh);
        const r = v.raycaster.intersectObjects(meshes, false)[0];
        const key = (p) => (p ? p.toArray().map((q) => q.toFixed(4)).join(',') : '-');
        n++; if (h) hits++;
        if (key(h?.point) === key(r?.point)) same++;
      }
      return { buckets, fromWorker, n, hits, same };
    });
    check('picking index (BVH) built in the IFC worker, picks like three.js', bvh.fromWorker === bvh.buckets && bvh.hits > 20 && bvh.same === bvh.n, JSON.stringify(bvh));

    // ---------------------------------------------------------------- zones, systems and types in the tree (#329)
    const grp = await page.evaluate(async () => {
      const { viewer, state } = window.onlineIfc;
      const hvac = viewer.models.find((m) => /Hvac/.test(m.name));
      const branches = [...document.querySelectorAll('#tree .node[data-key*=":br:"]')].map((r) => r.dataset.key.split(':br:')[1]).filter((k) => !k.includes(':'));
      const sysRow = document.querySelector(`#tree .node[data-key="tree:${hvac.uid}:br:systems"]`);
      sysRow.querySelector('.caret').click();
      const row = sysRow.closest('li').querySelector(':scope > ul .node');
      row.click();
      const sel = state.selection.get(hvac)?.size || 0;
      await new Promise((r) => setTimeout(r, 600));
      const propsClass = document.querySelector('#props')?.textContent.includes('IfcDistributionSystem');
      row.querySelector('button.eye').click();
      const hidden = [...state.selection.get(hvac)].every((x) => hvac.isHidden(x));
      row.querySelector('button.eye').click();
      const member = [...state.selection.get(hvac)][0];
      const groupsSec = (await hvac.getElementData(member)).sections.find((s) => s.title === 'Groups and systems');
      return { branches: [...new Set(branches)].sort().join(','), sel, propsClass, hidden, groupsSec: groupsSec?.rows.length || 0 };
    });
    check('tree shows Zones, Systems and Types branches when a model has them (#329)', /systems/.test(grp.branches) && /zones/.test(grp.branches) && /types/.test(grp.branches), grp.branches);
    check('system row selects its elements, shows the system in properties, eye hides them (#329)', grp.sel > 0 && grp.propsClass && grp.hidden, JSON.stringify(grp));
    check('properties of an element list its groups and systems (#329)', grp.groupsSec > 0, JSON.stringify(grp));

    // ---------------------------------------------------------------- station section on Track, section window, SVG
    await page.evaluate(() => document.querySelector('[data-action="plane-station"]').click());
    await page.waitForSelector('.plane-row.station select');
    await page.evaluate(() => {
      const sel = document.querySelector('.plane-row.station select');
      const o = [...sel.options].find((x) => /Track/.test(x.textContent));
      sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(800);
    // the alignment picker gets the row's full width and the full name as tooltip
    const alnPick = await page.evaluate(() => {
      const sel = document.querySelector('.plane-row.station select.pl-aln'), row = sel?.closest('.plane-row');
      return { w: sel?.offsetWidth || 0, rw: row?.clientWidth || 0, title: sel?.title || '', text: sel?.selectedOptions[0]?.textContent || '' };
    });
    check('section alignment picker uses the full row width with the name as tooltip', alnPick.w >= alnPick.rw - 2 && alnPick.title === alnPick.text, JSON.stringify(alnPick));
    const sv = await page.evaluate(() => {
      const el = document.querySelector('.secview');
      return { open: !!el && el.offsetParent !== null, paths: el ? el.querySelectorAll('svg path, svg polygon, svg polyline').length : 0 };
    });
    check('section window opens for a station section', sv.open, `${sv.paths} shapes`);
    check('section window draws the cut', sv.paths > 0);
    // wheel zoom over empty space: the nearby probe (up to 48 picks) runs once per gesture (#227)
    const wheelPicks = await page.evaluate(() => {
      const v = window.onlineIfc.viewer, el = v.renderer.domElement, r = el.getBoundingClientRect();
      const cam = v.camera.position.clone(), tgt = v.controls.target.clone();
      let spot = null;
      for (const [fx, fy] of [[0.02, 0.02], [0.98, 0.02], [0.5, 0.02], [0.02, 0.98], [0.98, 0.98]]) {
        const x = r.left + r.width * fx, y = r.top + r.height * fy;
        if (!v.pick(x, y)) { spot = [x, y]; break; }
      }
      if (!spot) return { spot: false };
      const pick = v.pick, wheel = () => el.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, clientX: spot[0], clientY: spot[1], bubbles: true, cancelable: true }));
      let n = 0;
      v.pick = function (...a) { n++; return pick.apply(this, a); };
      wheel(); const first = n;
      for (let i = 0; i < 9; i++) wheel();
      v.pick = pick;
      v.camera.position.copy(cam); v.controls.target.copy(tgt); v.controls.update();
      return { spot: true, first, rest: n - first };
    });
    check('wheel zoom over empty space probes nearby depth once per gesture (#227)', !wheelPicks.spot || wheelPicks.rest === 9, JSON.stringify(wheelPicks));
    // the wheel zooms the section window (the 3D view's own wheel must not take it)
    const svW = async () => page.evaluate(() => +document.querySelector('.secview .sv-svg').getAttribute('viewBox').split(' ')[2]);
    const svBox = await page.evaluate(() => { const r = document.querySelector('.secview .sv-svg').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    const svW0 = await svW();
    await page.mouse.move(...svBox); await page.mouse.wheel(0, -400); await page.waitForTimeout(300);
    const svW1 = await svW();
    check('section window zooms in with the scroll wheel', svW1 < svW0 * 0.8, `${svW0.toFixed(1)} m -> ${svW1.toFixed(1)} m`);
    await page.evaluate(() => document.querySelector('.secview .sv-body').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    // the key plan shows the models seen from above (an image), not only their outlines
    await page.waitForSelector('.secview .sv-key image', { timeout: 20000 }).catch(() => {});
    const kp = await page.evaluate(() => {
      const img = document.querySelector('.secview .sv-key image');
      return { image: !!img, bytes: img?.getAttribute('href')?.length || 0, boxes: document.querySelectorAll('.secview .sv-key .kp-box').length };
    });
    check('key plan of the section shows the model from above', kp.image && kp.bytes > 5000 && kp.boxes === 0, JSON.stringify(kp));
    await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
    await page.waitForSelector('#drawing-dialog[open]');
    await page.selectOption('#drw-format', 'svg');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
    const svg = fs.readFileSync(await dl.path(), 'utf8');
    check('SVG drawing of the section', svg.includes('<svg') && svg.length > 2000, `${svg.length} bytes`);
    {
      // a horizontal dimension placed in the section window, snapped to the cut, goes into the SVG; undo takes it away (#336)
      await page.evaluate(() => { const sel = document.querySelector('.secview .sv-dims'); sel.value = 'horizontal'; sel.dispatchEvent(new Event('change')); });
      const spots = await page.evaluate(() => {
        const sv = window.onlineIfc.secViewer, m = sv.svg.getScreenCTM(), r = sv.body.getBoundingClientRect();
        const scr = (x, y) => { const q = new DOMPoint(x, -y).matrixTransform(m); return [q.x, q.y]; };
        const inside = ([x, y]) => x > r.left + 20 && x < r.right - 20 && y > r.top + 20 && y < r.bottom - 20;
        // two corners of one cut face, well apart on screen
        for (const L of sv.section.layers.values()) for (const l of L.loops || []) {
          const pts = l.map((q) => ({ q, s: scr(...q) })).filter((p) => inside(p.s));
          for (const a of pts) for (const b of pts) if (Math.abs(a.s[0] - b.s[0]) > 60) return { a: a.s, b: b.s, d: Math.abs(a.q[0] - b.q[0]), place: [(a.s[0] + b.s[0]) / 2, Math.min(a.s[1], b.s[1]) - 30] };
        }
        return null;
      });
      if (spots) for (const q of [spots.a, spots.b, spots.place]) { await page.mouse.click(...q); await page.waitForTimeout(150); }
      await page.waitForTimeout(500);
      const want = spots ? spots.d.toFixed(3) : '-';
      const live = await page.evaluate((w) => [...document.querySelectorAll('.secview .sv-svg > text')].some((x) => x.textContent === w), want);
      await page.evaluate(() => { const sel = document.querySelector('.secview .sv-dims'); sel.value = ''; sel.dispatchEvent(new Event('change')); });
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await page.selectOption('#drw-format', 'svg');
      const [dlDim] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const svgDim = fs.readFileSync(await dlDim.path(), 'utf8');
      const inSvg = svgDim.includes(`>${want}</text>`) && svgDim.includes('stroke="#1d3557"');
      await page.evaluate(() => { window.onlineIfc.history.commit(); window.onlineIfc.history.undo(); });
      await page.waitForTimeout(500);
      const gone = await page.evaluate((w) => ![...document.querySelectorAll('.secview .sv-svg > text')].some((x) => x.textContent === w), want);
      check('section window: a dimension snapped to the cut shows live and in the SVG, undo removes it (#336)', !!spots && live && inSvg && gone, JSON.stringify({ spots: !!spots, want, live, inSvg, gone }));
    }
    {
      // A4 tiles in the drawing dialog (#314): a 2 × 5 grid gives a PDF of 10 A4 pages and the key plan (#313); a grid over 3 × 8 is put back
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await page.selectOption('#drw-paper', 'tiles');
      const tset = (vals) => page.evaluate((v) => { for (const [q, x] of Object.entries(v)) { const el = document.querySelector(q); if (el.type === 'checkbox') el.checked = x; else el.value = x; el.dispatchEvent(new Event('change', { bubbles: true })); } }, vals);
      await tset({ '#drw-format': 'pdf', '#drw-scale': 'fit', '#drw-tile-cols': '2', '#drw-tile-rows': '5', '#drw-tile-orient': 'landscape' });
      await tset({ '#drw-tile-cols': '4' });
      const tui = await page.evaluate(() => ({ shown: !document.querySelector('#drw-tiles').hidden, cols: document.querySelector('#drw-tile-cols').value, info: document.querySelector('#drw-tile-info').textContent }));
      const [dlT] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const tpdf = fs.readFileSync(await dlT.path(), 'latin1');
      // the key plan of a tall grid is portrait, the sheets landscape
      const a4 = [...tpdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((x) => `${Math.round(+x[1])}x${Math.round(+x[2])}`).join() === ['595x842', ...Array(10).fill('842x595')].join();
      check('drawing dialog: A4 tiles 2 × 5 give a PDF of 10 A4 pages and a key plan, a 4-column grid is rejected (#314)',
        tui.shown && tui.cols === '2' && tui.info === '2 × 5 A4 = 584 × 1010 mm' && /\/Count 11\b/.test(tpdf) && a4 && tpdf.includes('2 \\327 5 A4 \\(Landscape\\), overlap 10 mm, 10 sheets printed'), JSON.stringify({ tui, count: tpdf.match(/\/Count \d+/)?.[0], a4 }));
    }
    {
      // DXF layer standard in the drawing dialog (#337): a mapping file, Check counts the elements per rule, blocks per element
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await page.selectOption('#drw-paper', 'A3');
      await page.selectOption('#drw-format', 'dxf');
      // a class that the section cuts (the drawing only holds those)
      const cls0 = await page.evaluate(() => [[...window.onlineIfc.secViewer.section.layers.keys()][0]]);
      const office = { name: 'Office', rules: [{ key: 'Class', value: cls0[0], cut: { layer: 'S-OFFICE', color: '#ff0000', linetype: 'DASHED' } }], annotations: { '*': { layer: 'A-TEXT', color: 2 } } };
      await page.setInputFiles('#dxl-file', { name: 'office.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(office)) });
      await page.waitForFunction(() => document.querySelector('#dxl-info').textContent.includes('Office'));
      await page.click('#dxl-check');
      await page.waitForFunction(() => !document.querySelector('#dxl-result').hidden, null, { timeout: 30000 });
      const ui337 = await page.evaluate(() => ({ shown: !document.querySelector('#drw-dxf').hidden, rows: [...document.querySelectorAll('#dxl-result li')].map((li) => li.textContent) }));
      await page.evaluate(() => { const b = document.querySelector('#drw-dxf-blocks'); b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); });
      const [dlM] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const dxfM = fs.readFileSync(await dlM.path(), 'latin1');
      const inserts = (dxfM.match(/\r\nINSERT\r\n8\r\nS-OFFICE\r\n/g) || []).length;
      // back to no mapping and no blocks for the checks after this one
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await page.evaluate(() => { const b = document.querySelector('#drw-dxf-blocks'); b.checked = false; b.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#dxl-clear').click(); });
      const cleared = await page.evaluate(() => document.querySelector('#dxl-info').textContent);
      await page.evaluate(() => document.querySelector('#drawing-dialog').close());
      check('drawing dialog: a DXF layer mapping is checked per rule and puts the elements as blocks on the office layer (#337)',
        ui337.shown && ui337.rows.length === 2 && ui337.rows[0].startsWith(`Class = ${cls0[0]} → S-OFFICE: `) && inserts > 0 && dxfM.includes('\r\nDASHED\r\n') && cleared.startsWith('No layer mapping'),
        JSON.stringify({ ui337, cls: cls0[0], inserts, cleared }));
    }
    {
      // line rules (#335): the layer standard's rules style the SVG: colour, weight, linetype, no fill
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      const cls0 = await page.evaluate(() => [...window.onlineIfc.secViewer.section.layers.keys()][0]);
      const rules = { name: 'Pens', rules: [{ key: 'Class', value: cls0, cut: { layer: 'S-PEN', color: '#ff0000', linetype: 'DASHED', weight: 0.7 }, fill: false }] };
      await page.setInputFiles('#dxl-file', { name: 'pens.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rules)) });
      await page.waitForFunction(() => document.querySelector('#dxl-info').textContent.includes('Pens'));
      await page.evaluate(() => { for (const [q, v] of [['#drw-format', 'svg'], ['#drw-colors', 'rules']]) { const el = document.querySelector(q); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); } });
      const ui = await page.evaluate(() => ({ shown: !document.querySelector('#drw-dxf').hidden, blocks: !document.querySelector('#drw-dxf-blocks').closest('label').hidden }));
      const [dlR] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const svgR = fs.readFileSync(await dlR.path(), 'utf8');
      const ruled = svgR.match(/<path d="[^"]+" stroke="#ff0000" stroke-width="0\.7" stroke-dasharray="5 2\.5" fill="none"/g)?.length || 0;
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await page.evaluate(() => { const el = document.querySelector('#drw-colors'); el.value = 'shown'; el.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#dxl-clear').click(); document.querySelector('#drawing-dialog').close(); });
      check('drawing dialog: line rules of the layer standard give the SVG colour, weight and linetype, unfilled (#335)', ui.shown && !ui.blocks && ruled > 0, JSON.stringify({ ui, ruled, cls: cls0 }));
    }
    {
      // view depth (#335): the SVG gets the edges seen behind the cut (and dashed hidden ones), the DXF their own layers
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      const setD = (vals) => page.evaluate((v) => { for (const [q, x] of Object.entries(v)) { const el = document.querySelector(q); if (el.type === 'checkbox') el.checked = x; else el.value = x; el.dispatchEvent(new Event('change', { bubbles: true })); } }, vals);
      await setD({ '#drw-format': 'svg', '#drw-depth': '20', '#drw-hidden': true });
      const [dlP] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const svgP = fs.readFileSync(await dlP.path(), 'utf8');
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await setD({ '#drw-format': 'dxf' });
      const [dlPx] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const dxfP = fs.readFileSync(await dlPx.path(), 'latin1');
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await setD({ '#drw-depth': '0', '#drw-hidden': false });
      await page.evaluate(() => document.querySelector('#drawing-dialog').close());
      const pr = { vis: (svgP.match(/class="projected"[^>]*stroke-width="0\.18"/g) || []).length, hid: (svgP.match(/class="projected"[^>]*stroke-dasharray/g) || []).length, layer: /\r\n2\r\n[A-Z_]+_VISIBLE\r\n/.test(dxfP), ltype: /\r\nLTYPE\r\n2\r\nHIDDEN\r\n/.test(dxfP) };
      check('drawing dialog: a view depth puts the edges behind the cut into the SVG (hidden ones dashed) and on own DXF layers (#335)', pr.vis > 0 && pr.hid > 0 && pr.layer && pr.ltype, JSON.stringify(pr));
    }
    {
      // a series of cross sections along the track: every page's cut lies inside the frame, also where
      // the track rises or falls along the series (the cuts were placed by the union of all heights)
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await page.selectOption('#drw-format', 'pdf');
      await page.selectOption('#drw-paper', 'A4');
      await page.evaluate(() => {
        const set = (q, v) => { const el = document.querySelector(q); if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
        set('#drw-scale', '100'); set('#drw-bg', false); set('#ser-on', true); set('#ser-step', '20');
        set('#ser-from', document.querySelector('#ser-from').value); // keep the plane's station as the start
      });
      const [dlS] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const pdf = fs.readFileSync(await dlS.path(), 'latin1');
      const heights = [...pdf.matchAll(/\/MediaBox \[0 0 [\d.]+ ([\d.]+)\]/g)].map((x) => +x[1]);
      const streams = [...pdf.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((x) => x[1]).filter((s) => s.startsWith('1 J 1 j'));
      const k = 72 / 25.4, frame = 7.5 * k;
      const spans = streams.map((s, i) => {
        const lines = s.split('\n');
        const end = lines.findIndex((l) => l.startsWith('0 0 0 RG '));
        const ys = lines.slice(0, end).filter((l) => /^-?[\d.]+ -?[\d.]+ m /.test(l)).flatMap((l) => [...l.matchAll(/-?[\d.]+ (-?[\d.]+) [ml]\b/g)].map((x) => +x[1]));
        return { lo: Math.min(...ys), hi: Math.max(...ys), H: heights[i] };
      });
      check('section series PDF: every page has its cut inside the frame', spans.length >= 2 && spans.every((p) => p.lo > frame && p.hi < p.H - frame),
        `${spans.length} pages, y ${spans.map((p) => `${p.lo.toFixed(0)}–${p.hi.toFixed(0)}`).join(' ')}`);
      // a track that rises 20 m along the series: each page is centred on its own cut, all the same size
      const sb = seriesBounds([{ minX: -5, maxX: 5, minY: 0, maxY: 4 }, { minX: -6, maxX: 4, minY: 20, maxY: 23 }, { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }]);
      check('section series: pages keep one width and height but follow the height of their own cut',
        sb.every((b) => b.minX === -6 && b.maxX === 5 && b.maxY - b.minY === 4) && sb[0].minY === 0 && sb[1].minY === 19.5 && sb[2].minY === 9.5, JSON.stringify(sb));
      await page.evaluate(() => { const el = document.querySelector('#ser-on'); el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    await page.keyboard.press('Escape');
    {
      // cross-section sets (#218): typed list, round stations, elements, series PDF per set station,
      // stepping through the set and saving it with the project
      const set = (q, v) => page.evaluate(([q2, v2]) => { const el = document.querySelector(q2); el.value = v2; el.dispatchEvent(new Event('change', { bubbles: true })); }, [q, v]);
      await page.evaluate(() => document.querySelector('[data-action="station-sets"]').click());
      await page.waitForSelector('#sset-dialog[open]');
      await page.evaluate(() => { const sel = document.querySelector('#sset-path'); sel.value = [...sel.options].find((o) => /Track/.test(o.textContent)).value; sel.dispatchEvent(new Event('change')); });
      const st0 = await page.evaluate(() => document.querySelector('.plane-row.station .val input').value);
      await set('#sset-text', `${st0}\tMast 1\nnot a station`);
      const typed = await page.evaluate(() => ({ info: document.querySelector('#sset-info').textContent, text: document.querySelector('#sset-text').value }));
      check('cross-section set: typed stations are read, other lines reported', /^1\b/.test(typed.info) && /2/.test(typed.info) && typed.text.includes('Mast 1'), typed.info);
      await set('#sset-step', '20');
      const range = await page.evaluate(() => [document.querySelector('#sset-from').value, document.querySelector('#sset-to').value]);
      await page.evaluate(() => document.querySelector('#sset-round').click());
      const nRound = await page.evaluate(() => document.querySelector('#sset-text').value.split('\n').length);
      check('cross-section set: round stations added in station order', nRound > 3, `${nRound} lines, ${range.join(' – ')}`);
      // elements: the selection projected onto the track, with name and GlobalId; Recompute keeps them in place
      const elems = await page.evaluate(() => {
        const { viewer, state } = window.onlineIfc;
        const m = viewer.models.find((x) => /Track/.test(x.name) && x.buckets.some((b) => b.items.length)) || viewer.models.find((x) => x.buckets.some((b) => b.items.length));
        window.__ssetPick = () => { state.selection.clear(); state.selection.set(m, new Set([...new Set(m.buckets.flatMap((b) => b.items.map((it) => it.id)))].slice(0, 3))); viewer.dispatchEvent(new Event('selectionchanged')); };
        state.selection.clear();
        return 3;
      });
      await set('#sset-maxdist', '');
      // pick mode (#316): the dialog steps aside; Enter with nothing selected stays, Esc goes back unchanged
      const before = await page.evaluate(() => document.querySelector('#sset-text').value);
      await page.evaluate(() => document.querySelector('#sset-elements').click());
      const barOf = () => page.evaluate(() => { const b = document.querySelector('#viewport .le-bar:not([hidden])'); return { bar: b?.textContent || '', dlg: document.querySelector('#sset-dialog').open }; });
      await page.keyboard.press('Enter');
      const empty = await barOf();
      await page.keyboard.press('Escape');
      const backed = await page.evaluate(() => ({ dlg: document.querySelector('#sset-dialog').open, text: document.querySelector('#sset-text').value }));
      check('cross-section set: Add selected opens pick mode, Enter on nothing stays, Esc goes back unchanged', !!empty.bar && !empty.dlg && backed.dlg && backed.text === before, JSON.stringify(empty));
      await page.evaluate(() => document.querySelector('#sset-elements').click());
      await page.evaluate(() => window.__ssetPick());
      const picked = await barOf();
      await page.keyboard.press('Enter');
      check('cross-section set: pick mode counts the selection and Enter reopens the dialog', /\b3\b/.test(picked.bar) && await page.evaluate(() => document.querySelector('#sset-dialog').open), picked.bar);
      await page.waitForFunction(() => /\t[0-9A-Za-z_$]{22}$/m.test(document.querySelector('#sset-text').value), null, { timeout: 20000 }).catch(() => {});
      const withGuid = await page.evaluate(() => document.querySelector('#sset-text').value.split('\n').filter((l) => /\t[0-9A-Za-z_$]{22}$/.test(l)).length);
      check('cross-section set: selected elements get their station and GlobalId', withGuid === elems, `${withGuid} of ${elems} · ${await page.evaluate(() => document.querySelector('#sset-info').textContent)}`);
      const recomputeOn = await page.evaluate(() => !document.querySelector('#sset-recompute').disabled);
      await page.evaluate(() => document.querySelector('#sset-recompute').click());
      const total = await page.evaluate(() => document.querySelector('#sset-text').value.split('\n').length);
      check('cross-section set: Recompute is offered for element stations and keeps the list', recomputeOn && total === nRound + elems, `${total} stations`);
      const extra = await page.evaluate(() => window.onlineIfc.projects.ctx.getExtra().stationSets);
      check('cross-section set is saved with the project', extra?.length === 1 && extra[0].items.length === total && extra[0].path === 'Track', JSON.stringify(extra?.map((x) => [x.name, x.path, x.items.length])));
      await page.keyboard.press('Escape');
      // stepping through the set from the station section
      await page.waitForSelector('.plane-row.station .pl-set select');
      const stepped = await page.evaluate(() => {
        const sel = document.querySelector('.plane-row.station .pl-set select');
        sel.value = '0'; sel.dispatchEvent(new Event('change'));
        const before = document.querySelector('.plane-row.station .val input').value;
        document.querySelector('.plane-row.station .pl-pos .step:last-of-type').click();
        return { before, after: document.querySelector('.plane-row.station .val input').value, label: document.querySelector('.plane-row.station .pl-setlabel')?.textContent || '',
          picker: document.querySelector('.plane-row.station .pl-setpick span').textContent, width: !document.querySelector('#plane-width').hidden };
      });
      check('station section steps to the next station of its set', stepped.after !== stepped.before && stepped.label.startsWith(stepped.after), JSON.stringify(stepped));
      check('sections panel: the set picker is "Stations" (not a second "Step"); Width shown with a station section', stepped.picker === 'Stations' && stepped.width, JSON.stringify(stepped));
      // the section window names the set and offers the set picker (#267)
      const svSet = await page.evaluate(() => {
        const v = document.querySelector('.secview'), sel = v?.querySelector('.sv-set');
        const r = { open: !!v && !v.hidden, title: v?.querySelector('.sv-title').textContent || '', shown: !!sel && !sel.hidden, value: sel?.value };
        sel.value = ''; sel.dispatchEvent(new Event('change'));
        r.off = document.querySelector('.plane-row.station .pl-set select').value;
        sel.value = '0'; sel.dispatchEvent(new Event('change'));
        r.on = document.querySelector('.plane-row.station .pl-set select').value;
        return r;
      });
      check('section window shows the set and picks it (#267)', svSet.open && svSet.title.includes(' · ') && svSet.shown && svSet.value === '0' && svSet.off === '' && svSet.on === '0', JSON.stringify(svSet));
      // every control in the section window head, its ⋯ menu and the section rows has a tooltip and a name
      const untitled = await page.evaluate(() => [...document.querySelectorAll('.secview .sv-head :is(button, input, select), .plane-row :is(button, input, select)')]
        .filter((el) => !el.title.trim() || !(el.getAttribute('aria-label') || el.labels?.[0]?.textContent || '').trim())
        .map((el) => el.outerHTML.slice(0, 80)));
      check('section window and section rows: every button and field has a tooltip and an accessible name', untitled.length === 0, JSON.stringify(untitled));
      // all sections of the set at a glance, from the section window; a click moves the section (#263)
      await page.evaluate(() => [...document.querySelectorAll('.secview .sv-head button')].find((b) => b.title === 'All sections of the set at a glance').click());
      await page.waitForSelector('.sset-sheet-dialog[open]', { timeout: 60000 });
      const sheet = await page.evaluate(() => {
        const d = document.querySelector('.sset-sheet-dialog'), thumbs = [...d.querySelectorAll('.sset-thumb')];
        const r = { n: thumbs.length, drawn: thumbs.filter((b) => b.querySelector('svg path')).length, pick: thumbs[1]?.querySelector('span').textContent.split(' · ')[0] };
        thumbs[1].click();
        r.closed = !document.querySelector('.sset-sheet-dialog[open]');
        r.at = document.querySelector('.plane-row.station .val input').value;
        return r;
      });
      check('set overview: one drawn thumbnail per station; a click moves the station section (#263)', sheet.n === total && sheet.drawn > 0 && sheet.closed && sheet.at === sheet.pick, JSON.stringify(sheet));
      // the section window exports itself (the same dialog as 2D in the row); rarely used buttons in its ⋯ menu
      const svMore = await page.evaluate(() => {
        const v = document.querySelector('.secview'), more = v.querySelector('.sv-more');
        v.querySelector('.sv-more-wrap > button').click();
        const r = { open: !more.hidden, items: more.querySelectorAll('.sv-mi').length, label: more.querySelector('.sv-mi span')?.textContent };
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        r.closed = more.hidden;
        v.querySelector('.sv-export').click();
        r.drw = document.querySelector('#drawing-dialog').open;
        r.series = document.querySelector('#ser-on').checked;
        document.querySelector('#drawing-dialog').close();
        return r;
      });
      check('section window: Export … opens the drawing dialog with the series of its set; ⋯ menu opens and closes',
        svMore.open && svMore.items === 4 && svMore.label === 'Cut again' && svMore.closed && svMore.drw && svMore.series, JSON.stringify(svMore));
      // the series: one page per station of the set, with the label in the title
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      // opened from a row that steps through a set: series ticked, that set preselected (#264)
      const presel = await page.evaluate(() => ({ on: document.querySelector('#ser-on').checked, set: document.querySelector('#ser-set').value, range: document.querySelector('#ser-range').hidden }));
      check('2D dialog from a row stepping through a set preselects the series of that set (#264)', presel.on && presel.set !== '' && presel.range, JSON.stringify(presel));
      // the sets dialog opens the same dialog with its set (#264)
      const fromSets = await page.evaluate(() => {
        document.querySelector('#drawing-dialog').close();
        document.querySelector('[data-action="station-sets"]').click();
        document.querySelector('#sset-series').click();
        return { drw: document.querySelector('#drawing-dialog').open, sets: document.querySelector('#sset-dialog').open, on: document.querySelector('#ser-on').checked, set: document.querySelector('#ser-set').value };
      });
      check('sets dialog: Export series opens the 2D dialog with the set (#264)', fromSets.drw && !fromSets.sets && fromSets.on && fromSets.set !== '', JSON.stringify(fromSets));
      await page.selectOption('#drw-format', 'pdf');
      await page.evaluate(() => {
        const s2 = (q, v) => { const el = document.querySelector(q); if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
        s2('#drw-bg', false); s2('#ser-on', true);
        s2('#ser-set', [...document.querySelector('#ser-set').options].find((o) => o.value !== '').value);
      });
      const rangeHidden = await page.evaluate(() => document.querySelector('#ser-range').hidden);
      const [dlSet] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const pdfSet = fs.readFileSync(await dlSet.path(), 'latin1');
      const pages = (pdfSet.match(/\/Type \/Page\b/g) || []).length;
      check('section series from a set: one page per station, with its label', rangeHidden && pages === total && pdfSet.includes('Mast 1'), `${pages} pages of ${total}`);
      // DXF: one file per station in a zip, named with station and label (#265)
      await page.evaluate(() => [...document.querySelectorAll('.plane-row button')].find((b) => b.textContent.trim() === '2D').click());
      await page.waitForSelector('#drawing-dialog[open]');
      await page.selectOption('#drw-format', 'dxf');
      await page.evaluate(() => {
        const s2 = (q, v) => { const el = document.querySelector(q); if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
        s2('#drw-bg', false); s2('#ser-on', true);
        s2('#ser-set', [...document.querySelector('#ser-set').options].find((o) => o.value !== '').value);
      });
      const [dlDxf] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="drawing-run"]').click())]);
      const dxfZip = (await import('fflate')).unzipSync(new Uint8Array(fs.readFileSync(await dlDxf.path())));
      const dxfNames = Object.keys(dxfZip);
      check('section series as DXF: a zip with one file per station (#265)', dlDxf.suggestedFilename().endsWith('.zip') && dxfNames.length === total && dxfNames.every((n) => n.endsWith('.dxf')) && dxfNames.some((n) => n.includes('Mast_1')) && new TextDecoder().decode(dxfZip[dxfNames[0]]).includes('ENTITIES'), dxfNames.slice(0, 3).join(', '));
      await page.selectOption('#drw-format', 'pdf').catch(() => {});
      await page.evaluate(() => { const sel = document.querySelector('.plane-row.station .pl-set select'); sel.value = ''; sel.dispatchEvent(new Event('change')); });
      // the set's own CSV reads back without a note about its header line (#252)
      const back = parseStationList(stationSetCsv([{ st: 1200, label: 'Mast 1', guid: '' }, { st: 1250.5, label: '', guid: '' }], String), (v) => (Number.isFinite(+v) && v !== '' ? +v : null));
      check('cross-section set CSV reads back without a header note', back.bad.length === 0 && back.items.length === 2 && back.items[0].label === 'Mast 1', JSON.stringify(back));
      // a model replaced (e.g. by a Python script) brings new alignment objects: the set moves to the one
      // of the same name; a model removed without a successor takes its sets along (#254)
      const swap = await page.evaluate(() => {
        const { viewer, projects } = window.onlineIfc;
        const m = viewer.models.find((x) => (x.alignments || []).some((a) => a.name === 'Track'));
        const old = m.alignments, fresh = old.map((a) => ({ ...a }));
        const removed = (alignments) => viewer.dispatchEvent(Object.assign(new Event('modelremoved'), { model: { alignments } }));
        const shown = () => { document.querySelector('[data-action="station-sets"]').click(); const n = document.querySelector('#sset-pick').options.length; document.querySelector('#sset-dialog').close(); return n; };
        m.alignments = fresh; removed(old);
        const moved = shown();
        m.alignments = []; removed(fresh);
        const dropped = projects.ctx.getExtra().stationSets?.length || 0;
        m.alignments = old;
        return { moved, dropped };
      });
      check('cross-section set follows a replaced model and leaves with a removed one', swap.moved === 1 && swap.dropped === 0, JSON.stringify(swap));
      // the sets are also in the Section menu, under Cross section at station (#270)
      const fromSection = await page.evaluate(() => {
        const b = document.querySelector('[data-pop="section"] [data-action="plane-station"] + [data-action="station-sets"]');
        b?.click();
        const open = document.querySelector('#sset-dialog').open;
        document.querySelector('#sset-dialog').close();
        return open;
      });
      check('Section menu opens the cross-section sets (#270)', fromSection === true);
    }

    // ---------------------------------------------------------------- point cloud (XYZ made here)
    const lines = [];
    for (let i = 0; i < 2000; i++) lines.push(`${(i % 50) * 0.5} ${Math.floor(i / 50) * 0.5} ${Math.sin(i) * 0.2}`);
    await page.setInputFiles('#file-input', { name: 'smoke.xyz', mimeType: 'text/plain', buffer: Buffer.from(lines.join('\n')) });
    await page.waitForFunction(() => window.onlineIfc.viewer.clouds.length === 1);
    await idle(page);
    check('point cloud (XYZ) loads', await page.evaluate(() => window.onlineIfc.viewer.clouds[0].count) === 2000);
    {
      // a CSV from Excel in Danish settings: ';' between columns, ',' as the decimal sign (#189);
      // an ASCII PLY with float colours 0–1 (#193)
      const dk = (x) => x.toFixed(2).replace('.', ',');
      const csv = ['X;Y;Z', ...Array.from({ length: 500 }, (_, i) => `${dk(10 + (i % 25) * 0.5)};${dk(20 + Math.floor(i / 25) * 0.5)};${dk(1.25 + i * 0.001)}`)];
      const ply = ['ply', 'format ascii 1.0', 'element vertex 400', 'property float x', 'property float y', 'property float z',
        'property float red', 'property float green', 'property float blue', 'end_header',
        ...Array.from({ length: 400 }, (_, i) => `${i % 20} ${Math.floor(i / 20)} 0.5 0.8 0.4 0.2`)];
      await page.setInputFiles('#file-input', [{ name: 'smoke-dk.csv', mimeType: 'text/csv', buffer: Buffer.from(csv.join('\r\n')) }, { name: 'smoke.ply', mimeType: 'text/plain', buffer: Buffer.from(ply.join('\n')) }]);
      await page.waitForFunction(() => window.onlineIfc.viewer.clouds.length === 3);
      // one job per menu: Checks with the IDS editor, Terrain with terrain and cut/fill; COBie under Export;
      // Terrain → Terrain from a point cloud opens the cloud card's dialog, with a picker for the three clouds
      const menus = await page.evaluate(() => {
        const pop = (n) => document.querySelector(`.menu-pop[data-pop="${n}"]`);
        const acts = (n) => [...pop(n).querySelectorAll('.menu-item')].map((b) => b.dataset.action);
        document.querySelector('.menu-pop[data-pop="terrain"] [data-action="terrain"]').click();
        const sel = document.querySelector('#ter-cloud select');
        const r = { checks: acts('checks').join(','), terrain: acts('terrain').join(','), cobie: acts('export').includes('cobie') && !acts('data').includes('cobie'),
          open: document.querySelector('#terrain-dialog').open, options: sel?.options.length };
        sel.value = '1'; sel.dispatchEvent(new Event('change'));
        r.switched = document.querySelector('#ter-cloud select').value === '1' && document.querySelector('#terrain-dialog').open;
        document.querySelector('#terrain-dialog').close();
        return r;
      });
      check('menus: Checks with the IDS editor, Terrain with terrain and cut/fill; COBie under Export; terrain from the menu picks a cloud',
        /ids,ids-edit/.test(menus.checks) && /^terrain,volume/.test(menus.terrain) && menus.cobie && menus.open && menus.options === 3 && menus.switched, JSON.stringify(menus));
      // the menus fit without scrolling and every command has one home (the phone's ⋯ menu aside)
      const shape = { tall: [] };
      for (const name of await page.$$eval('.menu-btn', (bs) => bs.filter((b) => b.offsetParent && b.dataset.menu !== 'storeys').map((b) => b.dataset.menu))) {
        await page.$eval(`.menu-btn[data-menu="${name}"]`, (el) => el.click());
        const over = await page.$eval(`.menu-pop[data-pop="${name}"]`, (p) => p.scrollHeight - p.clientHeight);
        if (over > 1) shape.tall.push(`${name} +${over}px`);
        await page.keyboard.press('Escape');
      }
      shape.twice = await page.evaluate(() => {
        const acts = [...document.querySelectorAll('.menu-pop:not([data-pop="more"]) [data-action]')].map((b) => b.dataset.action + (b.dataset.settings || ''));
        return [...new Set(acts.filter((a, i) => acts.indexOf(a) !== i))];
      });
      check('menus: each fits on the screen without scrolling, no command in two menus', !shape.tall.length && !shape.twice.length, JSON.stringify(shape));
      const pc = await page.evaluate(() => {
        const { clouds } = window.onlineIfc.viewer;
        const c = clouds.find((x) => x.name === 'smoke-dk.csv'), p = clouds.find((x) => x.name === 'smoke.ply');
        const out = { csv: { count: c.count, rgb: !!c.rgb, min: c.min, max: c.max }, ply: { count: p.count, rgb: p.rgb && [...p.rgb.slice(0, 3)] } };
        for (const x of [c, p]) window.onlineIfc.viewer.removeCloud(x);
        return out;
      });
      const near = (a, b) => Math.abs(a - b) < 0.01;
      check('point cloud: a CSV with decimal commas and ";" is read as x;y;z (#189)', pc.csv.count === 500 && !pc.csv.rgb && near(pc.csv.min[0], 10) && near(pc.csv.max[0], 22) && near(pc.csv.max[1], 29.5) && near(pc.csv.min[2], 1.25) && near(pc.csv.max[2], 1.749), JSON.stringify(pc.csv));
      check('point cloud: an ASCII PLY with float colours is not black (#193)', pc.ply.count === 400 && JSON.stringify(pc.ply.rgb) === '[204,102,51]', JSON.stringify(pc.ply));
      // a COPC file whose root hierarchy page points to itself twice: fails with a message instead of looping (#197)
      const hs = 375, vlr = hs + 54, root = vlr + 160, cb = Buffer.alloc(root + 64), cv = new DataView(cb.buffer, cb.byteOffset, cb.length);
      cb.write('LASF', 0); cv.setUint16(94, hs, true); cv.setUint32(96, root, true); cv.setUint32(100, 1, true); cv.setUint8(104, 6); cv.setUint16(105, 30, true);
      cv.setBigUint64(247, 1000n, true); for (const o of [131, 139, 147]) cv.setFloat64(o, 0.01, true);
      cb.write('copc', hs + 2); cv.setUint16(hs + 18, 1, true); cv.setUint16(hs + 20, 160, true);
      cv.setFloat64(vlr + 24, 10, true); cv.setBigUint64(vlr + 40, BigInt(root), true); cv.setBigUint64(vlr + 48, 64n, true);
      for (const o of [root, root + 32]) { cv.setBigUint64(o + 16, BigInt(root), true); cv.setInt32(o + 24, 64, true); cv.setInt32(o + 28, -1, true); }
      await page.setInputFiles('#file-input', { name: 'loop.copc.laz', mimeType: 'application/octet-stream', buffer: cb });
      const copcErr = await page.waitForFunction(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent).find((x) => x.includes('loop.copc.laz')), null, { timeout: 20000 }).then((h) => h.jsonValue()).catch(() => '');
      check('COPC: a hierarchy page that points to itself fails with a message, not a hang (#197)', /Broken COPC hierarchy/.test(copcErr) && await page.evaluate(() => window.onlineIfc.viewer.clouds.length === 1), copcErr);
    }
    {
      // a long scan in time order, thinned: the grid's extent comes from the first rows; the points beyond it
      // must still be kept, spread along the whole line (#186)
      const { Sink } = await import('../src/pointsink.js');
      const N = 1e6, len = 10000, sampled = (len * 20000) / N, pad = sampled * 0.5 + 1;
      const sink = new Sink(1e5, N, [-pad, -2, -1, sampled + pad, 2, 1]);
      for (let i = 0; i < N; i++) sink.add((i * len) / N, Math.sin(i), Math.cos(i * 0.7) * 0.2);
      const r = sink.result('XYZ'), perKm = new Array(10).fill(0);
      for (let i = 0; i < r.count; i++) perKm[Math.min(9, Math.floor((r.positions[i * 3] + r.origin[0]) / 1000))]++;
      check('point cloud thinning: a 10 km scan keeps points along all of it, not only the sampled start', r.count === 1e5 && Math.min(...perKm) > 5000 && r.max[0] > 9900, perKm.join(' '));
    }
    {
      // meshes (#330): an OBJ with vertex colours, an OBJ with MTL and a texture, a PLY with faces – opened as models
      const zlib = await import('node:zlib');
      const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2; // 2×1 RGB: red | blue
      const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0, 0, 0, 255]))), chunk('IEND', Buffer.alloc(0))]);
      const objV = 'v 0 0 0 1 0 0\nv 1 0 0 1 0 0\nv 1 1 0 1 0 0\nv 0 1 0 0 0 1\nv 0 2 0 0 0 1\nv 1 2 0 0 0 1\nf 1 2 3\nf 4 5 6\n';
      const objT = 'mtllib tex.mtl\nv 0 0 1\nv 1 0 1\nv 0 1 1\nv 2 0 1\nv 2 1 1\nvt 0.1 0.5\nvt 0.2 0.5\nvt 0.1 0.6\nvt 0.9 0.5\nvt 0.8 0.6\nusemtl skin\nf 1/1 2/2 3/3\nf 2/4 4/4 5/5\n';
      const plyM = ['ply', 'format ascii 1.0', 'element vertex 4', 'property float x', 'property float y', 'property float z', 'element face 1', 'property list uchar int vertex_indices', 'end_header', '0 0 3', '1 0 3', '1 1 3', '0 1 3', '4 0 1 2 3'].join('\n');
      const before = await page.evaluate(() => window.onlineIfc.viewer.models.length);
      await page.setInputFiles('#file-input', [
        { name: 'vcol.obj', mimeType: 'text/plain', buffer: Buffer.from(objV) },
        { name: 'tex.obj', mimeType: 'text/plain', buffer: Buffer.from(objT) },
        { name: 'tex.mtl', mimeType: 'text/plain', buffer: Buffer.from('newmtl skin\nKd 0.5 0.5 0.5\nmap_Kd skin.png\n') },
        { name: 'skin.png', mimeType: 'image/png', buffer: png },
        { name: 'quad.ply', mimeType: 'text/plain', buffer: Buffer.from(plyM) },
      ]);
      await page.waitForFunction((n) => window.onlineIfc.viewer.models.length === n + 3, before, { timeout: 30000 }).catch(() => {});
      const ms = await page.evaluate(() => {
        const { viewer } = window.onlineIfc, out = {};
        for (const name of ['vcol.ifc', 'tex.ifc', 'quad.ifc']) {
          const m = viewer.models.find((x) => x.name === name);
          out[name] = m && { colours: m.buckets.map((b) => b.color.getHexString()).sort(), tris: m.buckets.reduce((n, b) => n + b.index.length / 3, 0), els: m.elementIds.size };
          if (m) viewer.removeModel(m);
        }
        out.clouds = viewer.clouds.map((c) => c.name);
        return out;
      });
      check('mesh: an OBJ with vertex colours opens as a model in its colours (#330)', ms['vcol.ifc']?.tris === 2 && ms['vcol.ifc'].els === 1 && JSON.stringify(ms['vcol.ifc'].colours) === '["0000ff","ff0000"]', JSON.stringify(ms['vcol.ifc']));
      check('mesh: an OBJ with MTL and texture takes its colours from the texture (#330)', ms['tex.ifc']?.tris === 2 && JSON.stringify(ms['tex.ifc'].colours) === '["0000ff","ff0000"]', JSON.stringify(ms['tex.ifc']));
      check('mesh: a PLY with faces opens as a mesh, not a point cloud (#330)', ms['quad.ifc']?.tris === 2 && !ms.clouds.includes('quad.ply'), JSON.stringify(ms));
      // PTX (#330): two scans, the second moved by its transform (10 m in x, turned 90° about z); 0 0 0 is no point
      const scan = (M) => ['2', '2', '0 0 0', '1 0 0', '0 1 0', '0 0 1', ...M, '1 0 0 0.5 10 20 30', '2 0 0 0.5 10 20 30', '0 0 0 0 0 0 0', '1 1 0 0.5 10 20 30'];
      const ptx = [...scan(['1 0 0 0', '0 1 0 0', '0 0 1 0', '0 0 0 1']), ...scan(['0 1 0 0', '-1 0 0 0', '0 0 1 0', '10 0 0 1'])].join('\r\n');
      await page.setInputFiles('#file-input', { name: 'two.ptx', mimeType: 'text/plain', buffer: Buffer.from(ptx) });
      await page.waitForFunction(() => window.onlineIfc.viewer.clouds.some((c) => c.name === 'two.ptx'), null, { timeout: 20000 }).catch(() => {});
      const ptc = await page.evaluate(() => {
        const { viewer } = window.onlineIfc, c = viewer.clouds.find((x) => x.name === 'two.ptx');
        if (c) viewer.removeCloud(c);
        return c && { count: c.count, scans: c.scans, min: c.min, max: c.max, rgb: !!c.rgb };
      });
      check('PTX: two scans land with their transforms, empty points skipped (#330)', ptc?.count === 6 && ptc.scans === 2 && ptc.rgb && JSON.stringify(ptc.min) === '[1,0,0]' && JSON.stringify(ptc.max) === '[10,2,0]', JSON.stringify(ptc));
      // Keep % (#330): a cloud over the point budget asks how much to keep; the estimate says when the budget caps it
      const N = 150000, big = Buffer.alloc(N * 12);
      for (let i = 0; i < N; i++) { big.writeFloatLE(i % 400, i * 12); big.writeFloatLE(Math.floor(i / 400), i * 12 + 4); big.writeFloatLE(0, i * 12 + 8); }
      const bigPly = Buffer.concat([Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${N}\nproperty float x\nproperty float y\nproperty float z\nend_header\n`), big]);
      await page.evaluate(() => localStorage.setItem('vispecta.pointBudget', '100000'));
      await page.setInputFiles('#file-input', { name: 'big.ply', mimeType: 'application/octet-stream', buffer: bigPly });
      await page.waitForSelector('#pc-keep', { timeout: 10000 }).catch(() => {});
      const keep = await page.evaluate(() => {
        const input = document.querySelector('#pc-keep'), note = () => document.querySelector('.pc-keep-dialog .muted').textContent;
        if (!input) return null;
        const first = input.value;
        input.value = '100'; input.dispatchEvent(new Event('input'));
        const capped = note();
        input.value = '20'; input.dispatchEvent(new Event('input'));
        const est = note();
        document.querySelector('#pc-keep-ok').click();
        return { first, capped, est };
      });
      await page.waitForFunction(() => window.onlineIfc.viewer.clouds.some((c) => c.name === 'big.ply'), null, { timeout: 20000 }).catch(() => {});
      const kept = await page.evaluate(() => {
        localStorage.removeItem('vispecta.pointBudget');
        const { viewer } = window.onlineIfc, c = viewer.clouds.find((x) => x.name === 'big.ply');
        if (c) viewer.removeCloud(c);
        return c && { count: c.count, total: c.total };
      });
      check('point cloud: Keep % asks for a cloud over the budget and keeps that share (#330)', keep?.first === '66' && /100[.,\s]?000/.test(keep.capped) && /30[.,\s]?000/.test(keep.est) && kept?.total === N && kept.count <= 30000 && kept.count > 25000, JSON.stringify({ keep, kept }));
    }

    // ---------------------------------------------------------------- tabs
    for (const tab of ['tree', 'classes', 'filters', 'issues', 'views', 'models']) {
      await page.click(`.tab[data-tab="${tab}"]`);
      await page.waitForTimeout(250);
    }
    check('tabs open (structure, classes, filters, issues, views)', true);

    // ---------------------------------------------------------------- property index for filters (#61)
    await page.click('.tab[data-tab="filters"]');
    await page.evaluate(() => [...document.querySelectorAll('#tab-filters button')].find((b) => b.classList.contains('primary'))?.click());
    await page.waitForFunction(() => document.querySelector('#tab-filters select'), null, { timeout: 120000 });
    const pidx = await page.evaluate(() => {
      const v = window.onlineIfc.viewer;
      let n = 0, ok = true;
      for (const m of v.models) {
        if (!m._pindex) return { ok: false, n };
        for (const [id, o] of m._pindex.data) {
          const q = m.computeQuantities(id), vol = o['calc:volume'];
          if (q && vol !== Math.round(q.volume * 1000) / 1000) ok = false;
          if (Object.keys(o).some((k) => k.startsWith('calc:'))) ok = false; // worked out when read, not stored
          n++;
        }
      }
      return { ok, n };
    });
    check('filters: property index with quantities worked out when read', pidx.ok && pidx.n > 300, `${pidx.n} elements`);
    // ---------------------------------------------------------------- COBie (#347): the house as COBie 2.4 sheets, empty required cells marked, Excel and HTML
    await page.evaluate(() => document.querySelector('[data-action="cobie"]').click());
    await page.waitForSelector('#cobie-dialog[open] #cobie-table');
    const cobieUi = await page.evaluate(() => {
      const sel = document.querySelector('#cobie-sheet');
      sel.value = String([...sel.options].findIndex((o) => o.textContent.startsWith('Space ')));
      sel.dispatchEvent(new Event('change'));
      const head = [...document.querySelectorAll('#cobie-table th')].map((x) => x.textContent);
      return { sheets: sel.options.length, head: head.slice(0, 6).join('|'), rows: [...document.querySelectorAll('#cobie-table tbody tr')].map((r) => r.cells[0].textContent), miss: document.querySelectorAll('#cobie-table td.miss').length };
    });
    const [cbX] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('#cobie-xlsx').click())]);
    const cbFf = await import('fflate');
    const cbz = cbFf.unzipSync(new Uint8Array(fs.readFileSync(await cbX.path())));
    const cbWb = cbFf.strFromU8(cbz['xl/workbook.xml']);
    const cbSheet = (n) => cbFf.strFromU8(cbz[`xl/worksheets/sheet${n}.xml`]);
    const [cbH] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('#cobie-html').click())]);
    const cbHtml = fs.readFileSync(await cbH.path(), 'utf8');
    await page.evaluate(() => document.querySelector('#cobie-dialog').close());
    const cobie = {
      ui: cobieUi,
      names: [...cbWb.matchAll(/<sheet name="([^"]+)"/g)].map((x) => x[1]).join(','),
      zone: /house - living space/.test(cbSheet(5)) && /living room,entry hall/.test(cbSheet(5)),
      system: /house - chimney flue/.test(cbSheet(8)),
      facility: /Single-family house/.test(cbSheet(2)) && /E-AAA:Single-family house/.test(cbSheet(2)) && /meters/.test(cbSheet(2)),
      marked: /<c r="A1" t="inlineStr" s="2">/.test(cbSheet(4)) && /s="3"\/>/.test(cbSheet(4)),
      html: /<th class="req">Name<\/th>/.test(cbHtml) && /class="miss"/.test(cbHtml) && /living room/.test(cbHtml),
    };
    check('COBie: the house sample as COBie 2.4 sheets, empty required cells marked, in Excel and HTML',
      cobie.names === 'Contact,Facility,Floor,Space,Zone,Type,Component,System' && cobie.ui.sheets === 8 && cobie.ui.head === 'Name *|CreatedBy *|CreatedOn *|Category *|FloorName *|Description *'
      && cobie.ui.rows.includes('living room') && cobie.ui.rows.includes('entry hall') && cobie.ui.miss > 0 && cobie.zone && cobie.system && cobie.facility && cobie.marked && cobie.html, JSON.stringify(cobie));
    // the Filters tab has the selection bar too: what the filter selected is counted there, and cleared with one click
    await page.evaluate(() => { const v = document.querySelector('#filters .rule input'); v.value = 'IfcSlab'; v.dispatchEvent(new Event('input')); });
    await page.waitForTimeout(300);
    await page.evaluate(() => [...document.querySelectorAll('#filters .flt-btns .btn.primary')].at(-1).click());
    const fsel = await page.evaluate(() => ({ count: document.querySelector('#tab-filters .sel-count').textContent, clear: getComputedStyle(document.querySelector('#tab-filters .sel-clear')).display !== 'none' }));
    await page.click('#tab-filters .sel-clear');
    const fclr = await page.evaluate(() => ({ n: [...window.onlineIfc.state.selection.values()].reduce((a, q) => a + q.size, 0), count: document.querySelector('#tab-filters .sel-count').textContent, clear: getComputedStyle(document.querySelector('#tab-filters .sel-clear')).display !== 'none' }));
    check('filters: the selection is shown and cleared in the tab itself', /^\d+ selected$/.test(fsel.count) && fsel.clear && fclr.n === 0 && fclr.count === 'Nothing selected' && !fclr.clear, `${fsel.count} → ${fclr.count}`);
    // ---------------------------------------------------------------- accessibility (#62): axe-core, WCAG 2.2 A/AA
    await page.click('.tab[data-tab="models"]');
    // evaluated by the test driver, not as a <script>: the page's Content Security Policy (#64) allows no inline scripts
    await page.evaluate(fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8'));
    const axe = await page.evaluate(async () => {
      const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target.join(' ')}`);
    });
    check('accessibility: no serious WCAG 2.2 AA violations (axe-core)', axe.length === 0, axe.slice(0, 3).join(' | '));
    // the menus and tabs by keyboard
    await page.focus('.menu-btn[data-menu="view"]');
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitem');
    await page.keyboard.press('Escape');
    await page.focus('.tab[data-tab="models"]');
    await page.keyboard.press('ArrowRight');
    const kb = await page.evaluate(() => ({ menu: document.querySelector('.menu-btn[data-menu="view"]').getAttribute('aria-expanded'), tab: document.activeElement.dataset.tab, sel: document.activeElement.getAttribute('aria-selected') }));
    check('menus and tabs work with the keyboard', kb.menu === 'false' && kb.tab === 'tree' && kb.sel === 'true', JSON.stringify(kb));
    await page.click('.tab[data-tab="models"]');

    // ---------------------------------------------------------------- bad files (#54)
    const bridge = fs.readFileSync(path.join(DIST, 'samples/simple-scene/Infra-Bridge.ifc'));
    const before = (await toasts(page)).length;
    await page.setInputFiles('#file-input', [
      { name: 'empty.ifc', mimeType: 'application/x-step', buffer: Buffer.alloc(0) },
      { name: 'notes.ifc', mimeType: 'application/x-step', buffer: Buffer.from('These are my notes, not a model.\n') },
      { name: 'cut-off.ifc', mimeType: 'application/x-step', buffer: bridge.subarray(0, Math.floor(bridge.length * 0.6)) },
    ]);
    await idle(page);
    await page.waitForTimeout(500);
    const msgs = (await toasts(page)).slice(before);
    check('empty file: a clear message', msgs.some((m) => /empty\.ifc/.test(m) && /not an IFC file/i.test(m)), msgs.find((m) => /empty\.ifc/.test(m)) || 'no message');
    check('text file: a clear message', msgs.some((m) => /notes\.ifc/.test(m) && /not an IFC file/i.test(m)), msgs.find((m) => /notes\.ifc/.test(m)) || 'no message');
    check('cut-off IFC: reported as incomplete', msgs.some((m) => /cut-off\.ifc/.test(m) && /incomplete/i.test(m)), msgs.find((m) => /cut-off\.ifc/.test(m)) || 'no message');

    // ---------------------------------------------------------------- GPU uploads (code review): colours and selection
    // Fades and highlights borrow the vertex buffers of their bucket; freeing them must not make the
    // bucket upload its vertices again. Uploads of the buckets' own vertex arrays are counted.
    const gpu = await page.evaluate(async () => {
      const v = window.onlineIfc.viewer;
      const gl = v.renderer.getContext();
      const mine = new Set();
      for (const m of v.models) for (const b of m.buckets) { mine.add(b.positions); mine.add(b.normals); }
      let bytes = 0;
      const orig = gl.bufferData;
      gl.bufferData = function (target, data, ...rest) { if (mine.has(data)) bytes += data.byteLength; return orig.call(this, target, data, ...rest); };
      const frame = () => new Promise((r) => { v.renderFrame(); setTimeout(r, 50); });
      const m = [...v.models].sort((a, b) => b.elementIds.size - a.elementIds.size)[0];
      const ids = [...m.elementIds];
      const out = {};
      for (const round of [0, 1, 2]) {
        m.setElementColors(new Map(ids.filter((_, i) => i % 3 === 0).map((id) => [id, round % 2 ? 0x3366cc : 0xcc3333])));
        await frame();
        if (round === 0) bytes = 0; // the first round may draw new meshes; then nothing more
      }
      out.colours = bytes;
      bytes = 0;
      for (const id of ids.slice(0, 5)) { m.setSelection([id], v.highlightMaterial); await frame(); }
      out.selection = bytes;
      m.setSelection([], null); m.setElementColors(new Map()); await frame();
      gl.bufferData = orig;
      return out;
    });
    check('colours and selection do not upload the vertex buffers again', gpu.colours === 0 && gpu.selection === 0, `colours ${gpu.colours} B, selection ${gpu.selection} B`);
    // the depth shading target (EDL) is freed when it is not used
    const edl = await page.evaluate(() => {
      const v = window.onlineIfc.viewer, was = v.edl;
      v.edl = true; v.renderFrame(); const on = !!v._edl;
      const tex = v._edl?.target.texture;
      const format = `${tex?.type === 1009 ? 'uint8' : tex?.type}/${tex?.colorSpace}`; // UnsignedByteType, sRGB
      v.edl = false; v.renderFrame(); const off = !v._edl;
      v.edl = was;
      return { on, off, format };
    });
    check('EDL render target: 8-bit sRGB, freed when depth shading is off', edl.on && edl.off && edl.format === 'uint8/srgb', JSON.stringify(edl));
    // an idle view is not drawn again and again – also in the tail of the controls' damping after a
    // turn, which shrinks by 15 % a frame but never quite reaches 0 (compared exactly, that drew the
    // view without end) – and a change without any input, or a move of a pixel, still is drawn
    const redraw = await page.evaluate(async () => {
      const v = window.onlineIfc.viewer, orig = v.renderFrame.bind(v);
      let n = 0;
      v.renderFrame = (...a) => { if (!a.length) n++; return orig(...a); }; // frames of the render loop (not pictures for autosave)
      await new Promise((r) => setTimeout(r, 1500)); // settle
      // a turn too small to see (1e-9 rad) left in the damping (OrbitControls' own state)
      v.controls._sphericalDelta.theta = 1e-9;
      await new Promise((r) => setTimeout(r, 250));
      n = 0;
      await new Promise((r) => setTimeout(r, 3000));
      const idle = n;
      n = 0;
      const m = v.models[0];
      m.setColor(0xff0000); // no input event: the model asks for the frame itself
      await new Promise((r) => setTimeout(r, 300));
      const changed = n;
      m.setColor(null);
      // a camera moved by about a pixel is drawn again (a thousandth of its distance to the target)
      await new Promise((r) => setTimeout(r, 300));
      n = 0;
      const px = v.camera.position.distanceTo(v.controls.target) * 1e-3;
      v.camera.position.x += px; v.controls.target.x += px;
      await new Promise((r) => setTimeout(r, 300));
      const nudged = n;
      v.renderFrame = orig;
      return { idle, changed, nudged };
    });
    // (at most the safety-net frame, every 5 s; it was one every 0.5 s, and in the damping tail every frame)
    check('idle view not redrawn, also in the tail of the damping; a change and a move of a pixel still are', redraw.idle <= 1 && redraw.changed > 0 && redraw.nudged > 0, JSON.stringify(redraw));
    // the section planes as see-through sheets: off by default, remembered when turned on
    const helpers = await page.evaluate(() => {
      const v = window.onlineIfc.viewer, cb = document.querySelector('#plane-helpers');
      const before = { box: cb.checked, viewer: v.showPlaneHelpers };
      const e = v.addPlane('x');
      const hidden = !e.helper.visible;
      v.setPlaneHighlight(e); const pointed = !e.helper.visible; v.setPlaneHighlight(null);
      cb.checked = true; cb.dispatchEvent(new Event('change'));
      const on = e.helper.visible, stored = localStorage.getItem('onlineifc.planeHelpers');
      cb.checked = false; cb.dispatchEvent(new Event('change'));
      v.removePlane(e);
      return { ...before, hidden, pointed, on, stored, after: localStorage.getItem('onlineifc.planeHelpers') };
    });
    check('section planes not shown as sheets by default, also not the one of the section window; the choice is remembered',
      !helpers.box && !helpers.viewer && helpers.hidden && helpers.pointed && helpers.on && helpers.stored === '1' && helpers.after === '0', JSON.stringify(helpers));
    // a default section plane lies in the middle of the models, not of the point cloud (noise points lifted it above them)
    const mid = await page.evaluate(() => {
      const v = window.onlineIfc.viewer, b = v.sceneBox({ clouds: false }), e = v.addPlane('y');
      const pos = v.getPlanePos(e); v.removePlane(e);
      return { pos, min: b.min.y, max: b.max.y };
    });
    check('default plan section lies within the models', mid.pos >= mid.min && mid.pos <= mid.max, JSON.stringify(mid));
    // the Python runtime override (localStorage): only https: or this site, and shown in the About dialog
    const about = async () => {
      await page.evaluate(() => document.querySelector('[data-action="about"]').click());
      await page.waitForSelector('#about-dialog[open]');
      const text = await page.evaluate(() => document.querySelector('#about-version').textContent);
      await page.evaluate(() => document.querySelector('#about-dialog').close());
      return text;
    };
    await page.evaluate(() => localStorage.setItem('onlineifc.python', JSON.stringify({ pyodideBase: 'http://mirror.example.com/pyodide/', packages: ['numpy', 'x; import os'] })));
    const pyBad = await about();
    await page.evaluate(() => localStorage.setItem('onlineifc.python', JSON.stringify({ pyodideBase: 'https://mirror.example.com/pyodide/' })));
    const pyOk = await about();
    await page.evaluate(() => localStorage.removeItem('onlineifc.python'));
    const pyNone = await about();
    const gh = await page.evaluate(() => { const a = document.querySelector('#about-github'); return a && a.href === 'https://github.com/vispecta-app/vispecta' && a.target === '_blank' && /noopener/.test(a.rel) && a.textContent.trim().length > 0; });
    check('About dialog has a GitHub button to the repository', gh);
    check('Python override: http: and odd package names ignored, an override shown', /ignored \(pyodideBase, packages\)/.test(pyBad) && /another source.*mirror\.example\.com/.test(pyOk) && !/override/i.test(pyNone), `${pyBad.slice(-120)} | ${pyOk.slice(-80)}`);

    // ---------------------------------------------------------------- BCF and workspace files from others (code review)
    const { zipSync, strToU8, strFromU8 } = await import('fflate');
    const markup = (title) => strToU8(`<?xml version="1.0" encoding="UTF-8"?><Markup><Topic Guid="0b6c8e7a-0000-4000-8000-00000000000${title.length % 10}" TopicType="Issue" TopicStatus="Open"><Title>${title}</Title><CreationDate>2026-01-01T00:00:00Z</CreationDate><CreationAuthor>smoke</CreationAuthor></Topic></Markup>`);
    const version = strToU8('<?xml version="1.0"?><Version VersionId="2.1"/>');
    const zeros = (mb) => new Uint8Array(mb * 1024 * 1024);
    const bcfOk = zipSync({ 'bcf.version': version, 'a/markup.bcf': markup('Smoke BCF'), 'a/unused.bin': [zeros(80), { level: 9 }] });
    const bcfBomb = zipSync({ 'bcf.version': version, 'b/markup.bcf': markup('Bomb'), 'b/snapshot.png': [zeros(60), { level: 9 }] });
    const tBcf = (await toasts(page)).length;
    await page.setInputFiles('#file-input', { name: 'ok.bcfzip', mimeType: 'application/zip', buffer: Buffer.from(bcfOk) });
    await page.waitForTimeout(800);
    await page.setInputFiles('#file-input', { name: 'bomb.bcfzip', mimeType: 'application/zip', buffer: Buffer.from(bcfBomb) });
    await page.waitForTimeout(800);
    const bcfMsgs = (await toasts(page)).slice(tBcf);
    const bcfTopics = await page.evaluate(() => window.onlineIfc.views.ctx.issues.topics.map((x) => x.title));
    check('BCF: other files in the archive are not unpacked', bcfTopics.includes('Smoke BCF'), bcfTopics.join(', '));
    check('BCF: an entry that unpacks to too much is refused', !bcfTopics.includes('Bomb') && bcfMsgs.some((m) => /too large/i.test(m)), bcfMsgs.at(-1) || 'no message');
    // the same issue comes back with an answer
    const reply = strToU8(strFromU8(markup('Smoke BCF')).replace('TopicStatus="Open"', 'TopicStatus="Closed"').replace('</CreationAuthor>', '</CreationAuthor><ModifiedDate>2026-02-01T00:00:00Z</ModifiedDate>')
      .replace('</Topic>', '</Topic><Comment Guid="0b6c8e7a-0000-4000-8000-0000000000aa"><Date>2026-02-01T00:00:00Z</Date><Author>other</Author><Comment>Answer</Comment></Comment><Comment><Date>2026-02-02T00:00:00Z</Date><Author>other</Author><Comment>No Guid</Comment></Comment>'));
    const bcfReply = { name: 'reply.bcfzip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'bcf.version': version, 'a/markup.bcf': reply })) };
    for (let i = 0; i < 2; i++) { await page.setInputFiles('#file-input', bcfReply); await page.waitForTimeout(800); }
    const answered = await page.evaluate(() => window.onlineIfc.issues.topics.filter((x) => x.title === 'Smoke BCF').map((x) => `${x.status}: ${x.comments.map((c) => c.text)}`).join(' | '));
    check('BCF: an answer to a known issue is taken in, once (also a comment without a Guid)', answered === 'Closed: Answer,No Guid', answered);
    const wsBad = {
      app: 'Vispecta', format: 'workspace', version: 1,
      views: [{ id: 'smoke-v1', name: 'From a file', viewpoint: {}, thumb: 'javascript:alert(1)' }, { id: 5 }, 'junk', { id: 'smoke-v2', name: 'No viewpoint' }],
      issues: [{ guid: 'smoke-ws-1', title: 'From a workspace', viewpoints: [{ _url: 'javascript:alert(1)', snapshot: '!!not base64' }] }, 'junk', { title: 'no guid' }],
      clouds: {}, models: 'x',
    };
    await page.setInputFiles('#file-input', { name: 'other.vispecta.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(wsBad)) });
    await page.waitForTimeout(800);
    await page.click('.tab[data-tab="issues"]');
    await page.waitForTimeout(300);
    const ws = await page.evaluate(() => {
      const vs = window.onlineIfc.views, tp = vs.ctx.issues.topics.find((x) => x.guid === 'smoke-ws-1');
      return {
        views: vs.views.filter((x) => String(x.id).startsWith('smoke') || x.id === 5).map((x) => `${x.id}:${x.thumb}`),
        topic: !!tp, url: tp?.viewpoints[0]?._url ?? null, snap: tp?.viewpoints[0]?.snapshot ?? null,
        js: [...document.querySelectorAll('img')].some((i) => i.getAttribute('src')?.startsWith('javascript:')),
      };
    });
    check('workspace from a file: only well-formed parts are taken', ws.views.join() === 'smoke-v1:null' && ws.topic && !ws.url && !ws.snap && !ws.js, JSON.stringify(ws));

    // ---------------------------------------------------------------- copy a property set (to the project, sites, another model)
    const cpSrc = await page.evaluate(async () => {
      const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === 'Building-Architecture.ifc');
      for (const id of m.elementIds) {
        const sec = (await m.getElementData(id)).sections.find((q) => q.psetId && !q.isType && q.rows.length > 1);
        if (sec) return { id, pset: sec.psetName, rows: sec.rows.map((r) => `${r[0]}=${r[1]}`) };
      }
      return null;
    });
    await page.evaluate((id) => {
      const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === 'Building-Architecture.ifc');
      v.dispatchEvent(Object.assign(new Event('pick'), { hit: { model: m, id }, originalEvent: { clientX: 0, clientY: 0 } }));
    }, cpSrc.id);
    await page.click('.tab[data-tab="models"]');
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('e');
    await page.waitForSelector('#props .sec-copy');
    // the GUID copy button keeps its width when it says "Copied", and goes back by itself (#223)
    const copyBtn = await page.evaluate(async () => {
      navigator.clipboard.writeText = async () => {};
      const b = document.querySelector('#props .guid-copy');
      const w0 = b.getBoundingClientRect().width;
      b.click();
      const r = { w0, w1: b.getBoundingClientRect().width, done: b.classList.contains('done') };
      r.back = await new Promise((res) => setTimeout(() => res(!b.classList.contains('done')), 1700));
      return r;
    });
    check('GUID copy button keeps its width and returns to "Copy" (#223)', copyBtn.done && copyBtn.back && Math.abs(copyBtn.w0 - copyBtn.w1) < 0.5, JSON.stringify(copyBtn));
    await page.evaluate((name) => [...document.querySelectorAll('#props details.sec')].find((d) => d.querySelector('summary span').textContent === name).querySelector('.sec-copy').click(), cpSrc.pset);
    await page.waitForSelector('#copy-pset-dialog[open]');
    await page.evaluate(() => { for (const o of document.querySelectorAll('#cp-target option')) o.selected = /^(IfcProject|IfcSite) /.test(o.textContent.replace(/\u00a0/g, ' ').trim()); document.querySelector('#cp-target').dispatchEvent(new Event('change')); });
    const cpWarn = await page.$eval('#copy-pset-dialog .warn', (w) => !w.hidden);
    await page.click('#copy-pset-dialog .dialog-btns .btn');
    await page.waitForSelector('#copy-pset-dialog', { state: 'detached' });
    const cp = await page.evaluate(async (src) => {
      const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === 'Building-Architecture.ifc'), other = v.models.find((x) => x.name === 'Infra-Road.ifc');
      const rows = async (mm, id) => (await mm.getElementData(id)).sections.find((q) => q.psetName === src.pset)?.rows.map((r) => `${r[0]}=${r[1]}`) || null;
      const sites = []; const walk = (n) => { if (String(n.type).toUpperCase() === 'IFCSITE') sites.push(n.expressID); for (const c of n.children || []) walk(c); }; walk(m.tree);
      const project = await rows(m, m.tree.expressID), site = await rows(m, sites[0]);
      // a second time: into the existing sets (merged), and into another model's project
      const again = m.copyPropertySet({ model: m, psetId: (await m.getElementData(src.id)).sections.find((q) => q.psetName === src.pset).psetId }, src.pset, [m.tree.expressID]);
      const cross = other.copyPropertySet({ model: m, psetId: (await m.getElementData(src.id)).sections.find((q) => q.psetName === src.pset).psetId }, 'Copied', [other.tree.expressID]);
      const otherRows = (await other.getElementData(other.tree.expressID)).sections.find((q) => q.psetName === 'Copied')?.rows.length || 0;
      // saved and opened again: the project still has it
      const bytes = await m.getBytes();
      const before = v.models.length;
      await window.onlineIfc.openFiles([new File([bytes], 'copied-pset.ifc')]);
      const re = v.models.length > before ? v.models.at(-1) : null;
      const reRows = re ? await rows(re, re.tree.expressID) : null;
      if (re) v.removeModel(re);
      return { sites: sites.length, project, site, again: { merged: again.merged, created: again.created }, cross: { created: cross.created, rows: otherRows }, reopened: reRows };
    }, cpSrc);
    const same = (a) => JSON.stringify(a) === JSON.stringify(cpSrc.rows);
    check('copy a property set to IfcProject and IfcSite (Pset_ warning shown)', cpWarn && same(cp.project) && same(cp.site) && cp.sites >= 1, `${cpSrc.pset}: ${JSON.stringify({ project: !!cp.project, site: !!cp.site, sites: cp.sites })}`);
    check('copy again merges; into another model; kept when saved and opened again', cp.again.merged === 1 && cp.again.created === 0 && cp.cross.created === 1 && cp.cross.rows === cpSrc.rows.length && same(cp.reopened), JSON.stringify({ again: cp.again, cross: cp.cross, reopened: !!cp.reopened }));
    // quantities: a length property of models in mm is summed in metres, and the column says so
    const qtoKey = await page.evaluate(async () => {
      const { viewer, state } = window.onlineIfc;
      if (viewer.models.some((m) => m.units?.LENGTHUNIT !== 'mm')) return null;
      // the dialog sums the selection when there is one, else what is visible: the length key most of those have
      const sel = state.selection.size > 0, sums = new Map();
      for (const m of viewer.models) {
        const ix = await m.buildPropertyIndex();
        const ids = sel ? state.selection.get(m) || [] : m.visible ? [...m.elementIds].filter((id) => !m.hidden.has(id)) : [];
        for (const id of ids) for (const [k, v] of Object.entries(ix.data.get(id) || {})) if (typeof v === 'number' && ix.keys.get(k)?.unit === 'LENGTHUNIT') sums.set(k, (sums.get(k) || 0) + v);
      }
      const best = [...sums].sort((a, b) => b[1] - a[1])[0];
      return best ? { k: best[0], raw: best[1] } : null;
    });
    let qtoMm = null;
    if (qtoKey) {
      await page.keyboard.press('q');
      await page.waitForSelector('#qto-dialog[open]');
      qtoMm = await page.evaluate((k) => {
        const d = document.querySelector('#qto-dialog'), sel = [...d.querySelectorAll('.qto-controls select')].filter((x) => [...x.options].some((o) => o.value === k)).at(-1);
        sel.value = k; sel.dispatchEvent(new Event('change'));
        const d2 = document.querySelector('#qto-dialog'), head = [...d2.querySelectorAll('thead th')].at(-1).textContent, cell = [...d2.querySelectorAll('tfoot td')].at(-1).textContent;
        const r = { head, sum: +cell.replace(/,/g, '') };
        sel.value = ''; sel.dispatchEvent(new Event('change'));
        d2.close();
        return r;
      }, qtoKey.k);
    }
    check('quantities: a length in mm models is summed in metres', !qtoKey || (/\(m\)/.test(qtoMm.head) && Math.abs(qtoMm.sum - qtoKey.raw / 1000) <= Math.max(0.001, qtoKey.raw / 1e6)), JSON.stringify({ qtoKey, qtoMm }));
    // a length copied from a model in mm to one in m is converted (5000 mm -> 5 m), not taken as 5000 m
    const cpUnits = await page.evaluate(async () => {
      const ms = window.onlineIfc.viewer.models.filter((x) => x.copyPropertySet && x.units?.LENGTHUNIT === 'mm');
      if (ms.length < 2) return { why: 'two models in mm' };
      const [src, dst] = ms, sPos = src.editPos, dPos = dst.editPos, units = dst.units;
      src.addPropertySet([src.tree.expressID], 'Smoke units', [{ name: 'Span', type: 'IFCLENGTHMEASURE', value: '5000' }]);
      const psetId = (await src.getElementData(src.tree.expressID)).sections.find((q) => q.psetName === 'Smoke units').psetId;
      dst.units = { ...units, LENGTHUNIT: 'm' };
      try {
        dst.copyPropertySet({ model: src, psetId }, 'Smoke units', [dst.tree.expressID]);
        const row = (await dst.getElementData(dst.tree.expressID)).sections.find((q) => q.psetName === 'Smoke units')?.rows.find((r) => r[0] === 'Span');
        return { got: row?.[1] };
      } finally { dst.units = units; dst.rewindEdits(dPos); src.rewindEdits(sPos); }
    });
    check('copy a property set to a model in other units: a length is converted', parseFloat(cpUnits.got) === 5 && / m$/.test(cpUnits.got), JSON.stringify(cpUnits));
    // ---------------------------------------------------------------- standard property set from a template, undo and redo (#343)
    await page.waitForSelector('#std-pset-btn');
    await page.click('#std-pset-btn');
    await page.waitForSelector('#std-pset-dialog[open] #sp-set option');
    const sp = await page.evaluate(() => {
      const d = document.querySelector('#std-pset-dialog'), list = d.querySelector('#sp-set');
      const names = [...list.options].map((o) => o.value && o.textContent);
      const want = names.find((n) => /^Pset_\w+Common$/.test(n)) || names[0];
      list.value = [...list.options].find((o) => o.textContent === want).value;
      list.dispatchEvent(new Event('change'));
      // a text or number field and a yes/no or enumeration field
      const rows = [...d.querySelectorAll('.sp-props tr')];
      const text = rows.find((r) => r.querySelector('input[type=text]') && /Label|Identifier|Text/.test(r.cells[3].textContent));
      const pick = rows.find((r) => r.querySelector('select'));
      text.querySelector('input[type=text]').value = 'Smoke-343';
      text.querySelector('input[type=text]').dispatchEvent(new Event('input'));
      const sel = pick.querySelector('select'); sel.value = sel.options[1].value; sel.dispatchEvent(new Event('change'));
      return { n: names.length, pset: want, text: text.cells[1].textContent, pick: pick.cells[1].textContent, pickValue: sel.value };
    });
    // a length field says the unit it is typed in (the simple scene is in mm)
    const spUnit = await page.evaluate(() => {
      const [m] = [...window.onlineIfc.state.selection][0];
      const ph = [...document.querySelectorAll('#std-pset-dialog .sp-props input[type=text]')].map((i) => i.placeholder).filter((x) => /Length/.test(x));
      return { unit: m.unitOf('IfcPositiveLengthMeasure'), ph };
    });
    check('standard property set: a length field names the model unit', spUnit.unit === 'mm' && spUnit.ph.every((x) => x.endsWith('(mm)')), JSON.stringify(spUnit));
    await page.click('#sp-run');
    await page.waitForSelector('#std-pset-dialog', { state: 'detached' });
    const spRows = () => page.evaluate(async (pset) => {
      const st = window.onlineIfc.state, [m, set] = [...st.selection][0];
      const sec = (await m.getElementData([...set][0])).sections.find((q) => q.psetName === pset && !q.isType);
      return sec ? sec.rows.map((r) => `${r[0]}=${r[1]}`).join('|') : '';
    }, sp.pset);
    const spAdded = await spRows();
    await page.waitForTimeout(400);
    await page.click('#undo-btn');
    const spUndone = await spRows();
    // a line deleted by undo is gone from every list of its type (web-ifc still lists it)
    const spIndex = await page.evaluate(async () => { try { for (const [m] of window.onlineIfc.state.selection) await m.buildPropertyIndex(); return 'ok'; } catch (e) { return e.message; } });
    await page.click('#redo-btn');
    const spRedone = await spRows();
    check('standard property set added from a template, undone and redone (#343)',
      sp.n > 0 && spAdded.includes(`${sp.text}=Smoke-343`) && spAdded.includes(`${sp.pick}=`) && !spUndone.includes('Smoke-343') && spIndex === 'ok' && spRedone === spAdded,
      JSON.stringify({ sp, spAdded, spUndone, spIndex, spRedone }));
    // an edit while the property index is being built: that index is not taken for the edited model
    const idxRace = await page.evaluate(async () => {
      const m = window.onlineIfc.viewer.models.find((x) => x.name === 'Infra-Landscaping.ifc'), api = m.api;
      const ids = api.GetLineIDsWithType(m.modelID, api.GetTypeCodeFromName('IFCPROPERTYSINGLEVALUE'));
      const pos = m.editPos;
      m._pindex = null;
      const building = m.buildPropertyIndex();
      m.setPropertyValue(ids.get(0), '12.5');
      const first = await building, again = await m.buildPropertyIndex();
      m.rewindEdits(pos);
      return { stale: first.version !== m.version - 1, rebuilt: again !== first };
    });
    check('property index: an edit made while it is built makes it build again', idxRace.stale && idxRace.rebuilt, JSON.stringify(idxRace));
    // ---------------------------------------------------------------- standard quantity set with calculated values, undo (#343 part 2)
    const sqRead = (name) => page.evaluate(async (name) => {
      const [m, set] = [...window.onlineIfc.state.selection][0], id = [...set][0];
      const sec = (await m.getElementData(id)).sections.find((q) => q.psetName === name && q.kind === 'qto');
      const q = m.computeQuantities(id);
      const text = new TextDecoder().decode(await m.getBytes());
      return { rows: sec ? Object.fromEntries(sec.rows.map((r) => [r[0], parseFloat(r[1])])) : null, calc: q && { volume: q.volume, length: q.length }, inFile: text.includes(`IFCELEMENTQUANTITY(`) && text.includes(`'${name}'`) };
    }, name);
    await page.click('#std-pset-btn');
    await page.waitForSelector('#std-pset-dialog[open] #sp-set option');
    const sq = await page.evaluate(() => {
      const d = document.querySelector('#std-pset-dialog'), list = d.querySelector('#sp-set');
      const opt = [...list.options].find((o) => /^Qto_/.test(o.textContent));
      if (!opt) return null;
      list.value = opt.value;
      list.dispatchEvent(new Event('change'));
      const rows = [...d.querySelectorAll('.sp-props tr')];
      const calc = rows.filter((r) => r.querySelector('input[type=checkbox]').checked).map((r) => r.cells[1].textContent);
      // a quantity without a calculated value needs one typed: ticked and empty, the button is off
      const other = rows.find((r) => !r.querySelector('input[type=checkbox]').checked);
      let blocked = null;
      if (other) {
        other.querySelector('input[type=checkbox]').click();
        blocked = d.querySelector('#sp-run').disabled;
        const inp = other.querySelector('input[type=text]'); inp.value = '7'; inp.dispatchEvent(new Event('input'));
      }
      return { qto: opt.textContent, calc, typed: other?.cells[1].textContent || null, blocked, runOff: d.querySelector('#sp-run').disabled };
    });
    const sqBefore = sq ? await sqRead(sq.qto) : null; // the element may have the set already: undo brings it back
    if (sq) {
      await page.click('#sp-run');
      await page.waitForSelector('#std-pset-dialog', { state: 'detached' });
    }
    const sqAdded = sq ? await sqRead(sq.qto) : null;
    await page.waitForTimeout(400);
    if (sq) await page.click('#undo-btn');
    const sqUndone = sq ? await sqRead(sq.qto) : null;
    if (sq) await page.click('#redo-btn');
    const sqRedone = sq ? await sqRead(sq.qto) : null;
    if (sq) await page.click('#undo-btn');
    const nearQ = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b));
    const sqVol = sqAdded?.rows && Object.keys(sqAdded.rows).find((k) => /^(Net)?Volume$/.test(k));
    check('standard quantity set (Qto_) with calculated quantities, typed value, undo (#343)',
      sq && sq.calc.length > 0 && sq.blocked !== false && !sq.runOff && sqAdded.rows && sq.calc.every((n) => n in sqAdded.rows || /^Gross/.test(n))
        && (!sqVol || nearQ(sqAdded.rows[sqVol], sqAdded.calc.volume)) && (!sq.typed || sqAdded.rows[sq.typed] === 7) && sqAdded.inFile && JSON.stringify(sqUndone.rows) === JSON.stringify(sqBefore.rows) && JSON.stringify(sqRedone.rows) === JSON.stringify(sqAdded.rows),
      JSON.stringify({ sq, sqAdded, before: sqBefore?.rows, undone: sqUndone?.rows, redone: sqRedone?.rows }));
    // a number read from the file (STEP text "167.") is written back by undo and redo
    const realUndo = await page.evaluate(() => {
      const m = window.onlineIfc.viewer.models.find((x) => x.name === 'Infra-Landscaping.ifc'), api = m.api, mid = m.modelID;
      const ids = api.GetLineIDsWithType(mid, api.GetTypeCodeFromName('IFCPROPERTYSINGLEVALUE'));
      let pid = null;
      for (let i = 0; i < ids.size() && !pid; i++) { const p = api.GetLine(mid, ids.get(i), false); if (typeof p.NominalValue?._internalValue === 'string') pid = p.expressID; }
      if (!pid) return null;
      const val = () => api.GetLine(mid, pid, false).NominalValue?._representationValue;
      const pos = m.editPos, before = val();
      try {
        m.setPropertyValue(pid, '12.5');
        m.rewindEdits(pos); const undone = val();
        m.rewindEdits(pos + 1); const redone = val();
        m.rewindEdits(pos);
        return { before, undone, redone };
      } catch (e) { return { before, error: e.message }; }
    });
    check('undo and redo of an edited number read from the file', realUndo && realUndo.undone === realUndo.before && realUndo.redone === 12.5, JSON.stringify(realUndo));
    // every edit undone: the project stores the unedited file again, not the edited copy
    const projUndo = await page.evaluate(async () => {
      const { viewer, projects, openFiles } = window.onlineIfc;
      if (!projects.enabled) return { why: 'projects off' };
      const src = viewer.models.find((x) => x.name === 'Infra-Landscaping.ifc');
      await openFiles([new File([await src.getBytes()], 'smoke-undo.ifc')]);
      const m = viewer.models.find((x) => x.name === 'smoke-undo.ifc');
      for (let i = 0; i < 100 && !(projects.keys.has(m) && projects.current); i++) await new Promise((r) => setTimeout(r, 100));
      if (!projects.keys.has(m)) return { why: 'not in the project' };
      const api = m.api, ids = api.GetLineIDsWithType(m.modelID, api.GetTypeCodeFromName('IFCPROPERTYSINGLEVALUE'));
      const key0 = projects.keys.get(m);
      const stored = async () => (await projects.list()).find((p) => p.id === projects.current.id).files.find((f) => f.name === m.name);
      m.setPropertyValue(ids.get(0), '12.5');
      await projects.saveNow();
      const edited = projects.keys.get(m);
      m.rewindEdits(0);
      await projects.saveNow();
      const f = await stored();
      const out = { changed: edited !== key0, back: projects.keys.get(m) === key0 && f?.key === key0, log: f?.changes.length };
      viewer.removeModel(m);
      return out;
    });
    check('project: undoing every edit stores the unedited file again', projUndo.changed && projUndo.back && projUndo.log === 0, JSON.stringify(projUndo));
    // the original file changed or synced on disk after it was opened: reads throw NotFoundError, so
    // IDS/Python, merge, split and save use the model in memory instead of failing
    const stale = await page.evaluate(async () => {
      const m = window.onlineIfc.viewer.models.find((x) => x.getBytes && !x.changes.length && x.sourceBlob);
      if (!m) return null;
      const keep = m.sourceBlob, gone = () => Promise.reject(new DOMException('A requested file or directory could not be found at the time an operation was processed.', 'NotFoundError'));
      m.sourceBlob = { size: keep.size, slice: () => ({ arrayBuffer: gone }), arrayBuffer: gone };
      const text = new TextDecoder().decode(await m.getBytes());
      const res = { name: m.name, ifc: /ISO-10303-21/.test(text) && /END-ISO-10303-21/.test(text), dropped: m.sourceBlob === null, file: await m.sourceFile() };
      m.sourceBlob = keep;
      return res;
    });
    check('original file no longer readable on disk: the model in memory is used (IDS NotFoundError)', stale?.ifc && stale.dropped && stale.file === null, JSON.stringify(stale));
    await page.keyboard.press('e');

    // ---------------------------------------------------------------- settings (⚙): what is set once, in one place
    await page.click('#settings-btn');
    await page.waitForSelector('#settings-dialog[open]');
    const fmt2 = await page.$$eval('#station-format option', (o) => o[1].value);
    await page.selectOption('#station-format', fmt2);
    await page.selectOption('#plane-outline', 'black');
    await page.selectOption('#measure-unit', 'mm');
    await page.selectOption('#settings-theme', 'dark');
    await page.uncheck('#settings-viewcube');
    const set = await page.evaluate(() => ({
      fmt: document.querySelector('#station-format').value, outline: window.onlineIfc.viewer.cutlines.style, unit: window.onlineIfc.measure.unit,
      theme: document.documentElement.dataset.theme, cube: !!document.querySelector('.viewcube')?.hidden,
      // the controls moved here, not repeated in menus and panels
      once: ['#station-format', '#station-interval', '#plane-outline', '#plane-hatch', '#measure-unit'].every((q) => document.querySelectorAll(q).length === 1 && document.querySelector(q).closest('#settings-dialog')),
      formats: document.querySelectorAll('.station-format').length,
    }));
    // back as it was, for the rest of the test
    await page.selectOption('#station-format', 'km');
    await page.selectOption('#plane-outline', 'yellow');
    await page.selectOption('#measure-unit', 'm');
    await page.selectOption('#settings-theme', 'black');
    const black = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, black: document.documentElement.hasAttribute('data-black'), bg: getComputedStyle(document.body).getPropertyValue('--panel').trim() }));
    await page.selectOption('#settings-theme', 'auto');
    check('settings: black (OLED) theme is the dark theme with black panels, and auto clears it', black.theme === 'dark' && black.black && ['#000', '#000000'].includes(black.bg) && !(await page.evaluate(() => document.documentElement.hasAttribute('data-black'))), JSON.stringify(black));
    await page.check('#settings-viewcube');
    await page.keyboard.press('Escape');
    check('settings: stationing, cut outline, unit, theme and view cube in one dialog', set.fmt === fmt2 && set.outline === 'black' && set.unit === 'mm' && set.theme === 'dark' && set.cube && set.once && set.formats === 1, JSON.stringify(set));
    // a rule without a kind writes into an existing property in its own value type (a length stays a length)
    const keepType = await page.evaluate(async () => {
      const m = window.onlineIfc.viewer.models.find((x) => x.setPropertyOnElements), id = m.tree.expressID, pos = m.editPos;
      m.addPropertySet([id], 'Smoke kind', [{ name: 'Span', type: 'IFCLENGTHMEASURE', value: '5' }]);
      await m.setPropertyOnElements([id], 'Smoke kind', 'Span', '7', '');
      await m.setPropertyOnElements([id], 'Smoke kind', 'Added', 'x', '');
      const rows = (await m.getElementData(id)).sections.find((q) => q.psetName === 'Smoke kind').rows.map((r) => r[2]?.valueType || '');
      const raw = (await m.getElementData(id)).sections.find((q) => q.psetName === 'Smoke kind').rows.map((r) => r[2]?.raw);
      m.rewindEdits(pos);
      return { types: rows.join(), raw: raw.join() };
    });
    check('rule without a kind: an existing property keeps its value type, a new one is text', keepType.types === 'IFCLENGTHMEASURE,IFCLABEL' && keepType.raw === '7,x', JSON.stringify(keepType));
    await page.click('.tab[data-tab="models"]');
    await page.context().close();

    // ---------------------------------------------------------------- saved views stay with their project (#148)
    {
      const pv = await newPage(browser, base, errors);
      const sample = (f) => ({ name: f, mimeType: 'application/x-step', buffer: fs.readFileSync(path.join(DIST, 'samples/double-track-railway', f)) });
      const openIfc = async (f) => {
        await pv.setInputFiles('#file-input', sample(f));
        await pv.waitForFunction((n) => window.onlineIfc.viewer.models.some((m) => m.name === n) && window.onlineIfc.projects.current, f, { timeout: 60000 });
        await idle(pv);
      };
      // a list left in the browser-wide store (as before the fix): another client's view with its picture
      await pv.evaluate(() => localStorage.setItem('onlineifc.views', JSON.stringify([{ id: 'other-client', name: 'Other client', created: new Date().toISOString(), thumb: 'data:image/jpeg;base64,AAAA', viewpoint: {}, models: [] }])));
      await pv.reload();
      await pv.waitForFunction(() => window.onlineIfc?.viewer);
      const atStart = await pv.evaluate(() => ({ views: window.onlineIfc.views.views.length, stored: localStorage.getItem('onlineifc.views') }));
      await openIfc('05-Bridge.ifc');
      const fresh = await pv.evaluate(async () => {
        const { views, projects } = window.onlineIfc;
        await projects.saveNow();
        const rec = (await projects.list()).find((p) => p.id === projects.current.id);
        const ws = JSON.parse(views.workspaceJson()).views.length;
        views.add('Mine');
        await projects.saveNow();
        return { id: projects.current.id, views: rec.views, ws, stored: localStorage.getItem('onlineifc.views') };
      });
      // reload, a new project: none of the first project's views; the first project still has its own
      await pv.reload();
      await pv.waitForFunction(() => window.onlineIfc?.viewer);
      const reloaded = await pv.evaluate(() => window.onlineIfc.views.views.map((v) => v.name));
      await openIfc('01-Alignment.ifc');
      const second = await pv.evaluate(async (id) => {
        const { views, projects } = window.onlineIfc;
        await projects.saveNow();
        const out = { other: projects.current.id !== id, views: views.views.map((v) => v.name), ws: JSON.parse(views.workspaceJson()).views.length };
        await projects.open(id);
        out.back = views.views.map((v) => v.name);
        return out;
      }, fresh.id);
      check('saved views stay with their project: none from an old browser-wide list or another project after a reload (#148)',
        atStart.views === 0 && atStart.stored === null && fresh.views === 0 && fresh.ws === 0 && fresh.stored === null && reloaded.length === 0
        && second.other && second.views.length === 0 && second.ws === 0 && second.back.join() === 'Mine',
        JSON.stringify({ atStart, fresh, reloaded, second }));
      await pv.context().close();
    }

    // ---------------------------------------------------------------- linked folders: one project per model section, Update loads what changed
    {
      const pf = await newPage(browser, base, errors);
      let step = 'set up';
      // TEMP: trace what the page does, to find why the browser connection drops in CI
      pf.on('console', (m) => { if (m.text().startsWith('TRACE')) console.log(m.text()); });
      pf.on('close', () => console.log('TRACE page close event'));
      pf.on('crash', () => console.log('TRACE page crash event'));
      browser.once('disconnected', () => console.log('TRACE browser disconnected'));
      await pf.evaluate(() => {
        const wrap = (obj, name, label) => { const f = obj?.[name]; if (typeof f !== 'function') return; obj[name] = function (...a) { console.log(`TRACE ${performance.now().toFixed(0)} ${label}`); return f.apply(this, a); }; };
        for (const n of ['queryPermission', 'requestPermission', 'entries', 'getFileHandle', 'getDirectoryHandle', 'removeEntry', 'isSameEntry']) wrap(FileSystemDirectoryHandle.prototype, n, `dir.${n}`);
        for (const n of ['getFile', 'createWritable', 'queryPermission']) wrap(FileSystemFileHandle.prototype, n, `file.${n}`);
        for (const n of ['get', 'put', 'getAll', 'openCursor']) wrap(IDBObjectStore.prototype, n, `idb.${n}`);
        const p = window.onlineIfc.projects;
        for (const n of ['open', 'close', 'saveNow', 'list', 'collectGarbage']) wrap(p, n, `projects.${n}`);
        wrap(window.onlineIfc.views, 'apply', 'views.apply'); wrap(window.onlineIfc.views, 'capture', 'views.capture');
        setInterval(() => console.log(`TRACE ${performance.now().toFixed(0)} tick`), 500);
      });
      pf.on('crash', () => errors.push(`page crashed (linked folders, ${step})`));
      try {
        // real folder handles from the browser's private file system stand in for folders on the computer
        const setUp = await pf.evaluate(async () => {
          const root = await navigator.storage.getDirectory();
          const mk = async (dir, name, text) => { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close(); };
          const get = async (f) => (await fetch(`/samples/double-track-railway/${f}`)).text();
          const a = await root.getDirectoryHandle('section-a', { create: true }), b = await root.getDirectoryHandle('section-b', { create: true });
          const sub = await a.getDirectoryHandle('sub', { create: true });
          window.__fold = { a, b, sub, mk, bridge: await get('05-Bridge.ifc'), land: await get('09-Landscape.ifc'), build: await get('16-Buildings.ifc') };
          await mk(a, '05-Bridge.ifc', window.__fold.bridge);
          await mk(sub, '09-Landscape.ifc', window.__fold.land);
          await mk(a, 'notes.txt', 'not a model');
          const btn = document.querySelector('#welcome [data-action="folder-add"], .welcome-folder [data-action="folder-add"]');
          return { button: !!btn && !btn.closest('[hidden]') };
        });
        const pick = (which) => pf.evaluate((w) => { window.showDirectoryPicker = async () => window.__fold[w]; }, which);
        const names = () => pf.evaluate(() => window.onlineIfc.viewer.models.map((m) => m.name).sort().join());
        step = 'open folder';
        await pick('a');
        await pf.click('.welcome-folder [data-action="folder-add"]');
        await pf.waitForFunction(() => window.onlineIfc.viewer.models.length === 2 && window.onlineIfc.projects.current, null, { timeout: 60000 });
        await idle(pf);
        const first = await names();
        // a second folder, from the Folders dialog
        step = 'second folder';
        await pf.evaluate(() => window.__fold.mk(window.__fold.b, '16-Buildings.ifc', window.__fold.build));
        await pick('b');
        await pf.click('#project-bar [data-action="folders"]');
        await pf.click('#folders-dialog [data-action="folder-add"]');
        await pf.waitForFunction(() => window.onlineIfc.viewer.models.length === 3, null, { timeout: 60000 });
        await idle(pf);
        const dialogRows = await pf.evaluate(() => [...document.querySelectorAll('#folders-list .folder-row b')].map((b) => b.textContent).join());
        await pf.evaluate(() => document.querySelector('#folders-dialog').close());
        step = 'change files';
        // the bridge hidden and coloured; then the bridge changes, a file is added and one deleted
        const before = await pf.evaluate(async () => {
          const { viewer } = window.onlineIfc;
          const m = viewer.models.find((x) => x.name === '05-Bridge.ifc');
          m.setVisible(false); m.setColor('#ff0000');
          const f = window.__fold;
          await f.mk(f.a, '05-Bridge.ifc', `${f.bridge}\n/* changed */\n`);
          await f.mk(f.a, '01-Alignment.ifc', await (await fetch('/samples/double-track-railway/01-Alignment.ifc')).text());
          await f.sub.removeEntry('09-Landscape.ifc');
          window.__oldBridge = m;
          return { status: document.querySelector('#folder-status').textContent };
        });
        await pf.evaluate(() => document.querySelector('#folders-dialog [data-action="folders-check"]').click()); // Check now
        await pf.waitForFunction(() => !document.querySelector('#folder-update').hidden, null, { timeout: 30000 });
        const found = await pf.evaluate(() => document.querySelector('#folder-status').textContent);
        step = 'update';
        await pf.click('#folder-update');
        await pf.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === '01-Alignment.ifc') && document.querySelector('#folder-update').hidden, null, { timeout: 60000 });
        await idle(pf);
        const after = await pf.evaluate(() => {
          const { viewer, projects } = window.onlineIfc;
          const m = viewer.models.find((x) => x.name === '05-Bridge.ifc');
          return { reloaded: !!m && m !== window.__oldBridge, hidden: m?.ownVisible === false, color: m?.overrideColor ? `#${m.overrideColor.getHexString()}` : null, sources: projects.sources.size, status: document.querySelector('#folder-status').textContent };
        });
        const updated = await names();
        // saved and opened again: the models know their folder, nothing to update
        step = 'reopen: save and close';
        const id = await pf.evaluate(async () => {
          const { projects } = window.onlineIfc;
          await projects.saveNow();
          const pid = projects.current.id;
          await projects.close();
          return pid;
        });
        step = 'reopen: open';
        await pf.evaluate((pid) => window.onlineIfc.projects.open(pid), id);
        step = 'reopen: check';
        await pf.waitForFunction(() => /up to date/.test(document.querySelector('#folder-status').textContent), null, { timeout: 30000 }).catch(() => {});
        const reopened = await pf.evaluate(() => {
          const { projects } = window.onlineIfc;
          return { sources: projects.sources.size, folders: projects.current.folders.length, status: document.querySelector('#folder-status').textContent, update: !document.querySelector('#folder-update').hidden };
        });
        check('linked folders: Open folder loads every IFC file (also in subfolders); Update loads new and changed files, drops deleted ones and keeps visibility and colour',
          setUp.button && first === '05-Bridge.ifc,09-Landscape.ifc' && dialogRows === 'section-a,section-b' && /1 new · 1 changed · 1 deleted/.test(found)
          && updated === '01-Alignment.ifc,05-Bridge.ifc,16-Buildings.ifc' && after.reloaded && after.hidden && after.color === '#ff0000' && after.sources === 3
          && reopened.sources === 3 && reopened.folders === 2 && /up to date/.test(reopened.status) && !reopened.update,
          JSON.stringify({ setUp, first, dialogRows, before, found, updated, after, reopened }));
      } catch (e) {
        check('linked folders: the whole flow ran', false, `${step}: ${e.message.split('\n')[0]}`);
      } finally { await pf.context().close().catch(() => {}); }
    }

    // ---------------------------------------------------------------- entity inspector, model statistics, material layers (#342)
    {
      const pi = await newPage(browser, base, errors);
      await pi.setInputFiles('#file-input', path.join(ROOT, 'tests/fixtures/layered-wall.ifc'));
      await pi.waitForFunction(() => window.onlineIfc.viewer.models.length === 1 && document.querySelector('#tree .node[data-key]'), null, { timeout: 60000 });
      await idle(pi);
      // right click the wall in the Structure tree, "Inspect entity"
      const opened = await pi.evaluate(async () => {
        document.querySelector('#tree .node[data-key$=":cls:IfcWall"] > .caret')?.click(); // the wall is under its class, closed
        await new Promise((r) => setTimeout(r, 100));
        const row = [...document.querySelectorAll('#tree .node[data-key]')].find((r) => r.textContent.includes('Layered wall'));
        if (!row) return 'no row';
        const b = row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.bottom }));
        const item = [...document.querySelectorAll('.ctx-menu .ctx-item')].find((x) => x.textContent.trim() === 'Inspect entity');
        if (!item) return 'no item';
        item.click();
        return 'ok';
      });
      const insp = await pi.evaluate(async () => {
        const d = document.querySelector('#inspect-dialog[open]');
        if (!d) return null;
        const place = [...d.querySelectorAll('.insp-tree > li > details')].find((x) => x.querySelector('summary .k')?.textContent === 'ObjectPlacement');
        place.querySelector('summary').focus();
        place.querySelector('summary').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        await new Promise((r) => setTimeout(r, 50));
        const out = {
          head: d.querySelector('.insp-head b')?.textContent,
          step: d.querySelector('.insp-step')?.textContent,
          path: d.querySelector('.insp-path')?.textContent,
          inverse: [...d.querySelectorAll('.insp-tree > li.inv .k')].map((x) => x.textContent),
          expanded: place.open && place.querySelectorAll(':scope > ul > li').length,
        };
        [...d.querySelectorAll('.insp-head button')].find((x) => x.textContent === 'Find users').click();
        out.users = [...d.querySelectorAll('.insp-list button')].map((x) => x.textContent);
        const q = d.querySelector('#insp-query'), find = (s) => { q.value = s; q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); };
        find('IfcProduct');
        out.byClass = [...d.querySelectorAll('.insp-list button')].map((x) => x.textContent);
        find('2ZJ6wJ8Pn9sBGSqVHo0d$1');
        out.byGuid = d.querySelector('.insp-head b')?.textContent;
        find('#52');
        out.byId = d.querySelector('.insp-head b')?.textContent;
        d.close();
        return out;
      });
      check('entity inspector: STEP line, explicit and inverse attributes, path, users, search (#342)', opened === 'ok' && insp && insp.head === '#30 IfcWall'
        && insp.step.startsWith("#30=IFCWALL('3vB2YO$MX4xv5uCqZZG05x',$,'Layered wall',$,$,#31,#35,$,.STANDARD.);") && /IfcProject #1 › IfcSite #20 › IfcWall #30/.test(insp.path)
        && insp.inverse.includes('ContainedInStructure') && insp.inverse.includes('HasAssociations') && insp.expanded >= 2
        && insp.users.join('|') === '#40 IfcRelContainedInSpatialStructure · RelatedElements|#56 IfcRelAssociatesMaterial · RelatedObjects'
        && insp.byClass.length === 2 && insp.byGuid === '#20 IfcSite' && insp.byId === '#52 IfcMaterialLayer', JSON.stringify({ opened, insp }));
      // the wall's material layers in the properties panel, and the model statistics on its card
      const layers = await pi.evaluate(async () => {
        const row = [...document.querySelectorAll('#tree .node[data-key]')].find((r) => r.textContent.includes('Layered wall'));
        row.click();
        for (let i = 0; i < 50 && !document.querySelector('#props .layers'); i++) await new Promise((r) => setTimeout(r, 50));
        const rows = [...document.querySelectorAll('#props .layers tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent).join('/'));
        const card = document.querySelector('.model-card');
        if (!card.classList.contains('open')) card.querySelector('.mg-caret').click();
        const st = document.querySelector('.model-card .model-stats');
        st.open = true;
        await new Promise((r) => setTimeout(r, 50));
        return { rows, rects: document.querySelectorAll('#props .layers svg rect').length, stats: [...st.querySelectorAll(':scope > table td')].map((td) => td.textContent) };
      });
      check('material layers: drawing and table for an IfcMaterialLayerSetUsage; model statistics (#342)', layers.rows.join('|') === '1/Core/0.2/Concrete/-0.15|2/Insulation layer/0.1/Insulation/0.05'
        && layers.rects === 2 && layers.stats[1] === '25' && layers.stats[3] === '1' && layers.stats[5] === '12' && layers.stats.some((s) => / ms$/.test(s)), JSON.stringify(layers));
      await pi.context().close();
    }

    // ---------------------------------------------------------------- heights on IfcLinearPlacement (#406)
    {
      // tests/fixtures/make_linear_placement.py: boxes on an alignment with a vertical curve. web-ifc puts
      // them at the height of the first gradient; they are lifted to the profile that Vispecta reads itself
      const pl = await newPage(browser, base, errors);
      await pl.setInputFiles('#file-input', path.join(ROOT, 'tests/fixtures/linear-placement.ifc'));
      await pl.waitForFunction(() => window.onlineIfc.viewer.models.length === 1 && window.onlineIfc.viewer.models[0].alignments, null, { timeout: 60000 });
      await idle(pl);
      const got = await pl.evaluate(() => {
        const v = window.onlineIfc.viewer, m = v.models[0];
        const base = {};
        for (const id of m.elementIds) base[m.api.GetLine(m.modelID, id).Name.value] = v.toIfc(m.getBox([id]).min).z;
        return { base, vertical: m.alignments[0]?.vertical, heights: m.heights,
          ok: [...document.querySelectorAll('#toasts-status .toast')].map((x) => x.textContent), alert: [...document.querySelectorAll('#toasts-alert .toast')].map((x) => x.textContent) };
      });
      const want = { 'at 100 m': [100, 0], 'at 250 m, 1 m above': [250, 1], 'at 300 m, RefDirection +Y': [300, 0], 'at 200 m': [200, 0], 'on the 200 m signal, 0.5 m up': [200, 0.5] };
      const off = Object.entries(want).map(([n, [s, dz]]) => Math.abs(got.base[n] - (heightAt({ vertical: got.vertical }, s) + dz)));
      check('elements on IfcLinearPlacement stand on the vertical profile, also one placed relative to them (#406)', got.vertical?.length && off.every((d) => d < 0.01) && got.heights?.lifted === 5, JSON.stringify({ off, got }));
      check('a solid swept along the alignment is reported as possibly wrong in height; the lift is reported (#406)', got.heights?.sweeps === 1
        && got.alert.some((x) => x.includes('1 solids')) && got.ok.some((x) => x.includes('5 elements')), JSON.stringify(got));
      await pl.context().close();
    }

    // ---------------------------------------------------------------- 4D schedule (#346)
    {
      const sch = buildSchedule([{ id: 1, children: [2] }, { id: 2, start: '2027-03-08', duration: 'P4D', elements: [7] }, { id: 3, type: 'DEMOLITION', start: '2027-03-01', finish: '2027-03-03', elements: [8] }]);
      const st = (d) => [...stateAt(sch, parseDate(d))].map(([e, k]) => `${e}${k}`).join();
      const node = [new Date(sch.tasks.get(1).finish).toISOString().slice(0, 10), st('2027-03-02'), st('2027-03-09'), st('2027-03-13')].join('|');
      check('4D schedule: summary task spans its subtasks, finish from duration, building and removing states (#346)',
        node === '2027-03-12|7todo,8removing|7active,8removed|7done,8removed', node);
      const ps = await newPage(browser, base, errors);
      const hiddenBefore = await ps.evaluate(() => document.querySelector('[data-action="schedule"]').hidden);
      await ps.setInputFiles('#file-input', path.join(ROOT, 'tests/fixtures/schedule.ifc'));
      await ps.waitForFunction(() => window.onlineIfc.viewer.models.length === 1 && !document.querySelector('[data-action="schedule"]').hidden, null, { timeout: 60000 });
      await idle(ps);
      const res = await ps.evaluate(async () => {
        const { viewer, state, views } = window.onlineIfc;
        const m = viewer.models[0];
        m.hide([30]); m.setElementColor([40], 0x123456); // the user's own, before 4D (audit 4)
        document.querySelector('[data-action="schedule"]').click();
        const d = () => document.querySelector('#schedule[open]');
        const rows = () => [...d().querySelectorAll('#sch-table tbody tr[data-i]')];
        const look = () => [30, 40, 60].map((id) => (m.isHidden(id) ? 'h' : m.elementColor.get(id) === 0xdc2626 ? 'r' : m.elementColor.get(id) === 0xf59e0b ? 'a' : m.elementOpacity.has(id) ? 'g' : 'n')).join('');
        const step = (n) => d().querySelector(`[data-step="${n}"]`).click();
        const out = { rows: rows().map((r) => r.querySelector('th').textContent).join('/'), at0: look() };
        step(1); step(1); out.mar3 = look(); // old track gone, foundations in progress, masts ghosted
        step(7); out.mar10 = look();
        const mode = d().querySelector('#sch-mode'); mode.value = 'hide'; mode.dispatchEvent(new Event('change'));
        step(-7); out.hide = look();
        const v = views.capture('4D', { thumb: false });
        out.saved = v.schedule;
        step(7); step(7);
        out.end = look();
        views.apply(v); out.restored = look() + document.querySelector('#sch-at').textContent;
        const r4 = rows()[4];
        r4.focus();
        r4.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        out.sel = [...(state.selection.get(m) || [])].sort().join();
        r4.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        out.focus = document.activeElement?.querySelector('th')?.textContent;
        d().querySelector('.dlg-x button').click();
        await new Promise((r) => setTimeout(r, 50));
        out.closed = !document.querySelector('#schedule[open]') && look();
        out.kept = m.isHidden(30) && m.elementColor.get(40) === 0x123456 && !m.isHidden(60);
        return out;
      });
      check('4D schedule: menu only with tasks, task tree, day/week steps colour, ghost and hide elements, date in saved views, keyboard rows select, own colours and hidden elements back on close (#346)',
        hiddenBefore && res.rows === '1 Removal/1.1 Remove old track/2 Catenary/2.1 Foundations/2.2 Masts/3 Handover'
        && res.at0 === 'rgg' && res.mar3 === 'hag' && res.mar10 === 'hna' && res.hide === 'hah' && res.saved?.mode === 'hide' && res.saved.at.startsWith('2027-03-03')
        && res.end === 'hnn' && res.restored.startsWith('hah') && res.sel === '60,70' && res.focus === '3 Handover' && res.closed === 'hnn' && res.kept,
        JSON.stringify({ hiddenBefore, ...res }));
      await ps.context().close();
    }

    // ---------------------------------------------------------------- compare versions without GlobalIds, Excel/HTML report (#327)
    {
      const pc = await newPage(browser, base, errors);
      const src = fs.readFileSync(path.join(DIST, 'samples/double-track-railway/05-Bridge.ifc'), 'latin1');
      const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
      let n = 0;
      const fresh = src.replace(/(=\s*IFC[A-Z0-9]+\(')[0-9A-Za-z_$]{22}'/g, (_, pre) => { let g = '', x = ++n; for (let i = 0; i < 22; i++) { g = B64[x % 64] + g; x = Math.floor(x / 64); } return `${pre}${g}'`; });
      await pc.setInputFiles('#file-input', [
        { name: '05-Bridge.ifc', mimeType: 'application/x-step', buffer: Buffer.from(src, 'latin1') },
        { name: '05-Bridge-new-ids.ifc', mimeType: 'application/x-step', buffer: Buffer.from(fresh, 'latin1') }]);
      await pc.waitForFunction(() => window.onlineIfc.viewer.models.length === 2, null, { timeout: 60000 });
      await idle(pc);
      const runCmp = (by, prop = '') => pc.evaluate(async ({ by, prop }) => {
        const ms = window.onlineIfc.viewer.models;
        document.querySelector('[data-action="compare"]').click();
        document.querySelector('#cmp-old').value = String(ms.find((m) => m.name === '05-Bridge.ifc').uid);
        document.querySelector('#cmp-new').value = String(ms.find((m) => m.name !== '05-Bridge.ifc').uid);
        for (const k of ['guid', 'tag', 'prop', 'geom']) document.querySelector(`#cmp-by-${k}`).checked = by.includes(k);
        document.querySelector('#cmp-prop').value = prop;
        document.querySelector('.cmp-match')?.remove();
        document.querySelector('[data-action="compare-run"]').click();
        for (let i = 0; i < 600 && !document.querySelector('.cmp-match'); i++) await new Promise((r) => setTimeout(r, 100));
        const num = document.querySelector('.cmp-summary').textContent.replace(/[,.\s](?=\d{3})/g, '').match(/\d+/g).map(Number);
        return { added: num[0], removed: num[1], changed: num[2], unchanged: num[3], match: document.querySelector('.cmp-match').textContent };
      }, { by, prop });
      const byGuid = await runCmp(['guid']);
      const byGeom = await runCmp(['guid', 'geom']);
      const tagged = await pc.evaluate(() => {
        let k = 0;
        for (const m of window.onlineIfc.viewer.models) {
          k = 0;
          for (const id of m.elementIds) { try { m.setAttribute(id, 'Tag', `T${id}`); k++; } catch { /* no Tag attribute */ } }
        }
        return k;
      });
      const byTag = await runCmp(['tag']);
      const byProp = await runCmp(['prop'], 'Tag');
      check('compare: a copy with new GlobalIds is all added/removed by GlobalId, unchanged by geometry, Tag or a chosen attribute (#327)',
        byGuid.unchanged === 0 && byGuid.added > 0 && byGeom.added === 0 && byGeom.removed === 0 && byGeom.changed === 0 && byGeom.unchanged === byGuid.added
        && /Same geometry/.test(byGeom.match) && tagged > 0 && byTag.changed === 0 && byTag.unchanged === tagged && /Tag \(/.test(byTag.match)
        && byProp.unchanged === tagged && byProp.changed === 0,
        JSON.stringify({ byGuid, byGeom, tagged, byTag, byProp }));
      const exp = async (i) => {
        const [dl] = await Promise.all([pc.waitForEvent('download'), pc.evaluate((i) => document.querySelectorAll('.cmp-foot .link')[i].click(), i)]);
        return fs.readFileSync(await dl.path());
      };
      const xl = (await import('fflate')).unzipSync(new Uint8Array(await exp(1)));
      const dec = (f) => new TextDecoder().decode(xl[f] || new Uint8Array());
      const report = (await exp(2)).toString('utf8');
      check('compare: Excel (summary + changes) and HTML report (with snapshot) show the matching key (#327)',
        /Summary/.test(dec('xl/workbook.xml')) && /Matched by/.test(dec('xl/worksheets/sheet1.xml')) && /Tag/.test(dec('xl/worksheets/sheet1.xml')) && /Matched by/.test(dec('xl/worksheets/sheet2.xml'))
        && /<img src="data:image\/png;base64,/.test(report) && /Matched by/.test(report) && /<h1>Compare versions<\/h1>/.test(report),
        `${Object.keys(xl).join(',')} · html ${report.length} B`);
      await pc.context().close();
    }

    // ---------------------------------------------------------------- railway sample: 17 discipline models and a LAZ survey
    const page2 = await newPage(browser, base, errors);
    await page2.click('[data-sample="rail"]');
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.length === 18 && window.onlineIfc.viewer.clouds.length === 1, null, { timeout: 180000 });
    await idle(page2);
    const rail = await page2.evaluate(() => ({ cloud: window.onlineIfc.viewer.clouds[0].placement, terrain: window.onlineIfc.viewer.models.filter((m) => m.terrain).length }));
    // the sample's surroundings: strata, a road bridge and a power line as elements; breaklines (IfcAnnotation curves) drawn as lines
    const surround = await page2.evaluate(() => {
      const by = (n) => window.onlineIfc.viewer.models.find((m) => m.name === n);
      const bl = by('15-Breaklines.ifc'), seg = bl?.group.children.find((o) => o.userData.annotation);
      const box = seg && (seg.geometry.computeBoundingBox(), seg.updateWorldMatrix(true, false), seg.geometry.boundingBox.clone().applyMatrix4(seg.matrixWorld)), all = window.onlineIfc.viewer.models.find((m) => m.name === '08-Terrain.ifc')?.getBox();
      return { road: by('12-Road-bridge.ifc')?.alignments?.map((x) => `${x.name}:${Math.round(x.length)}`).join(), n: ['11-Power-line.ifc', '12-Road-bridge.ifc', '13-Geotechnics.ifc', '14-Utilities.ifc', '16-Buildings.ifc', '17-Construction-site.ifc', '18-Signalling.ifc', '19-Office-building.ifc'].map((n) => by(n)?.elementIds.size || 0), tasks: window.onlineIfc.viewer.models.filter((m) => m.hasTasks()).map((m) => m.name.slice(0, 2)).join(), pts: seg?.geometry.attributes.position.count || 0, inside: !!(box && all && all.clone().expandByScalar(5).containsBox(box)) };
    });
    check('railway sample: surroundings (power line, road bridge with its alignment, strata, utilities, buildings, construction site with a 4D schedule, ETCS signalling, the KIT office building) and breaklines drawn from IfcAnnotation curves', surround.n.every((x) => x > 0) && surround.tasks === '12,16,17' && /^Municipal road \(overpass\):110$/.test(surround.road) && surround.pts > 1000 && surround.inside, JSON.stringify(surround));
    // base map: the tile block over an area (Node), then on the railway sample with the tile servers stood in for:
    // no tile before the click, the picture draped on the terrain in map coordinates, the sources credited
    {
      const [mx, my] = toMercator(12.568, 55.676), blk = tileBlock([mx - 1000, my - 500, mx + 1000, my + 500], { maxZoom: 19, maxPx: 4096 });
      const drawn = [], ctx = { drawImage: (im, x) => drawn.push(`${im.u}@${x}`) };
      const failed = await drawBlock({ z: 1, x0: 0, y0: 0, nx: 2, ny: 1 }, [{ url: 'a/{z}/{x}/{y}' }, { url: 'r/{style}/{z}/{x}/{y}', style: 'signals' }], async (u) => (u.startsWith('r/signals/1/1') ? null : { u }), ctx);
      const tiles = [];
      const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      const hosts = /tile\.openstreetmap\.org|tiles\.openrailwaymap\.org|tiles\.maps\.eox\.at/;
      await page2.route(hosts, (r) => { tiles.push(r.request().url()); r.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG1 }); });
      const before = tiles.length;
      await page2.click('[data-menu="map"]');
      const mapMenu = await page2.$$eval('.menu-pop[data-pop="map"] .menu-item', (bs) => bs.map((b) => b.dataset.action).join());
      await page2.click('[data-action="basemap"]');
      await page2.click('[data-action="bm-add"]');
      await page2.waitForFunction(() => window.onlineIfc.viewer.drawings.some((d) => d.basemap), null, { timeout: 60000 });
      const bm = await page2.evaluate(() => {
        const ds = window.onlineIfc.viewer.drawings, d = ds.find((x) => x.basemap);
        const r = { drapes: d.drapes.length, placement: d.placement, w: d.data.w, credit: document.querySelector('#map-credit')?.textContent || '' };
        d.setVisible(false); r.hidden = !document.querySelector('#map-credit');
        d.dispose(); ds.splice(ds.indexOf(d), 1);
        return r;
      });
      await page2.unroute(hosts);
      check('base map: the tiles over an area, layers drawn in order; on the railway sample, from its own Map menu (with the coordinate systems), fetched only on request, draped on the terrain in map coordinates, sources credited while shown',
        mapMenu === 'basemap,crs-overview' && blk.z === 18 && blk.nx * 256 <= 4096 && failed.join() === '0,1' && drawn.join(' ') === 'a/1/0/0@0 a/1/1/0@256 r/signals/1/0/0@0'
        && before === 0 && tiles.some((u) => u.includes('tile.openstreetmap.org/')) && tiles.some((u) => u.includes('tiles.openrailwaymap.org/standard/'))
        && bm.drapes > 0 && bm.placement === 'map' && /OpenStreetMap contributors/.test(bm.credit) && /OpenRailwayMap/.test(bm.credit) && bm.hidden,
        JSON.stringify({ mapMenu, z: blk.z, failed, drawn, before, tiles: tiles.length, bm }));
    }
    // geotechnical strata (#374): grouped per soil type in Node; on the railway sample the dialog colours
    // the four strata, makes them see-through, and its volumes per type match the element volumes (0.1 %);
    // "Volumes in a range" opens the quantity takeoff for the strata only
    {
      const fm = { _pindex: { data: new Map([[1, { 'attr:Class': 'IfcGeotechnicalStratum', 'attr:Name': 'Sand', 'calc:volume': 2 }], [2, { 'attr:Class': 'IfcGeotechnicalStratum', 'attr:Name': 'Sand', 'calc:volume': 3 }],
        [3, { 'attr:Class': 'IfcGeotechnicalStratum', 'calc:volume': 1 }], [4, { 'attr:Class': 'IfcWall', 'attr:Name': 'Sand', 'calc:volume': 9 }]]) } };
      const sg = strataGroups([fm], 'attr:Name').map((g) => `${g.label}:${g.count}:${g.volume}`).join();
      check('geotechnical strata: grouped per value, volumes summed, other classes left out (#374)', sg === ':1:1,Sand:2:5', sg);
      await page2.evaluate(() => document.querySelector('[data-action="geotech"]').click());
      await page2.waitForSelector('#geotech[open] #geo-table tbody tr', { timeout: 120000 });
      const geo = await page2.evaluate(async () => {
        const { viewer } = window.onlineIfc;
        const m = viewer.models.find((x) => x.name === '13-Geotechnics.ifc');
        const num = (s) => +s.replace(/[^\d,.-]/g, '').replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.');
        const rows = [...document.querySelectorAll('#geo-table tbody tr')].map((tr) => num(tr.cells[2].textContent));
        const ids = [...m._pindex.data].filter(([id, d]) => d['attr:Class'] === 'IfcGeotechnicalStratum' && m.typeName(m.parent.get(id)) !== 'IfcBorehole').map(([id]) => id);
        const ref = m.sumQuantities(ids).volume, sum = rows.reduce((a, b) => a + b, 0);
        const out = { rows: rows.length, sum, ref, colored: ids.every((id) => m.elementColor.has(id)), see: ids.every((id) => m.elementOpacity.get(id) < 1) };
        document.querySelector('#geo-range').click();
        await new Promise((r) => setTimeout(r, 500));
        const q = document.querySelector('#qto-dialog');
        out.qto = q.open && !!q.querySelector('.qto-only') && q.querySelectorAll('.qto-table tbody tr').length;
        q.close();
        document.querySelector('#geotech .dialog-btns .btn').click(); // original colours, closes
        out.reset = !document.querySelector('#geotech[open]') && ids.every((id) => !m.elementColor.has(id) && !m.elementOpacity.has(id));
        return out;
      });
      check('geotechnical strata: four types coloured and see-through, volumes per type = element volumes within 0.1 %, takeoff for strata only, reset (#374)',
        geo.rows === 4 && geo.colored && geo.see && Math.abs(geo.sum - geo.ref) <= geo.ref * 0.001 && geo.qto === 4 && geo.reset, JSON.stringify(geo));
    }

    // soil layers in sections and profiles (#374): each stratum hatched by its soil type (clay lines, sand dots,
    // rock crossed lines, other 45°) and labelled with its name amid its face; borehole layers get no label
    {
      const names = { 1: 'Moræneler (ML)', 2: 'Postglacialt sand', 3: 'Kalk', 4: 'Fyld', 5: 'Moræneler (boring)', 9: 'B1' };
      const m = { nameOf: (id) => names[id], typeName: (id) => (id === 9 ? 'IfcBorehole' : 'IfcGeotechnicalStratum'), parent: new Map([[5, 9]]) };
      const sq = [[0, 0], [10, 0], [10, 4], [0, 4]];
      const kinds = [1, 2, 3, 4].map((id) => hatchOf('IfcGeotechnicalStratum', [sq], [{ m, id }], 1));
      const flat = (sg) => sg.every(([a, b]) => Math.abs(a[1] - b[1]) < 1e-9), len = (sg) => Math.max(...sg.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1])));
      const L = { loops: [sq, sq.map(([x, y]) => [x + 20, y])], loopRefs: [{ m, id: 1 }, { m, id: 5 }] };
      const lab = stratumLabels(L);
      const h = { clay: flat(kinds[0]) && kinds[0].length >= 3, sand: flat(kinds[1]) && len(kinds[1]) < 0.2 && kinds[1].length > 20, rock: !flat(kinds[2]) && kinds[2].some(([a, b]) => Math.abs(a[0] - b[0]) < 1e-9),
        other: kinds[3].every(([a, b]) => Math.abs(Math.abs(b[1] - a[1]) - Math.abs(b[0] - a[0])) < 1e-6), wall: hatchOf('IfcWall', [sq], [{ m, id: 1 }], 1).length === kinds[3].length,
        label: lab.length === 1 && lab[0].text === 'Moræneler (ML)' && lab[0].at.join() === '5,2' && stratumLabels(L, 4.5).length === 0 };
      check('soil layers: hatch per soil type (clay lines, sand dots, rock crossed, other 45°), labels amid the face, none on borehole layers (#374)', Object.values(h).every(Boolean), JSON.stringify(h));
    }
    // a band under a section sits close to the drawing: soil layers stop 2 m under the lowest other line
    {
      const deep = [[0, 0], [10, 0], [10, 20], [0, 20]], track = [[2, 21], [8, 21], [8, 22], [2, 22]];
      const layers = new Map([['IfcGeotechnicalStratum', { loops: [deep], loopRefs: [{ id: 1 }], loopCols: ['#a'], open: [[[0, 1], [10, 1]]], openRefs: [{ id: 2 }] }], ['IfcCourse', { loops: [track] }]]);
      const b = { minX: 0, maxX: 10, minY: 0, maxY: 22 };
      cutStrata(layers, b);
      const S = layers.get('IfcGeotechnicalStratum'), ys = S.loops[0].map((q) => q[1]);
      const ok = b.minY === 19 && Math.min(...ys) === 19 && Math.max(...ys) === 20 && S.loopRefs[0].id === 1 && S.loopCols[0] === '#a' && S.open.length === 0 && S.openRefs.length === 0;
      const only = new Map([['IfcGeotechnicalStratum', { loops: [deep] }]]), b2 = { minY: 0 };
      cutStrata(only, b2);
      check('section band: soil layers end 2 m under the lowest other line, so the band sits close (only strata: kept whole)', ok && b2.minY === 0 && only.get('IfcGeotechnicalStratum').loops[0] === deep, JSON.stringify({ b, ys }));
    }
    // borehole logs (#374): the log of a borehole from its parts, top down, in Node; on the railway sample a
    // click through the see-through strata picks a borehole layer and shows the log of B1 in the properties panel
    {
      const types = { 1: 'IfcBorehole', 2: 'IfcGeotechnicalStratum', 3: 'IfcGeotechnicalStratum', 4: 'IfcGeotechnicalStratum' };
      const fm = { parent: new Map([[2, 1], [3, 1], [4, 9]]), typeName: (id) => types[id], label: (id) => `L${id}`,
        _pindex: { data: new Map([[2, { 'attr:Class': 'IfcGeotechnicalStratum', 'attr:Name': 'Sand', 'calc:volume': 1 }], [4, { 'attr:Class': 'IfcGeotechnicalStratum', 'attr:Name': 'Sand', 'calc:volume': 7 }]]) } };
      const z = { 2: [8, 10], 3: [2, 8] };
      const lg = boreholeLog(fm, 1, (id) => z[id] || null);
      const sg = strataGroups([fm], 'attr:Name').map((g) => `${g.label}:${g.count}:${g.volume}`).join();
      check('borehole log: layers top down in m below the top, layers left out of the strata volumes (#374)',
        lg?.top === 10 && lg.layers.map((l) => `${l.name}:${l.from}-${l.to}`).join() === 'L2:0-2,L3:2-8' && sg === 'Sand:1:7', JSON.stringify({ lg, sg }));
      await page2.evaluate(() => document.querySelector('[data-action="geotech"]').click());
      await page2.waitForSelector('#geotech[open] #geo-table tbody tr', { timeout: 120000 });
      const at = await page2.evaluate(async () => {
        const { viewer } = window.onlineIfc;
        const THREE = viewer.camera.position.constructor;
        const m = viewer.models.find((x) => x.name === '13-Geotechnics.ifc');
        const bh = [...new Set(m.parent.values())].find((p) => m.typeName(p) === 'IfcBorehole' && m.label(p) === 'B1');
        const parts = [...m.parent].filter(([, p]) => p === bh).map(([id]) => id);
        const others = viewer.models.filter((x) => x !== m && x.visible);
        for (const x of others) x.setVisible(false);
        const box = m.getBox(parts);
        const layer = parts.find((id) => m.label(id).startsWith('Clay till'));
        const c = m.getBox([layer]).getCenter(new THREE());
        const cam = [viewer.camera.position.clone(), viewer.controls?.target?.clone()];
        // seen from the side, 40 m off: the ray passes the see-through strata first
        viewer.camera.position.copy(c).add(new THREE(40, 0, 0)); viewer.camera.lookAt(c);
        if (viewer.controls?.target) viewer.controls.target.copy(c);
        viewer.camera.updateMatrixWorld(); viewer.renderFrame?.();
        const s = viewer.toScreen(c), r = viewer.renderer.domElement.getBoundingClientRect();
        window.__bhOthers = others; window.__bhCam = cam;
        const hit = viewer.pick(r.left + s.x, r.top + s.y);
        return { x: r.left + s.x, y: r.top + s.y, hit: hit?.id === layer, n: parts.length, deep: +(box.max.y - box.min.y).toFixed(1) };
      });
      await page2.mouse.click(at.x, at.y);
      await page2.waitForSelector('#props .bh-log', { timeout: 10000 }).catch(() => {});
      const bl = await page2.evaluate(async () => {
        const rows = [...document.querySelectorAll('#props .bh-layer')];
        const out = { rows: rows.length, on: rows.findIndex((b) => b.classList.contains('on')), head: document.querySelector('#props .bh-head')?.textContent || '',
          last: rows.at(-1)?.querySelector('.bh-depth').textContent || '' };
        rows[0]?.click();
        await new Promise((r) => setTimeout(r, 300));
        out.picked = document.querySelector('#props .bh-layer.on .bh-name')?.textContent === rows[0]?.querySelector('.bh-name').textContent && /Topsoil/.test(document.querySelector('#props .prop-head .name')?.textContent || '');
        const { viewer } = window.onlineIfc;
        for (const x of window.__bhOthers) x.setVisible(true);
        const [pos, tgt] = window.__bhCam; viewer.camera.position.copy(pos); if (tgt) { viewer.controls.target.copy(tgt); viewer.camera.lookAt(tgt); }
        document.querySelector('#geotech .dialog-btns .btn').click();
        return out;
      });
      check('borehole log: a click through the see-through strata picks a layer of B1; its log has 5 layers to 20 m, the layer marked; a row selects its layer (#374)',
        at.hit && at.n === 5 && at.deep === 20 && bl.rows === 5 && bl.on === 2 && /B1/.test(bl.head) && /20[.,]00/.test(bl.last) && bl.picked, JSON.stringify({ at, bl }));
    }
    // soil layer from an offset (#375): in Node a closed mesh (its signed volume = thickness × area where the
    // reference has heights) and the offset table; on the railway sample a 0.3 m layer under the terrain,
    // its volume = 0.3 m × area, the same as its solid's volume, doubled at 0.6 m, kept in the project
    {
      const lm = layerMesh({ al: { poly: [[0, 0], [100, 0]], cum: [0, 100], length: 100 }, s0: 0, s1: 100, left: 5, right: 5, grid: 1, refZ: (x) => (x < 50 ? 10 : NaN), off: () => 0.3 });
      let V = 0;
      const P = (k) => [lm.xy[2 * k], lm.xy[2 * k + 1], lm.zs[k]];
      for (let i = 0; i < lm.tris.length; i += 3) {
        const [a, b, c] = [P(lm.tris[i]), P(lm.tris[i + 1]), P(lm.tris[i + 2])];
        V += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      }
      const po = parseOffsets('0+000 0,3\n0+100;1.2', (x) => (/^0\+(\d+)$/.test(x) ? +x.slice(2) : null));
      check('soil layer: closed mesh with volume = thickness × area, offsets by station parsed (#375)',
        Math.abs(V - 49 * 10 * 0.3) < 1e-6 && JSON.stringify(po) === '[{"st":0,"off":0.3},{"st":100,"off":1.2}]' && parseOffsets('x 1', () => null).bad === 'x 1', JSON.stringify({ V, po }));
      await page2.evaluate(() => document.querySelector('[data-action="sublayer"]').click());
      await page2.waitForSelector('#sublayer[open] #sl-build');
      const n0 = await page2.evaluate(() => window.onlineIfc.viewer.models.length);
      await page2.evaluate(() => { document.querySelector('#sl-offset').value = '0.3'; document.querySelector('#sl-build').click(); });
      await page2.waitForSelector('#sublayer #sl-total', { timeout: 120000 });
      const sl1 = await page2.evaluate(() => {
        const { viewer, projects } = window.onlineIfc;
        const m = viewer.models.find((x) => x.layerDef);
        const tot = document.querySelector('#sl-total').dataset;
        const ids = [...m.elementIds];
        return { n: viewer.models.length, ref: document.querySelector('#sl-ref').selectedOptions[0]?.textContent, cls: m.typeName(ids[0]), volume: +tot.volume, area: +tot.area,
          solid: m.sumQuantities(ids).volume, saved: projects.ctx.getExtra().models.find((i) => i.name === m.name)?.layer?.offsets };
      });
      await page2.evaluate(() => { const o = document.querySelector('#sl-offset'); o.value = '0.6'; o.dispatchEvent(new Event('change', { bubbles: true })); });
      await page2.waitForFunction((v) => +document.querySelector('#sl-total')?.dataset.volume > v * 1.5, sl1.volume, { timeout: 120000 });
      const sl2 = await page2.evaluate(() => {
        const { viewer } = window.onlineIfc;
        const ms = viewer.models.filter((x) => x.layerDef);
        const out = { n: viewer.models.length, layers: ms.length, volume: +document.querySelector('#sl-total').dataset.volume };
        document.querySelector('#sublayer').close();
        for (const m of ms) viewer.removeModel(m); // later checks see the sample as it was
        return out;
      });
      check('soil layer: 0.3 m under the sample terrain, volume = 0.3 × area, = its solid, rebuilt at 0.6 m on change, saved in the project (#375)',
        sl1.n === n0 + 1 && /Terrain/.test(sl1.ref) && /GeotechnicalStratum/i.test(sl1.cls) && sl1.area > 1000 && Math.abs(sl1.volume - 0.3 * sl1.area) < sl1.volume * 0.01
        && Math.abs(sl1.solid - sl1.volume) < sl1.volume * 0.05 && sl1.saved === '0.3' && sl2.n === n0 + 1 && sl2.layers === 1 && Math.abs(sl2.volume - 2 * sl1.volume) < sl1.volume * 0.02,
        JSON.stringify({ sl1, sl2 }));
    }
    // render styles and background (#321): edges of a cube; the four styles on the railway sample from the View menu
    {
      const P = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
      const I = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 5, 1, 0, 4, 5, 3, 2, 6, 3, 6, 7, 0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2];
      const n = [meshEdges(P, I, 0, I.length).length / 2, meshEdges(P, I, 0, I.length, { all: true }).length / 2, meshEdges(P, [0, 1, 2, 0, 2, 3], 0, 6).length / 2];
      check('render styles: a cube has 12 feature edges, 18 triangle edges; a quad 4 open edges (#321)', n.join() === '12,18,4', n.join());
      const before = errors.length;
      const styles = [];
      for (const st of ['edges', 'triangles', 'wireframe', 'shaded']) {
        await page2.click('.menu-btn[data-menu="appearance"]');
        await page2.click(`[data-render-style="${st}"]`);
        await page2.keyboard.press('Escape');
        styles.push(await page2.evaluate(() => {
          const { viewer } = window.onlineIfc;
          viewer.renderFrame({ still: true });
          let lines = 0, inst = 0, fill = 0;
          for (const m of viewer.models) for (const b of m.buckets || []) {
            if (b.lines) { lines++; if (b.inst && b.lines.geometry.instanceCount > 0) inst++; }
            if (b.material.visible) fill++;
          }
          return `${viewer.renderStyle}:${lines > 0 ? 'lines' : 'none'}${inst ? '+inst' : ''}:${fill > 0 ? 'fill' : 'nofill'}`;
        }));
      }
      check('render styles: edges, triangles, wireframe and shaded switch from the View menu without errors (#321)',
        styles.join() === 'edges:lines+inst:fill,triangles:lines+inst:fill,wireframe:lines+inst:nofill,shaded:none:fill' && errors.length === before, `${styles.join()} ${errors.slice(before).join(' | ')}`);
      // a saved view keeps the style
      const kept = await page2.evaluate(() => {
        const { viewer, views } = window.onlineIfc;
        viewer.setRenderStyle('edges');
        const v = views.capture('rs', { thumb: false });
        viewer.setRenderStyle('shaded');
        views.apply(v);
        const out = viewer.renderStyle;
        viewer.setRenderStyle('shaded');
        return out;
      });
      check('render styles: the style is part of a saved view (#321)', kept === 'edges', kept);
      // a solid background is painted under the screenshot and remembered
      await page2.click('.menu-btn[data-menu="appearance"]');
      await page2.click('[data-background="solid"]');
      await page2.keyboard.press('Escape');
      const bg = await page2.evaluate(async () => {
        const { viewer } = window.onlineIfc;
        const img = new Image();
        img.src = viewer.screenshot();
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const px = [...g.getImageData(1, 1, 1, 1).data].join();
        return { px, stored: JSON.parse(localStorage.getItem('onlineifc.background')).kind, css: getComputedStyle(viewer.container).backgroundColor };
      });
      await page2.click('.menu-btn[data-menu="appearance"]');
      await page2.click('[data-background="theme"]');
      await page2.keyboard.press('Escape');
      check('background: a solid colour is used in screenshots and remembered (#321)', bg.px === '255,255,255,255' && bg.stored === 'solid' && bg.css === 'rgb(255, 255, 255)', JSON.stringify(bg));
      // lighting (#344): head-light preset from the Appearance menu, ambient occlusion and ground shadow in Settings, remembered;
      // the effects are in still frames (screenshots) and left out while the camera moves
      const lBefore = errors.length;
      await page2.click('.menu-btn[data-menu="appearance"]');
      await page2.click('[data-light-preset="head"]');
      await page2.keyboard.press('Escape');
      await page2.evaluate(() => {
        document.querySelector('#settings-btn').click();
        for (const id of ['#settings-ao', '#settings-shadow']) { const el = document.querySelector(id); el.checked = true; el.dispatchEvent(new Event('change')); }
        document.querySelector('#settings-dialog').close();
      });
      const lit = await page2.evaluate(() => {
        const { viewer: v } = window.onlineIfc;
        v._shadowAt = 0;
        v.screenshot();
        const dir = v.camera.position.clone().sub(v.controls.target).normalize();
        const out = { stored: localStorage.getItem('onlineifc.lighting'), post: !!v._edl, ground: v.ground.visible, shadow: v.renderer.shadowMap.enabled, head: v.sun.position.distanceTo(dir) < 1e-6 };
        // moving: a frame without the occlusion pass
        v.movingUntil = performance.now() + 1000;
        v._edl.mat.uniforms.aoOn.value = 7;
        v.renderFrame();
        out.movingSkipsAo = v._edl.mat.uniforms.aoOn.value === 7;
        v.movingUntil = 0;
        v.setLighting({ preset: 'two', ao: false, shadow: false });
        localStorage.removeItem('onlineifc.lighting');
        v.renderFrame({ still: true });
        out.off = (!v._edl || !!v.edl) && !v.ground.visible;
        return out;
      });
      const ls = JSON.parse(lit.stored || '{}');
      check('lighting: head-light (Appearance menu), ambient occlusion and ground shadow (Settings) switch, are remembered and dropped while moving (#344)',
        ls.preset === 'head' && ls.ao && ls.shadow && lit.post && lit.ground && lit.shadow && lit.head && lit.movingSkipsAo && lit.off && errors.length === lBefore, `${JSON.stringify(lit)} ${errors.slice(lBefore).join(' | ')}`);
      // presentation aids (#345): explode, split view, hover highlight and a scale figure, all display only.
      // Without the mouse (clicks on elements, a synthetic hover and pick): the checks that follow depend on where it was left.
      const pBefore = errors.length;
      await page2.$eval('.menu-btn[data-menu="appearance"]', (el) => el.click());
      await page2.$eval('[data-present="explode"]', (el) => { el.value = '0.5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
      await page2.$eval('[data-present="split"]', (el) => el.click());
      await page2.$eval('[data-present="hover"]', (el) => el.click());
      await page2.keyboard.press('Escape');
      await page2.waitForTimeout(400);
      const pv = await page2.evaluate(() => {
        const { viewer: v } = window.onlineIfc, out = {};
        const bs = v.models.flatMap((m) => m.buckets);
        const plain = bs.find((b) => !b.inst && b.pos0), inst = bs.find((b) => b.inst0);
        out.moved = !!plain && plain.geometry.getAttribute('position').array !== plain.positions && plain.positions === plain.pos0.array;
        out.instMoved = !inst || (inst.inst !== inst.inst0 && inst.inst.matrices.some((x, i) => x !== inst.inst0.matrices[i]));
        out.split = !!v.split && v.renderer.domElement.style.width === '50%';
        const pl = v.container.querySelector('.split-plan');
        out.plan = !!pl && pl.width > 0 && [...pl.getContext('2d').getImageData(0, 0, pl.width, pl.height).data].some((x) => x > 0);
        // a point over an element, for hover and the figure
        const r = v.renderer.domElement.getBoundingClientRect();
        for (let i = 1; i < 20 && !out.at; i++) for (let j = 1; j < 20 && !out.at; j++) {
          const x = r.left + (r.width * i) / 20, y = r.top + (r.height * j) / 20;
          if (document.elementFromPoint(x, y) === v.renderer.domElement && v.pick(x, y)) out.at = { x, y };
        }
        return out;
      });
      if (pv.at) {
        await page2.evaluate((p) => window.onlineIfc.viewer.renderer.domElement.dispatchEvent(new PointerEvent('pointermove', { clientX: p.x, clientY: p.y, bubbles: true, pointerType: 'mouse' })), pv.at);
        await page2.waitForTimeout(150);
      }
      pv.hovered = await page2.evaluate(() => { let n = 0; window.onlineIfc.viewer.modelRoot.traverse((o) => { if (o.material?.color?.getHex() === 0x2cc8bc) n++; }); return n; });
      await page2.$eval('.menu-btn[data-menu="appearance"]', (el) => el.click());
      await page2.$eval('[data-present="figure"]', (el) => el.click());
      if (pv.at) await page2.evaluate((p) => { const v = window.onlineIfc.viewer; v.dispatchEvent(Object.assign(new Event('pick'), { hit: v.pick(p.x, p.y), originalEvent: new MouseEvent('click', { clientX: p.x, clientY: p.y }) })); }, pv.at);
      await page2.waitForTimeout(200);
      pv.figure = await page2.evaluate(() => {
        const f = window.onlineIfc.viewer.scene.children.find((o) => o.userData.scaleFigure);
        if (!f) return null;
        const top = Math.max(...f.children.map((c) => { c.geometry.computeBoundingBox(); return c.position.y + c.geometry.boundingBox.max.y; }));
        const bottom = Math.min(...f.children.map((c) => c.position.y + c.geometry.boundingBox.min.y));
        return +(top - bottom).toFixed(2);
      });
      await page2.$eval('.menu-btn[data-menu="appearance"]', (el) => el.click());
      await page2.$eval('[data-present="explode"]', (el) => { el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); });
      await page2.$eval('[data-present="split"]', (el) => el.click());
      await page2.$eval('[data-present="hover"]', (el) => el.click());
      await page2.$eval('[data-present="figure-clear"]', (el) => el.click());
      pv.off = await page2.evaluate(() => {
        const { viewer: v } = window.onlineIfc, bs = v.models.flatMap((m) => m.buckets);
        return !v.split && !v.container.querySelector('.split-plan') && !v.scene.children.some((o) => o.userData.scaleFigure)
          && bs.every((b) => (b.inst ? !b.inst0 || b.inst === b.inst0 : !b.pos0 && b.geometry.getAttribute('position').array === b.positions))
          && localStorage.getItem('vispecta.hover') === '0';
      });
      check('presentation: explode moves only the shown geometry, split view draws a plan, hover highlights, a 1.8 m figure is placed, and all turn off again (#345)',
        pv.moved && pv.instMoved && pv.split && pv.plan && pv.at && pv.hovered > 0 && pv.figure === 1.8 && pv.off && errors.length === pBefore, `${JSON.stringify(pv)} ${errors.slice(pBefore).join(' | ')}`);
    }
    // IFC (#198): a file that fails in the geometry worker is not parsed again on the main thread; the error is
    // shown (a stand-in worker fails after it has started)
    const ifcFail = await page2.evaluate(async () => {
      const RealWorker = window.Worker, { viewer } = window.onlineIfc, n0 = viewer.models.length;
      window.Worker = class {
        constructor(url, opts) { if (!/ifc-worker/.test(String(url))) return new RealWorker(url, opts); }
        postMessage() { setTimeout(() => { this.onmessage?.({ data: { stage: 'parsing' } }); this.onmessage?.({ data: { error: 'stand-in crash' } }); }, 0); }
        terminate() {}
      };
      try {
        const ifc = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('','',(''),(''),'','','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
        await window.onlineIfc.openFiles([new File([ifc], 'crash.ifc')]);
      } finally { window.Worker = RealWorker; }
      return { toast: [...document.querySelectorAll('.toast')].map((x) => x.textContent).find((x) => x.includes('crash.ifc')) || '', added: viewer.models.length - n0 };
    });
    // toasts are put in live regions: errors in role=alert, the rest in role=status (#202); read while the toast is shown
    const live = await page2.evaluate(() => ({
      err: [...document.querySelectorAll('.toast')].find((x) => x.textContent.includes('crash.ifc'))?.parentElement.getAttribute('role'),
      status: document.querySelector('#toasts-status')?.getAttribute('role'),
    }));
    check('IFC: a file that fails in the worker is not parsed again on the main thread (#198)', /stand-in crash/.test(ifcFail.toast) && ifcFail.added === 0, JSON.stringify(ifcFail));
    // Structure tree with the keyboard (#199): one tab stop, arrows move and open, Enter selects, Shift+F10 opens
    // the menu with focus on it, Escape gives the focus back
    await page2.click('.tab[data-tab="tree"]');
    const treeKb0 = await page2.evaluate(() => {
      window.onlineIfc.state.selection.clear();
      const stops = document.querySelectorAll('#tree [role="treeitem"][tabindex="0"]');
      stops[0]?.focus();
      return { stops: stops.length, role: document.querySelector('#tree .tree')?.getAttribute('role') };
    });
    const focused = () => page2.evaluate(() => { const a = document.activeElement; return { key: a.dataset?.key || a.className, expanded: a.getAttribute('aria-expanded'), level: a.getAttribute('aria-level'), selected: a.getAttribute('aria-selected') }; });
    await page2.keyboard.press('ArrowDown');
    const kbDown = await focused();
    // down to a closed row with children and open it
    for (let i = 0; i < 40 && (await focused()).expanded !== 'false'; i++) await page2.keyboard.press('ArrowDown');
    await page2.keyboard.press('ArrowRight');
    const kbOpen = await focused();
    await page2.keyboard.press('ArrowRight');
    const kbChild = await focused();
    await page2.keyboard.press('Enter');
    const kbSel = await page2.evaluate(() => ({ sel: [...window.onlineIfc.state.selection.values()].reduce((n, s) => n + s.size, 0), ariaSel: document.activeElement.getAttribute('aria-selected') }));
    await page2.keyboard.press('Shift+F10');
    const kbMenu = await page2.evaluate(() => ({ open: !document.querySelector('.ctx-menu').hidden, inMenu: !!document.activeElement.closest('.ctx-menu') }));
    await page2.keyboard.press('Escape');
    const kbBack = await focused();
    // "Make transparent" in the row menu turns into "Make opaque", which takes the transparency off again
    const clickItem = (label) => page2.evaluate((l) => { const b = [...document.querySelectorAll('.ctx-menu .ctx-item')].find((b) => b.textContent.trim() === l); if (!b) return 'missing'; b.click(); return 'ok'; }, label);
    const nOpaque = () => page2.evaluate(() => window.onlineIfc.viewer.models.reduce((n, m) => n + m.elementOpacity.size, 0));
    await page2.keyboard.press('Shift+F10');
    const opT = await clickItem('Make transparent');
    const opOn = await nOpaque();
    await page2.keyboard.press('Shift+F10');
    const opO = await clickItem('Make opaque');
    const opOff = await nOpaque();
    check('row menu: "Make opaque" removes the transparency "Make transparent" set', opT !== 'missing' && opO !== 'missing' && opOn > 0 && opOff === 0, JSON.stringify({ opT, opO, opOn, opOff }));
    // touch has no right button: a finger held still on the 3D view opens the context menu, and lifting it selects nothing
    const longPress = await page2.evaluate(async () => {
      const el = window.onlineIfc.viewer.renderer.domElement, r = el.getBoundingClientRect();
      const at = { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true };
      const menu = document.querySelector('.ctx-menu');
      el.setPointerCapture = el.releasePointerCapture = () => {}; // a synthetic pointer has nothing to capture
      el.dispatchEvent(new PointerEvent('pointerdown', at));
      await new Promise((ok) => setTimeout(ok, 250));
      const early = !menu.hidden;
      await new Promise((ok) => setTimeout(ok, 600));
      el.dispatchEvent(new PointerEvent('pointerup', at));
      delete el.setPointerCapture; delete el.releasePointerCapture;
      const m = menu.getBoundingClientRect();
      const res = { early, open: !menu.hidden, inside: m.right <= innerWidth && m.bottom <= innerHeight };
      return res;
    });
    await page2.keyboard.press('Escape');
    check('touch: a long press on the 3D view opens the context menu on screen', !longPress.early && longPress.open && longPress.inside, JSON.stringify(longPress));
    await page2.evaluate(() => { window.onlineIfc.state.selection.clear(); document.activeElement.blur(); });
    const treeKb = { treeKb0, kbDown, kbOpen, kbChild, kbSel, kbMenu, kbBack };
    check('Structure tree with the keyboard: arrows, open, Enter selects, Shift+F10 menu (#199)', treeKb0.stops === 1 && treeKb0.role === 'tree' && /^tree:/.test(kbDown.key) && kbOpen.expanded === 'true' && +kbChild.level === +kbOpen.level + 1 &&
      kbSel.sel > 0 && kbSel.ariaSel === 'true' && kbMenu.open && kbMenu.inMenu && kbBack.key === kbChild.key, JSON.stringify(treeKb));
    // show/hide buttons in the tree and the Classes list say whose they are and whether it is shown (#200)
    const eyes = await page2.evaluate(async () => {
      const all = [...document.querySelectorAll('#tree button.eye, #classes button.eye')];
      const names = all.map((b) => b.getAttribute('aria-label') || '');
      const b = document.querySelector('#tree button.eye');
      const before = b.getAttribute('aria-pressed');
      b.click();
      await new Promise((r) => setTimeout(r, 50));
      const after = document.querySelector(`#tree [data-key="${b.closest('.node').dataset.key}"] button.eye`).getAttribute('aria-pressed');
      document.querySelector(`#tree [data-key="${b.closest('.node').dataset.key}"] button.eye`).click();
      return { n: all.length, unique: new Set(names).size, named: names.every((x) => /^Show\/hide.*: \S/.test(x)), pressed: all.every((x) => ['true', 'false'].includes(x.getAttribute('aria-pressed'))), before, after };
    });
    check('tree: each show/hide button is named after its row and says if it is shown (#200)', eyes.n > 10 && eyes.unique > eyes.n / 2 && eyes.named && eyes.pressed && eyes.before === 'true' && eyes.after === 'false', JSON.stringify(eyes));
    check('toasts are announced: errors as alert, others as status (#202)', live.err === 'alert' && live.status === 'status', JSON.stringify(live));
    // tangent points: one dumbbell per inner boundary of the horizontal elements, switchable in Settings
    const tang = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, cb = document.querySelector('#tangent-marks');
      const count = () => { let n = 0; v.scene.traverse((o) => { if (o.name === 'tangent-marks') n += o.geometry.attributes.position.count / 68; }); return n; };
      const want = v.models.filter((m) => m.visible).flatMap((m) => m.alignments || []).reduce((a, al) => a + Math.max(0, (al.horizontal?.length || 0) - 1), 0);
      const on = count();
      cb.checked = false; cb.dispatchEvent(new Event('change'));
      const off = count();
      cb.checked = true; cb.dispatchEvent(new Event('change'));
      return { want, on, off, again: count() };
    });
    check('tangent points: a dumbbell where each horizontal element begins, switchable', tang.want > 0 && tang.on === tang.want && tang.off === 0 && tang.again === tang.want, JSON.stringify(tang));
    // Station tracker: a marker on the alignment with X, Y, Z; dragging the marker moves it along the alignment
    // (not the view), typing a station moves it there
    // the Alignment menu in groups: View, Go to, Analyse, Report (the sections are in the Section menu)
    const alnMenu = await page2.evaluate(() => [...document.querySelectorAll('[data-pop="alignment"] > *')]
      .map((x) => (x.classList.contains('menu-head') ? `#${x.textContent}` : x.dataset.action)).filter(Boolean).join(' '));
    check('Alignment menu grouped: View, Go to, Analyse, Report', alnMenu.startsWith('#View toggle-alignments toggle-trackparams #Go to station draw-line #Analyse profile corridor sight #Report trackreport'), alnMenu);
    // the marker's label stays hidden until the panel opens (no empty blue pill in the corner)
    const lab0 = await page2.evaluate(() => document.querySelector('.tracker-label').hidden);
    check('station label hidden before the station panel opens', lab0 === true, String(lab0));
    await page2.evaluate(() => document.querySelector('[data-action="station"]').click());
    await page2.waitForSelector('#station-panel:not([hidden])');
    await idle(page2);
    const trk0 = await page2.evaluate(() => ({ rows: document.querySelectorAll('#station-xyz dt').length, st: document.querySelector('#station-input').value }));
    const cam0 = await page2.evaluate(() => window.onlineIfc.viewer.camera.position.toArray());
    // press only once the view says the pointer is on the marker (grab cursor): under CI load the label can be a frame
    // behind the camera, so its place is read again until the pointer is on the marker
    let lab = null, grab = false;
    for (let i = 0; i < 5 && !grab; i++) {
      lab = await page2.evaluate(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const r = document.querySelector('.tracker-label').getBoundingClientRect(); return [r.x + r.width / 2, r.bottom + 3]; });
      await page2.mouse.move(lab[0] - 1, lab[1]); await page2.mouse.move(...lab);
      grab = await page2.waitForFunction(() => window.onlineIfc.viewer.renderer.domElement.style.cursor === 'grab', null, { timeout: 2000 }).then(() => true, () => false);
    }
    await page2.mouse.down();
    await page2.mouse.move(lab[0] + 150, lab[1] + 30, { steps: 6 }); await page2.mouse.up();
    await idle(page2);
    const trk1 = await page2.evaluate((cam0) => ({ st: document.querySelector('#station-input').value, cam: window.onlineIfc.viewer.camera.position.distanceTo({ x: cam0[0], y: cam0[1], z: cam0[2] }) }), cam0);
    await page2.fill('#station-input', '12+215');
    await page2.press('#station-input', 'Enter');
    const trkTyped = await page2.evaluate(() => document.querySelector('#station-input').value);
    check('station tracker: X, Y, Z shown, dragging moves the marker (not the view), a typed station moves it',
      trk0.rows >= 3 && trk1.st !== trk0.st && trk1.cam < 1e-6 && trkTyped === '12+215.000', JSON.stringify({ trk0, grab, at: lab.map(Math.round), dragged: trk1.st, camMoved: trk1.cam, trkTyped }));
    // the same panel: a cross section at the marker, and driving along from it hides the marker
    const nPl = await page2.evaluate(() => window.onlineIfc.viewer.planes.length);
    await page2.evaluate(() => document.querySelector('[data-action="station-section"]').click());
    await idle(page2);
    const stSec = await page2.evaluate(() => ({ n: window.onlineIfc.viewer.planes.length, st: [...document.querySelectorAll('.plane-row.station .val input')].at(-1)?.value }));
    // the cross section through the ground model (#374), moved to 12+300 (at the stream the strata are cut open):
    // its strata hatched per soil type in the section window, each labelled
    await page2.fill('.plane-row.station:last-child .val input', '12+300');
    await page2.press('.plane-row.station:last-child .val input', 'Enter');
    await page2.waitForFunction(() => window.onlineIfc.secViewer?.section?.layers.get('IfcGeotechnicalStratum')?.loops?.length, null, { timeout: 20000 }).catch(() => {});
    const soil = await page2.evaluate(() => {
      const sec = window.onlineIfc.secViewer?.section, L = sec?.layers.get('IfcGeotechnicalStratum');
      const texts = [...document.querySelectorAll('.secview .sv-svg > text')].map((x) => x.textContent);
      return { loops: L?.loops?.length || 0, hatch: document.querySelector('.secview .sv-soil')?.getAttribute('d')?.length || 0,
        labels: ['Postglacial sand (SU)', 'Clay till (ML)', 'Meltwater sand (DS)', 'Limestone (bryozoan limestone)'].filter((n) => texts.includes(n)).length };
    });
    check('soil layers: the cross section at 12+300 shows the four strata hatched and labelled in the section window (#374)', soil.loops >= 4 && soil.hatch > 1000 && soil.labels === 4, JSON.stringify(soil));
    // "only IFC annotations" in the drawing dialog: only IfcAnnotation stays ticked, and the points annotated
    // in the section window are where the breaklines (IfcAnnotation curves) cross it
    {
      const annOn0 = await page2.evaluate(() => [document.querySelector('#ann-on').checked, !!window.onlineIfc.secViewer?.showPoints]);
      await page2.evaluate(() => [...[...document.querySelectorAll('.plane-row.station')].at(-1).querySelectorAll('button')].find((b) => b.textContent.trim() === '2D').click());
      await page2.waitForSelector('#drawing-dialog[open]');
      await page2.evaluate(() => document.querySelector('[data-action="ann-only-annot"]').click());
      await page2.waitForFunction(() => window.onlineIfc.secViewer?.section?.annot?.runs?.length, null, { timeout: 20000 }).catch(() => {});
      const onlyAnn = await page2.evaluate(() => {
        const boxes = [...document.querySelectorAll('#ann-classes input')], A = window.onlineIfc.secViewer?.section?.annot;
        const pts = (A?.runs || []).flat();
        return { ticked: boxes.filter((b) => b.checked).map((b) => b.value), n: boxes.length, on: document.querySelector('#ann-on').checked, pts: pts.length, sig: pts.every((p) => p.sig === 190) };
      });
      await page2.evaluate((on) => {
        for (const b of document.querySelectorAll('#ann-classes input')) b.checked = true;
        window.onlineIfc.secViewer.showPoints = on[1];
        const el = document.querySelector('#ann-on'); el.checked = on[0]; el.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelector('#drawing-dialog').close();
      }, annOn0);
      check('drawing dialog: "only IFC annotations" ticks only IfcAnnotation and annotates where the breaklines cross the section',
        onlyAnn.ticked.join() === 'IfcAnnotation' && onlyAnn.n > 5 && onlyAnn.on && onlyAnn.pts >= 4 && onlyAnn.sig, JSON.stringify(onlyAnn));
    }
    await page2.evaluate(() => [...document.querySelectorAll('.plane-row.station')].at(-1).querySelector('.pl-head button:last-child').click());
    await page2.evaluate(() => document.querySelector('[data-action="drive-play"]').click());
    await page2.waitForFunction(() => document.querySelector('.tracker-label').hidden && document.querySelector('#station-input').value !== '12+215.000', null, { timeout: 5000 }).catch(() => {});
    const cab = await page2.evaluate(() => ({ label: document.querySelector('.tracker-label').hidden, st: document.querySelector('#station-input').value }));
    await page2.evaluate(() => document.querySelector('[data-action="drive-play"]').click());
    const nPl2 = await page2.evaluate(() => window.onlineIfc.viewer.planes.length);
    check('station panel: "Cross section here" adds a section at the marker, driving starts there and hides the marker',
      nPl2 === nPl && stSec.n === nPl + 1 && stSec.st === '12+215.000' && cab.label && cab.st !== '12+215.000', JSON.stringify({ nPl, stSec, cab }));
    await page2.evaluate(() => document.querySelector('[data-action="station-close"]').click());
    // the profile window (#291): the live cut along the path with stations along and real heights up; a click moves the station marker
    // without the power line high above and the ground model deep below, which would squeeze the profile into a thin strip
    const surroundVis = (on) => page2.evaluate((v) => { for (const m of window.onlineIfc.viewer.models) if (/^1[13]-/.test(m.name)) m.setVisible(v); }, on);
    await surroundVis(false);
    await page2.evaluate(() => document.querySelector('[data-action="profile"]').click());
    await page2.waitForSelector('#profile-dialog[open]');
    await page2.evaluate(() => { const sel = document.querySelector('#prof-path'); sel.value = sel.options[0].value; sel.dispatchEvent(new Event('change')); });
    await page2.evaluate(() => document.querySelector('[data-action="prof-window"]').click());
    await page2.waitForFunction(() => document.querySelector('.secview.sv-prof:not([hidden]) .sv-info')?.textContent, null, { timeout: 60000 });
    const pv = await page2.evaluate(() => {
      const v = document.querySelector('.secview.sv-prof'), texts = [...v.querySelectorAll('.sv-grid text')];
      return { dialog: document.querySelector('#profile-dialog').open, paths: v.querySelectorAll('.sv-svg > path').length, st: texts.filter((x) => /^\d+\+\d/.test(x.textContent)).length, sub: v.querySelectorAll('.sv-grid text.sv-sub').length, title: v.querySelector('.sv-title').textContent };
    });
    const pvBox = await page2.evaluate(() => { const r = document.querySelector('.secview.sv-prof .sv-svg').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await page2.mouse.click(...pvBox);
    const pvClick = await page2.evaluate(() => ({ marker: !document.querySelector('#station-panel').hidden, st: document.querySelector('#station-input').value, cur: document.querySelector('.secview.sv-prof .sv-station').value }));
    check('profile window: the cut along the path with stations and heights, the dialog closes, a click moves the station marker',
      !pv.dialog && pv.paths > 3 && pv.st >= 2 && pv.sub >= 2 && pvClick.marker && pvClick.cur !== '' && pvClick.st === pvClick.cur, JSON.stringify({ pv, pvClick }));
    // the vertical geometry is labelled; Shift+click twice measures distance, height and gradient (#292)
    const vgeo = await page2.evaluate(() => [...document.querySelectorAll('.secview.sv-prof .sv-svg > text')].map((x) => x.textContent));
    await page2.keyboard.down('Shift'); await page2.mouse.click(pvBox[0] - 60, pvBox[1]); await page2.mouse.click(pvBox[0] + 60, pvBox[1] - 10); await page2.keyboard.up('Shift');
    const pvMeas = await page2.evaluate(() => [...document.querySelectorAll('.secview.sv-prof .sv-svg > text')].map((x) => x.textContent).find((x) => x.includes('Δh')));
    check('profile window: gradients, VPIs with R and T and tangent points labelled; Shift+click measures (#292)',
      vgeo.some((x) => / ‰ · /.test(x)) && vgeo.some((x) => /^VPI \d+\+.* R \d+ .*T /.test(x)) && vgeo.some((x) => /^TP \d+\+/.test(x)) && /m · Δh -?\d+\.\d{3} m · -?\d+\.\d{2} ‰/.test(pvMeas || ''), JSON.stringify({ vgeo: vgeo.slice(0, 6), pvMeas }));
    // tiled A4 printing (#311): grid sizes with overlap, a point on the sheet that prints it, one shared drawing in the PDF
    {
      const one = tileGrid(), big = tileGrid({ cols: 3, rows: 8, orient: 'portrait', overlap: 10, margin: 5 }), wide = tileGrid({ cols: 8, rows: 3 });
      // the point 500 mm right, 300 mm down on the virtual paper: printed on the sheet whose print area holds it
      const p = [500, 300], t = big.tiles.find((q) => p[0] >= q.x + big.margin && p[0] < q.x + big.tw - big.margin && p[1] >= q.y + big.margin && p[1] < q.y + big.th - big.margin);
      const sec = { bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 300 }, layers: new Map([['IfcRail', { loops: [[[0, 0], [1000, 0], [1000, 300], [0, 300]]], open: [] }]]) };
      const lay = layout(sec, { paper: { cols: 8, rows: 3 }, scale: 'fit' });
      const pdf = new TextDecoder('latin1').decode(toPdfPages([{ section: sec, lay, info: { title: 'T' }, opts: {} }]));
      const r = { one: [one.W, one.H, one.tiles.length], big: [big.W, big.H, big.tiles.length], wide: [wide.W, wide.H], t: t && [t.col, t.row, p[0] - t.x, p[1] - t.y], scale: lay.scale,
        pages: (pdf.match(/\/Type \/Page /g) || []).length, forms: (pdf.match(/\/Subtype \/Form/g) || []).length };
      let tooMany = false;
      try { tileGrid({ cols: 4, rows: 4 }); } catch { tooMany = true; }
      check('tiled printing: A4 grid with overlap, a point on the right sheet, the drawing shared by all pages (#311)',
        JSON.stringify(r) === '{"one":[297,210,1],"big":[610,2306,24],"wide":[2306,610],"t":[2,1,100,13],"scale":1000,"pages":24,"forms":1}' && tooMany, JSON.stringify(r));
    }
    // A4 tiles (#314): a small drawing at a fixed scale on 3 × 3 tiles keeps only the sheets it or the title block touches;
    // a profile at a fixed scale is split by the width of the whole strip
    {
      const sec = { bounds: { minX: 0, minY: 0, maxX: 100, maxY: 50 }, layers: new Map() };
      const kept = layout(sec, { paper: { cols: 3, rows: 3, skipEmpty: true }, scale: 1000 }).grid.tiles.map((q) => `${q.col}${q.row}`).join();
      const all = layout(sec, { paper: { cols: 3, rows: 3 }, scale: 1000 }).grid.tiles.length;
      const strip = profileSheets(0, 5000, { paper: { cols: 5, rows: 1 }, scale: 1000 }), a4 = profileSheets(0, 5000, { paper: 'A4', scale: 1000 });
      check('tiled printing: empty sheets left out on request; profile sheets as long as the tile strip (#314)',
        kept === '11,12,22' && all === 9 && Math.round(strip[0].len) === 1401 && strip.length === 4 && a4.length === 20, JSON.stringify({ kept, all, strip: strip.length, len: strip[0].len, a4: a4.length }));
    }
    // tile marks (#312): every A4 page names itself and its number of the total, each neighbour is named on the joining edge,
    // the marks are thin vectors and the title block lies on the bottom-right sheet, right of its trim line
    {
      const sec = { bounds: { minX: 0, minY: 0, maxX: 500, maxY: 300 }, layers: new Map([['IfcRail', { loops: [[[0, 0], [500, 0], [500, 300], [0, 300]]], open: [] }]]) };
      const lay = layout(sec, { paper: { cols: 3, rows: 2 }, scale: 'fit' });
      const pdf = new TextDecoder('latin1').decode(toPdfPages([{ section: sec, lay, info: { title: 'Track' }, opts: {} }]));
      const labels = [...pdf.matchAll(/\(([A-C][12]) {2}\\267 {2}(\d) \/ 6 {2}\\267 {2}Track {2}\\267 {2}1:\d+\)/g)].map((x) => x[1] + x[2]).join();
      const last = lay.grid.tiles.at(-1), r = { labels, b1: (pdf.match(/\(B1\) Tj/g) || []).length, a1: (pdf.match(/\(A1\) Tj/g) || []).length, thin: pdf.includes('0.510 w'),
        title: lay.titleX + lay.margin / 2 >= last.x + lay.grid.overlap / 2 && lay.titleX > 0 };
      check('tiled printing: sheet names, numbers, neighbour references and marks; title block on one sheet (#312)',
        JSON.stringify(r) === '{"labels":"A11,B12,C13,A24,B25,C26","b1":3,"a1":2,"thin":true,"title":true}', JSON.stringify(r));
    }
    // key plan (#313): page 1 of a tiled PDF, the whole drawing with every sheet named and numbered like the sheets themselves,
    // sheets left out grey; off when the spec has no keyPlan
    {
      const sec = { bounds: { minX: 0, minY: 0, maxX: 100, maxY: 50 }, layers: new Map([['IfcRail', { loops: [[[0, 0], [100, 0], [100, 50], [0, 50]]], open: [] }]]) };
      const keyPlan = { grid: '3 × 3 A4, {n} sheets', note: 'Tape', empty: 'Grey: empty' };
      const lay = layout(sec, { paper: { cols: 3, rows: 3, skipEmpty: true, keyPlan }, scale: 1000 });
      const pdf = new TextDecoder('latin1').decode(toPdfPages([{ section: sec, lay, info: { title: 'Track' }, opts: {} }]));
      const first = pdf.slice(pdf.indexOf('/Type /Page '), pdf.indexOf('/Type /Page ', pdf.indexOf('/Type /Page ') + 1));
      const kp = pdf.slice(pdf.indexOf('/Fm1 Do Q\n'), pdf.indexOf('endstream', pdf.indexOf('/Fm1 Do Q\n')));
      const r = { count: pdf.match(/\/Count (\d+)/)[1], land: /MediaBox \[0 0 841\.89 595\.28\]/.test(first), names: [...kp.matchAll(/\(([A-C][1-3])\) Tj/g)].map((x) => x[1]).join(),
        nums: [...kp.matchAll(/\((\d) \/ 3\) Tj/g)].map((x) => x[1]).join(), grey: (kp.match(/0\.85 g /g) || []).length, texts: ['(3 \\327 3 A4, 3 sheets)', '(Tape)', '(Grey: empty)'].every((x) => kp.includes(x)),
        off: new TextDecoder('latin1').decode(toPdfPages([{ section: sec, lay: layout(sec, { paper: { cols: 3, rows: 3, skipEmpty: true }, scale: 1000 }), info: {}, opts: {} }])).match(/\/Count (\d+)/)[1] };
      check('tiled printing: key plan first, sheets named and numbered as on the tiles, empty ones grey, can be off (#313)',
        JSON.stringify(r) === '{"count":"4","land":true,"names":"A1,B1,C1,A2,B2,C2,A3,B3,C3","nums":"1,2,3","grey":6,"texts":true,"off":"3"}', JSON.stringify(r));
    }
    // geometry bands (#293) at the bottom of the window; turning one off in the dialog removes its row
    const bandLabels = () => page2.evaluate(() => [...document.querySelectorAll('.secview.sv-prof .sv-bands .sv-band-label')].map((x) => x.textContent));
    const bands1 = await bandLabels();
    await page2.evaluate(() => { const c = document.querySelector('#prof-band-grade'); c.checked = false; c.dispatchEvent(new Event('change')); });
    await page2.waitForFunction(() => ![...document.querySelectorAll('.secview.sv-prof .sv-band-label')].some((x) => x.textContent === 'Gradient'));
    const bands2 = await bandLabels();
    await page2.evaluate(() => { const c = document.querySelector('#prof-band-grade'); c.checked = true; c.dispatchEvent(new Event('change')); });
    check('profile window: geometry bands under the profile (terrain, gradient, …), each can be turned off (#293)',
      bands1.includes('Terrain') && bands1.includes('Gradient') && !bands2.includes('Gradient') && bands2.length === bands1.length - 1, JSON.stringify({ bands1, bands2 }));
    // design height and difference rows, vertical curves drawn in the gradient row, each with its own checkbox (#304)
    const bandLines = () => page2.evaluate(() => document.querySelectorAll('.secview.sv-prof .sv-bands .sv-band-line').length);
    const diffs = await page2.evaluate(() => [...document.querySelectorAll('.secview.sv-prof .sv-bands text')].map((x) => x.textContent).filter((x) => /^[+±-]\d+\.\d\d$/.test(x)).length);
    const lines1 = await bandLines();
    await page2.evaluate(() => { const c = document.querySelector('#prof-band-vcurve'); c.checked = false; c.dispatchEvent(new Event('change')); });
    await page2.waitForFunction((n) => document.querySelectorAll('.secview.sv-prof .sv-bands .sv-band-line').length < n, lines1);
    const lines2 = await bandLines();
    await page2.evaluate(() => { const c = document.querySelector('#prof-band-vcurve'); c.checked = true; c.dispatchEvent(new Event('change')); });
    // the layer list (#296): grouped options, a group box switches its group, the filter hides what does not match
    const lay = await page2.evaluate(async () => {
      const q = (x) => document.querySelector(x), count = () => q('#prof-layers-count').textContent;
      const n0 = count(), geo = q('.prof-group-box[data-group="geometry"]');
      geo.checked = false; geo.dispatchEvent(new Event('change'));
      const off = ['grade', 'vcurve', 'curve', 'cant'].every((k) => !q(`#prof-band-${k}`).checked), n1 = count();
      const saved = JSON.parse(localStorage.getItem('vispecta.profBands'));
      q('#prof-band-grade').click();
      const mixed = geo.indeterminate;
      geo.checked = true; geo.dispatchEvent(new Event('change'));
      const f = q('#prof-layers-filter'); f.value = 'speed'; f.dispatchEvent(new Event('input'));
      const shown = [...document.querySelectorAll('.prof-layer')].filter((x) => !x.hidden && !x.closest('.prof-group').hidden).map((x) => x.dataset.key);
      f.value = ''; f.dispatchEvent(new Event('input'));
      return { n0, n1, off, mixed, saved: saved.grade === false && saved.speed === true, shown: shown.join(), groups: document.querySelectorAll('.prof-group').length, n2: count() };
    });
    check('profile layer list: groups switch together (mixed state), a filter, the count and saved settings (#296)',
      lay.n0 === '10 / 10' && lay.off && lay.n1 === '6 / 10' && lay.mixed && lay.saved && lay.shown === 'speed' && lay.groups === 4 && lay.n2 === '10 / 10', JSON.stringify(lay));
    // unslop run 4: every disclosure shows the house marker (▸ that turns), none the browser's triangle or nothing
    const discl = await page2.evaluate(() => ['.prof-layers > summary', '#clash-exc > summary', '.ann-format > summary'].map((x) => {
      const el = document.querySelector(x);
      return el ? `${getComputedStyle(el, '::before').content}|${getComputedStyle(el).listStyleType}` : 'missing';
    }));
    check('disclosures use the house marker, not the browser triangle (unslop 4)', discl.every((m) => m === '"▸"|none'), JSON.stringify(discl));
    check('profile window: design height and difference rows, vertical curves in the gradient row can be turned off (#304)',
      bands1.slice(0, 3).join() === 'Design height,Terrain,Difference' && diffs >= 2 && lines2 === lines1 - 1, JSON.stringify({ bands1, diffs, lines1, lines2 }));
    // silhouettes (#296): elements within ±4 m of the path in grey under the cut; off with the checkbox
    const sils = () => page2.evaluate(() => document.querySelectorAll('.secview.sv-prof .sv-sil').length);
    const sil1 = await sils();
    await page2.evaluate(() => { const c = document.querySelector('#prof-band-sil'); c.checked = false; c.dispatchEvent(new Event('change')); });
    await page2.waitForFunction(() => !document.querySelector('.secview.sv-prof .sv-sil'));
    await page2.evaluate(() => { const c = document.querySelector('#prof-band-sil'); c.checked = true; c.dispatchEvent(new Event('change')); });
    await page2.waitForFunction(() => document.querySelector('.secview.sv-prof .sv-sil'));
    check('profile window: silhouettes of the elements near the path, can be turned off (#296)', sil1 > 0, `${sil1}`);
    // notes in the profile (#295): a text, an arrow and a cloud placed with clicks, shown in the window, exported and saved in the project
    const noteMode = (m) => page2.evaluate((v) => { const sel = document.querySelector('.secview.sv-prof .sv-notes'); sel.value = v; sel.dispatchEvent(new Event('change')); }, m);
    const noteType = async (text) => { await page2.waitForSelector('.secview.sv-prof .sv-note-input'); if (text) await page2.keyboard.type(text); await page2.keyboard.press('Enter'); };
    await noteMode('text'); await page2.mouse.click(pvBox[0] - 120, pvBox[1] - 30); await noteType('SmokeNote');
    await noteMode('arrow'); await page2.mouse.click(pvBox[0] - 40, pvBox[1] - 40); await page2.mouse.click(pvBox[0], pvBox[1]); await noteType('');
    await noteMode('cloud'); await page2.mouse.click(pvBox[0] + 60, pvBox[1] - 40); await page2.mouse.click(pvBox[0] + 140, pvBox[1] + 10); await noteType('CloudNote');
    const pvNotes = await page2.evaluate(() => ({
      texts: [...document.querySelectorAll('.secview.sv-prof .sv-svg > text')].map((x) => x.textContent).filter((x) => /Note$/.test(x)),
      saved: window.onlineIfc.projects.ctx.getExtra().profileNotes?.map((n) => `${n.kind}:${n.text}`).join(),
    }));
    await noteMode('');
    await page2.evaluate(() => document.querySelector('.secview.sv-prof .sv-export').click());
    const [noteDl] = await Promise.all([page2.waitForEvent('download', { timeout: 120000 }), page2.evaluate(() => document.querySelectorAll('.secview.sv-prof .sv-exp button')[1].click())]);
    const noteSvg = fs.readFileSync(await noteDl.path(), 'utf8');
    await noteMode('delete'); await page2.mouse.click(pvBox[0] - 120, pvBox[1] - 30); await noteMode('');
    const afterDel = await page2.evaluate(() => window.onlineIfc.projects.ctx.getExtra().profileNotes?.length);
    check('profile window: text, arrow and cloud notes placed by clicks, shown, exported to SVG, saved in the project and deleted by a click (#295)',
      pvNotes.texts.join() === 'SmokeNote,CloudNote' && pvNotes.saved === 'text:SmokeNote,arrow:,cloud:CloudNote' && noteSvg.includes('>SmokeNote</text>') && noteSvg.includes('>CloudNote</text>') && afterDel === 2,
      JSON.stringify({ pvNotes, afterDel, svg: noteSvg.includes('SmokeNote') }));
    await surroundVis(true);
    // scale and sheets (#294): at 1:500 / 1:50 the profile is split into A3 sheets; the window exports them as one PDF with the title block;
    // the masts are higher than the sheet, so the cut is clipped to the drawing area around the profile line
    const profSet = (vals) => page2.evaluate((v) => { for (const [id, x] of Object.entries(v)) { const el = document.querySelector(id); el.value = x; el.dispatchEvent(new Event('change')); } }, vals);
    await profSet({ '#prof-paper': 'A3', '#prof-hscale': '500', '#prof-vscale': '50', '#prof-overlap': '10', '#prof-tb-project': 'SmokeProj' });
    await page2.evaluate(() => document.querySelector('.secview.sv-prof .sv-export').click());
    const expItems = await page2.evaluate(() => [...document.querySelectorAll('.secview.sv-prof .sv-exp button')].map((b) => b.textContent));
    const [profDl] = await Promise.all([page2.waitForEvent('download', { timeout: 120000 }), page2.evaluate(() => document.querySelector('.secview.sv-prof .sv-exp button').click())]);
    const profPdf = fs.readFileSync(await profDl.path()).toString('latin1');
    const nSheets = +(profPdf.match(/\/Count (\d+)/) || [])[1];
    await profSet({ '#prof-hscale': 'fit', '#prof-tb-project': '', '#prof-overlap': '20', '#prof-vscale': '100' });
    check('profile window: export at a horizontal / vertical scale gives one PDF page per sheet, with the title block fields, too high sheets clipped (#294)',
      expItems.slice(0, 3).join() === 'PDF,SVG,DXF' && nSheets >= 2 && profPdf.includes('(SmokeProj)') && profPdf.includes(`(${nSheets} / ${nSheets})`) && profPdf.includes('1:500 / 1:50') && profPdf.includes(' re W n'), JSON.stringify({ expItems, nSheets, file: profDl.suggestedFilename() }));
    {
      // A4 tiles for the profile (#314): fitted on 2 × 5 tiles = 10 A4 pages; at 1:500 on a 5 × 1 strip each sheet is as long as
      // the five tiles together, so there are fewer sheets than on A3, each cut into 5 pages after its key plan (#313)
      const profPdfNow = async () => {
        await page2.evaluate(() => document.querySelector('.secview.sv-prof .sv-export').click());
        const [d] = await Promise.all([page2.waitForEvent('download', { timeout: 120000 }), page2.evaluate(() => document.querySelector('.secview.sv-prof .sv-exp button').click())]);
        return +(fs.readFileSync(await d.path()).toString('latin1').match(/\/Count (\d+)/) || [])[1];
      };
      await profSet({ '#prof-paper': 'tiles', '#prof-tile-cols': '2', '#prof-tile-rows': '5', '#prof-tile-orient': 'landscape', '#prof-hscale': 'fit' });
      const fitPages = await profPdfNow();
      await profSet({ '#prof-tile-rows': '1', '#prof-tile-cols': '5', '#prof-hscale': '500', '#prof-vscale': '50', '#prof-overlap': '10' });
      const stripPages = await profPdfNow();
      // the window's sheet view draws the tile grid as thin lines
      const sheetBtn = () => page2.evaluate(() => [...document.querySelectorAll('.secview.sv-prof .sv-head button')].find((b) => (b.title || b.getAttribute('aria-label') || '').startsWith('Show as the drawing')).click());
      await sheetBtn();
      await page2.waitForSelector('.secview.sv-prof .sv-tiles rect', { timeout: 30000 }).catch(() => {});
      const lines = await page2.evaluate(() => document.querySelectorAll('.secview.sv-prof .sv-tiles rect').length);
      await sheetBtn();
      await profSet({ '#prof-paper': 'A3', '#prof-hscale': 'fit', '#prof-overlap': '20', '#prof-vscale': '100' });
      check('profile: A4 tiles 2 × 5 give 10 pages + key plan; at a scale a 5 × 1 strip makes fewer, longer sheets of 5 pages + key plan (#314)',
        fitPages === 11 && stripPages % 6 === 0 && stripPages / 6 >= 1 && stripPages / 6 < nSheets && lines === 5, JSON.stringify({ fitPages, stripPages, nSheets, lines }));
    }
    await page2.evaluate(() => [...document.querySelectorAll('.secview.sv-prof .sv-head button')].at(-1).click());
    await page2.evaluate(() => document.querySelector('[data-action="station-close"]').click());
    // single-letter shortcuts can be turned off in Settings (#205)
    const keysOff = async (on) => {
      await page2.click('#settings-btn');
      await page2.waitForSelector('#settings-dialog[open]');
      if ((await page2.isChecked('#settings-single-keys')) !== on) await page2.click('#settings-single-keys');
      await page2.evaluate(() => document.querySelector('#settings-dialog').close());
      await page2.evaluate(() => document.activeElement?.blur());
      const x0 = await page2.evaluate(() => window.onlineIfc.state.xray);
      await page2.keyboard.press('x');
      const x1 = await page2.evaluate(() => window.onlineIfc.state.xray);
      if (x1 !== x0) await page2.keyboard.press('x');
      return x1 !== x0;
    };
    // transparency is also in the Visibility menu, next to X-ray (#269)
    const transp = await page2.evaluate(() => {
      const { viewer, state } = window.onlineIfc;
      const m = viewer.models.find((x) => x.elementIds?.size), id = [...m.elementIds][0];
      state.selection.clear(); state.selection.set(m, new Set([id]));
      const pop = document.querySelector('[data-pop="visibility"]');
      pop.querySelector('[data-action="sel-transparent"]').click();
      const on = m.elementOpacity.get(id);
      pop.querySelector('[data-action="sel-opacity-reset"]').click();
      const off = m.elementOpacity.has(id);
      state.selection.clear();
      return { on, off };
    });
    check('Visibility menu makes the selection transparent and solid again (#269)', transp.on === 0.25 && !transp.off, JSON.stringify(transp));
    const keysWhenOff = await keysOff(false), keysWhenOn = await keysOff(true);
    check('single-letter shortcuts can be turned off in Settings (#205)', !keysWhenOff && keysWhenOn, JSON.stringify({ keysWhenOff, keysWhenOn }));
    // every dialog is named by its title (#203), also the quantities dialog built in JS
    await page2.keyboard.press('q');
    await page2.waitForSelector('#qto-dialog[open]');
    const dlgNames = await page2.evaluate(() => [...document.querySelectorAll('dialog')].map((d) => {
      const id = d.getAttribute('aria-labelledby');
      return { id: d.id, name: (d.getAttribute('aria-label') || (id && document.getElementById(id)?.textContent) || '').trim() };
    }).filter((x) => !x.name).map((x) => x.id));
    // an optional part left out must not show up as the word "null" (replaceChildren turns null into text)
    const qtoNull = await page2.evaluate(() => [...document.querySelector('#qto-dialog').childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() === 'null'));
    await page2.evaluate(() => document.querySelector('#qto-dialog').close());
    check('every dialog has an accessible name from its title (#203)', dlgNames.length === 0, dlgNames.join(', '));
    check('the quantities dialog shows no "null" text', !qtoNull);
    // quantities clipped to a drawn area or a station range (#195): first the clipping itself (Node), then the dialog
    {
      const vs = [[0, 0, 5], [2, 0, 5], [2, 1, 5], [0, 1, 5], [0, 0, 6], [2, 0, 6], [2, 1, 6], [0, 1, 6]];
      const P = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].flatMap((f) => f.flatMap((i) => vs[i]));
      const share = (regions) => clipShares(clipSums(P, makeBoundary(regions)));
      const half = share(polygonRegions([[1, -1], [3, -1], [3, 2], [1, 2]]));
      const ell = share(polygonRegions([[-1, -1], [3, -1], [3, 0.5], [1.5, 0.5], [1.5, 3], [-1, 3]])); // concave: a 0.5 × 0.5 corner is outside
      const poly = [[-10, 0.5], [1, 0.5], [1.5, 0.6], [20, 10]], cum = [0];
      for (let k = 1; k < poly.length; k++) cum.push(cum[k - 1] + Math.hypot(poly[k][0] - poly[k - 1][0], poly[k][1] - poly[k - 1][1]));
      const st = share(stationRegions({ poly, cum }, 10.5, 11)); // x 0.5 … 1.0, no lateral limit
      const r = [half.volume, half.area, ell.volume, st.volume].map((x) => +x.toFixed(9));
      check('quantities: clipping a box to an area (half, concave) and a station range gives the share inside (#195)', r.join() === '0.5,0.5,0.875,0.25', r.join());
    }
    // clipping to a long station range without lateral limit uses the region grid (#249): same shares as
    // trying every region, and 60k triangles along a 2 km curve in a fraction of the old ~6 s
    {
      const R = 1000, poly = [], cum = [0];
      for (let k = 0; k <= 2000; k++) { const a = k / 1000; poly.push([R * Math.sin(a), R - R * Math.cos(a)]); if (k) cum.push(cum[k - 1] + Math.hypot(poly[k][0] - poly[k - 1][0], poly[k][1] - poly[k - 1][1])); }
      const P = [];
      for (let n = 0; n < 60000; n++) { const a = n / 25000, o = ((n * 7919) % 40) - 20, x = (R - o) * Math.sin(a), y = R - (R - o) * Math.cos(a), z = n % 5; P.push(x, y, z, x + 0.5, y, z, x, y + 0.5, z + 0.3); }
      const b = makeBoundary(stationRegions({ poly, cum }, 200, 2200));
      const t0 = performance.now(), fast = clipShares(clipSums(P, b)), ms = performance.now() - t0;
      const all = { ...b, grid: { ...b.grid, nx: 1, ny: 1, cells: [b.regions.map((_, k) => k)], ci: () => 0 } };
      const slow = clipShares(clipSums(P.slice(9 * 4000, 9 * 7000), all)), part = clipShares(clipSums(P.slice(9 * 4000, 9 * 7000), b));
      const same = ['volume', 'area', 'planArea'].every((k) => Math.abs(slow[k] - part[k]) < 1e-9) && part.area > 0.2 && part.area < 0.8 && fast.area > 0.3 && fast.area < 0.95;
      check('quantities: clipping to a long station range is fast and gives the same shares (#249)', same && ms < 800, JSON.stringify({ ms: Math.round(ms), fast, slow, part }));
    }
    await page2.keyboard.press('q');
    await page2.waitForSelector('#qto-dialog[open]');
    const qtoRead = () => page2.evaluate(() => {
      const d = document.querySelector('#qto-dialog'), num = (td) => +td.textContent.replace(/,/g, '');
      const row = (tr) => tr && [...tr.children].slice(1).map(num);
      return { total: row(d.querySelector('tfoot tr')), rail: row([...d.querySelectorAll('tbody tr')].find((tr) => tr.firstChild.textContent === 'IfcRail')), info: d.querySelector('.qto-bound-info')?.textContent || '' };
    });
    const qtoScope = (v) => page2.selectOption('#qto-dialog .qto-controls select >> nth=0', v);
    await qtoScope('visible');
    const qVis = await qtoRead();
    // a drawn rectangle around the whole scene, and one across the track from 100 to 200 m along it
    const alLen = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, b = v.sceneBox(), p = v.toIfc(b.min), q = v.toIfc(b.max);
      const al = v.models.filter((m) => m.visible).flatMap((m) => m.alignments || [])[0];
      const at = (s) => { let k = 1; while (k < al.cum.length - 1 && al.cum[k] < s) k++; const f = (s - al.cum[k - 1]) / (al.cum[k] - al.cum[k - 1]); return [0, 1].map((i) => al.poly[k - 1][i] + (al.poly[k][i] - al.poly[k - 1][i]) * f); };
      const a = at(100), c = at(200), l = Math.hypot(c[0] - a[0], c[1] - a[1]), n = [(a[1] - c[1]) / l * 60, (c[0] - a[0]) / l * 60];
      const path = (name, pts) => ({ id: `smoke-${name}`, name, poly: pts, cum: pts.map(() => 0), length: 0, station0: 0, vertical: [], referents: [], zs: pts.map(() => 0), drawn: true, model: null });
      const x0 = Math.min(p.x, q.x) - 10, x1 = Math.max(p.x, q.x) + 10, y0 = Math.min(p.y, q.y) - 10, y1 = Math.max(p.y, q.y) + 10;
      window.onlineIfc.drawnPaths.push(path('Smoke all', [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]),
        path('Smoke part', [[a[0] + n[0], a[1] + n[1]], [c[0] + n[0], c[1] + n[1]], [c[0] - n[0], c[1] - n[1]], [a[0] - n[0], a[1] - n[1]]]));
      return al.length;
    });
    await qtoScope('area');
    await page2.selectOption('#qto-dialog .qto-bound select', { label: 'Smoke all' });
    const qAll = await qtoRead();
    await page2.selectOption('#qto-dialog .qto-bound select', { label: 'Smoke part' });
    const qPart = await qtoRead();
    await qtoScope('station'); // the first alignment over its whole length
    const qRange = await qtoRead();
    await page2.fill('[data-qto="to"]', await page2.evaluate(() => document.querySelector('[data-qto="from"]').value.replace(/^(\d+)\+(\d+)/, (_, km, m) => `${km}+${String(+m + 100).padStart(3, '0')}`)));
    await page2.press('[data-qto="to"]', 'Tab');
    const q100 = await qtoRead();
    const [qtoDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => [...document.querySelectorAll('#qto-dialog button')].find((b) => b.textContent === 'Export CSV').click())]);
    const qtoCsv = fs.readFileSync(await qtoDl.path(), 'utf8').replace(/^\uFEFF/, '').split('\r\n');
    // the section box as a boundary, and a note that sections do not limit the other scopes (#266)
    const boxPlanes = (add) => page2.evaluate((on) => {
      const v = window.onlineIfc.viewer;
      for (const p of v.planes.filter((x) => x.boxPart)) v.removePlane(p);
      if (on) v.addSectionBox(v.sceneBox());
    }, add);
    await boxPlanes(true);
    await qtoScope('box');
    const qBox = await qtoRead();
    // the box turned in plan (#324): by 180° it covers the same rectangle, by 30° the track's ends fall outside
    const turnedQto = async (deg) => { await page2.evaluate((a) => window.onlineIfc.viewer.setBoxAngle(a * Math.PI / 180), deg); await qtoScope('visible'); await qtoScope('box'); return qtoRead(); };
    const qBox180 = await turnedQto(180), qBox30 = await turnedQto(30);
    const sum = (q) => q.total.slice(1).reduce((a, b) => a + b, 0);
    check('quantities: a section box turned in plan clips the quantities by its turned rectangle (#324)',
      qBox180.total.slice(1).every((v, i) => Math.abs(v - qVis.total[i + 1]) <= 0.001 * Math.abs(qVis.total[i + 1])) && sum(qBox30) < sum(qVis) && sum(qBox30) > 0,
      JSON.stringify({ b180: qBox180.total, b30: qBox30.total, vis: qVis.total }));
    await qtoScope('visible');
    const qNote = await page2.evaluate(() => !!document.querySelector('#qto-dialog .qto-planes-note'));
    await boxPlanes(false);
    check('quantities: a section box around the scene gives the visible totals; sections get a note (#266)',
      qBox.total[0] === qVis.total[0] && qBox.total.slice(1).every((v, i) => Math.abs(v - qVis.total[i + 1]) <= 0.001 * Math.abs(qVis.total[i + 1])) && /Section box/.test(qBox.info) && qNote,
      JSON.stringify({ box: qBox.total, vis: qVis.total, info: qBox.info, qNote }));
    await qtoScope('visible');
    await page2.evaluate(() => { const d = window.onlineIfc.drawnPaths; d.splice(d.findIndex((p) => p.name === 'Smoke all'), 2); document.querySelector('#qto-dialog').close(); });
    const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.abs(b);
    check('quantities: an area around the whole scene gives the same totals as all visible elements (#195)',
      qAll.total[0] === qVis.total[0] && qAll.total.slice(1).every((v, i) => near(v, qVis.total[i + 1], 0.001)), `${qAll.total} / ${qVis.total}`);
    // rail length (last column) in the part: its share equals the length of the part along the track
    const railShare = (q) => q.rail[q.rail.length - 1] / qRange.rail[qRange.rail.length - 1];
    check('quantities: rail length in a 100 m station range and in a 100 m wide area across the track is 100 m per rail (#195)',
      near(railShare(q100), 100 / alLen, 0.01) && near(railShare(qPart), 100 / alLen, 0.02) && q100.total[1] < qVis.total[1] && qPart.total[1] < qVis.total[1] && /100\.000 m/.test(q100.info),
      `${railShare(q100) * alLen} m, ${railShare(qPart) * alLen} m; ${q100.info}`);
    check('quantities: the CSV states the boundary and marks prorated columns (#195)', /Geometry clipped/.test(qtoCsv[0]) && /\(prorated\)/.test(qtoCsv[1]), `${qtoCsv[0]} | ${qtoCsv[1]}`);
    // a vertical section through two clicked points (#324): the second click is in the air
    await page2.evaluate(() => { window.onlineIfc.viewer.clearPlanes(); window.onlineIfc.viewer.setView('top'); });
    await idle(page2);
    const lcv = await page2.evaluate(() => { const r = document.querySelector('#viewport canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    await page2.evaluate(() => document.querySelector('[data-action="plane-line"]').click());
    await page2.mouse.click(lcv.x + lcv.w * 0.5, lcv.y + lcv.h * 0.5);
    const lineHint = await page2.evaluate(() => document.querySelector('#mode-hint').textContent);
    await page2.mouse.click(lcv.x + lcv.w * 0.5 + 200, lcv.y + lcv.h * 0.5 + 120);
    const line2 = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, p = v.planes[0];
      if (!p) return null;
      const pos = v.getPlanePos(p);
      document.querySelector('#plane-list .plane-row .step:last-of-type').click(); // › one step
      const stepped = v.getPlanePos(p) - pos;
      v.flipPlane(p);
      return { n: v.planes.length, axis: p.axis, ny: p.plane.normal.y, stepped, picking: v.container.classList.contains('picking'), cuts: v.renderer.clippingPlanes.length };
    });
    check('sections: two clicked points give a vertical section that steps and flips like the others (#324)',
      line2?.n === 1 && line2.axis === 'custom' && Math.abs(line2.ny) < 1e-9 && Math.abs(line2.stepped - 1) < 1e-6 && !line2.picking && line2.cuts === 1 && /second/i.test(lineHint), JSON.stringify({ line2, lineHint }));
    // an X section turned and tilted: typed angle, ↑ in the field, the handles in 3D, back to straight
    await page2.evaluate(() => { window.onlineIfc.viewer.clearPlanes(); window.onlineIfc.viewer.setView('iso'); document.querySelector('[data-plane="x"]').click(); });
    await idle(page2);
    const tilt0 = await page2.evaluate(() => window.onlineIfc.viewer.getPlanePos(window.onlineIfc.viewer.planes[0]));
    await page2.click('#plane-list .pl-tiltbtn');
    await page2.fill('#plane-list .pl-tilt .pl-angle:first-child input', '10');
    await page2.press('#plane-list .pl-tilt .pl-angle:first-child input', 'Enter');
    await page2.press('#plane-list .pl-tilt .pl-angle:nth-child(2) input', 'ArrowUp');
    // the handles are placed when the view is drawn next: wait for that frame (CI load)
    const tiltHandles = await page2.waitForFunction(() => [...document.querySelectorAll('.tilt-handle')].filter((b) => !b.hidden).length === 2, null, { timeout: 15000 }).then(() => 2, () => 0);
    const tilted = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, p = v.planes[0], n = p.plane.normal;
      const r = { deg: v.planeTilt(p).map((a) => Math.round(a * 1800 / Math.PI) / 10), ny: n.y, pos: v.getPlanePos(p), };
      document.querySelector('#plane-list .pl-tilt button:not(.step)').click(); // straight
      r.back = v.planeTilt(p).map((a) => Math.abs(a) < 1e-9);
      return r;
    });
    check('sections: an X section turns and tilts by typed angles and ↑, keeps its position, shows two handles and goes back to straight',
      tilted.deg[0] === 10 && tilted.deg[1] === 1 && Math.abs(tilted.ny + Math.sin(Math.PI / 180)) < 1e-9 && Math.abs(tilted.pos - tilt0) < 1e-6 && tiltHandles === 2 && tilted.back.every(Boolean), JSON.stringify({ tilted, tilt0, tiltHandles }));
    // the section box turned in plan: typed angle, the handle, undo (#324)
    await page2.evaluate(() => { const v = window.onlineIfc.viewer; v.clearPlanes(); v.setView('iso'); document.querySelector('[data-action="section-box"]').click(); });
    await idle(page2);
    await page2.fill('#plane-list .plane-box input', '30');
    await page2.press('#plane-list .plane-box input', 'Enter');
    await page2.evaluate(() => window.onlineIfc.history.commit());
    const deg = () => page2.evaluate(() => window.onlineIfc.viewer.sectionBoxFrame()?.angle * 180 / Math.PI);
    const typed = await deg();
    // the whole box in view, so its handle is on screen
    await page2.evaluate(() => window.onlineIfc.viewer.setView('top'));
    await idle(page2);
    await page2.evaluate(() => { const v = window.onlineIfc.viewer, b = v.sceneBox(); v.fitBox(b.clone().expandByVector(b.getSize(new v.camera.position.constructor()).multiplyScalar(0.5))); });
    await idle(page2);
    const hb = await page2.evaluate(() => { window.onlineIfc.viewer.renderFrame(); const b = document.querySelector('.box-handle'); const r = b.getBoundingClientRect(); return b.hidden ? null : { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    if (hb) { await page2.mouse.move(hb.x, hb.y); await page2.mouse.down(); await page2.mouse.move(hb.x - 60, hb.y + 80); await page2.mouse.up(); }
    const dragged = await deg();
    const boxState = await page2.evaluate(() => { const v = window.onlineIfc.viewer; const x = v.planes.find((p) => p.boxPart === 'min' && p.axis === 'x'); return { n: v.planes.length, nx: x.plane.normal.toArray(), helper: !!v.boxFrame }; });
    await page2.evaluate(() => { window.onlineIfc.history.commit(); window.onlineIfc.history.undo(); });
    const undone = await deg();
    check('sections: the section box turns by a typed angle and by its handle, and undo turns it back (#324)',
      Math.abs(typed - 30) < 1e-6 && hb && Math.abs(dragged - 30) > 1 && Math.abs(undone - 30) < 1e-6 && boxState.n === 6 && Math.abs(boxState.nx[0] - Math.cos(Math.PI / 6)) < 0.2,
      JSON.stringify({ typed, hb, dragged, undone, boxState }));
    // a work area from the box: crops without cut faces, switches off and on, renames, persists, undo (#324)
    page2.once('dialog', (d) => d.accept('Smoke area'));
    await page2.evaluate(() => [...document.querySelectorAll('#plane-list .plane-box button')].find((b) => b.textContent === 'Work area').click());
    await idle(page2);
    const area = () => page2.evaluate(() => {
      const v = window.onlineIfc.viewer, chip = document.querySelector('#area-chip');
      v.renderFrame(); // the cut follows the planes on the next frame
      return { planes: v.planes.length, area: v.areaPlanes.length, clip: v.renderer.clippingPlanes.length, faces: v.cutlines.triangles, chip: chip.hidden ? null : chip.value, label: chip.selectedOptions[0]?.textContent };
    });
    const a1 = await area();
    const areaSaved = await page2.evaluate(() => ({ ws: JSON.parse(window.onlineIfc.views.workspaceJson()).workAreas, proj: window.onlineIfc.projects.ctx.getExtra().workAreas }));
    // a plan section still works inside it, and its cut is cropped by the area
    await page2.evaluate(() => { document.querySelector('[data-plane="y"]').click(); });
    await idle(page2);
    const a2 = await area();
    await page2.evaluate(() => window.onlineIfc.history.commit());
    await page2.selectOption('#area-chip', '');
    const aOff = await area();
    await page2.evaluate(() => { window.onlineIfc.history.commit(); window.onlineIfc.history.undo(); });
    const aUndo = await area();
    page2.once('dialog', (d) => d.accept('Bridge'));
    await page2.selectOption('#area-chip', 'rename');
    const aRen = await area();
    check('work area: made from the section box it crops the view without cut faces, and is saved in projects and workspace files (#324)',
      a1.planes === 0 && a1.area === 6 && a1.clip === 6 && a1.faces === 0 && a1.chip === '0' && /Smoke area/.test(a1.label)
        && areaSaved.ws?.list?.[0]?.name === "Smoke area" && areaSaved.ws.active === 0 && areaSaved.proj?.list?.length === 1,
      JSON.stringify({ a1, areaSaved }));
    check('work area: sections work inside it; off, undo, rename in the status bar (#324)',
      a2.planes === 1 && a2.clip === 7 && aOff.area === 0 && aOff.chip === '' && aUndo.area === 6 && aUndo.chip === '0' && /Bridge/.test(aRen.label) && aRen.chip === '0',
      JSON.stringify({ a2, aOff, aUndo, aRen }));
    await page2.selectOption('#area-chip', 'delete');
    const aDel = await area();
    await page2.evaluate(() => window.onlineIfc.viewer.clearPlanes());
    check('work area: delete removes it and the status bar control (#324)', aDel.area === 0 && aDel.chip === null, JSON.stringify(aDel));
    // axe-core with the rail sample loaded, beyond the start page (#204): the Views and Issues tabs, the
    // Settings and IDS dialogs
    await page2.evaluate(fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8'));
    const axeRun = (within = null) => page2.evaluate(async (q) => {
      const res = await window.axe.run(q ? document.querySelector(q) : document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, rules: { 'heading-order': { enabled: true } } });
      return res.violations.filter((v) => ['serious', 'critical'].includes(v.impact) || v.id === 'heading-order').map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target.join(' ')}`);
    }, within);
    const axe2 = {};
    for (const tab of ['views', 'issues']) {
      await page2.click(`.tab[data-tab="${tab}"]`);
      axe2[tab] = await axeRun();
    }
    for (const [name, open] of [['settings', '#settings-btn'], ['ids', '[data-action="ids"]']]) {
      await page2.evaluate((q) => document.querySelector(q).click(), open);
      await page2.waitForSelector(`#${name}-dialog[open]`);
      axe2[name] = await axeRun();
      await page2.evaluate((q) => document.querySelector(q).close(), `#${name}-dialog`);
    }
    // IDS editor (#325): the four examples open and save without losing content, a new IDS made in the
    // editor validates against the buildingSMART XSD, and "Check models" runs the check on it
    const xsdDir = path.join(ROOT, 'tests/fixtures/ids-xsd');
    const xsdOk = async (xml) => {
      const r = await validateXML({ xml: [{ fileName: 'test.ids', contents: xml }], schema: [fs.readFileSync(path.join(xsdDir, 'ids.xsd'), 'utf8')],
        preload: ['XMLSchema.xsd', 'datatypes.xsd', 'xml.xsd'].map((f) => ({ fileName: f, contents: fs.readFileSync(path.join(xsdDir, f), 'utf8') })) });
      return r.valid || r.errors.map((e) => e.rawMessage).join(' | ').slice(0, 300);
    };
    const idseSave = async () => {
      const [dl] = await Promise.all([page2.waitForEvent('download'), page2.click('#idse-save')]);
      return fs.readFileSync(await dl.path(), 'utf8');
    };
    const idseOpen = async (example) => {
      await page2.evaluate((ex) => {
        if (!document.querySelector('#ids-dialog').open) document.querySelector('[data-action="ids"]').click();
        const sel = document.querySelector('#ids-example');
        sel.value = ex; sel.dispatchEvent(new Event('change'));
        document.querySelector('[data-action="ids-edit"]').click();
      }, example);
      await page2.waitForSelector('#ids-editor[open]');
      await page2.waitForFunction(() => document.querySelector('#loading').hidden && document.querySelector('#idse-psets').options.length);
    };
    const roundTrip = {};
    for (const ex of fs.readdirSync(path.join(ROOT, 'public/examples/ids'))) {
      await idseOpen(ex);
      const saved = await idseSave();
      const same = await page2.evaluate(([a, b]) => {
        // element names, attributes and texts, in order, ignoring whitespace between elements
        const canon = (el) => [el.localName, [...el.attributes].filter((x) => !x.name.startsWith('xmlns')).map((x) => `${x.name}=${x.value}`).sort(),
          el.children.length ? '' : el.textContent.trim(), [...el.children].map(canon)];
        const c = (s) => JSON.stringify(canon(new DOMParser().parseFromString(s, 'application/xml').documentElement));
        return c(a) === c(b);
      }, [fs.readFileSync(path.join(ROOT, 'public/examples/ids', ex), 'utf8'), saved]);
      roundTrip[ex] = same && (await xsdOk(saved));
      await page2.evaluate(() => document.querySelector('#ids-editor').close());
    }
    check('IDS editor: the four example files open and save without losing content, and validate against the IDS 1.0 XSD (#325)',
      Object.keys(roundTrip).length === 4 && Object.values(roundTrip).every((v) => v === true), JSON.stringify(roundTrip));
    // a new IDS: the pickers suggest names from the loaded models
    await idseOpen('');
    const picked = await page2.evaluate(() => {
      const q = (s) => document.querySelector(s), opts = (id) => [...q(`#${id}`).options].map((o) => o.value);
      const set = (el, v) => { el.value = v; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input')); };
      q('#idse-new').click();
      const empty = document.querySelectorAll('#idse-specs details').length;
      set(q('#ids-editor [data-info="title"]'), 'Smoke test');
      set(q('#ids-editor [data-info="date"]'), '2026-12-22');
      q('#idse-add-spec').click();
      const spec = () => q('#idse-specs > details:last-child');
      const [classes, psets, props] = [opts('idse-classes'), opts('idse-psets'), opts('idse-props')];
      const entityIn = spec().querySelector('.idse-facets .idse-val input');
      set(entityIn, classes[0]);
      // requirements: a property with a range, an attribute that is one of two values
      set(spec().querySelectorAll('.idse-facets')[1].querySelector(':scope > select'), 'property');
      const prop = spec().querySelectorAll('.idse-facets')[1].querySelector('.idse-facet');
      const [pIn, bIn, vIn] = prop.querySelectorAll('.idse-val input');
      set(pIn, psets[0]); set(bIn, props[0]);
      set(prop.querySelectorAll('.idse-val select')[2], 'range'); set(vIn, '0..100');
      set(spec().querySelectorAll('.idse-facets')[1].querySelector(':scope > select'), 'attribute');
      const attr = spec().querySelectorAll('.idse-facets')[1].querySelectorAll('.idse-facet')[1];
      set(attr.querySelector('.idse-val input'), 'Name');
      set(attr.querySelectorAll('.idse-val select')[1], 'enum'); set(attr.querySelectorAll('.idse-val input')[1], 'A | B');
      return { empty, classes: classes.length, ifc: classes.every((c) => /^IFC[A-Z0-9]+$/.test(c)), signal: classes.includes('IFCSIGNAL'), psets: psets.length, props: props.length, list: entityIn.getAttribute('list') };
    });
    const made = await idseSave();
    check('IDS editor: class, property set and property pickers list names from the loaded models (#325)',
      picked.empty === 0 && picked.classes > 0 && picked.ifc && picked.psets > 0 && picked.props > 0 && picked.list === 'idse-classes', JSON.stringify(picked));
    const madeOk = await xsdOk(made);
    check('IDS editor: a new IDS with a range and an enumeration validates against the IDS 1.0 XSD (#325)',
      madeOk === true && /<xs:minInclusive value="0"\/><xs:maxInclusive value="100"\/>/.test(made) && /<xs:enumeration value="A"\/><xs:enumeration value="B"\/>/.test(made), String(madeOk));
    // the editor alone: toasts and the view cube behind the modal are not its targets (axe target-size)
    axe2.idsEditor = await axeRun('#ids-editor');
    // an invalid IDS is not saved: a message says what is missing
    const invalid = await page2.evaluate(async () => {
      const name = document.querySelector('#idse-specs > details:last-child input');
      name.value = ''; name.dispatchEvent(new Event('input'));
      let downloads = 0;
      const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) downloads++; else orig.call(this); };
      document.querySelector('#idse-save').click();
      HTMLAnchorElement.prototype.click = orig;
      name.value = 'Spec'; name.dispatchEvent(new Event('input'));
      return { downloads, toast: [...document.querySelectorAll('#toasts-alert .toast')].pop()?.textContent };
    });
    check('IDS editor: an IDS with a missing specification name is not saved, and a message says why (#325)', invalid.downloads === 0 && /1/.test(invalid.toast || ''), JSON.stringify(invalid));
    // "Check models" checks the ticked models against the IDS in the editor (the Python run is stood in for)
    const idseRun = await page2.evaluate(async () => {
      const { python } = window.onlineIfc, orig = python.runCodeResult;
      const sent = [];
      python.runCodeResult = async (code, { files }) => {
        sent.push(files[0].text);
        return { result: JSON.stringify({ title: 'Smoke test', status: true, specs: [{ name: 'Spec', status: true, skipped: false, applicable: 0, pass: 0, fail: 0, cardinality: 'optional', requirements: [], failed: [], applicableIds: [] }] }) };
      };
      try {
        document.querySelector('#idse-run').click();
        await new Promise((r) => setTimeout(r, 300));
      } finally { python.runCodeResult = orig; }
      const panel = document.querySelector('#ids-panel');
      return { runs: sent.length, models: document.querySelectorAll('#ids-models input:checked').length, title: sent[0]?.includes('<ids:title>Smoke test</ids:title>'),
        panel: !panel.hidden, closed: !document.querySelector('#ids-editor').open && !document.querySelector('#ids-dialog').open };
    });
    check('IDS editor: "Check models" runs the IDS check on the ticked models and shows the results (#325)',
      idseRun.runs === idseRun.models && idseRun.runs > 0 && idseRun.title && idseRun.panel && idseRun.closed, JSON.stringify(idseRun));
    await page2.evaluate(() => document.querySelector('#ids-panel .cmp-head .icon-btn').click());
    // IDS from a requirement table (#384): in Node, template -> specifications -> the same rows, bad rows
    // listed by row number; in the editor, the downloaded template imports, exports as the same sheet,
    // validates against the XSD and runs on the sample (Python stood in for as above)
    {
      const tt = tableToSpecs(IDS_TEMPLATE), back = specsToTable({ specs: tt.specs });
      const bad = tableToSpecs(parseCsv(`${IDS_TEMPLATE[0].join(';')}\r\nA;;IFC9;IFCWALL\r\nB;;;wall\r\n;;;;;;;;;;;;;\r\nC;;;IFCWALL;;;;;;Name;;;maybe\r\n"D;1";;;IFCSLAB;;;;;;Name\r\n`));
      check('IDS table: the template gives specifications and writes back as the same table; bad rows are named by row number (#384)',
        tt.specs.length === 3 && !tt.errors.length && JSON.stringify(back.rows) === JSON.stringify(IDS_TEMPLATE) && !back.lost.length
        && bad.errors.map((e) => `${e.row}:${e.key}`).join() === '2:idse.te.ifc,3:idse.te.class,5:idse.te.card' && bad.specs.length === 1 && bad.specs[0].attrs.name === 'D;1', JSON.stringify({ tt: tt.errors, back: back.lost, bad: bad.errors }));
      await idseOpen('');
      const [tplDl] = await Promise.all([page2.waitForEvent('download'), page2.click('#idse-tbl-template')]);
      const tpl = fs.readFileSync(await tplDl.path());
      await page2.setInputFiles('#idse-tbl-file', { name: 'reqs.xlsx', mimeType: 'application/octet-stream', buffer: tpl });
      await page2.waitForSelector('#idse-tbl:not([hidden])');
      const pre = await page2.evaluate(() => ({ specs: document.querySelectorAll('#idse-specs > details').length, sum: document.querySelector('#idse-tbl-sum').textContent, errs: document.querySelectorAll('#idse-tbl-errors li').length }));
      await page2.click('#idse-tbl-replace');
      const after = await page2.evaluate(() => [...document.querySelectorAll('#idse-specs > details > summary')].map((x) => x.textContent));
      const [expDl] = await Promise.all([page2.waitForEvent('download'), page2.click('#idse-tbl-export')]);
      const { unzipSync } = await import('fflate');
      const sheet = (buf) => Buffer.from(unzipSync(new Uint8Array(buf))['xl/worksheets/sheet1.xml']).toString();
      const sameSheet = sheet(fs.readFileSync(await expDl.path())) === sheet(tpl);
      const tblIds = await idseSave();
      const tblXsd = await xsdOk(tblIds);
      await page2.setInputFiles('#idse-tbl-file', { name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from(`${IDS_TEMPLATE[0].join(';')}\r\nA;;IFC9;IFCWALL\r\n`) });
      await page2.waitForFunction(() => document.querySelector('#idse-tbl-errors li'));
      const badUi = await page2.evaluate(() => ({ li: document.querySelector('#idse-tbl-errors li').textContent, off: document.querySelector('#idse-tbl-replace').disabled }));
      await page2.click('#idse-tbl-cancel');
      const tblRun = await page2.evaluate(async () => {
        const { python } = window.onlineIfc, orig = python.runCodeResult;
        const sent = [];
        python.runCodeResult = async (code, { files }) => {
          sent.push(files[0].text);
          return { result: JSON.stringify({ title: 'IDS', status: true, specs: [{ name: 'Track elements', status: true, skipped: false, applicable: 0, pass: 0, fail: 0, cardinality: 'optional', requirements: [], failed: [], applicableIds: [] }] }) };
        };
        try {
          document.querySelector('#idse-run').click();
          await new Promise((r) => setTimeout(r, 300));
        } finally { python.runCodeResult = orig; }
        return { runs: sent.length, specs: (sent[0]?.match(/<ids:specification /g) || []).length, panel: !document.querySelector('#ids-panel').hidden };
      });
      await page2.evaluate(() => document.querySelector('#ids-panel .cmp-head .icon-btn').click());
      check('IDS editor: the table template imports with a preview, exports as the same sheet, validates and runs on the sample; a bad CSV row is listed and nothing is taken (#384)',
        pre.specs > 0 && pre.errs === 0 && /3/.test(pre.sum) && after.join('|') === 'Track elements|Track cross-section|Columns and footings' && sameSheet && tblXsd === true
        && /2/.test(badUi.li) && badUi.off && tblRun.runs > 0 && tblRun.specs === 3 && tblRun.panel, JSON.stringify({ pre, after, sameSheet, tblXsd, badUi, tblRun }));
    }
    await page2.click('.tab[data-tab="tree"]');
    // IDS results (#376) in Node: ifctester checks requirement facets grouped by type, so the columns
    // come from the facet at that place; the actual value is the quoted part of the reason
    {
      const { failRows } = await import('../src/ids.js');
      const F = (type, parts, attrs = { cardinality: 'required' }) => ({ type, attrs, parts });
      const facets = [F('attribute', { name: { simple: 'Name' } }), F('property', { propertySet: { simple: 'P' }, baseName: { simple: 'B' }, value: { base: 'xs:double', facets: [['minInclusive', '1']] } }), F('attribute', { name: { simple: 'Tag' } }, { cardinality: 'prohibited' })];
      const rows = failRows({ requirements: [{ type: 'Attribute' }, { type: 'Attribute' }, { type: 'Property' }],
        failed: [{ id: 1, gid: 'g', name: 'n', cls: 'IfcWall', reqs: [1, 2], reasons: ['The attribute value should not have met the requirement', 'The property value "0.5" does not match'] }] }, facets);
      check('IDS viewer: expected and actual per failing requirement, matched to the facets in ifctester order (#376)',
        rows.length === 2 && rows[0].prop === 'Attribute Tag' && rows[0].exp === 'absent' && rows[0].act === 'present' && rows[1].prop === 'Property P.B' && rows[1].exp === '≥ 1' && rows[1].act === '0.5', JSON.stringify(rows.map(({ f, ...r }) => r)));
    }
    // IDS result viewer (#376): the example's overview before checking; then 10,000 failing elements
    // (a stood-in Python run) in a paged, searchable table that a requirement filters; issues per requirement
    const idsView = await page2.evaluate(async () => {
      const { python, viewer, state, issues } = window.onlineIfc, orig = python.runCodeResult;
      const q = (s) => document.querySelector(s), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      q('[data-action="ids"]').click();
      const sel = q('#ids-example');
      sel.value = '04-rail-infrastructure.ids'; sel.dispatchEvent(new Event('change'));
      q('[data-action="ids-overview"]').click();
      for (let i = 0; i < 50 && !q('#ids-overview .ids-ov-spec'); i++) await sleep(50);
      const ov = [...document.querySelectorAll('#ids-overview .ids-ov-spec')].map((x) => x.textContent);
      const m = [...viewer.models].sort((a, b) => b.elementIds.size - a.elementIds.size)[0], ids = [...m.elementIds];
      for (const c of document.querySelectorAll('#ids-models input')) c.checked = c.value === String(m.uid);
      // element k fails the name (k % 3 != 1) and/or the container (k % 3 != 0)
      const failed = Array.from({ length: 10000 }, (_, k) => {
        const reqs = k % 3 === 0 ? [0] : k % 3 === 1 ? [1] : [0, 1];
        return { id: ids[k % ids.length], gid: `G${k}`, name: `Sig ${k}`, cls: 'IfcSignal', reqs,
          reasons: reqs.map((r) => (r ? 'The entity class "IFCBUILDING" does not meet the required IFC class' : 'The required attribute did not exist')) };
      });
      const nReq1 = failed.filter((f) => f.reqs.includes(1)).length;
      const spec = (name, extra = {}) => ({ name, status: true, skipped: false, applicable: 0, pass: 0, fail: 0, cardinality: 'optional', requirements: [], failed: [], applicableIds: [], ...extra });
      python.runCodeResult = async () => ({ result: JSON.stringify({ title: 'Rail', status: false, specs: [spec('Alignment'), spec('Referents'),
        spec('Signals are named and in the railway', { status: false, applicable: 10000, fail: 10000, applicableIds: ids.slice(0, 10000),
          requirements: [{ description: 'Name', status: false, fail: 6667, type: 'Attribute' }, { description: 'Railway', status: false, fail: nReq1, type: 'PartOf' }], failed }),
        spec('No proxy elements')] }) });
      try {
        q('[data-action="ids-run"]').click();
        for (let i = 0; i < 50 && q('#ids-panel').hidden; i++) await sleep(50);
      } finally { python.runCodeResult = orig; }
      const heads = document.querySelectorAll('#ids-panel .ids-spec-head');
      let t0 = performance.now();
      heads[2].click();
      const openMs = performance.now() - t0;
      const rows = () => document.querySelectorAll('#ids-panel .ids-table tbody tr').length;
      const pager = () => q('#ids-panel .ids-pager span').textContent;
      const out = { ov: ov.length, ovRail: ov[2]?.includes('IFCRAILWAY'), openMs: Math.round(openMs), rows: rows(), pager: pager(), nReq1 };
      t0 = performance.now();
      document.querySelectorAll('#ids-panel .ids-req')[1].click();
      out.filterMs = Math.round(performance.now() - t0);
      out.selected = state.selection.get(m)?.size || 0;
      out.wantSel = new Set(failed.filter((f) => f.reqs.includes(1)).map((f) => f.id)).size;
      out.pagerReq = pager();
      out.allPartOf = [...document.querySelectorAll('#ids-panel .ids-table tbody tr')].every((r) => r.children[2].textContent === 'Part of' && /IFCRAILWAY/.test(r.children[3].textContent) && r.children[4].textContent === 'IFCBUILDING');
      const search = q('#ids-panel .ids-search');
      search.value = 'Sig 7777'; search.dispatchEvent(new Event('input'));
      out.searched = rows();
      out.searchFocus = document.activeElement === search || document.activeElement === document.body;
      q('#ids-panel .ids-table th button').click();
      out.sorted = q('#ids-panel .ids-table th').getAttribute('aria-sort');
      // one issue per failing requirement, in the Issues tab
      const before = issues.topics.length;
      [...document.querySelectorAll('#ids-panel .cmp-foot .link')].find((b) => b.textContent === 'Issues (BCF)').click();
      for (let i = 0; i < 60 && issues.topics.length < before + 2; i++) await sleep(100);
      out.issues = issues.topics.length - before;
      out.issueSel = issues.topics[0]?.viewpoints[0]?.selection?.length || 0;
      issues.topics.splice(0, out.issues); issues.render();
      q('#ids-panel .cmp-head .icon-btn').click();
      q('.tab[data-tab="tree"]').click();
      m.resetElementColors();
      state.selection.clear();
      return out;
    });
    check('IDS viewer: overview of an IDS before checking; 10,000 failing elements paged, a requirement filters and selects them, search, sort, one issue per requirement (#376)',
      idsView.ov === 4 && idsView.ovRail && idsView.rows === 100 && /of 13,333$/.test(idsView.pager) && idsView.selected === idsView.wantSel && new RegExp(`of ${idsView.nReq1.toLocaleString('en')}$`).test(idsView.pagerReq)
      && idsView.allPartOf && idsView.searched === 1 && idsView.sorted === 'ascending' && idsView.issues === 2 && idsView.issueSel > 0 && idsView.openMs < 1500 && idsView.filterMs < 1500, JSON.stringify(idsView));

    // Schema validation (#341): Tools → Schema validation sends the model's file and the rule option to
    // Python (stood in for: the real runtime was tested by hand); findings errors first with who should fix
    // them, a finding selects its element, CSV/HTML, a BCF issue per rule. Road markings (IfcSurfaceFeature,
    // not contained by rule) sit under the pavement they adhere to in the tree.
    const svRes = await page2.evaluate(async () => {
      const { python, viewer, state, issues } = window.onlineIfc, orig = python.runCodeResult;
      const q = (s) => document.querySelector(s), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const rb = viewer.models.find((m) => m.name === '12-Road-bridge.ifc');
      const marks = [...rb.elementIds].filter((id) => rb.typeName(id) === 'IfcSurfaceFeature');
      const markParents = marks.map((id) => rb.typeName(rb.parent.get(id)));
      const el = [...rb.elementIds][0];
      let sent = null;
      python.runCodeResult = async (code, { files }) => {
        sent = { rules: /_sv_rules = True/.test(code) && /loadPackage/.test(code), check: /schema_check_json\("\/tmp\/validate\.ifc"/.test(code), path: files[0]?.path, bytes: files[0]?.text?.length || 0 };
        return { result: JSON.stringify({ schema: 'IFC4X3_ADD2', rules: true, maxId: 10, seconds: 1, groups: [
          { cat: 'where', rule: 'IfcDirection.MagnitudeGreaterZero', level: 'error', count: 3, items: [{ id: 14, cls: 'IfcDirection', el, elCls: 'IfcWall', msg: 'sizeof(...) > 0\n\nViolated by' }] },
          { cat: 'ref', rule: null, level: 'error', count: 1, items: [{ id: el, cls: 'IfcWall', gid: 'G1', name: 'Wall', el, msg: 'Instance reference #999 used by instance #10 at attribute index 5 not found' }] }] }) };
      };
      const out = { markParents };
      try {
        q('[data-action="schema-check"]').click();
        out.open = q('#sv-dialog').open;
        q('#sv-model').value = String(rb.uid);
        q('#sv-rules').checked = true;
        q('[data-action="sv-run"]').click();
        for (let i = 0; i < 50 && !q('#sv-results .qc-head'); i++) await sleep(50);
      } finally { python.runCodeResult = orig; }
      out.sent = sent;
      out.heads = [...document.querySelectorAll('#sv-results .qc-head')].map((x) => `${x.className.split(' ')[1]}|${x.querySelector('.qc-name').textContent}|${x.querySelector('.sv-who').textContent}`);
      out.summary = q('#sv-results p').textContent;
      q('#sv-results .qc-head').click();
      q('#sv-results .qc-items a').click();
      out.sel = [...(state.selection.get(rb) || [])];
      const before = issues.topics.length;
      q('[data-action="sv-bcf"]').click();
      for (let i = 0; i < 60 && issues.topics.length < before + 2; i++) await sleep(100);
      out.issues = issues.topics.slice(before).map((x) => x.title);
      q('#sv-dialog').close();
      state.selection.clear();
      return out;
    });
    const svDl = [];
    for (const a of ['sv-csv', 'sv-html']) {
      await page2.evaluate(() => document.querySelector('#sv-dialog').showModal());
      const [dl] = await Promise.all([page2.waitForEvent('download'), page2.click(`[data-action="${a}"]`)]);
      svDl.push({ name: dl.suggestedFilename(), text: fs.readFileSync(await dl.path(), 'utf8') });
      await page2.evaluate(() => document.querySelector('#sv-dialog').close());
    }
    check('schema validation: file and EXPRESS rule option sent to Python, errors first with who fixes them, a finding selects its element, a BCF issue per rule (#341)',
      svRes.open && svRes.sent?.rules && svRes.sent.check && svRes.sent.path === '/tmp/validate.ifc' && svRes.sent.bytes > 1000
      && svRes.heads[0] === 'error|Broken reference|Authoring tool' && svRes.heads[1] === 'warning|WHERE rule – IfcDirection.MagnitudeGreaterZero|Modeller'
      && /1 errors, 3 warnings – 1 for the authoring tool, 3 for the modeller/.test(svRes.summary) && svRes.sel.length === 1 && svRes.issues.length === 2 && svRes.issues.includes('Schema validation: Broken reference (1)'), JSON.stringify(svRes));
    check('schema validation: CSV and HTML report of the findings; road markings under the pavement they adhere to (#341)',
      /^schema-validation-12-Road-bridge-.*\.csv$/.test(svDl[0]?.name) && /IfcDirection\.MagnitudeGreaterZero/.test(svDl[0].text) && /2 more/.test(svDl[0].text)
      && /<h3 class="error">Broken reference \(1\)<\/h3>/.test(svDl[1]?.text) && svRes.markParents.length === 4 && svRes.markParents.every((p) => p === 'IfcPavement'), JSON.stringify({ dl: svDl.map((d) => [d.name, d.text.slice(0, 300)]), marks: svRes.markParents }));

    check('accessibility with the rail sample: Views, Issues, Settings, IDS, IDS editor (axe-core, #204)',Object.values(axe2).every((v) => !v.length), JSON.stringify(axe2).slice(0, 600));
    // Python (#150): a model whose load failed in the worker is sent again with the next run, and the
    // chosen model stays the active one (the build has no Python runtime: a stand-in worker answers)
    const pyFail = await page2.evaluate(async () => {
      const engine = window.onlineIfc.python.engine, { viewer } = window.onlineIfc;
      if (engine.worker) return { started: true };
      const RealWorker = window.Worker, posted = [];
      let runs = 0;
      window.Worker = class {
        // only the Python worker is stood in for: other workers started meanwhile (picking, terrain ...) are real
        constructor(url, opts) { if (!/python-worker/.test(String(url))) return new RealWorker(url, opts); }
        postMessage(msg) {
          posted.push(msg);
          const reply = (data) => setTimeout(() => this.onmessage?.({ data }), 0);
          if (msg.type === 'init') reply({ type: 'ready', version: 'stand-in', python: '3' });
          // the first run: reading the models fails; then every model sent is read
          else if (msg.type === 'run') reply(runs++ ? { type: 'done', id: msg.id, ok: true, actions: [], released: [], loaded: msg.models.filter((m) => m.bytes).map((m) => m.key) } : { type: 'done', id: msg.id, ok: false, released: [], loaded: [], error: 'cannot read' });
        }
        terminate() {}
      };
      // the running job is shown in the corner with a progress bar while Python works
      const corner = {};
      engine.addEventListener('state', ({ state }) => { corner[state] = !!document.querySelector('#toasts-status .toast.job [role=progressbar][aria-label]'); });
      try {
        const [a, b] = [...viewer.models].sort((x, y) => x.fileSize - y.fileSize);
        const r1 = await engine.run('pass', { models: [a, b], active: b });
        const r2 = await engine.run('pass', { models: [a, b], active: b });
        const r3 = await engine.run('pass', { models: [a, b], active: b });
        const sent = posted.filter((m) => m.type === 'run').map((m) => m.models.filter((x) => x.bytes).map((x) => x.key).sort().join());
        return { r: [r1.ok, r2.ok, r3.ok], sent, both: [String(a.uid), String(b.uid)].sort().join(), active: posted.filter((m) => m.type === 'run').map((m) => m.active === String(b.uid)), corner };
      } finally {
        engine.stop();
        window.Worker = RealWorker;
      }
    });
    check('Python: after a failed load the models are sent again, and the chosen model stays `model` (#150)',
      pyFail.r?.join() === 'false,true,true' && pyFail.sent[0] === pyFail.both && pyFail.sent[1] === pyFail.both && pyFail.sent[2] === '' && pyFail.active.every(Boolean), JSON.stringify(pyFail));
    check('Python: a running job shows a progress bar in the corner, gone when done', pyFail.corner?.loading && pyFail.corner?.running && pyFail.corner?.ready === false, JSON.stringify(pyFail.corner));
    // Ctrl+H and Ctrl+F are the browser's (#155): they neither hide the selection nor zoom to it; H still hides
    const selectOne = () => page2.evaluate(() => {
      const { viewer, state } = window.onlineIfc, m = viewer.models.find((x) => x.name === '05-Bridge.ifc');
      const id = [...m.elementIds][0];
      state.selection.clear(); state.selection.set(m, new Set([id]));
      document.activeElement?.blur?.();
      return id;
    });
    const keyState = (id) => page2.evaluate((i) => {
      const { viewer } = window.onlineIfc, m = viewer.models.find((x) => x.name === '05-Bridge.ifc');
      return { hidden: m.hidden.has(i), cam: viewer.camera.position.toArray() };
    }, id);
    const kid = await selectOne();
    // the camera at rest first: a flight from opening the models only goes on while frames are drawn
    await page2.evaluate(async () => {
      const { viewer } = window.onlineIfc;
      for (let i = 0, last = ''; i < 50; i++) {
        viewer.invalidate();
        if (viewer.flying) { last = ''; await new Promise((r) => setTimeout(r, 100)); continue; }
        await new Promise((r) => setTimeout(r, 100));
        const now = viewer.camera.position.toArray().map((x) => x.toFixed(3)).join();
        if (now === last) break;
        last = now;
      }
    });
    const k0 = await keyState(kid);
    await page2.keyboard.press('Control+h');
    await page2.keyboard.press('Control+f');
    await page2.waitForTimeout(600);
    const k1 = await keyState(kid);
    await page2.keyboard.press('h');
    const k2 = await keyState(kid);
    await page2.keyboard.press('Shift+H'); // show all again
    await page2.evaluate(() => window.onlineIfc.state.selection.clear());
    check('shortcuts: Ctrl+H and Ctrl+F leave the selection and the camera alone, H hides (#155)', !k1.hidden && Math.hypot(...k1.cam.map((x, i) => x - k0.cam[i])) < 0.5 && k2.hidden, JSON.stringify({ k0, k1, k2 }));
    // box selection (#323): window (drag right) / crossing (drag left), hidden and cut-away elements left out
    const boxRest = () => page2.evaluate(async () => {
      const { viewer } = window.onlineIfc;
      for (let i = 0, last = ''; i < 50; i++) {
        viewer.invalidate();
        await new Promise((r) => setTimeout(r, 100));
        const now = viewer.camera.position.toArray().map((x) => x.toFixed(3)).join();
        if (!viewer.flying && now === last) break;
        last = now;
      }
    });
    const boxEl = await page2.evaluate(() => {
      const { viewer } = window.onlineIfc, m = viewer.models.find((x) => x.name === '05-Bridge.ifc');
      const id = [...m.elementIds].find((i) => !m.hidden.has(i) && m.itemsOf(i).length);
      viewer.fitBox(m.getBox([id]));
      return id;
    });
    await boxRest();
    const boxAt = await page2.evaluate((id) => {
      const { viewer } = window.onlineIfc, m = viewer.models.find((x) => x.name === '05-Bridge.ifc');
      const r = viewer.renderer.domElement.getBoundingClientRect(), b = m.getBox([id]);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        const p = new viewer.camera.position.constructor(x, y, z).project(viewer.camera);
        const cx = r.left + ((p.x + 1) / 2) * r.width, cy = r.top + ((1 - p.y) / 2) * r.height;
        x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
      }
      // a point on screen where the element itself is hit
      let hit = null;
      for (let k = 0; k < 400 && !hit; k++) {
        const x = x0 + ((k % 20) + 0.5) * (x1 - x0) / 20, y = y0 + (Math.floor(k / 20) + 0.5) * (y1 - y0) / 20;
        const h = viewer.pick(x, y);
        if (h?.model === m && h.id === id) hit = { x, y, point: h.point.toArray() };
      }
      return { x0: Math.max(r.left + 2, x0 - 15), y0: Math.max(r.top + 2, y0 - 15), x1: Math.min(r.right - 2, x1 + 15), y1: Math.min(r.bottom - 2, y1 + 15), hit, w: x1 - x0, h: y1 - y0 };
    }, boxEl);
    const boxDrag = async (ax, ay, bx, by) => {
      await page2.mouse.move(ax, ay); await page2.mouse.down();
      await page2.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 3 }); await page2.mouse.move(bx, by, { steps: 3 });
      const frame = await page2.evaluate(() => { const f = document.querySelector('.box-rect'); return f ? (f.classList.contains('crossing') ? 'crossing' : 'window') : null; });
      await page2.mouse.up();
      return frame;
    };
    const boxSel = () => page2.evaluate((id) => {
      const { viewer, state } = window.onlineIfc, m = viewer.models.find((x) => x.name === '05-Bridge.ifc');
      return { has: !!state.selection.get(m)?.has(id), n: [...state.selection.values()].reduce((a, q) => a + q.size, 0) };
    }, boxEl);
    const box = { size: [boxAt.w, boxAt.h], hit: !!boxAt.hit };
    await page2.evaluate(() => { window.onlineIfc.state.selection.clear(); document.activeElement?.blur?.(); });
    await page2.keyboard.press('b');
    box.mode = await page2.evaluate(() => !document.querySelector('#mode-hint').hidden);
    box.winFrame = await boxDrag(boxAt.x0, boxAt.y0, boxAt.x1, boxAt.y1);
    box.win = await boxSel();
    const { x: px, y: py } = boxAt.hit || { x: 0, y: 0 };
    box.crossFrame = await boxDrag(px + 3, py - 3, px - 3, py + 3);
    box.cross = await boxSel();
    box.smallWin = (await boxDrag(px - 3, py - 3, px + 3, py + 3), await boxSel());
    // Ctrl adds: an element of another model stays selected
    const boxOther = await page2.evaluate(() => {
      const { state, viewer } = window.onlineIfc, m = viewer.models.find((x) => x.name !== '05-Bridge.ifc' && x.elementIds.size);
      state.selection.clear(); state.selection.set(m, new Set([[...m.elementIds][0]]));
      return m.name;
    });
    await page2.keyboard.down('Control');
    await boxDrag(px + 3, py - 3, px - 3, py + 3);
    await page2.keyboard.up('Control');
    box.ctrl = { ...(await boxSel()), kept: await page2.evaluate((n) => [...window.onlineIfc.state.selection.keys()].some((m) => m.name === n), boxOther) };
    await page2.evaluate((id) => window.onlineIfc.viewer.models.find((x) => x.name === '05-Bridge.ifc').hide([id]), boxEl);
    await boxDrag(px + 3, py - 3, px - 3, py + 3);
    box.hidden = await boxSel();
    await page2.evaluate((id) => window.onlineIfc.viewer.models.find((x) => x.name === '05-Bridge.ifc').show([id]), boxEl);
    // a section in front of the far end of the element: all of it is cut away
    await page2.evaluate((id) => {
      const { viewer } = window.onlineIfc, m = viewer.models.find((x) => x.name === '05-Bridge.ifc'), b = m.getBox([id]);
      const dir = viewer.camera.getWorldDirection(b.min.clone());
      const far = b.getCenter(b.min.clone()).addScaledVector(dir, b.getSize(b.min.clone()).length());
      window._boxPlane = viewer.addPlane('custom', { normal: dir.clone().negate(), point: far });
    }, boxEl);
    await boxDrag(px + 3, py - 3, px - 3, py + 3);
    box.cut = await boxSel();
    await page2.evaluate(() => { window.onlineIfc.viewer.removePlane(window._boxPlane); window.onlineIfc.state.selection.clear(); });
    box.ms = await page2.evaluate(() => {
      const { viewer } = window.onlineIfc, r = viewer.renderer.domElement.getBoundingClientRect();
      viewer.fitBox(viewer.sceneBox());
      const t0 = performance.now();
      const n = [...viewer.pickRect(r.right - 1, r.top + 1, r.left + 1, r.bottom - 1, false).values()].reduce((a, q) => a + q.length, 0);
      return { n, ms: Math.round(performance.now() - t0) };
    });
    await page2.keyboard.press('Escape');
    box.off = await page2.evaluate(() => document.querySelector('#mode-hint').hidden);
    await page2.evaluate(() => window.onlineIfc.state.selection.clear());
    check('box select (#323): B on, drag right = window (solid), left = crossing (dashed), Ctrl adds, hidden and cut away left out, Esc off',
      box.hit && box.mode && box.winFrame === 'window' && box.win.has && box.crossFrame === 'crossing' && box.cross.has && !box.smallWin.has
      && box.ctrl.has && box.ctrl.kept && !box.hidden.has && !box.cut.has && box.ms.n > 0 && box.off, JSON.stringify(box));
    // IDS result icons: the symbol on its status fill, from the computed colours, in the light, dark and
    // colour-blind themes (≥ 3:1 is required for non-text UI; the tokens aim at 4.5:1)
    const idsContrast = await page2.evaluate(() => {
      const root = document.documentElement, theme = root.getAttribute('data-theme'), cvd = root.hasAttribute('data-cvd');
      const box = document.createElement('div');
      document.body.append(box);
      const kinds = ['ok', 'bad', 'na'];
      const icons = kinds.map((k) => Object.assign(document.createElement('span'), { className: `ids-icon ${k}`, textContent: '✓' }));
      box.append(...icons);
      const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const out = {};
      for (const th of ['light', 'dark']) for (const cv of [false, true]) {
        root.setAttribute('data-theme', th);
        root.toggleAttribute('data-cvd', cv);
        kinds.forEach((k, i) => { const cs = getComputedStyle(icons[i]); out[`${th}${cv ? '+cvd' : ''} ${k}`] = Math.round(ratio(cs.color, cs.backgroundColor) * 100) / 100; });
      }
      if (theme === null) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
      root.toggleAttribute('data-cvd', cvd);
      box.remove();
      return out;
    });
    check('IDS result icons: the symbol has ≥ 4.5:1 contrast on its fill in the light, dark and colour-blind themes', Object.keys(idsContrast).length === 12 && Object.values(idsContrast).every((v) => v >= 4.5), JSON.stringify(idsContrast));
    // long models are split in plan into cells (#60): more buckets than colours, every element still there
    const cells = await page2.evaluate(() => {
      const m = window.onlineIfc.viewer.models.find((x) => x.name === '02-Track.ifc');
      const colours = new Set(m.buckets.map((b) => b.color.getHexString() + b.opacity)).size;
      const ids = new Set(); for (const b of m.buckets) for (const it of b.items) ids.add(it.id);
      return { buckets: m.buckets.length, colours, ids: ids.size, elements: m.elementIds.size };
    });
    check('long model split into cells for view culling (#60)', cells.buckets > cells.colours && cells.ids === cells.elements, `${cells.buckets} buckets for ${cells.colours} colours, ${cells.ids} elements`);
    // repeated geometry (sleepers, fastenings) is drawn instanced (#60): stored once, picked, hidden and measured per element
    const inst = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer;
      const m = v.models.find((x) => x.name === '02-Track.ifc');
      const ib = m.buckets.filter((b) => b.inst);
      // the largest repeated object (a sleeper), hit from above (the ballast is level with its top: only it is accepted)
      const b = ib.reduce((a, x) => (x.geometry.boundingSphere.radius > a.geometry.boundingSphere.radius ? x : a));
      const id = b.inst.ids[Math.floor(b.inst.ids.length / 2)];
      const box = m.getBox([id]), c = box.getCenter(box.min.clone());
      const from = c.clone().setY(box.max.y + 20), down = c.clone().set(0, -1, 0);
      const only = (mm, i) => mm === m && i === id;
      const hit = v.raycast(from, down, 100, only);
      const n0 = b.mesh.count;
      m.hide([id]);
      const n1 = b.mesh.count;
      const after = v.raycast(from, down, 100, only);
      m.show([id]);
      const q = m.computeQuantities(id);
      return { buckets: ib.length, instances: ib.reduce((n, x) => n + x.inst.ids.length, 0), hit: hit?.id === id && hit.object.userData.instance >= 0, hidden: n0 - n1, after: !after, back: b.mesh.count === n0, vol: q?.volume > 0 };
    });
    check('repeated geometry drawn instanced: picked, hidden and measured per element (#60)', inst.buckets > 0 && inst.instances > 1000 && inst.hit && inst.hidden === 1 && inst.after && inst.back && inst.vol, JSON.stringify(inst));
    check('railway sample: 9 models and a LAZ survey placed in map coordinates', rail.cloud === 'map', `terrain models: ${rail.terrain}`);
    // model groups by drag and drop: a card dragged onto "new group", then onto another group; by finger (touch)
    await page2.click('.tab[data-tab="models"]');
    const groupsBefore = await page2.evaluate(() => window.onlineIfc.state.modelGroups.length);
    // HTML drag and drop as the browser sends it, from inside the page: Playwright's mouse drag waits without a
    // timeout for Chromium's "drag intercepted" event and hung the CI run for 30 min when it came late (busy software GL)
    const htmlDrag = (from, to) => page2.evaluate(([f, tt]) => {
      const card = [...document.querySelectorAll('.model-card')].find((c) => c.textContent.includes(f));
      const dt = new DataTransfer(), ev = (el, type) => el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      ev(card.querySelector('.mg-grip'), 'dragstart');
      const shown = getComputedStyle(document.querySelector('.mg-new-drop')).display !== 'none'; // the zone for a new group appears once the drag has begun
      const target = tt ? [...document.querySelectorAll('.mgroup')].find((x) => x.textContent.includes(tt)).querySelector('.mg-head') : document.querySelector('.mg-new-drop');
      ev(target, 'dragenter');
      const accepted = !ev(target, 'dragover'); // the target calls preventDefault to take the drop
      ev(target, 'drop');
      ev(card, 'dragend');
      return { shown, accepted };
    }, [from, to]);
    const dragNew = await htmlDrag('07-Cables.ifc', null);
    await page2.keyboard.press('Escape'); // the new group's name is being edited: keep the default
    const afterNew = await page2.evaluate(() => { const { viewer, state } = window.onlineIfc; const m = viewer.models.find((x) => x.name === '07-Cables.ifc'); const g = state.modelGroups.find((x) => x.id === m.groupId); return { groups: state.modelGroups.length, alone: g ? viewer.models.filter((x) => x.groupId === g.id).length : 0 }; });
    const dragMove = await htmlDrag('07-Cables.ifc', '08-Terrain.ifc');
    const afterMove = await page2.evaluate(() => { const { viewer } = window.onlineIfc; const a = viewer.models.find((x) => x.name === '07-Cables.ifc'), b = viewer.models.find((x) => x.name === '08-Terrain.ifc'); return a.groupId === b.groupId; });
    // touch: the grip followed by pointer events
    const touch = await page2.evaluate(() => {
      const { viewer } = window.onlineIfc;
      const card = [...document.querySelectorAll('.model-card')].find((c) => c.textContent.includes('07-Cables.ifc'));
      const grip = card.querySelector('.mg-grip');
      const target = [...document.querySelectorAll('.mgroup')].find((s) => s.textContent.includes('02-Track.ifc'));
      target.scrollIntoView();
      const r = target.querySelector('.mg-head').getBoundingClientRect(), g = grip.getBoundingClientRect();
      const ev = (type, x, y) => grip.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 7, clientX: x, clientY: y, bubbles: true }));
      ev('pointerdown', g.x + 2, g.y + 2);
      ev('pointermove', r.x + 40, r.y + r.height / 2);
      const lit = target.classList.contains('drop');
      ev('pointerup', r.x + 40, r.y + r.height / 2);
      const a = viewer.models.find((x) => x.name === '07-Cables.ifc'), b = viewer.models.find((x) => x.name === '02-Track.ifc');
      return { lit, same: a.groupId === b.groupId };
    });
    check('model groups by drag and drop: a new group from a dragged card, moved to another group, and by touch', dragNew.shown && dragNew.accepted && dragMove.accepted && afterNew.groups === groupsBefore + 1 && afterNew.alone === 1 && afterMove && touch.lit && touch.same, JSON.stringify({ groupsBefore, dragNew, afterNew, dragMove, afterMove, touch }));
    // measuring snaps to the corners of a cut, and onto the cut face (a free section across the track, like "cut by face")
    await page2.waitForTimeout(3000); // the sample's opening camera move
    await page2.evaluate(async () => {
      const v = window.onlineIfc.viewer, V3 = v.camera.position.constructor;
      const al = v.models.find((x) => x.name === '01-Alignment.ifc').alignments[0];
      const k = al.cum.findIndex((x) => x > 30), box = v.models.find((x) => x.name === '03-Earthworks.ifc').getBox();
      const p0 = v.fromIfc(al.poly[k - 1][0], al.poly[k - 1][1], 0), p1 = v.fromIfc(al.poly[k][0], al.poly[k][1], 0);
      const c = new V3(p0.x, (box.min.y + box.max.y) / 2, p0.z);
      const n = p0.clone().sub(p1).setY(0).normalize().applyAxisAngle(new V3(0, 1, 0), 0.05); // 3° off: a free plane
      window.__snapPlane = v.addPlane('custom', { normal: n, point: c });
      const cam = c.clone().addScaledVector(n, 16).addScaledVector(new V3(-n.z, 0, n.x), 6); cam.y += 5;
      v.camera.position.copy(cam); v.controls.target.copy(c); v.camera.lookAt(c); v.controls.update();
      v.renderFrame({ still: true });
      await new Promise((r) => setTimeout(r, 400));
      v.camera.position.copy(cam); v.controls.target.copy(c); v.camera.lookAt(c); v.controls.update();
      v.renderFrame({ still: true });
      window.onlineIfc.measure.setMode('distance');
    });
    const targets = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, cut = v.cutlines.snapData(), V3 = v.camera.position.constructor;
      const rect = v.renderer.domElement.getBoundingClientRect(), W = rect.width, H = rect.height;
      const pts = [];
      for (let i = 0; i < cut.corners.length; i += 3) {
        const p = new V3(cut.corners[i], cut.corners[i + 1], cut.corners[i + 2]), s = v.toScreen(p);
        if (s && s.x > 40 && s.y > 40 && s.x < W - 40 && s.y < H - 40) pts.push({ p: p.toArray(), x: rect.left + s.x, y: rect.top + s.y });
      }
      const apart = pts.filter((a) => !pts.some((b) => b !== a && Math.hypot(a.x - b.x, a.y - b.y) < 14));
      // a point well inside the cut face: the centre of its largest triangle
      let face = null, big = 0;
      for (const m of v.cutlines.faceGroup.children) {
        const T = m.geometry.attributes.position.array;
        for (let i = 0; i < T.length; i += 9) {
          const a = new V3(T[i], T[i + 1], T[i + 2]), b = new V3(T[i + 3], T[i + 4], T[i + 5]), c = new V3(T[i + 6], T[i + 7], T[i + 8]);
          const area = b.clone().sub(a).cross(c.clone().sub(a)).length();
          const s = v.toScreen(a.clone().add(b).add(c).multiplyScalar(1 / 3)); // on screen (the ground model's faces reach far beyond it)
          if (area > big && s && s.x > 40 && s.y > 40 && s.x < W - 40 && s.y < H - 40) { big = area; face = { x: rect.left + s.x, y: rect.top + s.y }; }
        }
      }
      return { corners: apart.slice(0, 8), face };
    });
    let caught = 0;
    for (const c of targets.corners) {
      await page2.mouse.move(c.x + 4, c.y + 3);
      const h = await page2.evaluate(() => { const s = window.onlineIfc.measure.hover; return s && { kind: s.kind, p: s.point.toArray() }; });
      if (h?.kind === 'vertex' && Math.hypot(h.p[0] - c.p[0], h.p[1] - c.p[1], h.p[2] - c.p[2]) < 0.002) caught++;
    }
    await page2.mouse.move(targets.face.x, targets.face.y);
    const onFace = await page2.evaluate(() => { const s = window.onlineIfc.measure.hover; return s && { kind: s.kind, off: Math.abs(window.__snapPlane.plane.distanceToPoint(s.point)) }; });
    check('measuring snaps to the corners of a cut and onto the cut face', targets.corners.length >= 4 && caught === targets.corners.length && onFace?.off < 1e-6,
      `${caught} of ${targets.corners.length} corners, cut face: ${onFace?.kind} ${onFace ? `${(onFace.off * 1000).toFixed(3)} mm off the plane` : ''}`);
    // perpendicular snap: from a corner of the cut, the foot of the perpendicular on another run of it
    await page2.mouse.click(targets.corners[0].x, targets.corners[0].y);
    const feet = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, V3 = v.camera.position.constructor, R = v.cutlines.snapData().runs;
      const a = window.onlineIfc.measure.current?.points[0], rect = v.renderer.domElement.getBoundingClientRect(), out = [];
      if (!a) return out;
      // a corner of the cut near the foot wins the snap (as it should): only feet away from corners
      const C = v.cutlines.snapData().corners, cs = [];
      for (let i = 0; i < C.length; i += 3) { const q = v.toScreen(new V3(C[i], C[i + 1], C[i + 2])); if (q) cs.push(q); }
      const nearCorner = (sc) => cs.some((q) => Math.hypot(q.x - sc.x, q.y - sc.y) < 16);
      for (let i = 0; i < R.length; i += 6) {
        const p = new V3(R[i], R[i + 1], R[i + 2]), q = new V3(R[i + 3], R[i + 4], R[i + 5]), d = q.clone().sub(p), L2 = d.lengthSq();
        const tt = a.clone().sub(p).dot(d) / L2;
        if (!(tt > 0.15 && tt < 0.85) || Math.sqrt(L2) < 0.3) continue;
        const f = p.clone().addScaledVector(d, tt), sc = v.toScreen(f);
        if (f.distanceTo(a) > 0.2 && sc && sc.x > 40 && sc.y > 40 && sc.x < rect.width - 40 && sc.y < rect.height - 40 && !nearCorner(sc)) out.push({ x: rect.left + sc.x, y: rect.top + sc.y, f: f.toArray() });
      }
      return out.slice(0, 4);
    });
    let perp = 0;
    const perpMiss = [];
    for (const f of feet) {
      await page2.mouse.move(f.x + 3, f.y + 2);
      const h = await page2.evaluate(() => { const s = window.onlineIfc.measure.hover; return s && { kind: s.kind, p: s.point.toArray() }; });
      if (h?.kind === 'perp' && Math.hypot(h.p[0] - f.f[0], h.p[1] - f.f[1], h.p[2] - f.f[2]) < 0.002) perp++;
      else perpMiss.push(h?.kind);
    }
    check('measuring snaps perpendicular from the last point onto an edge', feet.length > 0 && perp === feet.length, `${perp} of ${feet.length} feet ${perpMiss.join()}`);
    // the cut follows positions warped in place and a model raised by its matrix (#225)
    const cutFollows = await page2.evaluate(async () => {
      const v = window.onlineIfc.viewer, cl = v.cutlines;
      window.onlineIfc.measure.cancel(); window.onlineIfc.measure.setMode(null);
      const maxY = () => { const c = cl.snapData()?.corners || []; let m = -Infinity; for (let i = 1; i < c.length; i += 3) m = Math.max(m, c[i]); return m; };
      const settle = async () => { for (let i = 0; i < 20; i++) { v.renderFrame({ still: true }); await new Promise((r) => setTimeout(r, 50)); if (cl.ready) break; } return maxY(); };
      const ms = v.models.filter((x) => x.buckets?.length && !x.buckets.some((b) => b.positions0)); // all, so the highest corner moves too
      const y0 = await settle();
      for (const m of ms) m.warpPositions((x, y, z) => [x, y + 2, z]);
      const yWarp = await settle();
      for (const m of ms) { m.warpPositions(null); m.group.matrix.elements[13] += 3; m.group.matrixWorldNeedsUpdate = true; m.group.updateMatrixWorld(true); }
      const yMove = await settle();
      for (const m of ms) { m.group.matrix.elements[13] -= 3; m.group.matrixWorldNeedsUpdate = true; m.group.updateMatrixWorld(true); }
      await settle();
      return { y0, yWarp, yMove };
    });
    check('3D cut follows positions changed in place and a model raised (#225)', Math.abs(cutFollows.yWarp - cutFollows.y0 - 2) < 0.01 && Math.abs(cutFollows.yMove - cutFollows.y0 - 3) < 0.01, JSON.stringify(cutFollows));
    await page2.evaluate(() => { const v = window.onlineIfc.viewer; window.onlineIfc.measure.cancel(); window.onlineIfc.measure.setMode(null); v.removePlane(window.__snapPlane); v.fitAll?.(); });

    // two elements under the mouse: for the object distance and the annotations
    // a fixed view, flown to the end: the direction earlier checks leave the camera in varies with the
    // load on the machine, and with it which elements (and which panels over them) the points below hit
    await page2.evaluate(() => window.onlineIfc.viewer.setView('iso'));
    await idle(page2);
    const twoHits = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, rect = v.renderer.domElement.getBoundingClientRect();
      v.renderFrame({ still: true });
      const found = [];
      for (let j = 2; j < 18 && found.length < 2; j++) {
        for (let i = 2; i < 18 && found.length < 2; i++) {
          const x = rect.left + rect.width * i / 20, y = rect.top + rect.height * j / 20, hit = v.pick(x, y);
          if (hit && !found.some((f) => f.model === hit.model.name && f.id === hit.id)) found.push({ x, y, model: hit.model.name, id: hit.id });
        }
      }
      return found;
    });
    // distance between two objects (#128): nearest points and centre to centre
    const objD = await page2.evaluate((pts) => {
      const m = window.onlineIfc.measure;
      m.setMode('objects');
      for (const p of pts) m.handleClick(p.x, p.y);
      const it = m.items.at(-1);
      m.setMode(null);
      return it && { type: it.type, dist: it.dist, cdist: it.cdist, rows: m.rows().at(-1)?.lines?.length ?? 0 };
    }, twoHits);
    check('distance between two objects: nearest points and centre to centre', twoHits.length === 2 && objD?.type === 'objects' && objD.dist >= 0 && objD.dist <= objD.cdist + 1e-9,
      objD ? `${objD.dist.toFixed(3)} m nearest, ${objD.cdist.toFixed(3)} m between centres` : `${twoHits.length} elements found`);
    // annotations in the view (#130): a note typed in the panel, an arrow; kept in a saved view and as BCF lines
    // the floating panels (the measurement's result, the notes) can lie over the point the note is placed
    // at and dragged from: the measurement is done, remove it; the notes panel goes to the left edge
    await page2.evaluate(() => window.onlineIfc.measure.clear());
    await page2.keyboard.press('n');
    await page2.waitForFunction(() => window.onlineIfc.notes.mode === 'note');
    await page2.evaluate(() => Object.assign(document.querySelector('#notes-list').closest('.float').style, { left: '8px', top: '8px', right: 'auto', bottom: 'auto', transform: 'none' }));
    // a point on the model that the mouse can reach, right of the notes panel: the panel grows down with
    // the note's row, and the shapes below are drawn up to 120 px left of the note
    const notePt = await page2.evaluate((first) => {
      const v = window.onlineIfc.viewer, c = v.renderer.domElement, rect = c.getBoundingClientRect();
      const panel = document.querySelector('#notes-list').closest('.float').getBoundingClientRect();
      const free = (x, y) => x > panel.right + 140 && document.elementFromPoint(x, y) === c;
      if (free(first.x, first.y)) return first;
      for (let j = 2; j < 18; j++) {
        for (let i = 2; i < 18; i++) {
          const x = rect.left + rect.width * i / 20, y = rect.top + rect.height * j / 20;
          if (free(x, y) && v.pick(x, y)) return { x, y };
        }
      }
      return first;
    }, twoHits[0]);
    await page2.mouse.click(notePt.x, notePt.y);
    await page2.waitForFunction(() => document.activeElement?.matches('#notes-list textarea'));
    await page2.keyboard.type('Mast 12: check');
    await page2.waitForFunction(() => window.onlineIfc.notes.items[0]?.text === 'Mast 12: check');
    // move it: drag its point 60 px to the side (onto the model, or at the same depth)
    const noteAt = await page2.evaluate(() => { const { notes, viewer } = window.onlineIfc, r = viewer.renderer.domElement.getBoundingClientRect(), s = viewer.toScreen(notes.items[0].p); return { x: r.left + s.x, y: r.top + s.y, p: notes.items[0].p.toArray() }; });
    await page2.mouse.move(noteAt.x, noteAt.y);
    await page2.mouse.down();
    await page2.mouse.move(noteAt.x + 30, noteAt.y + 5, { steps: 3 });
    await page2.mouse.move(noteAt.x + 60, noteAt.y + 10, { steps: 3 });
    await page2.mouse.up();
    const moved = await page2.evaluate((b) => { const { notes, viewer } = window.onlineIfc, r = viewer.renderer.domElement.getBoundingClientRect(), s = viewer.toScreen(notes.items[0].p); return { n: notes.items.length, dx: r.left + s.x - b.x, text: notes.items[0].text }; }, noteAt);
    check('annotations: a note is moved by dragging it (no new note, the camera stays)', moved.n === 1 && Math.abs(moved.dx - 60) < 6 && moved.text === 'Mast 12: check', JSON.stringify(moved));
    // markup shapes (#133): a revision cloud dragged out (its text box gets the text), a freehand line
    await page2.click('#notes-modes [data-notes="cloud"]');
    const cx = noteAt.x - 120, cy = noteAt.y - 60;
    await page2.mouse.move(cx, cy);
    await page2.mouse.down();
    await page2.mouse.move(cx + 60, cy + 30, { steps: 4 });
    await page2.mouse.move(cx + 110, cy + 70, { steps: 4 });
    await page2.mouse.up();
    await page2.waitForFunction(() => document.activeElement?.matches('#notes-list textarea'));
    await page2.keyboard.type('Ret her');
    await page2.waitForFunction(() => window.onlineIfc.notes.items.some((x) => x.kind === 'cloud' && x.text === 'Ret her'));
    // clicking the active tool again stops drawing clouds (Esc does too)
    await page2.click('#notes-modes [data-notes="cloud"]');
    const cloudOff = await page2.evaluate(() => ({ mode: window.onlineIfc.notes.mode, on: !!document.querySelector('#notes-modes .on') }));
    check('annotations: clicking the active cloud tool again stops drawing', cloudOff.mode === null && !cloudOff.on, JSON.stringify(cloudOff));
    await page2.click('#notes-modes [data-notes="pen"]');
    await page2.mouse.move(cx, cy + 120);
    await page2.mouse.down();
    for (let i = 1; i <= 10; i++) await page2.mouse.move(cx + i * 12, cy + 120 + Math.sin(i) * 15);
    // drawn while the mouse is held: every segment of the growing line, not only the first one rendered
    const penLive = await page2.evaluate(() => {
      const { notes, viewer } = window.onlineIfc, g = notes.preview?.geometry;
      viewer.renderFrame({ still: true });
      return g && { segs: g.attributes.instanceStart.count, drawn: Math.min(g.instanceCount, g._maxInstanceCount ?? Infinity) };
    });
    check('annotations: a freehand line is shown whole while it is drawn', penLive?.segs >= 5 && penLive.drawn === penLive.segs, JSON.stringify(penLive));
    await page2.mouse.up();
    const shapes = await page2.evaluate(() => {
      const { notes, viewer } = window.onlineIfc;
      const cloud = notes.items.find((x) => x.kind === 'cloud'), pen = notes.items.find((x) => x.kind === 'pen');
      const json = notes.toJSON();
      const r = viewer.renderer.domElement.getBoundingClientRect(), a = viewer.toScreen(cloud.pts[0]);
      return { n: notes.items.length, cloud: cloud?.pts.length, pen: pen?.pts.length, kinds: json.map((x) => x.kind || '-').join(','), lines: notes.bcfLines().length, onScreen: !!a && a.x > 0 && a.x < r.width,
};
    });
    check('annotations: a revision cloud with its text and a freehand line, saved with their shape (and as BCF lines)',
      shapes.n === 3 && shapes.cloud > 60 && shapes.pen >= 5 && shapes.kinds === '-,cloud,pen' && shapes.lines > 60 && shapes.onScreen, JSON.stringify(shapes));
    await page2.evaluate(() => { const { notes } = window.onlineIfc; for (const it of notes.items.filter((x) => x.pts)) notes.remove(it.id); notes.setMode('note'); });
    const ann = await page2.evaluate(() => {
      const { notes, views, viewer } = window.onlineIfc;
      notes.add({ p: notes.items[0].p.clone(), q: notes.items[0].p.clone().add(new notes.items[0].p.constructor(3, 2, 0)), text: 'here' });
      const sprites = notes.group.children.filter((o) => o.isSprite && o.visible).length;
      const view = views.capture('notes', { thumb: false });
      notes.clear();
      const cleared = notes.items.length;
      views.apply(view);
      const back = notes.items.map((x) => [x.text, !!x.q]);
      const near = notes.items[0] && notes.items[0].p.distanceTo(view.viewpoint && viewer.fromIfc(...view.viewpoint.markup[0].p)) < 1e-3;
      notes.setMode(null);
      return { sprites, cleared, back, near, lines: view.viewpoint.lines.length, panel: !document.querySelector('#notes-panel').hidden };
    });
    check('annotations: a note and an arrow in the view, kept in a saved view (arrow as a BCF line)',
      ann.sprites >= 3 && ann.cleared === 0 && JSON.stringify(ann.back) === '[["Mast 12: check",false],["here",true]]' && ann.near && ann.lines === 1, JSON.stringify(ann));
    await page2.evaluate(() => window.onlineIfc.notes.clear());
    // BCF round trip of annotations (#133) and the issue report
    await page2.evaluate(() => {
      const { notes, viewer, issues, state } = window.onlineIfc;
      const m = viewer.models.find((x) => x.name === '06-Overhead-line.ifc');
      const id = [...m.elementIds][0];
      state.selection.clear(); state.selection.set(m, new Set([id]));
      const c = m.getBox([id]).getCenter(viewer.camera.position.clone()), V3 = c.constructor;
      notes.add({ p: c, text: 'Mast 12: check' });
      const pts = [0, 1, 2, 3, 4].map((i) => c.clone().add(new V3(Math.cos(i * 1.5), 2 + Math.sin(i * 1.5), 0)));
      notes.add({ p: pts[0], kind: 'cloud', pts: [...pts, pts[0]], text: 'Ret her' });
      issues.topics.length = 0;
      issues.create({ title: 'Mast <img src=x onerror=alert(1)> | 12', description: 'Linje 1\nLinje 2', type: 'Issue', priority: 'High', assignedTo: 'RM' });
    });
    // a new issue carries its station in the text, so other BCF programs see it too
    const issueText = await page2.evaluate(() => window.onlineIfc.issues.topics[0].description);
    check('BCF: a new issue has the station and offset of its selection in the description', /^Linje 1\nLinje 2\n.* station \S+, offset -?[\d.,]+ m$/.test(issueText), issueText);
    const [bcfDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => window.onlineIfc.issues.export())]);
    const bcfBytes = fs.readFileSync(await bcfDl.path());
    const { unzipSync, zipSync: zip2 } = await import('fflate');
    const bz = unzipSync(new Uint8Array(bcfBytes));
    const names = Object.keys(bz);
    const markupFile = names.find((n) => n.endsWith('markup.bcf')), jsonFile = names.find((n) => n.endsWith('.vispecta.json')), bcfv = names.find((n) => n.endsWith('.bcfv'));
    const mkXml = strFromU8(bz[markupFile]);
    const rt = { json: !!jsonFile, lines: (strFromU8(bz[bcfv]).match(/<Line>/g) || []).length, comment: /1\. Note: Mast 12: check/.test(mkXml) && /2\. Cloud: Ret her/.test(mkXml) };
    // back in: the annotations as they were; and a BCF without our file (another program): lines joined
    const back = async (bytes, name) => {
      await page2.evaluate(() => { const { notes, issues } = window.onlineIfc; notes.clear(); issues.topics.length = 0; });
      await page2.setInputFiles('#file-input', { name, mimeType: 'application/zip', buffer: Buffer.from(bytes) });
      await page2.waitForFunction(() => window.onlineIfc.issues.topics.length === 1);
      return page2.evaluate(() => {
        const { notes, issues } = window.onlineIfc, tp = issues.topics[0];
        issues.show(tp);
        return { kinds: notes.items.map((x) => `${x.kind}:${x.text}`).join(','), comments: tp.comments.length };
      });
    };
    rt.same = await back(bcfBytes, 'round.bcfzip');
    const other = {}; for (const n of names) if (!n.endsWith('.vispecta.json')) other[n] = bz[n];
    rt.other = await back(zip2(other), 'other.bcfzip');
    // a JPEG snapshot from another program stays a .jpg, and a comment keeps who changed it, when exported again
    const jpg = {};
    for (const n of names) {
      if (n.endsWith('.vispecta.json')) continue;
      if (n.endsWith('.png')) jpg[n.replace(/\.png$/, '.jpg')] = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
      else jpg[n] = n.endsWith('markup.bcf') ? strToU8(strFromU8(bz[n]).replace(/\.png<\/Snapshot>/g, '.jpg</Snapshot>').replace('</Author>', '</Author><ModifiedAuthor>Smoke-modifier</ModifiedAuthor>')) : bz[n];
    }
    await back(zip2(jpg), 'jpg.bcfzip');
    const [jpgDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => window.onlineIfc.issues.export())]);
    const jz = unzipSync(new Uint8Array(fs.readFileSync(await jpgDl.path())));
    const jMk = strFromU8(jz[Object.keys(jz).find((n) => n.endsWith('markup.bcf'))]);
    check('BCF: a JPEG snapshot is exported again as .jpg, a comment keeps its ModifiedAuthor',
      Object.keys(jz).some((n) => /snapshot-.*\.jpg$/.test(n)) && !Object.keys(jz).some((n) => n.endsWith('.png')) && /\.jpg<\/Snapshot>/.test(jMk) && jMk.includes('<ModifiedAuthor>Smoke-modifier</ModifiedAuthor>'), `${Object.keys(jz).join(', ')}`);
    await back(zip2(other), 'other.bcfzip'); // the topic as before, for the report below
    check('BCF: annotations come back as they were; texts in a comment; lines of other programs joined, not one arrow each',
      rt.json && rt.lines === 5 && rt.comment && rt.same.kinds === 'note:Mast 12: check,cloud:Ret her' && rt.same.comments === 0 && rt.other.kinds === 'pen:' && rt.other.comments === 1, JSON.stringify(rt));
    // the issue report: Markdown and HTML (escaped) with the snapshot and where the issue is
    await page2.evaluate(() => document.querySelector('.tab[data-tab="issues"]')?.click());
    const [repDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => window.onlineIfc.issues.report())]);
    const rz = unzipSync(new Uint8Array(fs.readFileSync(await repDl.path())));
    const rmd = strFromU8(rz['report.md']), rhtml = strFromU8(rz['report.html']);
    const rep = { files: Object.keys(rz).sort().join(','), station: /station \d/.test(rmd), notes: /Cloud: Ret her/.test(rmd), escaped: !/<img src=x/.test(rhtml) && /&lt;img src=x/.test(rhtml), md: /\\\| 12/.test(rmd), img: /data:image\/png;base64,/.test(rhtml) };
    check('issue report: Markdown and HTML with snapshot, station and the annotations (HTML escaped)', rep.files === 'images/01-1.png,report.html,report.md' && rep.station && rep.notes && rep.escaped && rep.md && rep.img, JSON.stringify(rep));
    // review flags (#334): G flags two elements, G again removes them, undo brings them back; kept in
    // the project and the workspace file; a report with a snapshot each, and one BCF issue per flag
    {
      const a = toggleFlags([], [{ guid: 'A' }, { guid: 'B' }], 'blue'), b = toggleFlags(a.flags, [{ guid: 'A' }, { guid: 'C' }]), c = toggleFlags(b.flags, [{ guid: 'A' }, { guid: 'C' }]);
      const bad = flagsFromJSON([{ guid: 'A', color: '__proto__', note: 5 }, { guid: 'A' }, { name: 'no guid' }, null]);
      check('review flags: toggle adds the missing ones, removes when all are flagged; bad input dropped',
        a.added === 2 && b.added === 1 && b.flags.length === 3 && c.removed === 2 && c.flags.map((f) => f.guid).join() === 'B' && bad.length === 1 && bad[0].color === 'red' && bad[0].note === '',
        JSON.stringify({ a: a.added, b: b.added, c: c.flags.map((f) => f.guid), bad }));
      await page2.evaluate(() => {
        const { viewer, state, flags } = window.onlineIfc;
        flags.length = 0;
        const m = viewer.models.find((x) => x.name === '06-Overhead-line.ifc');
        state.selection.clear(); state.selection.set(m, new Set([...m.elementIds].slice(1, 3)));
        document.activeElement?.blur();
      });
      const count = () => page2.evaluate(() => window.onlineIfc.flags.length);
      // wait for the count, not a fixed time: under load a key can take longer than 400 ms
      const press = async (key, n) => {
        await page2.keyboard.press(key);
        await page2.waitForFunction((n) => window.onlineIfc.flags.length === n, n, { timeout: 5000 }).catch(() => {});
        await page2.evaluate(() => window.onlineIfc.history.commit()); // as the 250 ms settle timer would: one undo step per key
        return count();
      };
      const why = () => page2.evaluate(() => ({ act: `${document.activeElement?.tagName}#${document.activeElement?.id}.${document.activeElement?.className}`, dlg: [...document.querySelectorAll('dialog[open]')].map((d) => d.id), sel: window.onlineIfc.state.selection.size, toast: [...document.querySelectorAll('.toast')].map((x) => x.textContent).slice(-2) }));
      const fl = { before: await why(), flagged: await press('g', 2) };
      fl.after = await why();
      fl.again = await press('g', 0);
      fl.undone = await press('Control+z', 2);
      Object.assign(fl, await page2.evaluate(() => {
        const { flags, projects, views } = window.onlineIfc;
        if (!flags[0]) return { none: true }; // reported by the check below, with why the key did nothing
        flags[0].note = 'Check the bolt';
        return { rows: document.querySelectorAll('#flags .flag-row').length, project: projects.ctx.getExtra().flags?.length, workspace: JSON.parse(views.workspaceJson()).flags.length };
      }));
      if (!fl.none) {
      const [flDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => [...document.querySelectorAll('#flags button')].find((x) => x.textContent === 'Report').click())]);
      const fz = unzipSync(new Uint8Array(fs.readFileSync(await flDl.path())));
      fl.report = { name: flDl.suggestedFilename().startsWith('flags-report-'), images: Object.keys(fz).filter((n) => n.startsWith('images/')).length, note: /Check the bolt/.test(strFromU8(fz['report.md'])) };
      Object.assign(fl, await page2.evaluate(() => {
        const { issues, flags } = window.onlineIfc, before = issues.topics.length;
        [...document.querySelectorAll('#flags button')].find((x) => x.textContent === 'Issue per flag').click();
        const made = issues.topics.slice(0, issues.topics.length - before);
        const out = { issues: made.length, selection: made.map((tp) => tp.viewpoints[0].selection.length).join(), snap: made.every((tp) => tp.viewpoints[0].snapshot?.length > 0) };
        issues.topics.splice(0, made.length); // in place: the setter revokes the thumbnails the list is still loading
        issues.render();
        flags.length = 0;
        return out;
      }));
      }
      check('review flags: G flags two elements, G removes, undo restores; in project, workspace, report and one BCF issue each (#334)',
        !fl.none && fl.flagged === 2 && fl.again === 0 && fl.undone === 2 && fl.rows === 2 && fl.project === 2 && fl.workspace === 2
        && fl.report.name && fl.report.images === 2 && fl.report.note && fl.issues === 2 && fl.selection === '1,1' && fl.snap, JSON.stringify(fl));
    }
    // command palette (#319): parser and matcher in Node, then Ctrl+K on the railway sample
    {
      const fake = [{ name: '02-Track.ifc', classes: new Map([['IfcRail', [1, 2]], ['IfcCourse', [3]]]), nameOf: (id) => `Rail ${id}` }, { name: 'x.ifc', classes: new Map([['IfcRail', [9]]]), nameOf: () => '' }, { name: 'cloud' }];
      const q = parseQuery('isolate model:track class:rail name:"rail 2"'), c = parseQuery('color class:IfcRail #FF0000');
      const n = (crit) => [...queryMatches(fake, crit).values()].flat().join();
      check('palette: query parser and matcher (Ifc prefix optional, AND, quoted values, colour); fuzzy search',
        q.verb === 'isolate' && n(q.crit) === '2' && n(parseQuery('hide class:IfcRail').crit) === '1,2,9' && c.verb === 'colour' && c.color === 0xff0000
        && parseQuery('hide foo').error === 'foo' && parseQuery('zap class:x').error === 'zap' && parseQuery('hide').error === 'hide'
        && fuzzyScore('Show all', 'show') > fuzzyScore('Section box', 'show') && fuzzyScore('Quantity takeoff', 'qto') > 0 && fuzzyScore('Fit', 'zzz') === -1,
        JSON.stringify({ q, c }));
      const big = Array.from({ length: 300000 }, (_, i) => i);
      check('palette: a class of 300,000 elements matches without a stack overflow (audit 4)',
        queryMatches([{ name: 'long.ifc', classes: new Map([['IfcTrackElement', big]]), nameOf: () => '' }], parseQuery('hide class:IfcTrackElement').crit).values().next().value?.length === 300000);
      const pal = {};
      const hidden = () => page2.evaluate(() => window.onlineIfc.viewer.models.reduce((n, m) => n + m.hidden.size - m.spaceIds.size, 0));
      // Ctrl+K from the page (not a field); if it does not open, say what had the focus instead of timing out
      const openPal = async () => {
        await page2.evaluate(() => document.activeElement?.blur());
        await page2.keyboard.press('Control+k');
        const ok = await page2.waitForFunction(() => document.activeElement?.id === 'palette-input', null, { timeout: 5000 }).then(() => true, () => false);
        if (!ok) throw new Error(`palette did not open; focus on ${await page2.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}, open dialogs ${await page2.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((d) => d.id).join())}`);
      };
      // the count of a query comes after a short delay (palette.js): wait for it, not for a fixed time
      const statusText = () => page2.waitForFunction(() => document.querySelector('#palette-status').textContent).then((h) => h.jsonValue());
      const h0 = await hidden();
      pal.open = await openPal().then(() => true, (e) => e.message);
      await page2.keyboard.type('quantity');
      pal.first = await page2.evaluate(() => document.querySelector('#palette-list [aria-selected="true"]')?.textContent);
      pal.combobox = await page2.evaluate(() => { const i = document.querySelector('#palette-input'); return i.getAttribute('aria-activedescendant') === 'palette-opt-0' && i.getAttribute('aria-expanded') === 'true'; });
      await page2.fill('#palette-input', 'hide class:column');
      pal.status = await statusText();
      await page2.keyboard.press('Enter');
      await page2.waitForTimeout(400);
      pal.hid = (await hidden()) - h0;
      pal.closed = await page2.evaluate(() => !document.querySelector('#palette-dialog').open);
      await page2.keyboard.press('Control+z'); await page2.waitForTimeout(400);
      pal.undone = (await hidden()) - h0;
      await openPal();
      await page2.fill('#palette-input', 'isolate model:track class:IfcRail');
      await page2.keyboard.press('Enter'); await page2.waitForTimeout(400);
      pal.isolated = await page2.evaluate(() => window.onlineIfc.viewer.models.reduce((n, m) => n + (m.elementIds ? [...m.elementIds].filter((id) => !m.hidden.has(id)).length : 0), 0));
      await page2.keyboard.press('Control+z'); await page2.waitForTimeout(400);
      await openPal();
      await page2.fill('#palette-input', 'hide class:furniture'); // the railway sample has no furniture (it has doors since #438)
      pal.none = await statusText();
      await page2.keyboard.press('Enter');
      pal.stillOpen = await page2.evaluate(() => document.querySelector('#palette-dialog').open);
      await page2.keyboard.press('Escape');
      pal.esc = await page2.evaluate(() => !document.querySelector('#palette-dialog').open);
      await openPal();
      await page2.fill('#palette-input', 'quantity takeoff');
      await page2.keyboard.press('Enter'); await page2.waitForTimeout(300);
      pal.ranQto = await page2.evaluate(() => document.querySelector('#qto-dialog').open);
      await page2.evaluate(() => document.querySelector('#qto-dialog').close());
      // 36 OCS masts + the 4 pier columns of the road bridge + the 2 columns of the KIT office building
      check('palette: Ctrl+K opens, finds and runs a command, hide/isolate queries with live count, undo, zero matches does nothing, Esc closes (#319)',
        pal.open === true && /Quantity/.test(pal.first) && pal.combobox && /42 elements/.test(pal.status) && pal.hid === 42 && pal.closed && pal.undone === 0
        && pal.isolated === 4 && /No matches/.test(pal.none) && pal.stillOpen && pal.esc && pal.ranQto, JSON.stringify(pal));
    }
    // custom keyboard shortcuts (#320): logic in Node, then give Quantity takeoff the X key on the railway sample
    {
      const k = effectiveKeys({ qto: 'Ctrl+Alt+P', 'toggle-xray': '' });
      const imp = keysFromJSON(JSON.stringify({ type: 'vispecta-shortcuts', version: 1, keys: { qto: 'F', 'toggle-xray': 'X', fit: 'F', walk: 'Ctrl+K', foo: 'J', 'clear-planes': 'Shift++' } }), new Set(['qto', 'toggle-xray', 'fit', 'walk']));
      check('shortcuts: key names, Shift+letter fallback, conflicts and reserved keys, import keeps one action per key',
        comboOf({ key: 'h', shiftKey: true }) === 'Shift+H' && comboOf({ key: 'p', metaKey: true, altKey: true }) === 'Ctrl+Alt+P' && comboOf({ key: 'Shift', shiftKey: true }) === null
        && actionFor(k, 'Shift+F') === 'fit' && actionFor(k, 'Shift+H') === 'show-all' && actionFor(k, 'Ctrl+Alt+P') === 'qto' && actionFor(k, 'X') === null
        && conflictOf(k, 'qto', 'H') === 'hide' && conflictOf(k, 'qto', 'Ctrl+K') === 'reserved' && conflictOf(k, 'qto', 'J') === null
        && imp.qto === 'F' && imp.fit === '' && !('toggle-xray' in imp) && !('walk' in imp) && !('foo' in imp), JSON.stringify(imp));
      const ks = {};
      await page2.evaluate(() => { document.activeElement?.blur(); document.querySelector('#settings-keys').click(); });
      ks.open = await page2.evaluate(() => document.querySelector('#keys-dialog').open && document.querySelectorAll('#keys-table tr').length);
      await page2.click('#keys-table [data-key-id="qto"]');
      await page2.keyboard.press('x');
      ks.conflict = await page2.textContent('#keys-status');
      ks.notYet = await page2.evaluate(() => document.querySelector('#keys-table [data-key-id="toggle-xray"]').textContent);
      await page2.keyboard.press('x');
      ks.moved = await page2.evaluate(() => [...['qto', 'toggle-xray'].map((id) => document.querySelector(`#keys-table [data-key-id="${id}"]`).textContent),
        document.querySelector('.menu-item[data-action="qto"] kbd')?.textContent, document.querySelector('[data-key-of="qto"]').textContent, localStorage.getItem('vispecta.shortcuts')]);
      await page2.click('#keys-table [data-key-id="walk"]');
      await page2.keyboard.press('Control+k');
      ks.reserved = await page2.textContent('#keys-status');
      await page2.keyboard.press('Escape');
      ks.stillOpen = await page2.evaluate(() => document.querySelector('#keys-dialog').open);
      await page2.evaluate(() => document.querySelector('#keys-dialog').close());
      const xray0 = await page2.evaluate(() => window.onlineIfc.state.xray);
      await page2.keyboard.press('x'); await page2.waitForTimeout(300);
      ks.ranQto = await page2.evaluate(() => document.querySelector('#qto-dialog').open);
      ks.xrayUntouched = (await page2.evaluate(() => window.onlineIfc.state.xray)) === xray0;
      await page2.evaluate(() => document.querySelector('#qto-dialog').close());
      await page2.setInputFiles('#keys-file', { name: 'office.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'vispecta-shortcuts', version: 1, keys: { fit: 'J' } })) });
      await page2.waitForTimeout(200);
      ks.imported = await page2.evaluate(() => [localStorage.getItem('vispecta.shortcuts'), document.querySelector('[data-action="fit"]').title]);
      await page2.evaluate(() => document.querySelector('#keys-reset').click());
      ks.reset = await page2.evaluate(() => [localStorage.getItem('vispecta.shortcuts'), document.querySelector('.menu-item[data-action="qto"] kbd')?.textContent, document.querySelector('[data-action="fit"]').title]);
      check('shortcuts: dialog lists the commands, X for Quantity takeoff is flagged then moved, reserved Ctrl+K refused, X runs it, import, reset (#320)',
        ks.open > 50 && /X-ray/.test(ks.conflict) && ks.notYet === 'X' && ks.moved[0] === 'X' && ks.moved[1] === '–' && ks.moved[2] === 'X' && ks.moved[3] === 'X'
        && /"qto":"X"/.test(ks.moved[4]) && /Ctrl\+K/.test(ks.reserved) && ks.stillOpen && ks.ranQto && ks.xrayUntouched
        && ks.imported[0] === '{"fit":"J"}' && /\(J\)$/.test(ks.imported[1]) && ks.reset[0] === null && ks.reset[1] === 'Q' && /\(F\)$/.test(ks.reset[2]), JSON.stringify(ks));
    }
    // editing an issue: title, description, labels, due date and an extra view, all in the BCF file
    const edit = await page2.evaluate(() => {
      const { issues } = window.onlineIfc, tp = issues.topics[0], root = issues.ctx.root;
      issues.openGuid = tp.guid; issues.render();
      const body = root.querySelector('.bcf-card.open .bcf-body');
      const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); };
      const [title, , labels] = body.querySelectorAll('input[type="text"]');
      // the fields of one render: the title re-renders the card, the other fields still write to the issue
      set(labels, 'OCS, Review, OCS');
      set(body.querySelector('textarea'), 'New description');
      set(body.querySelector('input[type="date"]'), '2026-12-24');
      set(title, 'Mast 12 edited');
      const before = tp.viewpoints.length;
      [...root.querySelectorAll('.bcf-card.open button')].find((b) => b.textContent === 'Add current view').click();
      return { before, after: tp.viewpoints.length, thumbs: root.querySelectorAll('.bcf-card.open .bcf-view').length, title: tp.title, desc: tp.description, labels: tp.labels.join('|'), due: tp.dueDate };
    });
    const [editDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => window.onlineIfc.issues.export())]);
    const ez = unzipSync(new Uint8Array(fs.readFileSync(await editDl.path())));
    const emk = strFromU8(ez[Object.keys(ez).find((n) => n.endsWith('markup.bcf'))]);
    edit.xml = { vps: (emk.match(/<Viewpoints /g) || []).length, bcfv: Object.keys(ez).filter((n) => n.endsWith('.bcfv')).length, labels: (emk.match(/<Labels>/g) || []).length, due: /<DueDate>2026-12-24T00:00:00Z<\/DueDate>/.test(emk), title: /<Title>Mast 12 edited<\/Title>/.test(emk) };
    check('BCF: an issue can be edited (title, description, labels, due date) and get an extra view; all exported',
      edit.after === edit.before + 1 && edit.thumbs === edit.after && edit.title === 'Mast 12 edited' && edit.desc === 'New description' && edit.labels === 'OCS|Review' && edit.due === '2026-12-24T00:00:00Z'
      && edit.xml.vps === edit.after && edit.xml.bcfv === edit.after && edit.xml.labels === 2 && edit.xml.due && edit.xml.title, JSON.stringify(edit));
    await page2.evaluate(() => { const { notes, issues, state } = window.onlineIfc; notes.clear(); issues.topics.length = 0; issues.render(); state.selection.clear(); });
    // split (#129): five elements of the overhead line as a new IFC file, opened in the view
    const nBeforeSplit = await page2.evaluate(() => {
      const { viewer, state } = window.onlineIfc;
      const m = viewer.models.find((x) => x.name === '06-Overhead-line.ifc');
      state.selection.clear();
      state.selection.set(m, new Set([...m.elementIds].slice(0, 5)));
      window.__splitIds = [...m.elementIds].slice(0, 5);
      document.querySelector('[data-action="split"]').click();
      return viewer.models.length;
    });
    await page2.waitForSelector('#split-dialog[open]');
    await page2.uncheck('#split-download');
    await page2.check('#split-open');
    await page2.evaluate(() => document.querySelector('[data-action="split-run"]').click());
    await page2.waitForFunction((n) => window.onlineIfc.viewer.models.length === n + 1, nBeforeSplit, { timeout: 60000 });
    await idle(page2);
    const split = await page2.evaluate(() => {
      const { viewer } = window.onlineIfc;
      const m = viewer.models.find((x) => x.name === '06-Overhead-line-split.ifc'), src = viewer.models.find((x) => x.name === '06-Overhead-line.ifc');
      return m && { ids: window.__splitIds.every((id) => m.elementIds.has(id)), n: m.elementIds.size, of: src.elementIds.size, schema: m.schema };
    });
    check('split: the selected elements saved as a new IFC file that opens again', split?.ids && split.n >= 5 && split.n < split.of, JSON.stringify(split));
    {
      const { splitIfcBlob } = await import('../src/split.js');
      const step = `DATA;
#1=IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,$,$);
#2=IFCSITE('0000000000000000000002',$,'Site',$,$,$,#9,$,.ELEMENT.,$,$,$,$,$);
#3=IFCWALL('0000000000000000000003',$,'Shown',$,$,$,$,$,$);
#4=IFCWALL('0000000000000000000004',$,'Hidden',$,$,$,$,$,$);
#5=IFCRELAGGREGATES('0000000000000000000005',$,$,$,#1,(#2));
#6=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000006',$,$,$,(#3,#4),#2);
#9=IFCPRODUCTDEFINITIONSHAPE($,$,());
ENDSEC;
`;
      const write = async (keep, hidden) => (await splitIfcBlob(new Blob([step]), new Set(keep), () => {}, new Set(hidden))).blob.text();
      const siteShown = await write([2, 3], [4]), siteHidden = await write([3], [2, 4]);
      check('split: hidden elements stay out of "visible", also when the site itself is shown or hidden',
        /Shown/.test(siteShown) && !/Hidden/.test(siteShown) && /#9=/.test(siteShown) && /Shown/.test(siteHidden) && /'Site'/.test(siteHidden) && !/Hidden|#9/.test(siteHidden));
    }
    await page2.evaluate(() => { const { viewer } = window.onlineIfc; viewer.removeModel(viewer.models.find((x) => x.name === '06-Overhead-line-split.ifc')); window.onlineIfc.state.selection.clear(); });
    // ---------------------------------------------------------------- DWG / DXF drawings (#135)
    {
      // mirrored arc, circle and polyline (extrusion 0, 0, -1): their OCS has X negated (#188). Read by LibreDWG
      // in Node, as in the worker
      const { LibreDwg, Dwg_File_Type, createModule } = await import('@mlightcad/libredwg-web');
      const { flatten } = await import('../src/cadflatten.js');
      const lib = LibreDwg.createByWasmInstance(await createModule({ wasmBinary: fs.readFileSync(path.join(ROOT, 'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm')) }));
      const g = (c, x) => `${c}\n${x}\n`, mir = g(210, 0) + g(220, 0) + g(230, -1);
      let d = g(0, 'SECTION') + g(2, 'HEADER') + g(9, '$INSUNITS') + g(70, 6) + g(0, 'ENDSEC') + g(0, 'SECTION') + g(2, 'TABLES') + g(0, 'TABLE') + g(2, 'LAYER') + g(70, 1);
      d += g(0, 'LAYER') + g(2, 'M') + g(70, 0) + g(62, 1) + g(6, 'CONTINUOUS') + g(0, 'ENDTAB') + g(0, 'ENDSEC') + g(0, 'SECTION') + g(2, 'ENTITIES');
      d += g(0, 'CIRCLE') + g(8, 'M') + g(10, -700000) + g(20, 6100000) + g(30, 0) + g(40, 5) + mir;
      d += g(0, 'ARC') + g(8, 'M') + g(10, -700000) + g(20, 6100000) + g(30, 0) + g(40, 5) + g(50, 0) + g(51, 90) + mir;
      d += g(0, 'LWPOLYLINE') + g(8, 'M') + g(90, 2) + g(70, 0) + g(10, -700000) + g(20, 6100000) + g(10, -700020) + g(20, 6100000) + mir;
      const ptr = lib.dwg_read_data(new TextEncoder().encode(d + g(0, 'ENDSEC') + g(0, 'EOF')), Dwg_File_Type.DXF);
      const res = flatten(lib.convert(ptr));
      lib.dwg_free(ptr);
      const segs = res.layers.find((l) => l.name === 'M')?.segs || [], xs = [];
      for (let i = 0; i < segs.length; i += 3) xs.push(segs[i]);
      {
        // DXF layer standard (#337): rules by class and property, annotation layers, blocks per element and
        // simplification; the file is read back by LibreDWG with the blocks on their mapped layers
        const mm = { modelID: 0 }, r1 = { m: mm, id: 1 }, r2 = { m: mm, id: 2 };
        const sq = (x, y) => [[x, y], [x + 1, y], [x + 1, y + 1], [x + 0.5, y + 1.0001], [x, y + 1]];
        const sec = { bounds: { minX: 0, minY: 0, maxX: 3, maxY: 1 }, marks: [{ text: 'Km 1', at: [0, 1.5], layer: 'ALIGNMENT_AXIS' }],
          layers: new Map([['IfcRail', { loops: [sq(0, 0)], loopRefs: [r1], open: [], openRefs: [] }], ['IfcCourse', { loops: [sq(2, 0)], loopRefs: [r2], open: [], openRefs: [] }]]) };
        const map = parseLayerMap({ name: 'Office', linetypes: { OWN_DASH: [4, -2] }, annotations: { '*': { layer: 'A-TEXT', color: 2 } },
          rules: [{ key: 'Class', value: 'ifcrail', cut: { layer: 'S-RAIL', color: '#ff0000', linetype: 'OWN_DASH' } }, { key: 'Pset_X.Material', value: 'Concrete*', layer: 'K-CONCRETE', color: 3 }] });
        const dataOf = (ref) => (ref.id === 2 ? { 'pset:Pset_X.Material': 'Concrete C35' } : {});
        const dxf = toDxf(sec, { title: 'T', subtitle: 'S' }, { scale: 100, hatch: true, layerMap: map, dataOf, blocks: true, simplify: 0.001 });
        const ptrM = lib.dwg_read_data(new TextEncoder().encode(dxf), Dwg_File_Type.DXF);
        const back = flatten(lib.convert(ptrM));
        lib.dwg_free(ptrM);
        const segsOf = (n) => (back.layers.find((l) => l.name === n)?.segs.length || 0) / 3; // points, two per segment
        let bad = '';
        try { parseLayerMap({ rules: [{ key: 'Class', layer: 'X', linetype: 'NOPE' }] }); } catch (e) { bad = e.message; }
        const plain = toDxf(sec, { title: 'T', subtitle: 'S' }, { scale: 100 });
        const res337 = { rail: segsOf('S-RAIL'), concrete: segsOf('K-CONCRETE'), text: segsOf('A-TEXT') >= 0 && dxf.includes('\r\nA-TEXT\r\n'), inserts: back.types?.INSERT, ltype: dxf.includes('\r\nOWN_DASH\r\n'),
          red: aciOf('#ff0000'), bad, simp: simplifyLine(sq(0, 0), 0.001, true).length, plain: plain.includes('\r\nIFCRAIL\r\n') && !plain.includes('INSERT') && !plain.includes('LTYPE') };
        check('DXF layer standard: class and property rules, own linetype, annotation layer, one block per element read back by LibreDWG, simplified (#337)',
          res337.rail === 8 && res337.concrete === 8 && res337.text && res337.inserts === 2 && res337.ltype && res337.red === 1 && /NOPE/.test(bad) && res337.simp === 4 && res337.plain, JSON.stringify(res337));
        // texts offset on paper (dx / dy, mm) keep that offset in the DXF, sized at its scale: station and height under one tick don't overlap
        const two = toDxf({ bounds: { minX: 0, minY: 0, maxX: 300, maxY: 10 }, layers: new Map(), marks: [{ text: 'A', at: [50, 0], dy: 3.2, size: 2.4, anchor: 'middle' }, { text: 'B', at: [50, 0], dx: 2, dy: 6.4, size: 2 }] }, { title: 'T', subtitle: 'S' }, { scale: 500 }).split('\r\n');
        const txts = two.flatMap((v, i) => (v === 'TEXT' && two[i + 2] === 'ANNOTATION' ? [[+two[i + 4], +two[i + 6], +two[i + 8]]] : []));
        check('DXF: texts keep their offset on paper and the size of the chosen scale', JSON.stringify(txts) === JSON.stringify([[50, -1.6, 1.2], [51, -3.2, 1]]), JSON.stringify(txts));
        // on a plan sheet turned 90°, "down on paper" is +x in the plan
        const turned = sectionInPlan({ sheet: { c: [100, 200], ang: Math.PI / 2, w: 10, h: 5 }, layers: new Map(), marks: [{ text: 'N', at: [0, 0], dy: 2, size: 2 }] }, 1000).marks[0];
        check('plan sheets in DXF: a text offset on paper turns with its sheet', Math.abs(turned.at[0] - 102) < 1e-9 && Math.abs(turned.at[1] - 200) < 1e-9 && !turned.dy, JSON.stringify(turned));
      }
      check('DWG/DXF: mirrored arcs, circles and polylines (extrusion 0, 0, -1) in their place, not at -X', xs.length > 0 && Math.min(...xs) >= 699995 - 1e-6 && Math.max(...xs) <= 700020 + 1e-6, `${Math.min(...xs)}…${Math.max(...xs)}`);
      // arcs and ellipses with huge or infinite angles must not hang the worker (#196); a quarter arc keeps its 18 segments
      const ell = { type: 'ELLIPSE', layer: 'H', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 2, y: 0 }, axisRatio: 0.5 }, arc = { type: 'ARC', layer: 'Q', center: { x: 0, y: 0 }, radius: 1 };
      const t0 = Date.now();
      const huge = flatten({ entities: [{ ...arc, layer: 'H', startAngle: 1e20, endAngle: 0 }, { ...arc, layer: 'H', startAngle: 0, endAngle: -Infinity }, { ...ell, startAngle: 1e20, endAngle: 0 }, { ...ell, startAngle: 0, endAngle: -Infinity }, { ...arc, startAngle: 0, endAngle: Math.PI / 2 }] });
      check('DWG/DXF: an arc or ellipse with a huge angle does not hang the reader (#196)', Date.now() - t0 < 2000 && huge.layers.find((l) => l.name === 'Q')?.n === 18, JSON.stringify(huge.layers.map((l) => [l.name, l.n])));
    }
    const dxfMap = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === '01-Alignment.ifc'), al = m.alignments[0];
      const M = v.ifcToMapOf(m), V3 = v.camera.position.constructor;
      const g = (c, x) => `${c}\n${x}\n`;
      let d = g(0, 'SECTION') + g(2, 'HEADER') + g(9, '$INSUNITS') + g(70, 6) + g(0, 'ENDSEC') + g(0, 'SECTION') + g(2, 'TABLES') + g(0, 'TABLE') + g(2, 'LAYER') + g(70, 2);
      d += g(0, 'LAYER') + g(2, 'AXIS') + g(70, 0) + g(62, 1) + g(6, 'CONTINUOUS') + g(0, 'LAYER') + g(2, 'TEXT') + g(70, 0) + g(62, 5) + g(6, 'CONTINUOUS') + g(0, 'ENDTAB') + g(0, 'ENDSEC') + g(0, 'SECTION') + g(2, 'ENTITIES');
      const pts = al.poly.map((q) => new V3(q[0], q[1], 0).applyMatrix4(M));
      for (let i = 0; i + 1 < pts.length; i++) d += g(0, 'LINE') + g(8, 'AXIS') + g(10, pts[i].x) + g(20, pts[i].y) + g(30, 0) + g(11, pts[i + 1].x) + g(21, pts[i + 1].y) + g(31, 0);
      d += g(0, 'TEXT') + g(8, 'TEXT') + g(10, pts[3].x) + g(20, pts[3].y) + g(30, 0) + g(40, 5) + g(1, 'Spor 1');
      return { dxf: d + g(0, 'ENDSEC') + g(0, 'EOF'), first: al.poly[0] };
    });
    await page2.setInputFiles('#file-input', [{ name: 'axis.dxf', mimeType: 'application/dxf', buffer: Buffer.from(dxfMap.dxf) }, { name: 'example_2000.dwg', mimeType: 'application/acad', buffer: fs.readFileSync(path.join(ROOT, 'tests/fixtures/example_2000.dwg')) }]);
    await page2.waitForFunction(() => window.onlineIfc.viewer.drawings?.length === 2, null, { timeout: 120000 });
    await idle(page2);
    const cad = await page2.evaluate((first) => {
      const v = window.onlineIfc.viewer, [dx, dw] = v.drawings;
      // the first line of the axis drawing lies on the alignment's first point (in IFC coordinates)
      const pos = dx.layers[0].obj.geometry.getAttribute('position');
      const p0 = v.toIfc(new (v.camera.position.constructor)(pos.getX(0), pos.getY(0), pos.getZ(0)).applyMatrix4(dx.group.matrixWorld));
      const off = Math.hypot(p0.x - first[0], p0.y - first[1]);
      dw.setLayer(1, false);
      dw.setOpacity(0.4);
      const card = !!document.querySelector('.cad-card');
      const opacity = dw.layers.every((l) => !l.obj || (l.obj.material.opacity === 0.4 && l.obj.material.transparent)) && dw.layers.every((l) => l.labels.every((x) => x.material.opacity === 0.4));
      return { place: dx.placement, off, layers: dw.layers.map((l) => l.name).join(','), lines: dw.data.segments, texts: dw.textsShown, layerOff: !dw.layers[1].obj.visible, card, opacity };
    }, dxfMap.first);
    check('DWG and DXF drawings: layers, lines and texts; a DXF in map coordinates lies on the alignment', cad.place === 'map' && cad.off < 0.01 && cad.layers.includes('Tavolo 3') && cad.lines > 1000 && cad.texts >= 10 && cad.layerOff && cad.card, JSON.stringify(cad));
    check('a DWG/DXF drawing can be made transparent', cad.opacity, JSON.stringify(cad));
    // measuring snaps to the corners of a drawing (the models hidden, so only the drawing is there)
    await page2.bringToFront(); // a page in the background gets no animation frames: the camera would not fly
    const snapAt = await page2.evaluate(async () => {
      const { viewer, measure } = window.onlineIfc, dx = viewer.drawings[0];
      for (const m of viewer.models) m.setVisible(false);
      const pos = dx.layers[0].obj.geometry.getAttribute('position'), V3 = viewer.camera.position.constructor;
      const k = Math.floor(pos.count / 4) * 2; // the start of a line in the middle of the axis
      const q = new V3(pos.getX(k), pos.getY(k), pos.getZ(k)).applyMatrix4(dx.group.matrixWorld);
      // close in on it from above: the axis has a corner every 4 m, a few pixels apart from afar, and on
      // top of each other when looking along it (the view the steps before left)
      const to = q.clone().add(new V3(0, 25, 0.01));
      viewer.flyTo(to, q);
      // until the camera is there (its flight runs on animation frames, which a busy or background page
      // can hold up: the camera standing still for a moment is not the end of the flight)
      for (let i = 0; i < 80 && viewer.camera.position.distanceTo(to) > 1e-3; i++) await new Promise((r) => setTimeout(r, 100));
      // and turned to it: its direction follows on the next frame (OrbitControls.update), so here at once
      viewer.controls.update();
      viewer.camera.updateMatrixWorld();
      const sc = viewer.toScreen(q), r = viewer.renderer.domElement.getBoundingClientRect();
      measure.setMode('distance');
      return { x: r.left + sc.x + 3, y: r.top + sc.y + 2, p: q.toArray() };
    });
    await page2.mouse.move(snapAt.x, snapAt.y);
    await page2.waitForTimeout(250);
    const cadSnap = await page2.evaluate((snap) => {
      const p = snap.p, { measure, viewer } = window.onlineIfc, s = measure.hover;
      measure.setMode(null);
      for (const m of viewer.models) m.setVisible(true);
      return s && { kind: s.kind, off: Math.hypot(s.point.x - p[0], s.point.y - p[1], s.point.z - p[2]) };
    }, snapAt);
    check('measuring snaps to the corners of a DWG/DXF drawing', cadSnap?.kind === 'vertex' && cadSnap.off < 1e-6, JSON.stringify(cadSnap));
    // the drawings are kept in the project: closed and opened again, with a layer still off
    const projDw = await page2.evaluate(async () => {
      const { projects, viewer, notes } = window.onlineIfc;
      await projects.saveNow();
      if (!notes.items.length) { notes.fromJSON([{ p: [0, 0, 0], text: 'audit 4', color: '#e15759' }]); projects.touch?.(); }
      await projects.saveNow();
      const id = projects.current?.id, hadNotes = notes.items.length;
      await projects.close();
      const closed = viewer.drawings.length, notesLeft = notes.items.length;
      await projects.open(id);
      const dw = viewer.drawings.find((d) => d.name === 'example_2000.dwg');
      const ln = dw?.layers.find((l) => l.obj)?.obj.material;
      return { id: !!id, closed, n: viewer.drawings.length, models: viewer.models.length, layerOff: !!dw && !dw.layers[1].on && !dw.layers[1].obj.visible, opacity: dw?.opacity, lineOpacity: ln?.opacity,
        hadNotes, notesLeft, notesBack: notes.items.length };
    });
    await idle(page2);
    check('drawings are saved in the project and come back with their layers and transparency', projDw.id && projDw.closed === 0 && projDw.n === 2 && projDw.models === 18 && projDw.layerOff && projDw.opacity === 0.4 && projDw.lineOpacity === 0.4, JSON.stringify(projDw));
    check('closing a project clears its notes, so a new project does not inherit them; they come back on open (audit 4)',
      projDw.hadNotes > 0 && projDw.notesLeft === 0 && projDw.notesBack === projDw.hadNotes, JSON.stringify(projDw));
    await page2.evaluate(() => { const v = window.onlineIfc.viewer; while (v.drawings.length) { const d = v.drawings.pop(); d.dispose(); } });
    // no room for an edited model, an issue made while a save is running, and the project open in another tab
    const projSafe = await page2.evaluate(async () => {
      const { projects, viewer, issues } = window.onlineIfc;
      const has = () => issues.topics.some((x) => x.title === 'Made while saving');
      const id = projects.current.id, n = viewer.models.length;
      navigator.storage.estimate = async () => ({ usage: 95, quota: 100 });
      const m = viewer.models.find((x) => x.name === '06-Overhead-line.ifc');
      m.changes.push({ time: new Date(), description: 'smoke' });
      m.version++;
      projects.saveNow();
      await new Promise((r) => setTimeout(r, 0));
      issues.create({ title: 'Made while saving', type: 'Issue' });
      issues.topics[0].viewpoints.length = 0; // no picture: it would still be loading when the project closes
      await projects.close();
      delete navigator.storage.estimate;
      let release;
      await new Promise((got) => { navigator.locks.request(`vispecta.project.${id}`, () => { got(); return new Promise((r) => { release = r; }); }); });
      await projects.open(id);
      const res = { models: viewer.models.length === n, issue: has(), readOnly: projects.readOnly };
      issues.topics.length = 0;
      await projects.saveNow();
      release();
      await projects.open(id); // the other tab is closed: this one takes over
      Object.assign(res, { notOverwritten: has(), own: !projects.readOnly });
      issues.topics = issues.topics.filter((x) => x.title !== 'Made while saving');
      return res;
    });
    await idle(page2);
    check('projects: nothing lost with a full disk, a change during a save, or a second tab', Object.values(projSafe).every(Boolean), JSON.stringify(projSafe));
    // a km mark that is not on the axis does not move the stationing
    const alnText = fs.readFileSync(path.join(DIST, 'samples/double-track-railway/01-Alignment.ifc'), 'utf8')
      .replace('#580=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(0.)', '#580=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(100.)')
      .replace("IFCLENGTHMEASURE(12000.)", 'IFCLENGTHMEASURE(12100.)')
      .replace(/(#591=IFCRELNESTS\([^;]*)\(#587\)\);/, `$1(#587,#90004));
#90001=IFCCARTESIANPOINT((99999.,99999.,0.));
#90002=IFCAXIS2PLACEMENT3D(#90001,$,$);
#90003=IFCLOCALPLACEMENT($,#90002);
#90004=IFCREFERENT('0000000000000000000009',$,'beside',$,$,#90003,$,.STATION.);
#90005=IFCPROPERTYSINGLEVALUE('Station',$,IFCLENGTHMEASURE(15000.),$);
#90006=IFCPROPERTYSET('0000000000000000000008',$,'Pset_Stationing',$,(#90005));
#90007=IFCRELDEFINESBYPROPERTIES('0000000000000000000007',$,$,$,(#90004),#90006);`);
    await page2.setInputFiles('#file-input', { name: 'beside.ifc', mimeType: 'application/x-step', buffer: Buffer.from(alnText) });
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.find((m) => m.name === 'beside.ifc')?.alignments?.length, null, { timeout: 60000 });
    await idle(page2);
    const beside = await page2.evaluate(() => { const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === 'beside.ifc'); const a = m.alignments.find((x) => x.referents.length > 1); v.removeModel(m); return a && { station0: a.station0, marks: a.referents.length }; });
    check('alignment: a km mark beside the axis does not move the stationing', beside?.marks === 2 && Math.abs(beside.station0 - 12000) < 1e-6, JSON.stringify(beside));
    // a jump in the km marks (#151, #160): a second mark on the axis at 500 m says 12+550; the stations
    // after it follow that mark, loading the model says so, and the alignment in the model browser shows it
    const jumpText = fs.readFileSync(path.join(DIST, 'samples/double-track-railway/01-Alignment.ifc'), 'utf8')
      .replace(/(#591=IFCRELNESTS\([^;]*)\(#587\)\);/, `$1(#587,#90014));
#90011=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(500.),$,$,$,#79);
#90012=IFCAXIS2PLACEMENTLINEAR(#90011,$,$);
#90013=IFCLINEARPLACEMENT($,#90012,$);
#90014=IFCREFERENT('0000000000000000000019',$,'12+500',$,$,#90013,$,.STATION.);
#90015=IFCPROPERTYSINGLEVALUE('Station',$,IFCLENGTHMEASURE(12550.),$);
#90016=IFCPROPERTYSET('0000000000000000000018',$,'Pset_Stationing',$,(#90015));
#90017=IFCRELDEFINESBYPROPERTIES('0000000000000000000017',$,$,$,(#90014),#90016);`);
    const toastsBefore = (await toasts(page2)).length;
    await page2.setInputFiles('#file-input', { name: 'jump.ifc', mimeType: 'application/x-step', buffer: Buffer.from(jumpText) });
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.find((m) => m.name === 'jump.ifc')?.alignments?.length, null, { timeout: 60000 });
    await idle(page2);
    const jump = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === 'jump.ifc');
      const card = [...document.querySelectorAll('.model-card')].find((c) => c.querySelector('.card-title')?.textContent.includes('jump.ifc'));
      if (card && !card.classList.contains('open')) card.querySelector('.mg-caret').click();
      const after = [...document.querySelectorAll('.model-card')].find((c) => c.querySelector('.card-title')?.textContent.includes('jump.ifc'));
      const marks = [...(after?.querySelectorAll('.aln-row') || [])].map((r) => r.querySelector('.aln-warn')?.getAttribute('aria-label') || '');
      const a = m.alignments[0], row = [...(after?.querySelectorAll('.aln-row') || [])].find((r) => r.querySelector('.aln-warn'));
      const out = { station0: a.station0, marks, length: a.length, range: row?.querySelector('.line-len')?.textContent };
      v.removeModel(m);
      return out;
    });
    const allToasts = await toasts(page2);
    const jumpToasts = allToasts.slice(toastsBefore).filter((x) => /Jump in the stationing/.test(x));
    jump.before = allToasts.slice(0, toastsBefore).filter((x) => /Jump in the stationing/.test(x)).length; // the sample and the mark beside the axis: none
    const endSt = `${Math.floor((12050 + jump.length) / 1000)}+${((12050 + jump.length) % 1000).toFixed(3).padStart(7, '0')}`;
    check('alignment: a jump in the km marks gives a note with the alignment, the mark and the difference; the stations after it follow the mark (#151, #160)',
      jump.station0 === 12000 && jump.before === 0 && jumpToasts.length === 1 && /Track 1.*12\+500.*12\+500.*12\+550.*\+50 m/.test(jumpToasts[0])
      && jump.range?.endsWith(endSt) && jump.marks.filter(Boolean).length === 1 && /\+50 m/.test(jump.marks.find(Boolean) || ''),
      JSON.stringify({ jump, toast: jumpToasts }));
    // stationing across jumps (#160): forward (12+500 -> 12+550) and back (12+500 -> 12+450, two marks at one place)
    {
      const mk = (refs) => ({ station0: 12000, length: 1000, referents: refs.map(([along, station, name]) => ({ along, station, name, beside: false })) });
      const fwd = mk([[0, 12000], [500, 12550, 'J']]), back = mk([[0, 12000], [500, 12500, 'old'], [500, 12450, 'new']]);
      const marks = (al) => stationMarks(al, 0, 1000, 100).map((x) => `${x.s}:${x.station}`).join(' ');
      const r = {
        fwd: [stationAt(fwd, 499), stationAt(fwd, 600), sAtStation(fwd, 12650), sAtStation(fwd, 12520), sAtStation(fwd, 13600)],
        back: [stationAt(back, 600), sAtStation(back, 12470), sAtStation(back, 12470, 600), stationJumps(back).map((j) => j.diff).join()],
        marksFwd: marks(fwd), marksBack: marks(back),
      };
      check('alignment: stations right on both sides of a jump forward and back, and station marks on both sides (#160)',
        r.fwd.join() === '12499,12650,600,500,1550' && r.back.join() === '12550,470,520,-50'
        && r.marksFwd === '0:12000 100:12100 200:12200 300:12300 400:12400 550:12600 650:12700 750:12800 850:12900 950:13000'
        && r.marksBack === '0:12000 100:12100 200:12200 300:12300 400:12400 550:12500 650:12600 750:12700 850:12800 950:12900', JSON.stringify(r));
    }
    // vertical geometry (#292): the VPI of a parabolic curve, a plain change of gradient, an exact circular arc
    {
      const al = { vertical: [
        { s0: 0, L: 390, h0: 25, g0: 0.005, g1: 0.005, type: 'CONSTANTGRADIENT' },
        { s0: 390, L: 220, h0: 26.95, g0: 0.005, g1: -0.006, type: 'PARABOLICARC', R: 20000 },
        { s0: 610, L: 100, h0: 26.84, g0: -0.006, g1: -0.006, type: 'CONSTANTGRADIENT' },
        { s0: 710, L: 50, h0: 26.24, g0: 0.002, g1: 0.002, type: 'CONSTANTGRADIENT' },
        { s0: 760, L: 159.87, h0: 26.34, g0: 0.04, g1: -0.04, type: 'CIRCULARARC', R: 2000 },
      ] };
      const v = verticalElements(al), crest = heightAt(al, 760 + 79.935) - 26.34, exact = 2000 * (1 - Math.cos(Math.atan(0.04)));
      const r = { vpis: v.vpis.map((p) => `${p.s.toFixed(2)}:${p.z.toFixed(3)}:${p.R}`).join(' '), grades: v.grades.length, crest: crest.toFixed(5), exact: exact.toFixed(5) };
      check('vertical geometry: VPIs of curves and of a plain change of gradient, circular vertical curves exact (#292)',
        r.vpis === '500.00:27.500:20000 710.00:26.240:0 839.94:29.537:2000' && r.grades === 3 && Math.abs(crest - exact) < 1e-4, JSON.stringify(r));
    }
    // profile notes (#295): real heights, drawn at the exaggeration of the drawing; hit by their text; bad project entries dropped
    {
      const items = notesFromJSON([{ key: 'alignment:A', kind: 'text', pts: [[50, 12.5]], text: 'Hi' }, { key: 'alignment:A', kind: 'arrow', pts: [[10, 1], [20, 2]], color: '#00ff00' }, { key: 'x', kind: 'text', pts: [[1, NaN]] }, { key: 'x', kind: 'script', pts: [[1, 1]] }]);
      const m10 = profileNoteMarks(items, 0, 100, 10), m1 = profileNoteMarks(items, 0, 100, 1);
      const txt = m10.find((m) => m.text === 'Hi'), head = m10.find((m) => m.arrow);
      check('profile notes: kept at real heights, drawn times the exaggeration, the arrow tip at the head, hit at their text (#295)',
        items.length === 2 && txt.at[1] === 125 && m1.find((m) => m.text === 'Hi').at[1] === 12.5 && head.tip && head.arrow[1] === 20 && profileNoteMarks(items, 200, 300, 10).length === 0
          && profNoteAt(items, 51, 126, 10, 0.1) === items[0] && profNoteAt(items, 80, 0, 10, 0.1) === null, JSON.stringify({ n: items.length, txt, head }));
    }
    // silhouette outlines (#296): a mast as its rectangle, ends follow the element, clipped to the range
    {
      const mast = envelope([10, 0, 10.3, 0, 10.3, 8, 10, 0, 10.3, 8, 10, 8], 0, 100, 1);
      const cut = envelope([90, 0, 120, 0, 120, 1], 0, 100, 5)[0];
      check('profile silhouettes: a mast is its rectangle, an element past the end is clipped to the range (#296)',
        JSON.stringify(mast) === '[[[10,8],[10.3,8],[10.3,0],[10,0]]]' && Math.max(...cut.map((p) => p[0])) === 100 && Math.min(...cut.map((p) => p[1])) === 0, JSON.stringify({ mast, cut }));
    }
    // projected edges behind the cut (#335): a box behind another is partly hidden, flush boxes have no seam,
    // what lies behind a cut face is hidden by it, the cut face's own outline is seen
    {
      const box = (x0, x1, y0, y1, d0, d1) => {
        const v = []; for (const z of [d0, d1]) for (const y of [y0, y1]) for (const x of [x0, x1]) v.push([x, y, z]);
        return [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]].flatMap((f) => [...v[f[0]], ...v[f[1]], ...v[f[2]], ...v[f[0]], ...v[f[2]], ...v[f[3]]]);
      };
      const own = Int32Array.from({ length: 24 }, (_, i) => (i < 12 ? 0 : 1));
      const len = (r, e, k) => +(r.get(e)?.[k] || []).reduce((a, [p, q]) => a + Math.hypot(q[0] - p[0], q[1] - p[1]), 0).toFixed(4); // 0.1 mm
      const behind = projectEdges(new Float64Array([...box(0, 1, 0, 1, 1, 2), ...box(0.5, 1.5, 0.5, 1.5, 3, 4)]), own, { depth: 10 });
      const flush = projectEdges(new Float64Array([...box(0, 1, 0, 1, 1, 2), ...box(1, 2, 0, 1, 1, 2)]), own, { depth: 10 });
      const cut = projectEdges(new Float64Array([...box(0, 1, 0, 1, -1, 1), ...box(0.2, 0.8, 0.2, 0.8, 3, 4)]), own, { depth: 10, caps: new Map([[0, [[[0, 0], [1, 0], [1, 1], [0, 1]]]]]) });
      const shallow = projectEdges(new Float64Array([...box(0, 1, 0, 1, 1, 2), ...box(0.5, 1.5, 0.5, 1.5, 3, 4)]), own, { depth: 2.5 });
      const r = { behind: [len(behind, 1, 'vis'), len(behind, 1, 'hid')], flush: [len(flush, 0, 'vis'), len(flush, 1, 'vis')], cut: [len(cut, 0, 'vis'), len(cut, 1, 'vis'), len(cut, 1, 'hid')], shallow: shallow.has(1) };
      check('projected edges: hidden behind a box and behind a cut face, no seam between flush boxes, limited by the view depth (#335)',
        JSON.stringify(r) === JSON.stringify({ behind: [6, 2], flush: [6, 6], cut: [4, 0, 4.8], shallow: false }), JSON.stringify(r));
    }
    // sheets of a long profile at a fixed scale (#294): A3 at 1:1000 is 376 m beside the height labels, 20 m overlap
    {
      const sh = profileSheets(0, 1000, { paper: 'A3', scale: 1000, overlap: 20, labelMm: 14 });
      check('profile sheets: split along with overlap, the last one shorter (#294)',
        sh.map((x) => `${x.a}-${x.b}`).join(' ') === '0-376 356-732 712-1000' && profileSheets(0, 50, { scale: 1000 }).length === 1, JSON.stringify(sh));
    }
    // plan sheets along an alignment (#373): A3 at 1:1000 is 390 × 237 m; 20 m overlap leaves 370 m a sheet, turned along the chord;
    // a sheet's rail footprint in sheet coordinates, a match line only towards a neighbour, and back in plan coordinates for DXF
    {
      const al = { poly: [[0, 0], [1000, 0], [1500, 500]], cum: [0, 1000, 1000 + Math.hypot(500, 500)], length: 1000 + Math.hypot(500, 500), station0: 0 };
      const sh = planSheets(al, 0, al.length, { paper: 'A3', scale: 1000, overlap: 20 });
      const sec = sheetSection(sh[0], 0, sh.length, { al, scale: 1000, groups: new Map([['IfcRail', [100, -1, 300, -1, 300, 1, 100, -1, 300, 1, 100, 1]]]) });
      const r = { n: sh.length, ab: sh.map((x) => `${Math.round(x.a)}-${Math.round(x.b)}`).join(' '), ang: sh.map((x) => Math.round((x.ang * 180) / Math.PI)).join(), wh: `${sh[0].w}x${sh[0].h}`,
        rail: JSON.stringify(sec.layers.get('IfcRail').loops), match: sec.marks.filter((m) => m.layer === 'MATCH_LINES' && m.text).map((m) => m.text).join(), north: sec.marks.some((m) => m.layer === 'NORTH_ARROW' && m.arrow),
        plan: JSON.stringify(sectionInPlan(sec).bounds) };
      check('plan sheets: laid out along the alignment with overlap and turned with it; plan clipped to the frame, match line to the next sheet, north arrow (#373)',
        r.n === 5 && r.ab === '0-370 370-740 740-1110 1110-1480 1480-1707' && r.ang === '0,0,13,45,45' && r.wh === '390x237' && r.rail === '[[[115,1],[-85,1],[-85,-1],[115,-1]]]'
        && r.match === '2' && r.north && r.plan === '{"minX":-10,"maxX":380,"minY":-118.5,"maxY":118.5}', JSON.stringify(r));
    }
    // geometry bands (#293): terrain from the top of the cut, gradients and vertical radii, curvature, cant, cut to the range
    {
      const al = { length: 300,
        vertical: [{ s0: 0, L: 100, h0: 10, g0: 0.01, g1: 0.01, type: 'CONSTANTGRADIENT' }, { s0: 100, L: 50, h0: 11, g0: 0.01, g1: -0.005, type: 'PARABOLICARC', R: 3333 }, { s0: 150, L: 150, h0: 11.1875, g0: -0.005, g1: -0.005, type: 'CONSTANTGRADIENT' }],
        horizontal: [{ s0: 0, L: 100, type: 'LINE', r0: 0, r1: 0 }, { s0: 100, L: 50, type: 'CLOTHOID', r0: 0, r1: 800, sr0: 0, sr1: -800 }, { s0: 150, L: 150, type: 'CIRCULARARC', r0: 800, r1: 800, sr0: -800, sr1: -800 }],
        cant: { segs: [{ s0: 0, L: 100, cl0: 0, cl1: 0, cr0: 0, cr1: 0 }, { s0: 100, L: 50, cl0: 0, cl1: 0.09, cr0: 0, cr1: 0 }, { s0: 150, L: 150, cl0: 0.09, cl1: 0.09, cr0: 0, cr1: 0 }] } };
      const top = topAlong([[[0, 50], [200, 70]], [[0, 40], [300, 40]]], 10, 0, 300);
      const rows = profileBands(al, 50, 250, { terrain: true, grade: true, curve: true, cant: true }, { terrainAt: top });
      const r = { keys: rows.map((x) => x.key).join(), terrain: [rows[0].value(100), rows[0].value(250)].join(), grade: rows[1].spans.map((x) => `${x.a}-${x.b}:${x.text}`).join(' '),
        curve: rows[2].spans.map((x) => x.text).join('|') + rows[2].line.map((p) => p.join(':')).join(' '), cant: rows[3].spans.at(-1).text + rows[3].line.at(-1).join(':'),
        none: profileBands({ length: 100 }, 0, 100, { terrain: true, grade: true, curve: true, cant: true }, { terrainAt: () => null }).length };
      check('profile bands: terrain, gradient, curvature and cant rows, cut to the range; none without data (#293)',
        r.keys === 'terrain,grade,curve,cant' && r.terrain === '6.00,4.00' && r.grade === '50-100:10.00 ‰ 100-150:R 3333 150-250:-5.00 ‰'
        && r.curve === '|L 50.0|R 80050:0 100:0 100:0 150:-1 150:-1 250:-1' && r.cant === 'C 90250:1' && r.none === 0, JSON.stringify(r));
      // design height and design minus terrain (signed), vertical curves as arcs in the gradient row (#304)
      const on = { design: true, terrain: true, diff: true, grade: true, vcurve: true };
      const b = profileBands(al, 50, 250, on, { terrainAt: top }), low = profileBands(al, 50, 250, on, { terrainAt: () => 12 });
      const g = b.find((x) => x.key === 'grade'), peak = g.line.reduce((m, p) => (p[1] > m[1] ? p : m), [0, -9]);
      const r2 = { keys: b.map((x) => x.key).join(), design: b[0].value(50), diff: [b[2].value(50), low[2].value(50)].join(), peak: peak.join(':'),
        sides: g.spans.map((x) => x.side).join(), flat: profileBands(al, 50, 250, { ...on, vcurve: false }, { terrainAt: top }).find((x) => x.key === 'grade').line === undefined };
      check('profile bands: design height, signed difference to the terrain and convex / concave vertical curves in the gradient row (#304)',
        r2.keys === 'design,terrain,diff,grade' && r2.design === '10.50' && r2.diff === '+5.00,-1.50' && r2.peak === '125:0.8' && r2.sides === '-1,1,-1' && r2.flat, JSON.stringify(r2));
    }
    // a 0.2 m long corridor: the rails run through it without a vertex in it. The CSV has the decimal sign of the language
    const setLang = (l) => page2.evaluate((v) => { const s = document.querySelector('#lang-select'); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); }, l);
    await setLang('da');
    await page2.waitForFunction(() => document.documentElement.lang === 'da');
    await page2.evaluate(() => document.querySelector('[data-action="corridor"]').click());
    // a station that cannot be read marks its own field; the message in the corner folds away when it goes (#223)
    await page2.fill('#cor-left', '1'); await page2.fill('#cor-right', '1');
    await page2.fill('#cor-from', 'xyz'); await page2.fill('#cor-to', '12+103.5');
    await page2.click('[data-action="cor-find"]');
    const badSt = await page2.evaluate(async () => {
      const from = document.querySelector('#cor-from'), to = document.querySelector('#cor-to');
      const el = [...document.querySelectorAll('.toast')].find((x) => x.textContent.includes('xyz'));
      const r = { from: from.getAttribute('aria-invalid'), to: to.getAttribute('aria-invalid'), toast: !!el };
      if (!el) return r;
      el.dispatchEvent(new Event('mouseenter')); el.dispatchEvent(new Event('mouseleave'));
      r.folded = await new Promise((res) => new MutationObserver((_, o) => { if (el.classList.contains('out')) { o.disconnect(); res(true); } }).observe(el, { attributes: true }));
      r.gone = await new Promise((res) => setTimeout(() => res(!el.isConnected), 400));
      return r;
    });
    for (const [id, v] of [['left', '1'], ['right', '1'], ['from', '12+103.3'], ['to', '12+103.5']]) await page2.fill(`#cor-${id}`, v);
    badSt.cleared = await page2.$eval('#cor-from', (x) => !x.hasAttribute('aria-invalid'));
    check('a bad station sets aria-invalid on its field until the next input; the toast folds and is removed (#223)',
      badSt.from === 'true' && badSt.to === null && badSt.toast && badSt.folded && badSt.gone && badSt.cleared, JSON.stringify(badSt));
    await page2.click('[data-action="cor-find"]');
    await page2.waitForSelector('#cor-results button');
    await idle(page2);
    const [corDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => [...document.querySelectorAll('#cor-results button')].find((b) => b.textContent === 'CSV').click())]);
    const corCsv = fs.readFileSync(await corDl.path(), 'utf8').split('\r\n');
    await page2.evaluate(() => { document.querySelector('[data-action="cor-clear"]').click(); document.querySelector('#corridor-dialog').close(); });
    await setLang('en');
    await page2.waitForFunction(() => document.documentElement.lang === 'en');
    const rails = corCsv.filter((l) => /;IFCRAIL;/i.test(l));
    check('corridor: long elements without a vertex in it are found; Danish CSV with decimal comma', rails.length > 0 && rails.every((l) => /;-?\d+,\d{3}$/.test(l)), `${corCsv.length - 1} elements, ${rails[0]}`);
    // flat boxes on a straight path: one across the band with its ends far away, one along it, one beside it
    const corLong = await page2.evaluate(() => {
      const poly = [], cum = [];
      for (let x = 0; x <= 1000; x += 10) { poly.push([x, 0]); cum.push(x); }
      const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].flatMap(([x, y]) => [x, 0, -y]); // IFC plan -> three
      const names = ['across', 'along', 'beside'], positions = [], index = [], items = [];
      [box(499.5, -300, 500.5, 300), box(-100, -0.5, 1100, 0.5), box(400, 200, 600, 210)].forEach((P, n) => {
        const b = positions.length / 3;
        positions.push(...P);
        items.push({ id: n, start: index.length, count: 6 });
        index.push(b, b + 1, b + 2, b, b + 2, b + 3);
      });
      const group = { updateMatrixWorld() {}, matrixWorld: window.onlineIfc.viewer.models[0].group.matrixWorld.clone().identity() };
      const model = { visible: true, hidden: new Set(), group, buckets: [{ positions: new Float32Array(positions), index: new Uint32Array(index), items }] };
      const hits = window.onlineIfc.viewer.corridor.find.call({ def: { al: { poly, cum, length: 1000 }, offsets: [-1, 1], from: 0, to: 1000 }, viewer: { models: [model] } });
      return Object.fromEntries(hits.map((x) => [names[x.id], x.status]));
    });
    // property CSV: a measured value is a number, its unit in the column name (so it gets the decimal sign of the language)
    const unitText = fs.readFileSync(path.join(DIST, 'samples/double-track-railway/02-Track.ifc'), 'utf8').replaceAll("'HeightAtRailSeat',$,IFCREAL(", "'HeightAtRailSeat',$,IFCLENGTHMEASURE(");
    await page2.setInputFiles('#file-input', { name: 'units.ifc', mimeType: 'application/x-step', buffer: Buffer.from(unitText) });
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === 'units.ifc'), null, { timeout: 60000 });
    await idle(page2);
    const csvUnits = await page2.evaluate(async () => {
      const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === 'units.ifc');
      const { cols, rows } = await m.exportRows();
      v.removeModel(m);
      const col = [...cols].find((c) => c.includes('HeightAtRailSeat'));
      const own = [...cols].filter((c) => c.startsWith('Vispecta_BN1-6-7.'));
      return { col, values: [...new Set(rows.map((r) => r[col]).filter((x) => x !== undefined))], own: own.length, ownRows: rows.filter((r) => own.some((c) => r[c] !== undefined)).length };
    });
    check('property CSV: an element\'s own property sets are exported, not only its type\'s', csvUnits.own > 0 && csvUnits.ownRows > 0, JSON.stringify({ own: csvUnits.own, ownRows: csvUnits.ownRows }));
    check('property CSV: a measured value is a number with its unit in the column name', / \(m\)$/.test(csvUnits.col || '') && csvUnits.values.length > 0 && csvUnits.values.every((x) => typeof x === 'number'), JSON.stringify(csvUnits));
    check('corridor: an element across the band with its ends far away crosses it', corLong.across === 'crosses' && corLong.along === 'inside' && !corLong.beside, JSON.stringify(corLong));
    // ---------------------------------------------------------------- quick quality check (#138): the bridge loaded twice
    await page2.setInputFiles('#file-input', { name: 'bridge-again.ifc', mimeType: 'application/x-step', buffer: fs.readFileSync(path.join(DIST, 'samples/double-track-railway/05-Bridge.ifc')) });
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === 'bridge-again.ifc'), null, { timeout: 60000 });
    await idle(page2);
    await page2.evaluate(() => document.querySelector('[data-action="qc"]').click());
    await page2.waitForSelector('#qc-results .qc-check');
    const qc = await page2.evaluate(() => {
      const heads = Object.fromEntries([...document.querySelectorAll('.qc-head')].map((x) => [x.querySelector('.qc-name').textContent, x.querySelector('.qc-count').textContent]));
      document.querySelector('#qc-dialog').close();
      const v = window.onlineIfc.viewer; v.removeModel(v.models.find((m) => m.name === 'bridge-again.ifc'));
      return heads;
    });
    check('quick quality check: the same elements in two files are found, the sample is clean otherwise', qc['The same GlobalId in two models'] === '62' && qc['GlobalId twice in a model'] === 'none' && qc['Elements without a GlobalId'] === 'none', JSON.stringify(qc));
    // ---------------------------------------------------------------- IFCZIP (#340): the zipped bridge is the same model; a zip with two .ifc is refused
    const bridgeBytes = fs.readFileSync(path.join(DIST, 'samples/double-track-railway/05-Bridge.ifc'));
    await page2.setInputFiles('#file-input', { name: 'bridge.ifczip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'export/05-Bridge.ifc': bridgeBytes, '__MACOSX/export/._05-Bridge.ifc': new Uint8Array(4) })) });
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === 'bridge.ifc'), null, { timeout: 60000 });
    await idle(page2);
    const ifczip = await page2.evaluate(async () => {
      const v = window.onlineIfc.viewer, z = v.models.find((m) => m.name === 'bridge.ifc'), o = v.models.find((m) => m.name === '05-Bridge.ifc');
      // every row but the model name: same ids, GlobalIds, classes and property values
      const rows = async (m) => JSON.stringify((await m.exportRows()).rows.map(({ Model: _m, ...r }) => r));
      const a = await rows(z), b = await rows(o);
      const bytes = await z.getBytes();
      v.removeModel(z);
      return { same: !!o && a.length > 100 && a === b, step: new TextDecoder().decode(bytes.subarray(0, 20)) };
    });
    await page2.setInputFiles('#file-input', [
      { name: 'two.ifczip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'a.ifc': bridgeBytes, 'b.ifc': bridgeBytes })) },
      { name: 'model.ifcxml', mimeType: 'application/xml', buffer: Buffer.from('<ifcXML/>') },
    ]);
    await page2.waitForTimeout(1500);
    const zipToasts = await page2.evaluate(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' | '));
    check('IFCZIP: the zipped bridge opens with the same elements and properties, two .ifc and an empty ifcXML get a message',
      ifczip.same && ifczip.step.startsWith('ISO-10303-21') && /2 \.ifc files/.test(zipToasts) && !/Converted/.test(zipToasts) && /not ifcXML of IFC2X3, IFC4 or IFC4X3/.test(zipToasts), JSON.stringify({ ...ifczip, zipToasts }));
    // ---------------------------------------------------------------- ifcXML (#340): IFC4 and IFC2X3 ifcXML converted to STEP
    await page2.setInputFiles('#file-input', ['wall.ifcxml', 'wall-ifc2x3.ifcxml'].map((f) => path.join(ROOT, 'tests/fixtures', f)));
    await page2.waitForFunction(() => ['wall.ifc', 'wall-ifc2x3.ifc'].every((n) => window.onlineIfc.viewer.models.some((m) => m.name === n)), null, { timeout: 60000 });
    await idle(page2);
    const ifcXml = await page2.evaluate(async () => {
      const v = window.onlineIfc.viewer, a = v.models.find((m) => m.name === 'wall.ifc'), b = v.models.find((m) => m.name === 'wall-ifc2x3.ifc');
      const rows = (await a.exportRows()).rows.map((r) => `${r.Class}|${r.Name}|${r.Storey}|${r['Calculated quantities.Volume (m³)']}`).sort();
      const props = async (m, id) => (await m.api.properties.getPropertySets(m.modelID, id, true, false)).flatMap((ps) => ps.HasProperties.map((p) => `${ps.Name.value}.${p.Name.value}=${p.NominalValue.value}`));
      const wall = (m, cls) => [...m.elementIds].find((id) => m.typeName(id) === cls);
      const out = { schemas: [a.schema, b.schema], rows, propsA: await props(a, wall(a, 'IfcWall')), wallB: b.api.GetLine(b.modelID, 10)?.Tag?.value, propsB: await props(b, 10),
        bytes: new TextDecoder().decode((await a.getBytes()).subarray(0, 20)), toasts: [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' | ') };
      v.removeModel(a); v.removeModel(b);
      return out;
    });
    check('ifcXML: IFC4 and IFC2X3 ifcXML open as converted IFC with spatial tree, geometry and properties',
      ifcXml.schemas.join() === 'IFC4,IFC2X3' && ifcXml.rows.join() === "IfcBuildingElementProxy|Kegle|Ground floor|0.167,IfcWall|Støttevæg 'A'|Ground floor|4.5"
      && ifcXml.propsA.join() === 'Pset_WallCommon.Reference=W-01,Pset_WallCommon.IsExternal=true,Pset_WallCommon.ThermalTransmittance=0.25'
      && ifcXml.wallB === 'W-2' && ifcXml.propsB.join() === 'Pset_WallCommon.LoadBearing=false' && ifcXml.bytes.startsWith('ISO-10303-21') && /Converted from ifcXML to IFC: wall\.ifcxml\./.test(ifcXml.toasts) && /Converted from ifcXML to IFC: wall-ifc2x3\.ifcxml/.test(ifcXml.toasts), JSON.stringify(ifcXml));
    {
      const { stepStr, guid } = await import('../src/step.js');
      const txt = "Spor 2 'A' \\ æ 🚆", enc = stepStr(txt), g = guid();
      check('STEP writers share one string encoder: quotes, backslash, æ and an emoji (as \\X4\\); GlobalIds are 22 characters (audit 4)',
        enc === "'Spor 2 ''A'' \\\\ \\X2\\00E6\\X0\\ \\X4\\0001F686\\X0\\'" && g.length === 22 && /^[0-9A-Za-z_$]+$/.test(g), enc);
    }
    // ---------------------------------------------------------------- track parameters and report (#137)
    await page2.evaluate(() => { window.onlineIfc.viewer.fitAll?.(); document.querySelector('[data-action="toggle-trackparams"]').click(); });
    await page2.waitForTimeout(1500);
    const trkLabels = await page2.evaluate(() => ({ all: document.querySelectorAll('.trk-label').length, shown: document.querySelectorAll('.trk-label:not([hidden])').length }));
    await page2.evaluate(() => document.querySelector('[data-action="toggle-trackparams"]').click());
    await page2.evaluate(() => document.querySelector('[data-action="trackreport"]').click());
    const trkHeads = await page2.evaluate(() => [...document.querySelectorAll('#trk-preview h3')].map((x) => x.textContent).join(' | '));
    const trkLimits = await page2.evaluate(() => {
      const set = (id, v) => { const el = document.querySelector(id); el.value = v; el.dispatchEvent(new Event('change')); };
      set('#trk-rMin', '2500'); set('#trk-dMax', '100');
      const out = { msg: document.querySelector('#trk-preview p')?.textContent, bad: document.querySelectorAll('#trk-preview tr.trk-bad').length };
      set('#trk-rMin', ''); set('#trk-dMax', '');
      out.after = document.querySelectorAll('#trk-preview tr.trk-bad').length;
      return out;
    });
    check('track report: limits mark the elements outside them (radius 2000 < 2500, cant 110 > 100)', trkLimits.bad >= 3 && /outside the limits/.test(trkLimits.msg) && trkLimits.after === 0, JSON.stringify(trkLimits));
    const [xl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="trk-xlsx"]').click())]);
    const xz = unzipSync(new Uint8Array(fs.readFileSync(await xl.path())));
    const [cv] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="trk-csv"]').click())]);
    const csvText = fs.readFileSync(await cv.path(), 'utf8');
    const [pd] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="trk-pdf"]').click())]);
    const pdfText = fs.readFileSync(await pd.path(), 'latin1');
    await page2.evaluate(() => document.querySelector('#trackreport-dialog').close());
    const sheets = Object.keys(xz).filter((n) => /worksheets\/sheet\d+\.xml$/.test(n)).length;
    const wb = strFromU8(xz['xl/workbook.xml']), sh1 = strFromU8(xz['xl/worksheets/sheet1.xml']);
    const trk = { labels: trkLabels, heads: trkHeads, sheets, wb: /Horizontal/.test(wb) && /Stations/.test(wb), radius: /<v>2000<\/v>/.test(sh1), csv: /Horizontal/.test(csvText) && csvText.includes(';'), pdf: pdfText.startsWith('%PDF') && /\/Count [1-9]/.test(pdfText) };
    // ---------------------------------------------------------------- report logo (#339): in Settings, in the PDF reports, gone when removed
    const logoPng = await page2.evaluate(() => { const c = document.createElement('canvas'); c.width = 60; c.height = 20; const g = c.getContext('2d'); g.fillStyle = '#0a7a73'; g.fillRect(0, 0, 60, 20); return c.toDataURL('image/png').split(',')[1]; });
    await page2.setInputFiles('#report-logo-file', { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(logoPng, 'base64') });
    await page2.waitForFunction(() => !document.querySelector('#report-logo-preview').hidden);
    const trkPdf = async () => {
      await page2.evaluate(() => document.querySelector('[data-action="trackreport"]').click());
      const [d] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="trk-pdf"]').click())]);
      await page2.evaluate(() => document.querySelector('#trackreport-dialog').close());
      return fs.readFileSync(await d.path(), 'latin1');
    };
    const withLogo = await trkPdf();
    await page2.evaluate(() => document.querySelector('#report-logo-remove').click());
    const noLogo = await trkPdf();
    const logoChk = { pdf: /\/Im2 \d+ 0 R/.test(withLogo) && /\/Im2 Do/.test(withLogo) && /DCTDecode/.test(withLogo), gone: !/\/Im2/.test(noLogo) && noLogo.startsWith('%PDF') };
    check('report logo: chosen in Settings, in the header of the PDF report; removed again, the report is as before', logoChk.pdf && logoChk.gone, JSON.stringify(logoChk));
    // ---------------------------------------------------------------- plan sheets (#373): two A3 sheets at 1:1000 of the railway sample,
    // frames in 3D, one sheet turned by hand; one PDF with a page per sheet, a zip of one DXF per sheet in plan coordinates
    {
      await page2.evaluate(() => document.querySelector('[data-action="plansheets"]').click());
      await page2.waitForSelector('#plansheet-dialog[open]');
      const psh = await page2.evaluate(() => {
        const set = (id, v) => { const el = document.querySelector(id); el.value = v; el.dispatchEvent(new Event('change')); };
        // the start in any stationing format (km+m, or metres with a unit); the end 500 m further on, in metres
        const v = document.querySelector('#psh-from').value, m = v.match(/^(-?\d+)\+(\d+(?:[.,]\d+)?)$/), from = m ? +m[1] * 1000 + +m[2].replace(',', '.') : parseFloat(v.replace(',', '.'));
        set('#psh-paper', 'A3'); set('#psh-scale', '1000'); set('#psh-overlap', '20'); set('#psh-to', `${from + 500} m`);
        const rows = document.querySelectorAll('#psh-list tr').length - 1;
        document.querySelector('[data-action="psh-show"]').click();
        const count = () => { let n = 0; window.onlineIfc.viewer.scene.traverse((o) => { if (o.name === 'plan-sheets') n += o.geometry.attributes.position.count; }); return n; };
        const shown = count(), pos = () => [...(window.onlineIfc.viewer.scene.getObjectByName('plan-sheets')?.geometry.attributes.position.array.slice(24, 27) || [])].join();
        const before = pos();
        const turn = document.querySelectorAll('#psh-list tr')[2].querySelectorAll('input')[2];
        turn.value = '10'; turn.dispatchEvent(new Event('change'));
        return { from: v, rows, shown, pressed: document.querySelector('#psh-show').getAttribute('aria-pressed'), turned: pos() !== before };
      });
      const [pp] = await Promise.all([page2.waitForEvent('download', { timeout: 120000 }), page2.evaluate(() => document.querySelector('[data-action="psh-export"][data-fmt="pdf"]').click())]);
      const pshPdf = fs.readFileSync(await pp.path(), 'latin1');
      const [pz] = await Promise.all([page2.waitForEvent('download', { timeout: 120000 }), page2.evaluate(() => document.querySelector('[data-action="psh-export"][data-fmt="dxf"]').click())]);
      const dz = unzipSync(new Uint8Array(fs.readFileSync(await pz.path())));
      await page2.evaluate(() => { document.querySelector('[data-action="psh-show"]').click(); document.querySelector('#plansheet-dialog').close(); });
      const dxfs = Object.keys(dz).filter((n) => n.endsWith('.dxf')).map((n) => strFromU8(dz[n]));
      Object.assign(psh, { pages: (pshPdf.match(/\/Type \/Page\b/g) || []).length, match: (pshPdf.match(/Match line/g) || []).length, sheetNo: pshPdf.includes('(2 / 2)'),
        dxf: dxfs.length, layers: dxfs.every((d) => ['MATCH_LINES', 'SHEET_FRAME', 'STATIONING', 'NORTH_ARROW', 'ALIGNMENT_AXIS'].every((l) => d.includes(`\r\n${l}\r\n`)) && /\r\nIFC[A-Z]+\r\n/.test(d)),
        gone: await page2.evaluate(() => !window.onlineIfc.viewer.scene.getObjectByName('plan-sheets')) });
      check('plan sheets: two A3 sheets at 1:1000 along the railway, frames in 3D that follow a sheet turned by hand; PDF with a page per sheet, match lines and "2 / 2", one DXF per sheet (#373)',
        psh.rows === 2 && psh.shown === 16 && psh.pressed === 'true' && psh.turned && psh.pages === 2 && psh.match >= 2 && psh.sheetNo && psh.dxf === 2 && psh.layers && psh.gone, JSON.stringify(psh));
    }
    // ---------------------------------------------------------------- drawing sheets (#338): a section at its scale and a 3D view on one A3 sheet
    // with a title block; the drawing follows its plane (moved, cut again), the title block library goes out and in as JSON
    {
      const box = { layers: new Map([['IfcWall', { loops: [[[0, 0], [4, 0], [4, 3], [0, 3]]], open: [], elements: 1 }]]), bounds: { minX: 0, minY: 0, maxX: 4, maxY: 3 }, marks: [] };
      const form = drawingForm(box, 50, { fill: true });
      const unit = sheetPdf({ paper: 'A4' }, [{ ...form, caption: 'x' }, { ...form, w: 400 }], TITLE_BLOCKS[0]);
      const lib = parseTitleBlocks(titleBlocksJson(TITLE_BLOCKS));
      let bad = false;
      try { parseTitleBlocks('{"titleBlocks":[{"name":"x","w":"wide","cells":[]}]}'); } catch { bad = true; }
      const shUnit = { size: Math.abs(form.w - 86) < 0.01 && Math.abs(form.h - 66) < 0.01, overflow: !unit.fits, libUnit: lib.length === 2 && lib[0].cells.length === 8, bad, scales: scalesText([500, 100, 100, null]) === '1:100, 1:500' };
      const added = await page2.evaluate(() => {
        const v = window.onlineIfc.viewer;
        window.__shtPlane = v.addPlane('x');
        document.querySelector('[data-action="sheets"]').click();
        const set = (q, val) => { const el = document.querySelector(q); el.value = val; el.dispatchEvent(new Event('change')); };
        set('#sht-paper', 'A3');
        set('#sht-add-plane', String(window.__shtPlane.id));
        document.querySelector('#sht-add-section').click();
        set('#sht-items tr:nth-child(2) select', '500');
        set('#sht-add-view', '');
        document.querySelector('#sht-add-view-btn').click();
        document.querySelector('#sht-fields input[data-field="project"]').value = 'Testbane';
        document.querySelector('#sht-fields input[data-field="project"]').dispatchEvent(new Event('change'));
        return { open: document.querySelector('#sheets-dialog').open, rows: document.querySelectorAll('#sht-items tr').length - 1, frames: document.querySelectorAll('#sht-preview rect').length };
      });
      const sheetPdfText = async () => {
        const [d] = await Promise.all([page2.waitForEvent('download', { timeout: 120000 }), page2.evaluate(() => document.querySelector('[data-action="sht-pdf"]').click())]);
        return fs.readFileSync(await d.path(), 'latin1');
      };
      const p1 = await sheetPdfText();
      await page2.evaluate(() => { const v = window.onlineIfc.viewer, e = window.__shtPlane; v.setPlanePos(e, v.getPlanePos(e) + 1e5); }); // out of the models: cut again, the drawing is empty and left out
      const p2 = await sheetPdfText();
      const [bl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('#sht-blocks-export').click())]);
      const exported = JSON.parse(fs.readFileSync(await bl.path(), 'utf8'));
      await page2.setInputFiles('#sht-blocks-file', { name: 'office.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ titleBlocks: [{ name: 'Office', w: 100, h: 20, cells: [{ x: 0, y: 0, w: 100, h: 20, field: 'project', label: 'Projekt' }] }] })) });
      await page2.waitForFunction(() => [...document.querySelectorAll('#sht-block option')].some((o) => o.value === 'Office'), null, { timeout: 10000 }).catch(() => {}); // the file is read async
      const after = await page2.evaluate(() => {
        const blocks = [...document.querySelectorAll('#sht-block option')].map((o) => o.value);
        window.onlineIfc.viewer.removePlane(window.__shtPlane);
        document.querySelector('[data-action="sheets"]').click(); // opened again: the section is gone
        const gone = document.querySelector('#sht-items .warn') !== null;
        document.querySelector('#sht-delete').click();
        document.querySelector('#sheets-dialog').close();
        return { blocks, gone };
      });
      const sh = { ...shUnit, ...added, ...after, pages: (p1.match(/\/Type \/Page\b/g) || []).length, forms: (p1.match(/\/Subtype \/Form/g) || []).length, jpeg: /DCTDecode/.test(p1),
        title: p1.includes('(Testbane)') && p1.includes('(1:500)'), moved: !/\/Subtype \/Form/.test(p2) && /DCTDecode/.test(p2), lib: exported.titleBlocks?.length === 2 };
      check('drawing sheets: a section at 1:500 and a 3D view on one A3 PDF page with a title block; the drawing follows its plane; title blocks out and in as JSON (#338)',
        Object.entries(sh).every(([k, val]) => (k === 'rows' ? val === 2 : k === 'pages' ? val === 1 : k === 'forms' ? val === 1 : k === 'frames' ? val === 5 : k === 'blocks' ? val.join() === 'Standard,Compact,Office' : val === true)), JSON.stringify(sh));
    }
    // ---------------------------------------------------------------- data export for BI (#339): calculated volume and station columns, the same columns again
    await page2.evaluate(() => document.querySelector('[data-action="data-export"]').click());
    await page2.waitForSelector('#data-export-dialog[open] #dx-cols input', { timeout: 120000 });
    await page2.evaluate(() => { const s = document.querySelector('#dx-scope'); s.value = 'visible'; const a = document.querySelector('#dx-aln'); a.value = '0'; });
    const [dxX] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('#dx-xlsx').click())]);
    const dxz = unzipSync(new Uint8Array(fs.readFileSync(await dxX.path())));
    const dxSheet = strFromU8(dxz['xl/worksheets/sheet1.xml']);
    const dxHead = [...dxSheet.match(/<row r="1">.*?<\/row>/)[0].matchAll(/<t xml:space="preserve">(.*?)<\/t>/g)].map((x) => x[1]);
    const dxRows = (dxSheet.match(/<row /g) || []).length - 1;
    // the volume column (calculated) and the station column (an alignment chosen) have numbers
    const colOf = (name) => dxHead.findIndex((x) => x.startsWith(name));
    const numIn = (ci) => (dxSheet.match(new RegExp(`<c r="${String.fromCharCode(65 + ci)}\\d+"><v>-?[\\d.]+</v>`, 'g')) || []).length;
    await page2.evaluate(() => document.querySelector('#data-export-dialog').close());
    await page2.evaluate(() => document.querySelector('[data-action="data-export"]').click());
    await page2.waitForSelector('#data-export-dialog[open] #dx-cols input');
    const dxAgain = await page2.evaluate(() => ({ aln: document.querySelector('#dx-aln').value, n: document.querySelectorAll('#dx-cols input:checked').length }));
    const [dxC] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('#dx-csv').click())]);
    const dxCsvHead = fs.readFileSync(await dxC.path(), 'utf8').replace(/^\uFEFF/, '').split('\r\n')[0].split(';');
    await page2.evaluate(() => { document.querySelector('#data-export-dialog').close(); document.querySelectorAll('.toast').forEach((x) => x.remove()); }); // later checks read the last toast
    const dx = { head: dxHead.join('|'), rows: dxRows, vol: numIn(colOf('Volume')), st: numIn(colOf('Station')), again: dxAgain, same: dxCsvHead.join('|') === dxHead.join('|') };
    check('data export: one row per element with GlobalId, calculated volume and station; the same columns on re-export',
      dxRows > 100 && /GlobalId/.test(dx.head) && dx.vol > 50 && dx.st > 50 && dx.again.aln === '0' && dx.again.n === 6 && dx.same, JSON.stringify(dx));
    // 3D mesh export (#377): GLB of the visible sample, parsed back (nodes named, GlobalId, colours, offset); STL size fits its triangles
    {
      const mxRun = async (fmt) => {
        await page2.evaluate((f) => { document.querySelector('[data-action="mesh-export"]').click(); const s = document.querySelector('#mx-fmt'); s.value = f; s.dispatchEvent(new Event('change')); }, fmt);
        const sizeText = await page2.$eval('#mx-size', (e) => e.textContent);
        const [d] = await Promise.all([page2.waitForEvent('download', { timeout: 120000 }), page2.evaluate(() => document.querySelector('#mx-run').click())]);
        return { buf: fs.readFileSync(await d.path()), sizeText, name: d.suggestedFilename() };
      };
      const glb = await mxRun('glb');
      const jsonLen = glb.buf.readUInt32LE(12);
      const gj = JSON.parse(glb.buf.subarray(20, 20 + jsonLen).toString('utf8'));
      const named = gj.nodes.filter((n) => n.extras?.GlobalId?.length === 22).length;
      const colours = new Set(gj.materials.map((m) => (m.pbrMetallicRoughness?.baseColorFactor || []).map((x) => x.toFixed(2)).join(','))).size;
      const offset = gj.scenes[gj.scene ?? 0].extras?.vispectaOffset || gj.nodes.find((n) => n.extras?.vispectaOffset)?.extras.vispectaOffset;
      const stl = await mxRun('stl');
      const stlTris = stl.buf.readUInt32LE(80);
      const mx = { magic: glb.buf.subarray(0, 4).toString(), name: glb.name, nodes: gj.nodes.length, named, meshes: gj.meshes.length, colours, offset, sizeText: glb.sizeText, bytes: glb.buf.length, stlTris, stlOk: stl.buf.length === 84 + 50 * stlTris, stlHead: stl.buf.subarray(0, 8).toString() };
      await page2.evaluate(() => document.querySelectorAll('.toast').forEach((x) => x.remove()));
      check('3D mesh export: GLB parses back with one named node per element (GlobalId), several colours and the local offset; STL with its triangles',
        mx.magic === 'glTF' && /\.glb$/.test(mx.name) && mx.named > 100 && mx.meshes >= mx.named && mx.colours > 2 && mx.offset?.length === 3 && mx.offset.some((x) => x !== 0) && mx.stlTris > 1000 && mx.stlOk && mx.stlHead !== 'solid ex', JSON.stringify(mx));
      // offline HTML viewer (#349): the file opens on its own, makes no request, lists the elements and picks one
      const hx = await mxRun('html');
      const hp = await page2.context().newPage();
      const requests = [];
      hp.on('request', (r) => { if (!/^(data|file):/.test(r.url())) requests.push(r.url()); });
      const hxFile = path.join(os.tmpdir(), 'vispecta-viewer.html');
      fs.writeFileSync(hxFile, hx.buf);
      await hp.goto(`file://${hxFile}`);
      await hp.waitForFunction(() => window.vispectaViewer, null, { timeout: 60000 });
      const hv = await hp.evaluate(() => {
        const r = document.querySelector('#c').getBoundingClientRect();
        const v = window.vispectaViewer;
        for (let k = 0; k < 9 && !document.querySelector('#info b'); k++) v.pickAt(r.left + r.width * (0.3 + 0.05 * k), r.top + r.height / 2);
        const before = document.querySelector('#info').textContent;
        document.querySelectorAll('#tree button')[5].click();
        return { elements: v.elements, triangles: v.triangles, buttons: document.querySelectorAll('#tree button').length, picked: before, listed: document.querySelector('#info').textContent, csp: !!document.querySelector('meta[http-equiv="Content-Security-Policy"]') };
      });
      await hp.close();
      await page2.evaluate(() => document.querySelectorAll('.toast').forEach((x) => x.remove()));
      check('3D export as offline HTML: opens without requests, one list entry per element, click picks an element, list selects one',
        /\.html$/.test(hx.name) && hv.csp && !requests.length && hv.elements >= mx.named && hv.buttons === hv.elements && hv.triangles > 1000 && hv.picked.length > 0 && /GlobalId: .{22}/.test(hv.listed), JSON.stringify({ ...hv, requests, name: hx.name }));
      // 3D PDF (#349): a 3D annotation with the U3D stream and the current view; the U3D blocks add up to the
      // sizes in its header, one base mesh per element. Acrobat itself cannot run here.
      const px = await mxRun('pdf');
      fs.writeFileSync(path.join(os.tmpdir(), 'vispecta-3d.pdf'), px.buf);
      const ptxt = px.buf.toString('latin1');
      const sm = ptxt.match(/\/Subtype \/U3D [^>]*\/Length (\d+) >>\nstream\n/);
      const u3 = sm ? (await import('node:zlib')).inflateSync(px.buf.subarray(sm.index + sm[0].length, sm.index + sm[0].length + +sm[1])) : Buffer.alloc(0);
      const blocks = {};
      let bp = 0, firstMesh = -1;
      while (bp + 12 <= u3.length) {
        const ty = u3.readUInt32LE(bp).toString(16), ds = u3.readUInt32LE(bp + 4), ms = u3.readUInt32LE(bp + 8);
        if (ty === 'ffffff3b' && firstMesh < 0) firstMesh = bp;
        blocks[ty] = (blocks[ty] || 0) + 1;
        bp += 12 + Math.ceil(ds / 4) * 4 + Math.ceil(ms / 4) * 4;
      }
      const pv = { name: px.name, head: ptxt.slice(0, 8), annot: /\/Subtype \/3D \/Rect/.test(ptxt), c2w: (ptxt.match(/\/C2W \[([^\]]+)\]/)?.[1] || '').split(' ').length, sizeText: px.sizeText,
        u3d: u3.subarray(0, 4).toString('latin1'), end: bp === u3.length, decl: u3.length ? u3.readUInt32LE(20) === firstMesh : false, file: u3.length ? u3.readUInt32LE(24) === u3.length : false, blocks };
      await page2.evaluate(() => document.querySelectorAll('.toast').forEach((x) => x.remove()));
      check('3D export as 3D PDF: PDF 1.6 with a 3D annotation, the view and a U3D stream whose blocks match its header, one mesh per element',
        /\.pdf$/.test(pv.name) && pv.head === '%PDF-1.6' && pv.annot && pv.c2w === 12 && /Acrobat/.test(pv.sizeText) && pv.u3d === 'U3D\0' && pv.end && pv.decl && pv.file && pv.blocks.ffffff3b >= mx.named, JSON.stringify(pv));
    }
    // dashboard (#372): cross-filtering in Node (elements <-> BCF topics), then the panel on the railway
    // sample: a click on a class bar selects those elements in 3D, a chip shows the filter, clearing it deselects
    {
      const dd = {
        els: [{ dims: { cls: 'W', ids: 'fail' }, q: { volume: 2 }, tps: [0] }, { dims: { cls: 'W', ids: 'pass' }, q: { volume: 3 }, tps: [] }, { dims: { cls: 'S', ids: 'fail' }, q: { volume: 5 }, tps: [1] }],
        tps: [{ dims: { status: 'Open' }, els: [0] }, { dims: { status: 'Closed' }, els: [2] }, { dims: { status: 'Open' }, els: [] }],
      };
      const f1 = crossFilter(dd, { 'el:cls': 'W' }), f2 = crossFilter(dd, { 'tp:status': 'Open' });
      const bars = chartBars(dd, { 'el:cls': 'W' }, 'el:cls'), vol = chartBars(dd, { 'el:ids': 'fail' }, 'el:cls', 'volume');
      const df = { f1: [[...f1.els], [...f1.tps]], f2: [[...f2.els], [...f2.tps]], bars, vol, tg: toggleFilter(toggleFilter({}, 'el:cls', 'W'), 'el:cls', 'W'),
        due: [dueBucket({ dueDate: '2026-01-01T00:00:00Z', status: 'Open' }, new Date('2026-02-01')), dueBucket({ dueDate: '2026-01-01T00:00:00Z', status: 'Closed' }, new Date('2026-02-01')), dueBucket({}, new Date())] };
      check('dashboard: elements and BCF topics filter each other; a chart keeps its own bars; quantities summed; due buckets',
        df.f1[0].join() === '0,1' && df.f1[1].join() === '0' && df.f2[0].join() === '0' && df.f2[1].join() === '0,2' && bars.map((b) => `${b.value}${b.n}`).join() === 'W2,S1'
        && vol.map((b) => `${b.value}${b.n}`).join() === 'S5,W2' && !Object.keys(df.tg).length && df.due.join() === 'overdue,done,none', JSON.stringify(df));
      await page2.evaluate(() => document.querySelector('[data-action="dashboard"]').click());
      await page2.waitForSelector('#dashboard[open] .dash-chart[data-key="el:cls"] .dash-val', { timeout: 120000 });
      const dash = await page2.evaluate(async () => {
        const { state } = window.onlineIfc;
        const count = () => [...state.selection.values()].reduce((s, x) => s + x.size, 0);
        const row = document.querySelector('.dash-chart[data-key="el:cls"] tbody tr');
        const n = +row.querySelector('.num').textContent.replace(/\D/g, '');
        row.querySelector('.dash-val').click();
        const out = { n, sel: count(), chip: !!document.querySelector('#dashboard .dash-chip'), tiles: document.querySelectorAll('#dash-tiles .dash-tile').length,
          tableA11y: !!document.querySelector('.dash-chart table caption') && document.querySelector('.dash-chart[data-key="el:cls"] tr.on .dash-val')?.getAttribute('aria-pressed') === 'true' };
        document.querySelector('#dash-reset').click();
        out.after = count();
        document.querySelector('#dashboard').close();
        out.closed = !document.querySelector('#dashboard[open]');
        return out;
      });
      check('dashboard: a class bar selects its elements in 3D, a chip shows the filter, clearing deselects; charts are tables',
        dash.n > 0 && dash.sel === dash.n && dash.chip && dash.tiles >= 2 && dash.tableA11y && dash.after === 0 && dash.closed, JSON.stringify(dash));
      // issues over time: weeks from Monday, a closed issue on its last change; months past half a year
      const ot = issuesOverTime([{ created: '2026-03-03T10:00:00Z', status: 'Open' }, { created: '2026-03-04T10:00:00Z', modified: '2026-03-11T10:00:00Z', status: 'Closed' }, { status: 'Open' }], new Date('2026-03-12T00:00:00Z'));
      const otM = issuesOverTime([{ created: '2025-01-15T00:00:00Z', status: 'Open' }], new Date('2026-03-12T00:00:00Z'), 3);
      check('dashboard: issues opened and closed per week, still open at the end; months over a long span (#372)',
        ot?.unit === 'week' && ot.rows.map((r) => `${r.period}:${r.opened}/${r.closed}/${r.open}`).join() === '2026-03-02:2/0/2,2026-03-09:0/1/1'
        && otM?.unit === 'month' && otM.rows.map((r) => r.period).join() === '2026-01,2026-02,2026-03' && issuesOverTime([{ status: 'Open' }]) === null, JSON.stringify({ ot, otM }));
      // limited to the first 100 m of the track: fewer elements; then one page as PNG and PDF
      await page2.evaluate(() => document.querySelector('[data-action="dashboard"]').click());
      await page2.waitForSelector('#dashboard[open] #dash-scope');
      const tileN = () => page2.evaluate(() => +document.querySelector('#dash-tiles .dash-tile-n').textContent.replace(/\D/g, ''));
      const allN = await tileN();
      await page2.selectOption('#dash-scope', 'station');
      await page2.fill('#dashboard [data-qto="to"]', await page2.evaluate(() => document.querySelector('#dashboard [data-qto="from"]').value.replace(/^(\d+)\+(\d+)/, (_, km, m) => `${km}+${String(+m + 100).padStart(3, '0')}`)));
      await page2.press('#dashboard [data-qto="to"]', 'Tab');
      const rangeN = await tileN();
      const rangeInfo = await page2.evaluate(() => document.querySelector('.dash-scope-info')?.textContent || '');
      const [pngDl] = await Promise.all([page2.waitForEvent('download'), page2.click('#dash-png')]);
      const [pdfDl] = await Promise.all([page2.waitForEvent('download'), page2.click('#dash-pdf')]);
      const png = fs.readFileSync(await pngDl.path()), pdf = fs.readFileSync(await pdfDl.path()).toString('latin1');
      await page2.selectOption('#dash-scope', '');
      const backN = await tileN();
      await page2.evaluate(() => document.querySelector('#dashboard').close());
      check('dashboard: limited to a station range it counts fewer elements and says so; exported as one PNG and a one-page PDF (#372)',
        rangeN > 0 && rangeN < allN && backN === allN && /\(100\.000 m\)/.test(rangeInfo) && png.subarray(1, 4).toString() === 'PNG' && /\.png$/.test(pngDl.suggestedFilename())
        && pdf.startsWith('%PDF-') && /\/Count 1 /.test(pdf) && /DCTDecode/.test(pdf) && /\.pdf$/.test(pdfDl.suggestedFilename()), JSON.stringify({ allN, rangeN, backN, rangeInfo, png: png.length, pdf: pdf.length }));
    }
    // a 25 km alignment every metre (#152): the station list stops at 20,000 rows and says so, in the
    // report and in the exports (a straight stand-in alignment, removed again)
    await page2.evaluate(() => {
      const m = window.onlineIfc.viewer.models.find((x) => x.visible && x.alignments?.length);
      m.alignments.push({ id: 'smoke-long', model: m, name: 'Smoke long', poly: [[0, 0], [25000, 0]], cum: [0, 25000], length: 25000, vertical: [], horizontal: null, cant: null, referents: [], station0: 0 });
      document.querySelector('[data-action="trackreport"]').click();
      const sel = document.querySelector('#trk-path');
      sel.value = [...sel.options].find((o) => o.textContent === 'Smoke long').value;
      sel.dispatchEvent(new Event('change'));
      const step = document.querySelector('#trk-step');
      step.value = '1';
      step.dispatchEvent(new Event('change'));
    });
    const cutNote = await page2.evaluate(() => document.querySelector('#trk-preview .trk-cut')?.textContent || '');
    const cutDMax = await page2.evaluate(() => document.querySelector('#trk-dMax').closest('label').hidden);
    const [cutCsvDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="trk-csv"]').click())]);
    const cutCsv = fs.readFileSync(await cutCsvDl.path(), 'utf8').split('\r\n');
    const [cutXlDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="trk-xlsx"]').click())]);
    const cutXz = unzipSync(new Uint8Array(fs.readFileSync(await cutXlDl.path())));
    const cutSheet = strFromU8(cutXz[Object.keys(cutXz).filter((n) => /worksheets\/sheet\d+\.xml$/.test(n)).sort().at(-1)]);
    await page2.evaluate(() => {
      const step = document.querySelector('#trk-step');
      step.value = '10';
      step.dispatchEvent(new Event('change'));
      document.querySelector('#trackreport-dialog').close();
      for (const m of window.onlineIfc.viewer.models) if (m.alignments) m.alignments = m.alignments.filter((a) => a.id !== 'smoke-long');
    });
    const cutAt = cutCsv.indexOf('Stations'), cutRows = cutCsv.slice(cutAt + 3).findIndex((l) => l === '');
    const noCant = { head: cutCsv[cutAt + 2], dMax: cutDMax };
    check('geometry report: an alignment without cant (a road) has no cant column and no cant limit', !/D \(mm\)/.test(noCant.head) && noCant.head.includes('i (‰)') && noCant.dMax, JSON.stringify(noCant));
    const cut = { note: cutNote, csvNote: cutCsv[cutAt + 1], csvRows: cutRows, xlsx: /cut at 20,000 rows/.test(cutSheet) && (cutSheet.match(/<row /g) || []).length === 20001 };
    check('track report: a station list cut at 20,000 rows says so in the report, the CSV and Excel (#152)',
      /cut at 20,000 rows \(up to 19\+999/.test(cut.note) && cut.csvNote === cut.note && cut.csvRows === 20000 && cut.xlsx, JSON.stringify(cut));
    check('track parameters in 3D, and the track report as Excel, CSV and PDF',trk.labels.shown > 0 && /Horizontal \(\d+\)/.test(trk.heads) && /Cant \(\d+\)/.test(trk.heads) && sheets === 4 && trk.wb && trk.radius && trk.csv && trk.pdf, JSON.stringify(trk));
    // ---------------------------------------------------------------- sight check (#136): a mast seen; a buried drain hidden by the ground
    const sight = async (model, cls) => {
      await page2.evaluate(([mn, c]) => {
        const { viewer, state } = window.onlineIfc;
        const m = viewer.models.find((x) => x.name === mn);
        const ids = m.classes.get(c); state.selection.clear(); state.selection.set(m, new Set([ids[Math.floor(ids.length / 2)]])); // one in the middle of the line
        document.querySelector('[data-action="sight"]').click();
        document.querySelector('#sight-use').click();
        document.querySelector('#sight-range').value = '300';
        document.querySelector('[data-action="sight-run"]').click();
      }, [model, cls]);
      await page2.waitForSelector('#sight-results .sight-strip', { timeout: 60000 });
      const r = await page2.evaluate(() => ({ text: document.querySelector('#sight-results p').textContent, rects: document.querySelectorAll('.sight-strip rect').length, h: document.querySelector('.sight-strip svg').getBoundingClientRect().height, blockers: document.querySelectorAll('#sight-results .clr-row').length, lines: !!window.onlineIfc.viewer.scene.getObjectByName('sight lines')?.children.length }));
      await page2.evaluate(() => { document.querySelector('[data-action="sight-clear"]').click(); document.querySelector('#sight-dialog').close(); });
      return r;
    };
    const mast = await sight('06-Overhead-line.ifc', 'IfcColumn');
    const classesDrain = await page2.evaluate(() => [...window.onlineIfc.viewer.models.find((x) => x.name === '04-Drainage.ifc').classes.keys()]);
    const drain = await sight('04-Drainage.ifc', classesDrain.includes('IfcPipeSegment') ? 'IfcPipeSegment' : classesDrain[0]);
    check('sight check: a mast is seen on the approach, a buried drain is hidden by the ground', mast.rects > 5 && mast.h > 40 && mast.lines && /Seen without a break from [1-9]/.test(mast.text) && drain.blockers > 0 && /Not seen/.test(drain.text), JSON.stringify({ mast, drain, classesDrain }));
    // the signals of the models in a list to pick the target from
    const sigPick = await page2.evaluate(async () => {
      document.querySelector('[data-action="sight"]').click();
      const sel = document.querySelector('#sight-signal');
      const out = { shown: !document.querySelector('#sight-signal-row').hidden, n: sel.options.length - 1 };
      sel.value = '1';
      sel.dispatchEvent(new Event('change'));
      out.target = document.querySelector('#sight-target').textContent;
      document.querySelector('#sight-range').value = '300';
      document.querySelector('[data-action="sight-run"]').click();
      return out;
    });
    await page2.waitForSelector('#sight-results .sight-strip', { timeout: 60000 });
    await page2.evaluate(() => { document.querySelector('[data-action="sight-clear"]').click(); document.querySelector('#sight-dialog').close(); });
    check('sight check: the signals of the models are listed and one picked from the list is checked', sigPick.shown && sigPick.n === 6 && /^IfcSignal – ETCS stop marker/.test(sigPick.target), JSON.stringify(sigPick));
    // a line without design segments or heights (a stand-in, removed again): a curve to the right is
    // reported as right (#191); the sight check stops with a message instead of an eye at Z = 0 (#190)
    await page2.evaluate(() => {
      const m = window.onlineIfc.viewer.models.find((x) => x.visible && x.alignments?.length);
      const poly = [], cum = [];
      for (let k = 0; k <= 60; k++) { const a = k * 0.01; poly.push([300 * Math.sin(a), 300 * Math.cos(a) - 300]); cum.push(k ? cum[k - 1] + Math.hypot(poly[k][0] - poly[k - 1][0], poly[k][1] - poly[k - 1][1]) : 0); }
      m.alignments.push({ id: 'smoke-2d', model: m, name: 'Smoke 2D', poly, cum, length: cum.at(-1), vertical: [], horizontal: null, cant: null, referents: [], station0: 0 });
      document.querySelector('[data-action="trackreport"]').click();
      const sel = document.querySelector('#trk-path');
      sel.value = [...sel.options].find((o) => o.textContent === 'Smoke 2D').value;
      sel.dispatchEvent(new Event('change'));
    });
    const [turnDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="trk-csv"]').click())]);
    const turnCsv = fs.readFileSync(await turnDl.path(), 'utf8');
    const turns = { right: (turnCsv.match(/;right;/g) || []).length, left: (turnCsv.match(/;left;/g) || []).length };
    check('track report: a drawn line curving right turns right, not left (#191)', turns.right > 10 && turns.left === 0, JSON.stringify(turns));
    const noHeights = await page2.evaluate(() => {
      document.querySelector('#trackreport-dialog').close();
      const { viewer, state } = window.onlineIfc;
      const m = viewer.models.find((x) => x.name === '06-Overhead-line.ifc');
      state.selection.clear(); state.selection.set(m, new Set([m.classes.get('IfcColumn')[0]]));
      document.querySelector('[data-action="sight"]').click();
      document.querySelector('#sight-use').click();
      const sel = document.querySelector('#sight-path');
      sel.value = [...sel.options].find((o) => o.textContent === 'Smoke 2D').value;
      document.querySelector('[data-action="sight-run"]').click();
      const out = { toast: [...document.querySelectorAll('.toast')].at(-1)?.textContent || '', strip: !!document.querySelector('#sight-results .sight-strip') };
      document.querySelector('#sight-dialog').close();
      for (const x of viewer.models) if (x.alignments) x.alignments = x.alignments.filter((a) => a.id !== 'smoke-2d');
      state.selection.clear();
      return out;
    });
    check('sight check: an alignment without heights stops with a message (#190)', /has no heights/.test(noHeights.toast) && !noHeights.strip, JSON.stringify(noHeights));
    // ---------------------------------------------------------------- measure: angle, area, element (#139)
    const meas = await page2.evaluate(async () => {
      const { measure, viewer } = window.onlineIfc;
      const rect = viewer.renderer.domElement.getBoundingClientRect();
      // points on the screen where elements of the models are: the middles of elements in view, apart
      const pts = [];
      for (const m of viewer.models) {
        for (const id of m.elementIds) {
          if (pts.length >= 4) break;
          const sc = viewer.toScreen(m.getBox([id]).getCenter(viewer.camera.position.clone()));
          if (!sc || sc.x < 30 || sc.y < 30 || sc.x > rect.width - 30 || sc.y > rect.height - 30) continue;
          const x = rect.left + sc.x, y = rect.top + sc.y;
          if (pts.some((q) => Math.hypot(q[0] - x, q[1] - y) < 40) || !viewer.pick(x, y)) continue;
          pts.push([x, y]);
        }
      }
      measure.snapOn = false;
      measure.setMode('angle');
      measure.clear();
      const log = [];
      for (const p of pts.slice(0, 3)) { measure.handleClick(...p); log.push(measure.current?.points.length ?? 'done'); }
      const angle = measure.items.at(-1);
      measure.setMode('area');
      for (const p of pts) measure.handleClick(...p);
      measure.cancel();
      const area = measure.items.at(-1);
      measure.setMode('element');
      measure.handleClick(...pts[0]);
      const el = measure.items.at(-1);
      const rows = measure.rows().map((r) => `${r.title}: ${r.value}`);
      // the panel lists the measurements collapsed; a caret shows one's detail lines and a copy button for it
      const list = document.querySelector('#measure-list'), caret = list.querySelector('.mg-caret');
      const collapsed = { items: list.querySelectorAll('.m-item').length, tables: list.querySelectorAll('.m-lines').length };
      caret?.click();
      const opened = { tables: list.querySelectorAll('.m-lines').length, copy: !!list.querySelector('.mg-caret.open ~ [aria-label]'), single: measure.toText(measure.items[0].id).split('\n')[0] === measure.toText().split('\n')[0] && measure.toText(measure.items[0].id).length < measure.toText().length };
      measure.setMode(null); measure.clear(); measure.snapOn = true;
      return { types: [angle?.type, area?.type, el?.type].join(','), rows, vol: el?.volume, size: el?.size, log, pts, collapsed, opened };
    });
    check('measure: angle, area and an element’s volume and size', meas.types === 'angle,area,element' && meas.rows.some((r) => /^Angle 1: [\d.,]+°/.test(r)) && meas.rows.some((r) => /^Area 2: [\d.,]+ m²/.test(r)) && meas.vol > 0 && meas.size.every((x) => x > 0), JSON.stringify(meas));
    // a measurement clicked in the view is selected; Delete removes it, not while typing in a field
    const measDel = await page2.evaluate((pts) => {
      const { measure, viewer } = window.onlineIfc;
      measure.snapOn = false;
      measure.setMode('distance');
      measure.handleClick(...pts[0]); measure.handleClick(...pts[1]);
      measure.setMode(null); measure.snapOn = true;
      const m = measure.items.at(-1);
      viewer.render?.();
      const rect = viewer.renderer.domElement.getBoundingClientRect();
      const [a, b] = m.points.map((p) => viewer.toScreen(p));
      const x = rect.left + a.x + (b.x - a.x) * 0.2, y = rect.top + a.y + (b.y - a.y) * 0.2; // on the line, off the label
      const picked = measure.pickAt(x, y);
      measure.select(picked);
      const lineSel = m.objects.lines[0].material.color.getHex() === 0xff9f1a && m.objects.labels.every((l) => l.el.classList.contains('sel'));
      const key = (target) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      const inp = document.createElement('input'); document.body.append(inp);
      key(inp); inp.remove();
      const afterInput = measure.items.includes(m);
      key(document.body);
      const out = { picked: picked === m.id, lineSel, afterInput, removed: !measure.items.includes(m), selected: measure.selected };
      measure.clear();
      return out;
    }, meas.pts);
    check('measure: click a measurement in the view to select it, Delete removes it', measDel.picked && measDel.lineSel && measDel.afterInput && measDel.removed && measDel.selected === null, JSON.stringify(measDel));
    check('measure: the list is collapsed; a caret opens one measurement with its own copy button', meas.collapsed.items === 3 && meas.collapsed.tables === 0 && meas.opened.tables === 1 && meas.opened.copy && meas.opened.single, JSON.stringify({ c: meas.collapsed, o: meas.opened }));
    // laser (#333): in-face lines end on the face plane inside the element, flipped ones are not shorter;
    // a click keeps the reading; imperial units re-label it and are remembered
    const laser = await page2.evaluate((pts) => {
      const { measure, viewer } = window.onlineIfc;
      measure.clear();
      measure.setMode('laser');
      const out = [];
      for (const p of pts) {
        const hit = viewer.pick(...p);
        if (!hit?.normal) continue;
        const near = measure.laser(hit);
        measure.laserFar = true;
        const far = measure.laser(hit);
        measure.laserFar = false;
        const n = hit.normal.clone().normalize(), box = hit.model.getBox([hit.id]).expandByScalar(0.002);
        const P = near.points[0], len = (m, k) => (m.kinds.includes(k) ? P.distanceTo(m.points[m.kinds.indexOf(k) + 1]) : 0);
        const inFace = near.kinds.map((k, i) => (k === 'square' ? 0 : Math.abs(near.points[i + 1].clone().sub(P).dot(n)))).every((d) => d < 1e-3);
        const inBox = near.kinds.every((k, i) => k === 'square' || box.containsPoint(near.points[i + 1]));
        out.push({ kinds: near.kinds.join(','), inFace, inBox, farOk: ['vert', 'side'].every((k) => len(far, k) >= len(near, k) - 1e-9) });
      }
      measure.handleClick(...pts[0]);
      const m = measure.items.at(-1);
      const metric = measure.rows().at(-1).value;
      measure.setUnit('ftin');
      const ftin = measure.rows().at(-1).value, label = m.objects?.labels[0]?.el.textContent;
      const saved = localStorage.getItem('vispecta.measureUnit');
      measure.setUnit('m');
      measure.setMode(null); measure.clear();
      return { out, type: m?.type, metric, ftin, label, saved };
    }, meas.pts);
    check('measure: laser lines along a face and square off it; kept; ft-in re-labels and is remembered (#333)', laser.out.length && laser.out.every((r) => r.kinds && r.inFace && r.inBox && r.farOk) && laser.type === 'laser' && /[↕↔⊥] [\d.,]+ m/.test(laser.metric) && /\d' \d+/.test(laser.ftin) && /'/.test(laser.label) && laser.saved === 'ftin', JSON.stringify(laser));
    // look at face (#322): the View menu mode, then a click on a face: the view direction is along the
    // face normal and the clicked point is the pivot; free orbit turns the up vector, turntable levels it
    const lookCam0 = await page2.evaluate(() => { const v = window.onlineIfc.viewer; return [v.camera.position.toArray(), v.controls.target.toArray()]; });
    const face = await page2.evaluate((p) => { const h = window.onlineIfc.viewer.pick(...p); return [h.point.toArray(), h.normal.toArray()]; }, meas.pts[0]);
    await page2.evaluate(() => document.querySelector('[data-action="look-face"]').click());
    const lookHint = await page2.evaluate(() => !document.querySelector('#mode-hint').hidden);
    await page2.mouse.click(...meas.pts[0]);
    await page2.waitForFunction(() => !window.onlineIfc.viewer.flying);
    const look = await page2.evaluate(([pt, nrm]) => {
      const { viewer: v, state } = window.onlineIfc;
      const P = v.controls.target.clone().fromArray(pt), n = P.clone().fromArray(nrm).normalize();
      const dir = v.camera.getWorldDirection(P.clone());
      return { deg: Math.acos(Math.min(1, Math.abs(dir.dot(n)))) * 180 / Math.PI, pivot: v.controls.target.distanceTo(P), mode: state.pickPlaneMode };
    }, face);
    check('look at face: view direction along the face normal (±1°), clicked point is the pivot (#322)', lookHint && look.deg < 1 && look.pivot < 0.05 && look.mode === false, JSON.stringify(look));
    const orbit = await page2.evaluate(() => {
      const sel = document.querySelector('#settings-orbit');
      sel.value = 'free'; sel.dispatchEvent(new Event('change'));
      return localStorage.getItem('vispecta.orbitMode');
    });
    const vb = await page2.evaluate(() => { const r = window.onlineIfc.viewer.renderer.domElement.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page2.mouse.move(vb[0], vb[1]); await page2.mouse.down({ button: 'right' });
    await page2.mouse.move(vb[0] + 80, vb[1] + 120, { steps: 6 }); await page2.mouse.up({ button: 'right' });
    const orbited = await page2.evaluate(([pos, tgt]) => {
      const v = window.onlineIfc.viewer;
      const freeUp = v.camera.up.y;
      const sel = document.querySelector('#settings-orbit');
      sel.value = 'turntable'; sel.dispatchEvent(new Event('change'));
      const out = { freeUp, up: v.camera.up.toArray(), saved: localStorage.getItem('vispecta.orbitMode'), rotate: v.controls.enableRotate };
      v.camera.position.fromArray(pos); v.controls.target.fromArray(tgt); v.controls.update();
      return out;
    }, lookCam0);
    check('orbit mode: free turns the up vector, turntable levels it again; remembered (#322)', orbit === 'free' && orbited.freeUp < 0.999 && orbited.up[1] === 1 && orbited.saved === 'turntable' && orbited.rotate, JSON.stringify({ orbit, ...orbited }));
    // ---------------------------------------------------------------- clash detection (#144)
    const clashRun = async (a, b, mode, val) => {
      await page2.evaluate(([a, b, mode, val]) => {
        document.querySelector('#clash-panel').hidden = true;
        document.querySelector('[data-action="clash"]').click();
        for (const [k, names] of [['a', a], ['b', b]]) for (const i of document.querySelectorAll(`#clash-set-${k} input[data-uid]`)) {
          i.checked = names.includes(window.onlineIfc.viewer.models.find((x) => String(x.uid) === i.dataset.uid).name);
        }
        const mo = document.querySelector('#clash-mode'); mo.value = mode; mo.dispatchEvent(new Event('change'));
        document.querySelector(mode === 'hard' ? '#clash-tol' : '#clash-buffer').value = String(val);
        document.querySelector('[data-action="clash-run"]').click();
      }, [a, b, mode, val]);
      await page2.waitForFunction(() => !document.querySelector('#clash-panel').hidden, null, { timeout: 120000 });
      return page2.evaluate(() => { const summary = document.querySelector('#clash-summary').textContent; return { items: +(summary.match(/of ([\d,]+)/)?.[1] || '0').replace(/,/g, ''), summary }; });
    };
    const hard = await clashRun(['03-Earthworks.ifc', '05-Bridge.ifc'], ['03-Earthworks.ifc', '05-Bridge.ifc'], 'hard', 0);
    const clear1 = await clashRun(['06-Overhead-line.ifc'], ['02-Track.ifc'], 'clearance', 2500);
    // a status set by hand is kept when the test runs again; the others are active now
    await page2.evaluate(() => { const g = document.querySelector('#clash-group'); g.checked = false; g.dispatchEvent(new Event('change')); const st = document.querySelector('.clash-item .clash-status'); st.value = 'reviewed'; st.dispatchEvent(new Event('change')); });
    const clear2 = await clashRun(['06-Overhead-line.ifc'], ['02-Track.ifc'], 'clearance', 2500);
    await page2.evaluate(() => { const g = document.querySelector('#clash-group'); g.checked = true; g.dispatchEvent(new Event('change')); });
    const groupsShown = await page2.evaluate(() => document.querySelectorAll('.clash-group').length);
    await page2.evaluate(() => { const g = document.querySelector('#clash-group'); g.checked = false; g.dispatchEvent(new Event('change')); });
    const statuses = await page2.evaluate(() => { const f = document.querySelector('#clash-filter'); f.value = 'all'; f.dispatchEvent(new Event('change')); return [...document.querySelectorAll('.clash-item .clash-status')].map((x) => x.value); });
    // a revision cloud round the first clash; the PDF report with a cross section per clash (the first five)
    const clouds0 = await page2.evaluate(() => window.onlineIfc.notes.items.filter((x) => x.kind === 'cloud').length);
    await page2.evaluate(() => document.querySelector('.clash-item .icon-btn[title*="cloud" i]').click());
    await page2.waitForFunction((n) => window.onlineIfc.notes.items.filter((x) => x.kind === 'cloud').length === n + 1, clouds0, { timeout: 10000 });
    // clouds for all shown (here 100): Cancel stops the job, the clouds made so far stay
    const cloudsStop = await page2.evaluate(async () => {
      const { notes } = window.onlineIfc, n0 = notes.items.filter((x) => x.kind === 'cloud').length;
      const f = document.querySelector('#clash-filter'); f.value = 'all'; f.dispatchEvent(new Event('change'));
      document.querySelector('[data-action="clash-clouds"]').click();
      const stop = document.querySelector('#loading-stop');
      for (let i = 0; i < 200 && (stop.hidden || notes.items.filter((x) => x.kind === 'cloud').length < n0 + 2); i++) await new Promise((r) => setTimeout(r, 50));
      const shown = !stop.hidden;
      stop.click();
      for (let i = 0; i < 200 && !document.querySelector('#loading').hidden; i++) await new Promise((r) => setTimeout(r, 50));
      const made = notes.items.filter((x) => x.kind === 'cloud').length - n0;
      for (const it of notes.items.filter((x) => x.kind === 'cloud').slice(n0)) notes.remove(it.id);
      return { shown, made, closed: document.querySelector('#loading').hidden, stopHidden: stop.hidden };
    });
    check('clash: a cloud job for all shown clashes can be cancelled (the clouds made stay)', cloudsStop.shown && cloudsStop.made >= 2 && cloudsStop.made < 100 && cloudsStop.closed && cloudsStop.stopHidden, JSON.stringify(cloudsStop));
    await page2.evaluate(() => { const f = document.querySelector('#clash-filter'); f.value = 'reviewed'; f.dispatchEvent(new Event('change')); });
    const [cpdf] = await Promise.all([page2.waitForEvent('download', { timeout: 120000 }), page2.evaluate(() => document.querySelector('[data-action="clash-pdf"]').click())]);
    const cpdfText = fs.readFileSync(await cpdf.path(), 'latin1');
    const saved = await page2.evaluate(() => window.onlineIfc.projects.ctx?.getExtra?.()?.clash?.results?.length ?? -1);
    const clashRes = { groups: groupsShown, hard, clear1, clear2, statuses: [...new Set(statuses)].join(','), first: statuses[0], pdf: cpdfText.startsWith('%PDF') && /\/Count 1\b/.test(cpdfText), saved };
    check('clash detection: hard and clearance tests, status kept on a new run, a revision cloud, a PDF with a cross section per clash',
      hard.items > 0 && clear1.items > 0 && clear2.items === clear1.items && clashRes.first === 'reviewed' && /active/.test(clashRes.statuses) && clashRes.pdf && saved === clear1.items && clashRes.groups > 0 && clashRes.groups < 596, JSON.stringify(clashRes));
    // a run of the other mode, or of other sets, leaves the earlier results as they were (#187)
    const savedClashes = () => page2.evaluate(() => window.onlineIfc.projects.ctx?.getExtra?.()?.clash?.results || []);
    const before187 = await savedClashes();
    await clashRun(['06-Overhead-line.ifc'], ['02-Track.ifc'], 'hard', 0);
    const after187 = new Map((await savedClashes()).map((c) => [c.key, c]));
    const kept187 = before187.filter((c) => after187.get(c.key)?.status === c.status && after187.get(c.key)?.mode === c.mode);
    const res187 = { before: before187.length, kept: kept187.length, modes: [...new Set(before187.map((c) => c.mode))].sort().join(','), reviewed: [...after187.values()].filter((c) => c.status === 'reviewed').length };
    check('clash: a run with other sets keeps the other mode\'s results and does not resolve clashes it did not test', res187.before > 0 && res187.kept === res187.before && res187.modes === 'clearance,hard' && res187.reviewed === 1, JSON.stringify(res187));
    // groups by a rule (#328): station ranges along the nearest alignment, an assignee for the whole group
    const grp328 = await page2.evaluate(() => {
      const set = (sel, v) => { const e = document.querySelector(sel); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change')); };
      set('#clash-group', true); set('#clash-filter', 'all'); set('#clash-group-by', 'station'); set('#clash-group-param', '500');
      const heads = [...document.querySelectorAll('.clash-ghead .clash-gname')].map((x) => x.textContent);
      const who = document.querySelector('.clash-group .clash-assignee'), n = +document.querySelector('.clash-group .mg-count').textContent;
      who.value = 'RM'; who.dispatchEvent(new Event('change'));
      const saved = JSON.parse(JSON.stringify(window.onlineIfc.projects.ctx.getExtra().clash));
      set('#clash-group-by', 'a');
      return { groups: heads.length, ranges: heads.filter((x) => / – /.test(x)).length, n, assigned: saved.results.filter((c) => c.assignee === 'RM').length, rule: saved.group.by };
    });
    check('clash: grouped by station range, an assignee set on a group goes to all its clashes', grp328.groups > 0 && grp328.ranges > 0 && grp328.n > 0 && grp328.assigned === grp328.n && grp328.rule === 'station', JSON.stringify(grp328));
    // assemblies as one element, and exceptions applied to a run and saved (#328)
    const run328 = async ({ asm = false, exc = null } = {}) => {
      await page2.evaluate(({ asm, exc }) => {
        document.querySelector('#clash-panel').hidden = true;
        document.querySelector('[data-action="clash"]').click();
        for (const k of ['a', 'b']) {
          for (const i of document.querySelectorAll(`#clash-set-${k} input[data-uid]`)) {
            const m = window.onlineIfc.viewer.models.find((x) => String(x.uid) === i.dataset.uid);
            i.checked = m?.name === '06-Overhead-line.ifc';
          }
          document.querySelector(`#clash-asm-${k}`).checked = asm;
        }
        document.querySelector('#clash-same').checked = true;
        const mo = document.querySelector('#clash-mode'); mo.value = 'hard'; mo.dispatchEvent(new Event('change'));
        document.querySelector('#clash-tol').value = '0';
        if (exc) { document.querySelector('#clash-exc-a').value = exc[0]; document.querySelector('#clash-exc-b').value = exc[1]; document.querySelector('[data-action="clash-exc-add"]').click(); }
        document.querySelector('[data-action="clash-run"]').click();
      }, { asm, exc });
      await page2.waitForFunction(() => !document.querySelector('#clash-panel').hidden, null, { timeout: 120000 });
      return page2.evaluate(() => {
        const st = window.onlineIfc.projects.ctx.getExtra().clash;
        return { open: st.results.filter((c) => c.mode === 'hard' && c.status !== 'resolved').length, exc: st.exceptions.length, excluded: st.run.excluded, summary: document.querySelector('#clash-summary').textContent };
      });
    };
    await page2.evaluate(() => { window.confirm = () => true; document.querySelector('[data-action="clash-clear"]').click(); });
    const parts328 = await run328(), asm328 = await run328({ asm: true }), exc328 = await run328({ exc: ['06-Overhead*', 'ifc*'] });
    check('clash: parts of an assembly count as one element; an exception leaves its pairs out, is saved and counted',
      parts328.open > 0 && asm328.open < parts328.open && exc328.open === 0 && exc328.exc === 1 && exc328.excluded > 0 && exc328.summary.includes(String(exc328.excluded)), JSON.stringify({ parts328, asm328, exc328 }));
    await page2.evaluate(() => {
      document.querySelector('[data-action="clash"]').click();
      document.querySelector('#clash-exc-list .icon-btn').click();
      for (const id of ['#clash-asm-a', '#clash-asm-b', '#clash-same']) document.querySelector(id).checked = false;
      document.querySelector('#clash-dialog').close();
    });
    await page2.evaluate(() => { window.confirm = () => true; document.querySelector('[data-action="clash-clear"]').click(); document.querySelector('[data-action="clash-close"]').click(); window.onlineIfc.notes.clear(); });
    // the model browser's groups in the clash dialog: one box ticks or unticks the whole group
    const clashGroups = await page2.evaluate(async () => {
      const { viewer, state } = window.onlineIfc;
      const g = { id: 'gtest', name: 'Catenary', visible: true, open: true };
      state.modelGroups.push(g);
      const ms = viewer.models.filter((m) => /Overhead|Track/.test(m.name)), was = ms.map((m) => m.groupId);
      for (const m of ms) m.groupId = g.id;
      document.querySelector('[data-action="clash"]').click();
      const head = [...document.querySelectorAll('#clash-set-a .clash-mgroup')].find((x) => x.textContent.includes('Catenary'));
      const box = head.querySelector('input');
      box.checked = false; box.dispatchEvent(new Event('change'));
      const uids = new Set(ms.map((m) => String(m.uid)));
      const off = [...document.querySelectorAll('#clash-set-a input[data-uid]')].filter((i) => uids.has(i.dataset.uid)).every((i) => !i.checked);
      const box2 = [...document.querySelectorAll('#clash-set-a .clash-mgroup')].find((x) => x.textContent.includes('Catenary')).querySelector('input');
      box2.checked = true; box2.dispatchEvent(new Event('change'));
      const others = [...document.querySelectorAll('#clash-set-a input[data-uid]')].filter((i) => uids.has(i.dataset.uid)).every((i) => i.checked);
      const heads = document.querySelectorAll('#clash-set-a .clash-mgroup').length;
      document.querySelector('#clash-dialog').close();
      ms.forEach((m, i) => { m.groupId = was[i]; });
      state.modelGroups.splice(state.modelGroups.indexOf(g), 1);
      return { heads, off, others };
    });
    check('clash dialog: models listed under the model groups, a group ticked off and on as a whole', clashGroups.heads >= 2 && clashGroups.off && clashGroups.others, JSON.stringify(clashGroups));
    // contours on the terrain (#92)
    await page2.click('.tab[data-tab="models"]');
    await page2.evaluate(() => {
      const card = [...document.querySelectorAll('.model-card')].find((c) => /08-Terrain/.test(c.textContent));
      if (card && !card.classList.contains('open')) card.querySelector('.mg-caret').click();
    });
    await page2.waitForTimeout(300);
    const cont = await page2.evaluate(() => {
      const sel = [...document.querySelectorAll('.model-card.open select')].find((s) => [...s.options].some((o) => o.value === '0.25'));
      if (!sel) return { dbg: [...document.querySelectorAll('.model-card')].map((c) => c.className + ':' + c.textContent.slice(0, 30)).join(' / ') };
      sel.value = 'auto'; sel.dispatchEvent(new Event('change', { bubbles: true }));
      const m = window.onlineIfc.viewer.models.find((x) => x.terrain);
      return m.contourData ? { levels: m.contourData.levels.length, interval: m.contourData.interval } : null;
    });
    // cut and fill between the terrain and the earthworks (#92)
    await page2.evaluate(() => [...document.querySelectorAll('.model-card.open button')].find((b) => /Cut and fill/.test(b.textContent)).click());
    await page2.waitForSelector('#volume-dialog[open]');
    await page2.evaluate(() => document.querySelector('[data-action="vol-run"]').click());
    await page2.waitForFunction(() => document.querySelector('#vol-results table'));
    const vol = await page2.evaluate(() => document.querySelector('#vol-results .vol-tiles').title);
    const fillM3 = +(/fill ([\d,.]+) m³/.exec(vol)?.[1] || '0').replace(/[,.]/g, '');
    check('cut and fill: the embankment of the railway sample', fillM3 > 20000 && fillM3 < 60000, vol);
    // the mass haul diagram under it: its end = cut − fill of the tiles; a cut factor of 0 leaves only fill (falls all the way)
    const mh = await page2.evaluate(async () => {
      const box = document.querySelector('#vol-results .vol-mh'), tiles = document.querySelector('#vol-results .vol-tiles').title;
      const n = (re) => +(re.exec(tiles)?.[1] || '0').replace(/[^\d-]/g, '');
      const r = { end: +box?.dataset.end, cut: n(/Cut ([\d,.]+) m³/), fill: n(/fill ([\d,.]+) m³/), line: !!box?.querySelector('svg .mh-line') };
      const f = document.querySelector('#vol-mh-factor');
      f.value = '0'; f.dispatchEvent(new Event('change'));
      r.end0 = +document.querySelector('#vol-results .vol-mh').dataset.end;
      f.value = '1'; f.dispatchEvent(new Event('change'));
      return r;
    });
    check('cut and fill: mass haul diagram ends at cut − fill, cut factor 0 leaves −fill',
      mh.line && Math.abs(mh.end - (mh.cut - mh.fill)) <= 2 && Math.abs(mh.end0 + mh.fill) <= 2, JSON.stringify(mh));
    await page2.keyboard.press('Escape');
    // LandXML export of the terrain (#92)
    const [lx] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => [...document.querySelectorAll('.model-card.open button')].find((b) => /LandXML/.test(b.textContent)).click())]);
    const lxml = fs.readFileSync(await lx.path(), 'utf8');
    const nP = (lxml.match(/<P id=/g) || []).length, nF = (lxml.match(/<F>/g) || []).length;
    check('LandXML export of the terrain', /<LandXML\b/.test(lxml) && nP > 1000 && nF > 1000 && /epsgCode="25832"/.test(lxml), `${nP} points, ${nF} faces`);
    // the same in a chosen export system (#229): UTM 33 eastings lie far west of UTM 32 ones here
    await page2.evaluate(() => { window.onlineIfc.viewer.exportCrs = 'EPSG:25833'; });
    const [lxDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => [...document.querySelectorAll('.model-card.open button')].find((b) => /LandXML/.test(b.textContent)).click())]);
    await page2.evaluate(() => { window.onlineIfc.viewer.exportCrs = null; });
    const lxmlEx = fs.readFileSync(await lxDl.path(), 'utf8');
    const firstE = (x) => +(/<P id="1">\S+ (\S+)/.exec(x)?.[1] ?? NaN);
    check('LandXML export in the chosen export system (#229)', /epsgCode="25833"/.test(lxmlEx) && firstE(lxml) - firstE(lxmlEx) > 100000 && (lxmlEx.match(/<P id=/g) || []).length === nP,
      JSON.stringify({ e32: firstE(lxml), e33: firstE(lxmlEx) }));
    const exportMenu = await page2.evaluate(() => ['export', 'section', 'data'].map((n) =>
      [...document.querySelectorAll(`[data-pop="${n}"] [data-action]`)].map((b) => b.dataset.action).filter((x) => ['plan-outline', 'merge', 'split'].includes(x)).join()));
    check('Export menu holds plan outline, merge and split', exportMenu.join('|') === 'plan-outline,merge,split||', JSON.stringify(exportMenu));
    // plan outline as DXF: the footprint seen from above, in map coordinates (UTM 32)
    const outlineDxf = async () => {
      const [dl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="plan-outline"]').click())]);
      const txt = fs.readFileSync(await dl.path(), 'utf8').split(/\r\n/);
      const xs = txt.flatMap((v, i) => (v === '10' && txt[i - 1] === 'OUTLINE' && txt[i - 3] === 'VERTEX' ? [+txt[i + 1]] : []));
      return { name: dl.suggestedFilename(), polys: txt.filter((v, i) => v === 'POLYLINE' && txt[i + 2] === 'OUTLINE').length, xs };
    };
    await page2.evaluate(() => { const s = window.onlineIfc.state.selection; s.clear(); });
    const olAll = await outlineDxf();
    check('plan outline of everything visible as DXF in map coordinates', /_outline\.dxf$/.test(olAll.name) && olAll.polys > 0 && olAll.xs.length > 4 && olAll.xs.every((x) => x > 600000 && x < 800000), `${olAll.polys} polylines, x ${Math.min(...olAll.xs).toFixed(0)}–${Math.max(...olAll.xs).toFixed(0)}`);
    await page2.evaluate(() => { const v = window.onlineIfc.viewer, m = v.models.find((x) => x.visible && x.buckets.length); const it = m.buckets.flatMap((b) => b.items).filter((x) => !m.hidden.has(x.id)).sort((a, b) => b.count - a.count)[0]; window.onlineIfc.state.selection.set(m, new Set([it.id])); });
    const olSel = await outlineDxf();
    await page2.evaluate(() => window.onlineIfc.state.selection.clear());
    check('plan outline of a selected element only', olSel.polys > 0 && olSel.polys <= olAll.polys + 5 && Math.max(...olSel.xs) - Math.min(...olSel.xs) < Math.max(...olAll.xs) - Math.min(...olAll.xs), `${olSel.polys} polylines`);
    // a height model as GeoTIFF (#92): 60 × 40 m at 1 m by the bridge, one no-data pixel
    const W = 60, H = 40, hv = new Float32Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) hv[j * W + i] = 20 + i * 0.05 + j * 0.02;
    hv[0] = -9999;
    const tif = writeArrayBuffer(hv, { width: W, height: H, ModelPixelScale: [1, 1, 0], ModelTiepoint: [0, 0, 0, 680180, 6150040, 0], ProjectedCSTypeGeoKey: 25832, GDAL_NODATA: '-9999', BitsPerSample: [32], SampleFormat: [3] });
    const nModels = await page2.evaluate(() => window.onlineIfc.viewer.models.length);
    await page2.setInputFiles('#file-input', { name: 'dhm.tif', mimeType: 'image/tiff', buffer: Buffer.from(tif) });
    await page2.waitForFunction((n) => window.onlineIfc.viewer.models.length === n + 1, nModels);
    await idle(page2);
    const dhm = await page2.evaluate(() => { const m = window.onlineIfc.viewer.models.at(-1); return { terrain: !!m.terrain, tris: m.buckets.reduce((n, b) => n + b.index.length / 3, 0) }; });
    // 59 × 39 cells, two triangles each, less the cell with the no-data corner (one triangle left)
    check('GeoTIFF height model opens as terrain', dhm.terrain && dhm.tris === 59 * 39 * 2 - 1, `${dhm.tris} triangles`);
    {
      // PixelIsPoint (#253): the tie point is a pixel centre, so the raster's corner lies half a cell up and left
      const img = (point) => ({ fileDirectory: { getValue: () => undefined }, getOrigin: () => [100, 200, 0], getResolution: () => [2, -2, 0], getGeoKeys: () => (point ? { GTRasterTypeGeoKey: 2 } : { GTRasterTypeGeoKey: 1 }) });
      const area = geoAffine(img(false)), point = geoAffine(img(true));
      check('GeoTIFF PixelIsPoint is moved half a pixel to the corner', area[2] === 100 && area[5] === 200 && point[2] === 99 && point[5] === 201, JSON.stringify({ area, point }));
    }
    // an orthophoto as GeoTIFF (RGB, 8 bit) over the same 60 × 40 m: a picture with the drawings, not a terrain
    const OW = 120, OH = 80, rgb = new Uint8Array(OW * OH * 3);
    for (let i = 0; i < OW * OH; i++) { rgb[i * 3] = 30; rgb[i * 3 + 1] = 160; rgb[i * 3 + 2] = 60; }
    const ortho = writeArrayBuffer(rgb, { width: OW, height: OH, SamplesPerPixel: 3, BitsPerSample: [8, 8, 8], PhotometricInterpretation: 2, ModelPixelScale: [0.5, 0.5, 0], ModelTiepoint: [0, 0, 0, 680180, 6150040, 0], ProjectedCSTypeGeoKey: 25832 });
    await page2.setInputFiles('#file-input', { name: 'ortho.tif', mimeType: 'image/tiff', buffer: Buffer.from(ortho) });
    await page2.waitForFunction(() => window.onlineIfc.viewer.drawings?.some((d) => d.ortho), null, { timeout: 60000 });
    const orthoRes = await page2.evaluate((n) => {
      const v = window.onlineIfc.viewer, d = v.drawings.find((x) => x.ortho), ter = v.models.at(-1);
      const b = d.getBox(), tb = new b.constructor().setFromObject(ter.group);
      // the picture covers the terrain in plan (60 × 40 m; the terrain's points are the 1 m pixel centres)
      const off = Math.max(Math.abs(b.min.x - tb.min.x), Math.abs(b.max.x - tb.max.x), Math.abs(b.min.z - tb.min.z), Math.abs(b.max.z - tb.max.z));
      const r = { models: v.models.length - n, place: d.placement, size: [d.data.W, d.data.H], px: Array.from(d.data.rgba.slice(0, 4)), off, card: !!document.querySelector('.ortho-card') };
      // draped on the terrain (#178): 1 m pixel centres of the height model -> 0.5 m inside the picture's edges;
      // the highest point (south-east corner) near u = v = 1
      const b0 = ter.buckets[0], uv = b0.geometry.getAttribute(d.uvName), P = b0.geometry.getAttribute('position');
      if (uv) {
        let hi = 0;
        for (let i = 1; i < P.count; i++) if (P.getY(i) > P.getY(hi)) hi = i;
        const us = [], ws = [];
        for (let i = 0; i < uv.count; i++) { us.push(uv.getX(i)); ws.push(uv.getY(i)); }
        r.drape = { n: d.drapes.length, flatHidden: !d.mesh.visible, u: [Math.min(...us), Math.max(...us)], w: [Math.min(...ws), Math.max(...ws)], hi: [uv.getX(hi), uv.getY(hi)], onTerrain: d.drapes.some(([, o]) => o.parent === b0.mesh) };
        // height colours on the terrain hide the drape, off shows it again
        const hc0 = ter.heightColors;
        ter.setHeightColors('default'); const onTer = d.drapes.filter(([, o]) => o.parent?.userData.model === ter); r.drape.hcHides = onTer.length > 0 && onTer.every(([, o]) => !o.visible);
        ter.setHeightColors(false); r.drape.hcShows = onTer.every(([, o]) => o.visible);
        ter.setHeightColors(hc0);
      }
      v.drawings.splice(v.drawings.indexOf(d), 1); d.dispose();
      r.cleaned = !b0.geometry.getAttribute(d.uvName) && !b0.mesh.children.length;
      return r;
    }, nModels + 1);
    const nearUv = (a, b) => Math.abs(a - b) < 2e-3, dr = orthoRes.drape;
    check('orthophoto draped on the terrain it covers, in map position (#178); height colours hide it', !!dr && dr.n >= 1 && dr.flatHidden && dr.hcHides && dr.hcShows && dr.onTerrain && nearUv(dr.u[0], 0.5 / 60) && nearUv(dr.u[1], 59.5 / 60) && nearUv(dr.w[0], 0.5 / 40) && nearUv(dr.w[1], 39.5 / 40) && nearUv(dr.hi[0], 59.5 / 60) && nearUv(dr.hi[1], 39.5 / 40) && orthoRes.cleaned, JSON.stringify(dr));
    check('GeoTIFF orthophoto (RGB) opens as a picture in map position, not as terrain', orthoRes.models === 0 && orthoRes.place === 'map' && orthoRes.size.join() === '120,80' && orthoRes.px.join() === '30,160,60,255' && orthoRes.off < 0.51 && orthoRes.card, JSON.stringify(orthoRes));
    // #250: read in bands and from the smallest overview big enough; #251: a pixel budget for all orthophotos
    {
      const { fromArrayBuffer } = await import('geotiff');
      const { readOrthophoto } = await import('../src/raster.js');
      const { orthoMaxSize } = await import('../src/orthophoto.js');
      const geo = { SamplesPerPixel: 3, BitsPerSample: [8, 8, 8], PhotometricInterpretation: 2, ModelPixelScale: [0.5, 0.5, 0], ModelTiepoint: [0, 0, 0, 680180, 6150040, 0], ProjectedCSTypeGeoKey: 25832 };
      const tifOf = (W, H, f) => { const a = new Uint8Array(W * H * 3); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) a.set(f(i, j), (j * W + i) * 3); return writeArrayBuffer(a, { width: W, height: H, ...geo }); };
      const big = await (await fromArrayBuffer(tifOf(300, 200, (i, j) => [i % 256, j, 100]))).getImage();
      const whole = await readOrthophoto(big, { maxSize: 100, bandPx: 1e9 }), banded = await readOrthophoto(big, { maxSize: 100, bandPx: 3000 });
      let diff = 0; for (let i = 0; i < whole.rgba.length; i++) diff = Math.max(diff, Math.abs(whole.rgba[i] - banded.rgba[i]));
      const small = await (await fromArrayBuffer(tifOf(150, 100, () => [200, 10, 10]))).getImage();
      const ov = await readOrthophoto(big, { maxSize: 100, tiff: { getImageCount: async () => 2, getImage: async (i) => (i ? small : big) } });
      const tooSmall = await readOrthophoto(big, { maxSize: 200, tiff: { getImageCount: async () => 2, getImage: async (i) => (i ? small : big) } });
      check('large orthophotos read in bands and from an overview when there is one (#250)', banded.w === 100 && banded.h === 67 && diff <= 3 && ov.rgba[0] === 200 && ov.W === 300 && ov.corners[2][0] === 680180 + 150 && tooSmall.rgba[0] !== 200, `diff ${diff}, overview ${ov.rgba[0]}, too small ${tooSmall.rgba[0]}`);
      check('orthophotos share a pixel budget, 1024–4096 px a side (#251)', orthoMaxSize(0) === 4096 && orthoMaxSize(0, 2048) === 2048 && orthoMaxSize(64e6 - 2000 * 2000) === 2000 && orthoMaxSize(64e6) === 1024 && orthoMaxSize(1e9) === 1024, [orthoMaxSize(0), orthoMaxSize(64e6 - 4e6), orthoMaxSize(64e6)].join());
    }
    // two orthophotos opened together go in one group (accepted at import); height and opacity apply to the whole group
    page2.once('dialog', (dlg) => dlg.accept());
    await page2.setInputFiles('#file-input', [{ name: 'ortho_a.tif', mimeType: 'image/tiff', buffer: Buffer.from(ortho) }, { name: 'ortho_b.tif', mimeType: 'image/tiff', buffer: Buffer.from(ortho) }]);
    await page2.waitForFunction(() => window.onlineIfc.viewer.drawings.filter((d) => d.ortho && d.groupName).length === 2, null, { timeout: 60000 });
    const orthoGroup = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, ds = v.drawings.filter((x) => x.ortho);
      const was = ds.map((d) => d.drapes.length > 0);
      // draping off on one card turns it off for the group; the height field is shown again
      const dr = document.querySelector(`.ortho-card[data-uid="${ds[0].uid}"] .check input[type=checkbox]`); dr.checked = false; dr.dispatchEvent(new Event('change'));
      const card = document.querySelector(`.ortho-card[data-uid="${ds[0].uid}"]`);
      const lvl = card.querySelector('input[type=number]'); lvl.value = '12.5'; lvl.dispatchEvent(new Event('change'));
      const op = document.querySelector(`.ortho-card[data-uid="${ds[0].uid}"] input[type=range]`); op.value = '0.4'; op.dispatchEvent(new Event('input'));
      const r = { groups: [...new Set(ds.map((d) => d.groupName))], levels: ds.map((d) => d.levelShown), opacity: ds.map((d) => d.material.opacity), transparent: ds.every((d) => d.material.transparent), draped: was, flat: ds.map((d) => !d.drape && !d.drapes.length && d.mesh.visible) };
      for (const d of ds) { v.drawings.splice(v.drawings.indexOf(d), 1); d.dispose(); }
      return r;
    });
    check('orthophotos opened together form a group sharing draping, height and opacity', orthoGroup.groups.length === 1 && !!orthoGroup.groups[0] && orthoGroup.levels.every((z) => z === 12.5) && orthoGroup.opacity.every((o) => Math.abs(o - 0.4) < 1e-9) && orthoGroup.transparent && orthoGroup.draped.every(Boolean) && orthoGroup.flat.every(Boolean), JSON.stringify(orthoGroup));
    // ---------------------------------------------------------------- PDF drawings: placed by GeoPDF, by coordinate labels, or by hand
    {
      const { pdfBytes } = await import('../src/drawing.js');
      const { zlibSync, strToU8 } = await import('fflate');
      const G = await import('../src/pdfgeo.js');
      const E0 = 680180, N0 = 6150000; // 60 × 40 m on a 600 × 400 pt page: 0.1 m a point (1:283.5)
      const page = (extra, content) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents 4 0 R ${extra} >>`;
      const stream = (s) => ({ dict: `<< /Length ${s.length} >>`, stream: s });
      const red = '1 0 0 rg 0 0 600 400 re f\n';
      // GeoPDF: the measure dictionary in a compressed object stream, as GDAL/QGIS write it
      const toLL = proj4('+proj=utm +zone=32 +ellps=GRS80 +units=m', '+proj=longlat +ellps=GRS80');
      const gpts = [[E0, N0], [E0, N0 + 40], [E0 + 60, N0 + 40], [E0 + 60, N0]].flatMap(([e, n]) => { const [lon, lat] = toLL.forward([e, n]); return [lat, lon]; });
      const measure = `<< /Type /Measure /Subtype /GEO /GPTS [${gpts.map((x) => x.toFixed(10)).join(' ')}] /LPTS [0 0 0 1 1 1 1 0] /GCS << /Type /PROJCS /EPSG 25832 /WKT (PROJCS["ETRS89 / UTM zone 32N"]) >> >>`;
      const objstm = zlibSync(strToU8(`6 0 ${measure}`));
      const geoPdf = pdfBytes(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', page('/VP [<< /Type /Viewport /BBox [0 0 600 400] /Measure 6 0 R >>]'), stream(red),
        { dict: `<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${objstm.length} >>`, bin: objstm }], 'geo');
      const gr = G.pdfGeoreference(geoPdf);
      // coordinate labels along the bottom and left edges (Helvetica 8 pt, centred), plus numbers that are not coordinates
      const lab = (s, x, y) => `BT /F1 8 Tf ${(x - s.length * 0.556 * 4).toFixed(2)} ${(y - 2.8).toFixed(2)} Td (${s}) Tj ET\n`;
      const labels = lab('680190', 100, 10) + lab('680210', 300, 10) + lab('680230', 500, 10) + lab('6150010', 40, 100) + lab('6150030', 40, 300) + lab('Drawing 1234567', 450, 380) + lab('km 12+502', 300, 200);
      const labPdf = pdfBytes(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', page(''), stream(`0 0 1 rg 0 0 600 400 re f\n0 g\n${labels}`)], 'labels');
      const plainPdf = pdfBytes(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>', page(''), stream(red), page('')], 'plain');
      const lr = G.labelGeoreference([{ str: '680190', x: 100, y: 10 }, { str: '680 230', x: 500, y: 10 }, { str: 'N 6150010', x: 40, y: 100 }, { str: '6.150.030', x: 40, y: 300 }, { str: '2026', x: 1, y: 1 }]);
      const two = G.affineFrom2([0, 0], [10, 0], [100, 200], [100, 210]), twoAt = G.applyAffine(two, [10, 10]);
      check('PDF georeference read from a GeoPDF (object stream), coordinate labels and two points', !!gr && gr.epsg === 25832 && gr.gpts.length === 4 && G.geoPdfPoints(gr)[2].join() === '600,400' && !!lr && Math.abs(lr.aff[0] - 0.1) < 1e-9 && Math.abs(G.applyAffine(lr.aff, [0, 0])[0] - (E0 + 0)) < 1e-6 && Math.abs(twoAt[0] - 90) < 1e-9 && Math.abs(twoAt[1] - 210) < 1e-9 && G.labelCoords('E=680 190,5')[0]?.v === 680190.5, JSON.stringify({ gr, lr, twoAt }));
      // a damaged PDF (unclosed hex string) must not hang the page; "512.300" is a thousands dot
      check('PDF reader survives an unclosed hex string; E 512.300 reads as 512 300', G.parsePdfValue('<< /A <abc').A === null && G.labelCoords('E 512.300')[0]?.v === 512300, JSON.stringify(G.labelCoords('E 512.300')));
      const open = async (name, buf) => {
        await page2.setInputFiles('#file-input', { name, mimeType: 'application/pdf', buffer: Buffer.from(buf) });
        await page2.waitForFunction((n) => window.onlineIfc.viewer.drawings?.some((d) => d.pdf && d.name === n), name, { timeout: 60000 });
        return page2.evaluate((n) => { const d = window.onlineIfc.viewer.drawings.find((x) => x.name === n); return { how: d.data.pdf.how, corners: d.data.corners, place: d.placement, px: Array.from(d.data.rgba.slice(0, 4)), w: d.data.w, card: !!document.querySelector(`.ortho-card[data-uid="${d.uid}"] .card-btns .btn`) }; }, name);
      };
      const near = (c, want, tol) => c.length === 4 && c.every((p, i) => Math.hypot(p[0] - want[i][0], p[1] - want[i][1]) < tol);
      const corners = [[E0, N0 + 40], [E0 + 60, N0 + 40], [E0 + 60, N0], [E0, N0]];
      const pg = await open('geo.pdf', geoPdf);
      check('GeoPDF opens as a drawing in its map position', pg.how === 'geo' && pg.place === 'map' && near(pg.corners, corners, 0.02) && pg.px.join() === '255,0,0,255' && pg.w === 4096 && pg.card, JSON.stringify(pg));
      const pl = await open('labels.pdf', labPdf);
      check('PDF without georeference is placed by the coordinate labels in its text', pl.how === 'labels' && near(pl.corners, corners, 0.5), JSON.stringify(pl));
      const pn = await open('plain.pdf', plainPdf);
      // by hand: scale 1:500 in the card, then two points clicked on the drawing with their coordinates typed
      const manual = await page2.evaluate(() => {
        const v = window.onlineIfc.viewer, d = v.drawings.find((x) => x.name === 'plain.pdf');
        const card = document.querySelector(`.ortho-card[data-uid="${d.uid}"]`), sc = card.querySelector('input[type=number]');
        const before = sc.value;
        sc.value = '500'; sc.dispatchEvent(new Event('change'));
        const c = d.data.corners, width = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]);
        v.setView('top');
        v.fitBox(d.getBox());
        return { before, width };
      });
      await idle(page2);
      const screenAt = (u, t) => page2.evaluate(([u, t]) => {
        const v = window.onlineIfc.viewer, d = v.drawings.find((x) => x.name === 'plain.pdf');
        const P = d.mesh.geometry.getAttribute('position'), r = v.renderer.domElement.getBoundingClientRect();
        const w = [0, 1, 3].map((i) => d.mesh.localToWorld(d.mesh.position.clone().set(P.getX(i), P.getY(i), P.getZ(i))));
        const at = (u, t) => { const p = w[0].clone().add(w[1].clone().sub(w[0]).multiplyScalar(u)).add(w[2].clone().sub(w[0]).multiplyScalar(t)).project(v.camera); return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height]; };
        return at(u, t);
      }, [u, t]);
      await page2.evaluate(() => { const d = window.onlineIfc.viewer.drawings.find((x) => x.name === 'plain.pdf'); document.querySelector(`.ortho-card[data-uid="${d.uid}"] .card-btns .btn`).click(); }); // Place by two points
      for (const [u, t, typed] of [[0.25, 0.75, '1000 2000'], [0.75, 0.25, '1060 2040']]) { // PDF (150, 100) and (450, 300)
        const xy = await screenAt(u, t);
        await page2.evaluate((typed) => { window.__prompt ??= window.prompt; window.prompt = () => typed; }, typed); // (a page dialog handler left by an earlier check could take a real prompt)
        await page2.mouse.click(...xy);
      }
      await page2.waitForFunction(() => window.onlineIfc.viewer.drawings.find((x) => x.name === 'plain.pdf')?.data.pdf.how === 'manual', null, { timeout: 20000 });
      const placed = await page2.evaluate(() => { window.prompt = window.__prompt; const d = window.onlineIfc.viewer.drawings.find((x) => x.name === 'plain.pdf'); return { how: d.data.pdf.how, aff: d.data.pdf.aff }; });
      const p0 = G.applyAffine(placed.aff, [150, 100]), p1 = G.applyAffine(placed.aff, [450, 300]);
      check('PDF without coordinates: at the models at 1:1000, scale set in the card, placed by two clicked points', pn.how === 'none' && manual.before === '1000' && Math.abs(manual.width - 600 * 500 * 0.0254 / 72) < 1e-6 && placed.how === 'manual' && Math.hypot(p0[0] - 1000, p0[1] - 2000) < 1 && Math.hypot(p1[0] - 1060, p1[1] - 2040) < 1, JSON.stringify({ pn, manual, p0, p1 }));
      await page2.evaluate(() => { const v = window.onlineIfc.viewer; for (const d of v.drawings.filter((x) => x.pdf)) { v.drawings.splice(v.drawings.indexOf(d), 1); d.dispose(); } });
    }
    check('terrain contours (auto)', !!cont && cont.levels > 5, cont?.dbg || (cont ? `${cont.levels} levels every ${cont.interval} m` : 'no contour option'));

    // ---------------------------------------------------------------- COPC streaming (#52): the survey as cloud-optimised LAZ
    const FIX = path.join(ROOT, 'tests/fixtures');
    const lazSlab = await page2.evaluate(() => {
      document.querySelector('[data-action="plane-station"]').click();
      const v = window.onlineIfc.viewer;
      v.cloudSlab = 3;
      return null;
    });
    await page2.waitForTimeout(1200);
    const slabCount = () => page2.evaluate(() => { const v = window.onlineIfc.viewer, e = v.planes.find((q) => q.station); return v.clouds[0].slab(e.plane, v.cloudSlab, [], 1e9).length; });
    const nLaz = await slabCount();
    await page2.evaluate(() => { const v = window.onlineIfc.viewer; v.removeCloud(v.clouds[0]); });
    await page2.setInputFiles('#file-input', path.join(FIX, 'survey.copc.laz'));
    await page2.waitForFunction(() => window.onlineIfc.viewer.clouds[0]?.stream);
    await idle(page2);
    await page2.evaluate(() => window.onlineIfc.viewer.clouds[0].stream.whenIdle());
    const copc = await page2.evaluate(() => { const c = window.onlineIfc.viewer.clouds[0]; return { format: c.format, total: c.total, count: c.count, nodes: c.stream.nodes.size, shown: c.stream.shown.length, placement: c.placement, card: document.querySelector('.pc-stream')?.textContent || '' }; });
    check('COPC opens and streams (not read whole)', copc.format === 'COPC' && copc.total === 181960 && copc.count < copc.total && copc.nodes === 255 && /COPC/.test(copc.card), `${copc.count} of ${copc.total} points, ${copc.shown} of ${copc.nodes} nodes, ${copc.placement}`);
    const nCopc = await slabCount();
    check('COPC: full density in the section', lazSlab === null && nLaz > 50 && nCopc === nLaz, `${nCopc} points in the slab (LAZ ${nLaz}), ${copc.count} loaded`);
    // a profile along the first alignment loads the nodes along it
    await page2.evaluate(() => document.querySelector('[data-action="profile"]').click());
    await page2.waitForSelector('#profile-dialog[open]');
    await page2.evaluate(() => { const sel = document.querySelector('#prof-path'); sel.value = sel.options[0].value; sel.dispatchEvent(new Event('change')); });
    await page2.evaluate(() => document.querySelector('[data-action="prof-show"]').click());
    await page2.waitForFunction(() => document.querySelector('#prof-preview img'));
    const prof = await page2.evaluate(() => window.onlineIfc.viewer.clouds[0].count);
    check('COPC: a profile loads the points along the path', prof >= copc.count, `${prof} points loaded`);
    await page2.keyboard.press('Escape');

    // ---------------------------------------------------------------- E57 (#52): two scans with poses, and a spherical scan
    await page2.evaluate(() => { const v = window.onlineIfc.viewer; for (const c of [...v.clouds]) v.removeCloud(c); });
    await page2.setInputFiles('#file-input', [path.join(FIX, 'two-scans.e57'), path.join(FIX, 'spherical.e57')]);
    await page2.waitForFunction(() => window.onlineIfc.viewer.clouds.length === 2);
    await idle(page2);
    const e57 = await page2.evaluate(() => window.onlineIfc.viewer.clouds.map((c) => ({ name: c.name, format: c.format, count: c.count, scans: c.scans, min: c.min, max: c.max, rgb: !!c.rgb })));
    const [two, sph] = e57;
    // scan 2 stands at (110, 200, 10) turned 90°: its 10 × 6 m room spans x 107–113, y 195–205
    check('E57: two scans placed with their poses', two.format === 'E57' && two.count === 50000 && two.scans === 2 && two.rgb
      && Math.abs(two.min[0] - 95) < 0.01 && Math.abs(two.max[0] - 113) < 0.01 && Math.abs(two.min[1] - 195) < 0.01 && Math.abs(two.max[1] - 205) < 0.01,
    `${two.count} points, x ${two.min[0].toFixed(2)}–${two.max[0].toFixed(2)}, y ${two.min[1].toFixed(2)}–${two.max[1].toFixed(2)}`);
    // libE57Format reads 18 021 valid points (the others are marked invalid)
    check('E57: spherical coordinates, scaled integers, invalid points skipped', sph.count === 18021, `${sph.count} points`);

    // ---------------------------------------------------------------- point clouds in projects (#52): stored, and their settings
    const proj = await page2.evaluate(async () => {
      const { viewer: v, projects: pm } = window.onlineIfc;
      const c = v.clouds.find((q) => q.name === 'two-scans.e57');
      c.alias = 'Rooms'; c.setMode('intensity'); c.setPointSize(3);
      await pm.saveNow();
      const id = pm.current.id;
      await pm.close();
      const empty = v.clouds.length;
      await pm.open(id);
      const r = v.clouds.find((q) => q.name === 'two-scans.e57');
      // the models come from the geometry cache, with their picking index (BVH)
      const models = { n: v.models.length, cache: v.models.filter((m) => m.geometrySource === 'cache').length, bvh: v.models.filter((m) => m.buckets.every((b) => b.bvh || b.inst)).length };
      return { empty, n: v.clouds.length, alias: r?.alias, mode: r?.mode, size: r?.pointSize, count: r?.count, models };
    });
    check('point clouds saved in the project and opened again with their settings', proj.empty === 0 && proj.n === 2 && proj.alias === 'Rooms' && proj.mode === 'intensity' && proj.size === 3 && proj.count === 50000, JSON.stringify({ ...proj, models: undefined }));
    check('project models opened from the geometry cache with their picking index', proj.models.n >= 9 && proj.models.cache === proj.models.n && proj.models.bvh === proj.models.n, JSON.stringify(proj.models));

    // ---------------------------------------------------------------- LandXML alignments (#174)
    // one shared CSV helper (#154): quotes only where needed, decimal sign of the language, empty for null
    {
      const row = csvRow(['a;b', 'say "hi"', 'two\nlines', 1.5, null, undefined, 'plain'], ',');
      check('CSV fields: quoting, decimal sign and empty values', row === '"a;b";"say ""hi""";"two\nlines";1,5;;;plain', row);
      const f = csvRow(['=HYPERLINK("x")', '+1', '@SUM(A1)', '-2', 'a=b', -3], ',');
      check('CSV fields: text Excel would read as a formula is kept as text', f === `"'=HYPERLINK(""x"")";'+1;'@SUM(A1);-2;a=b;-3`, f);
    }
    // the service worker caches every built asset at install, also the workers and wasm the page loads later
    {
      const m = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8').match(/const ASSETS = (\[.*?\]);/);
      const list = m ? JSON.parse(m[1]) : [];
      const files = fs.readdirSync(path.join(DIST, 'assets'));
      check('service worker lists every built asset (workers, wasm) for offline use', files.length > 0 && files.every((f) => list.includes(f))
        && list.some((f) => /^ifc-worker-.*\.js$/.test(f)) && list.some((f) => /^web-ifc-.*\.wasm$/.test(f)), `${list.length} of ${files.length}`);
    }
    // file fingerprint covers every byte: two 20 MB files that differ in one byte far from the start, end
    // and old sample points get different keys, else the second edit of the same length is not saved
    {
      const a = new Uint8Array(20e6).fill(32), b = a.slice();
      b[5e6] = 33;
      const [fa, fb, fa2] = await Promise.all([fingerprint(new Blob([a])), fingerprint(new Blob([b])), fingerprint(new Blob([a.slice()]))]);
      check('file fingerprint: same-size edit anywhere in a large file gives a new key', fa !== fb && fa === fa2, `${fa} / ${fb}`);
    }
    // tests/fixtures/make_landxml.py: track 1 of the railway sample written as LandXML in UTM 32N, the same
    // mirrored in another exporter's style (no rot, grads, circular / unsymmetric profile curves, a
    // station equation, cant in metres about the centre, road superelevation) and a PI-only alignment;
    // the import must land on 01-Alignment.ifc, cant included
    {
      const lxText = fs.readFileSync(path.join(FIX, 'alignments.landxml.xml'), 'utf8');
      const lx = readLandXmlAlignments(lxText);
      const codes = lx.warnings.map((w) => `${w.alignment}:${w.code}`).sort().join(',');
      const mir = lx.alignments.find((a) => a.name === 'Mirror');
      check('LandXML alignments parsed: segments, profile, station equation, unsupported cases listed',
        lx.crs === 'EPSG:25832' && lx.alignments.length === 2 && lx.alignments[0].horizontal.map((x) => x.type).join() === 'LINE,CLOTHOID,CIRCULARARC,CLOTHOID,LINE'
        && mir.horizontal.every((x) => x.r0 <= 0 && x.r1 <= 0) && mir.vertical.length === 6 && mir.equations[0]?.along === 600 && codes === 'Mirror:cantTransition,Mirror:superelevation,PI only:piOnly'
        && mir.cant?.segs[2].cl0 === 0.055 && mir.cant.segs[2].cr0 === -0.055, codes);
      const ft = readLandXmlAlignments(lxText.replace('<Metric linearUnit="meter"', '<Imperial linearUnit="USSurveyFoot"'));
      // design speeds (<Speeds><DesignSpeed>): km/h along the alignment, mph in an Imperial file
      check('LandXML design speeds read: km/h at the distance along, mph converted',
        lx.alignments[0].speeds.map((x) => `${x.s}:${x.v}`).join() === '0:160,400:120,750:140' && !mir.speeds.length
        && Math.abs(ft.alignments[0].speeds[1].v - 120 * 1.609344) < 1e-9, JSON.stringify(lx.alignments[0].speeds));
      check('LandXML in US survey feet converted to metres', Math.abs(ft.alignments[0].length - 1000 * 1200 / 3937) < 1e-6, ft.alignments[0].length.toFixed(3));
      // without a gauge attribute the default (1.435 m) is not converted from feet (ponytail audit 2026-12-12)
      const ftNoGauge = readLandXmlAlignments(lxText.replace('<Metric linearUnit="meter"', '<Imperial linearUnit="USSurveyFoot"').replace(/ gauge="[^"]*"/g, ''));
      const rh = ftNoGauge.alignments[0].cant?.railHead;
      check('LandXML in feet without a gauge: standard gauge in metres for the cant', Math.abs(rh - 1.5) < 1e-9, String(rh));
      await page2.setInputFiles('#file-input', path.join(FIX, 'alignments.landxml.xml'));
      await page2.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === 'alignments.landxml.ifc' && m.alignments?.length), null, { timeout: 60000 });
      await idle(page2);
      const lxr = await page2.evaluate(async () => {
        const v = window.onlineIfc.viewer;
        const a = v.models.find((m) => m.name === '01-Alignment.ifc').alignments.find((x) => x.name === 'Track 1');
        const m = v.models.find((x) => x.name === 'alignments.landxml.ifc');
        const b = m.alignments.find((x) => x.name === 'Track 1'), c = m.alignments.find((x) => x.name === 'Mirror');
        // plan: every point of the import against the original polyline; heights every 10 m
        const near = (p, al) => { let d = Infinity; for (let k = 1; k < al.poly.length; k++) { const [ax, ay] = al.poly[k - 1], [bx, by] = al.poly[k], ex = bx - ax, ey = by - ay; const tt = Math.max(0, Math.min(1, ((p[0] - ax) * ex + (p[1] - ay) * ey) / (ex * ex + ey * ey || 1))); d = Math.min(d, Math.hypot(ax + ex * tt - p[0], ay + ey * tt - p[1])); } return d; };
        const hAt = (al, s) => { let g = al.vertical[0]; for (const x of al.vertical) if (s >= x.s0 - 1e-9) g = x; const d = Math.min(Math.max(s - g.s0, 0), g.L); return g.type === 'CONSTANTGRADIENT' ? g.h0 + g.g0 * d : g.h0 + g.g0 * d + ((g.g1 - g.g0) / (2 * g.L)) * d * d; };
        let dPlan = 0, dH = 0;
        for (const p of b.poly) dPlan = Math.max(dPlan, near(p, a));
        for (let s = 0; s <= 1000; s += 10) dH = Math.max(dH, Math.abs(hAt(a, s) - hAt(b, s)));
        // cant: the same segments as the original (110 mm on the right rail, rail heads 1.5 m apart)
        let dCant = a.cant && b.cant && a.cant.segs.length === b.cant.segs.length && a.cant.railHead === b.cant.railHead ? 0 : Infinity;
        a.cant?.segs.forEach((x, i) => { const y = b.cant?.segs[i]; if (y) for (const k of ['s0', 'L', 'cl0', 'cl1', 'cr0', 'cr1']) dCant = Math.max(dCant, Math.abs(x[k] - y[k])); });
        const text = new TextDecoder().decode(await m.getBytes());
        return { speeds: b.speeds, n: m.alignments.length, dPlan, dH, dCant, mirrorLeft: c?.cant?.segs[2]?.cl0, len: b.length, st: b.station0, segs: b.horizontal?.length, mirror: c && { st: c.station0, jumps: c.referents.length, v: c.vertical.length },
          ifc: /FILE_SCHEMA\(\('IFC4X3_ADD2'\)\)/.test(text) && /IFCMAPCONVERSION/.test(text) && (text.match(/IFCALIGNMENT\(/g) || []).length === 2 && (text.match(/IFCALIGNMENTCANT\(/g) || []).length === 2 };
      });
      check('LandXML alignment imported as an IFC 4.3 model on top of the original', lxr.n === 2 && lxr.dPlan < 0.001 && lxr.dH < 0.001 && Math.abs(lxr.len - 1000) < 0.001 && lxr.st === 12000 && lxr.segs === 5,
        `plan ${(lxr.dPlan * 1000).toFixed(2)} mm, height ${(lxr.dH * 1000).toFixed(2)} mm, ${JSON.stringify(lxr.mirror)}`);
      check('LandXML cant imported: same cant segments as the original, raised rail from the curve when not given', lxr.dCant < 1e-6 && lxr.mirrorLeft === 0.055, `max ${lxr.dCant}`);
      check('converted alignment model downloadable as IFC 4.3 with map conversion and cant', lxr.ifc);
      // speeds survive the IFC (user-defined referents with Vispecta_Speed.DesignSpeed in m/s) and make the speed band
      const spRow = profileBands({ length: 1000, speeds: lxr.speeds }, 300, 1000, { speed: true }).find((x) => x.key === 'speed');
      check('LandXML design speeds kept in the IFC and shown as a speed band in the profile',
        lxr.speeds?.map((x) => `${Math.round(x.s * 1000) / 1000}:${Math.round(x.v * 1000) / 1000}`).join() === '0:160,400:120,750:140'
        && spRow?.spans.map((x) => `${x.a}-${x.b} ${x.text}`).join() === '300-400 160 km/h,400-750 120 km/h,750-1000 140 km/h' && spRow.line[0][1] === 1,
        JSON.stringify({ speeds: lxr.speeds, spans: spRow?.spans }));
      const lxToasts = (await toasts(page2)).join('\n');
      check('LandXML import lists what it did not import', /2 alignment/.test(lxToasts) && /Mirror: road superelevation/.test(lxToasts) && /bloss/.test(lxToasts) && /PI only: only PIs/.test(lxToasts));
    }

    // ---------------------------------------------------------------- coordinate systems (#107)
    // the alignment file and a part of the survey in ETRS89 / UTM 33N (tests/fixtures/make_utm33.py);
    // the alignment file's local coordinates are moved by 583 m too, so only its georeference puts it right
    await page2.setInputFiles('#file-input', [path.join(FIX, 'alignment-utm33.ifc'), path.join(FIX, 'survey-utm33.las')]);
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === 'alignment-utm33.ifc') && window.onlineIfc.viewer.clouds.some((c) => c.name === 'survey-utm33.las'));
    await idle(page2);
    const crsCheck = () => page2.evaluate(() => {
      const v = window.onlineIfc.viewer;
      const a = v.models.find((m) => m.name === '01-Alignment.ifc'), b = v.models.find((m) => m.name === 'alignment-utm33.ifc');
      let d = 0;
      a.alignments.forEach((al, i) => al.poly.forEach((pt, k) => { const q = b.alignments[i].poly[k]; d = Math.max(d, Math.hypot(pt[0] - q[0], pt[1] - q[1])); }));
      // the first survey point, at 680266.611 6150043.249 (UTM 32N): IFC 266.611 43.249
      const c = v.clouds.find((q) => q.name === 'survey-utm33.las');
      let near = Infinity;
      const w = c.getBox().min.clone();
      for (let i = 0; i < c.count; i++) { const q = v.toIfc(c.worldPoint(i, w)); near = Math.min(near, Math.hypot(q.x - 266.611, q.y - 43.249)); }
      return { project: v.projectCrs, crs: [b.crs, c.crs], d, near };
    });
    const c1 = await crsCheck();
    // the fixture's own map conversion is a similarity fitted at its origin: up to 5 mm off at its ends
    check('UTM 33N model converted into the project (UTM 32N)', c1.project === 'EPSG:25832' && c1.crs[0] === 'EPSG:25833' && c1.d < 0.01, `alignment within ${(c1.d * 1000).toFixed(1)} mm`);
    // a model with geometry in UTM 33N is converted vertex by vertex (warpPositions); the geometry
    // cache must keep its positions as loaded, or the conversion is applied twice when it is opened again
    const track33 = fs.readFileSync(path.join(DIST, 'samples/double-track-railway/02-Track.ifc'), 'latin1').replace("IFCPROJECTEDCRS('EPSG:25832'", "IFCPROJECTEDCRS('EPSG:25833'");
    await page2.setInputFiles('#file-input', { name: 'track-utm33.ifc', mimeType: 'application/x-step', buffer: Buffer.from(track33, 'latin1') });
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === 'track-utm33.ifc'));
    await idle(page2);
    await page2.waitForTimeout(3000); // the cache is written 1.5 s after loading
    const warp = await page2.evaluate(async () => {
      const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === 'track-utm33.ifc');
      const key = window.onlineIfc.projects.keys.get(m);
      const db = await new Promise((res, rej) => { const q = indexedDB.open('onlineifc'); q.onsuccess = () => res(q.result); q.onerror = rej; });
      const rec = await new Promise((res) => { const q = db.transaction('geom').objectStore('geom').get(key); q.onsuccess = () => res(q.result); });
      db.close();
      const out = { warped: !!m.warped, cached: !!rec, moved: 0, offOriginal: 0 };
      if (rec) {
        const buf = await rec.blob.arrayBuffer();
        rec.header.buckets.forEach((hb, i) => {
          const P = new Float32Array(buf, hb.positions[0], hb.positions[1]), b = m.buckets[i];
          const orig = b.positions0 || b.positions, now = b.geometry.getAttribute('position').array;
          for (let k = 0; k < P.length; k++) { out.offOriginal = Math.max(out.offOriginal, Math.abs(P[k] - orig[k])); out.moved = Math.max(out.moved, Math.abs(now[k] - orig[k])); }
        });
      }
      v.removeModel(m);
      return out;
    });
    check('geometry cache keeps the positions as loaded, not as converted', warp.warped && warp.cached && warp.moved > 0 && warp.offOriginal === 0, JSON.stringify(warp));
    check('UTM 33N point cloud converted point by point', c1.crs[1] === 'EPSG:25833' && c1.near < 0.002, `${(c1.near * 1000).toFixed(2)} mm`);
    await page2.click('.tab[data-tab="models"]');
    check('model browser has no project coordinate system bar (status bar chip opens the overview)', await page2.evaluate(() => !document.querySelector('#model-list .crs-bar, #project-crs')));
    await page2.evaluate(() => {
      document.querySelector('#crs-chip').click();
      const sel = document.querySelector('#crs-ov-project'); sel.value = 'EPSG:25833'; sel.dispatchEvent(new Event('change'));
      document.querySelector('#crs-dialog').close();
    });
    await page2.waitForTimeout(800);
    const c2 = await crsCheck();
    check('project switched to UTM 33N: everything still on top of each other', c2.project === 'EPSG:25833' && c2.d < 0.01 && c2.near < 0.002, `${(c2.d * 1000).toFixed(1)} mm, ${(c2.near * 1000).toFixed(2)} mm`);
    // #219: the project's system in the status bar; its overview changes several sources at once
    const ov = await page2.evaluate(async () => {
      const chip = document.querySelector('#crs-chip');
      const out = { chip: !chip.hidden && chip.textContent };
      chip.click();
      const d = document.querySelector('#crs-dialog');
      out.open = !!d?.open;
      const rows = [...d.querySelectorAll('.crs-ov-table tbody tr')];
      out.kinds = rows.map((r) => r.dataset.kind).join();
      // every select is named; a row's system select is not cut off and carries its whole name as a tooltip
      out.unnamed = [...d.querySelectorAll('select')].filter((e) => !e.labels?.length && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby')).length;
      const sys = rows.map((r) => r.querySelector('.crs-ov-sys select')).find((e) => e?.value);
      out.sysFits = sys ? sys.getBoundingClientRect().width >= 380 && sys.title === sys.selectedOptions[0].text : 'no system';
      const row = rows.find((r) => r.textContent.includes('survey-utm33.las'));
      row.querySelector('input[type=checkbox]').click();
      const bulk = d.querySelector('#crs-ov-bulk');
      bulk.value = 'EPSG:25832'; bulk.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 50));
      d.querySelector('#crs-ov-apply').click();
      const c = window.onlineIfc.viewer.clouds.find((q) => q.name === 'survey-utm33.las');
      out.bulk = c.crs;
      // and back on the row's own select, as it was
      const sel = [...d.querySelectorAll('.crs-ov-table tbody tr')].find((r) => r.textContent.includes('survey-utm33.las')).querySelector('select');
      sel.value = 'EPSG:25833'; sel.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 50));
      out.back = c.crs;
      // #230: height system per source, read from the IFC; a warning when the sources differ
      const hRow = () => [...document.querySelectorAll('#crs-dialog .crs-ov-table tbody tr')].find((r) => r.textContent.includes('survey-utm33.las'));
      out.hIfc = window.onlineIfc.viewer.models.find((m) => m.name === 'alignment-utm33.ifc')?.heightSysDetected;
      out.hWarn0 = document.querySelector('#crs-ov-heights')?.textContent || '';
      const hs = hRow().querySelector('.crs-height'); hs.value = 'ELL'; hs.dispatchEvent(new Event('change'));
      out.hWarn = document.querySelector('#crs-ov-heights')?.textContent || '';
      const hs2 = hRow().querySelector('.crs-height'); hs2.value = ''; hs2.dispatchEvent(new Event('change'));
      out.hCloud = c.heightSys;
      // #229: two more display systems; a spot measurement lists its coordinates in them too
      for (const [i, code] of [[0, 'EPSG:25833'], [1, 'EPSG:3035']]) {
        const s = document.querySelector(`#crs-ov-display${i}`);
        s.value = code; s.dispatchEvent(new Event('change'));
        await new Promise((r) => setTimeout(r, 50));
      }
      const ex = document.querySelector('#crs-ov-export');
      ex.value = 'EPSG:3035'; ex.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 50));
      const v = window.onlineIfc.viewer, ms = window.onlineIfc.measure;
      out.display = v.displayCrs.join();
      out.exportCrs = v.exportCrs;
      const ref = v.models[0], P = ref.getBox().getCenter(v.camera.position.clone()), ifc = v.toIfc(P);
      const fake = { type: 'spot', points: [P], info: { ifc, map: ref.toMap(ifc) } };
      ms.items.push(fake);
      const lines = ms.rows().at(-1).lines;
      ms.items.splice(ms.items.indexOf(fake), 1);
      const num = (re) => +String(lines.find(([k]) => re.test(k))?.[1] ?? 'x').replace(/[^\d.-]/g, '');
      out.spot = { e: num(/^Easting$/), e33: num(/^Easting · EPSG:25833$/), n3035: num(/^Northing · EPSG:3035$/) };
      d.close();
      return out;
    });
    const c2b = await crsCheck();
    check('height system per source: read from the IFC, a warning when sources differ (#230)', ov.hIfc === 'DVR90' && !/Ellipsoidal/.test(ov.hWarn0) && /DVR90/.test(ov.hWarn) && /Ellipsoidal/.test(ov.hWarn) && ov.hCloud === null, JSON.stringify({ hIfc: ov.hIfc, hWarn0: ov.hWarn0, hWarn: ov.hWarn, hCloud: ov.hCloud }));
    check('coordinate system overview: project system in the status bar, sources listed, several changed at once (#219)',
      /UTM zone 33N/.test(ov.chip) && ov.open && /model/.test(ov.kinds) && /cloud/.test(ov.kinds) && ov.bulk === 'EPSG:25832' && ov.back === 'EPSG:25833' && c2b.near < 0.002, JSON.stringify(ov));
    check('coordinate system overview: every select named, system names get the room and a tooltip', ov.unnamed === 0 && ov.sysFits === true, JSON.stringify({ unnamed: ov.unnamed, sysFits: ov.sysFits }));
    check('extra display systems: a spot measurement also gives its coordinates in them (#229)',
      ov.display === 'EPSG:25833,EPSG:3035' && Number.isFinite(ov.spot.e33) && Math.abs(ov.spot.e33 - ov.spot.e) > 1000 && ov.spot.n3035 > 3e6, JSON.stringify({ display: ov.display, spot: ov.spot }));
    const c3 = await page2.evaluate(async () => {
      const { viewer: v, projects: pm } = window.onlineIfc;
      await pm.saveNow();
      const id = pm.current.id;
      await pm.close();
      await pm.open(id);
      const shown = v.displayCrs.join(), exp = v.exportCrs;
      v.displayCrs = [];
      v.exportCrs = null;
      return { crs: v.projectCrs, shown, exp };
    });
    check('the project keeps its coordinate system, its display systems and its export system (#229)', ov.exportCrs === 'EPSG:3035' && c3.crs === 'EPSG:25833' && c3.shown === 'EPSG:25833,EPSG:3035' && c3.exp === 'EPSG:3035', JSON.stringify({ ...c3, set: ov.exportCrs }));
    // #228: a rule by file name gives a new file that does not name its system one; a hand choice is remembered
    await page2.evaluate(async () => {
      document.querySelector('#crs-chip').click();
      const d = document.querySelector('#crs-dialog');
      d.querySelector('#crs-rule-add').click();
      const row = d.querySelector('.crs-rule:last-of-type');
      const inp = row.querySelector('.crs-rule-pattern'); inp.value = 'RULE-*.ifc'; inp.dispatchEvent(new Event('change'));
      const sel = row.querySelector('select'); sel.value = 'EPSG:25833'; sel.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 50));
      d.close();
    });
    const noCrs = fs.readFileSync(path.join(FIX, 'alignment-utm33.ifc'), 'utf8').replace("IFCPROJECTEDCRS('EPSG:25833','ETRS89 / UTM zone 33N'", "IFCPROJECTEDCRS('Local grid','Local grid'");
    await page2.setInputFiles('#file-input', { name: 'rule-km1.ifc', mimeType: 'application/x-step', buffer: Buffer.from(noCrs) });
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === 'rule-km1.ifc'));
    const rule = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer, m = v.models.find((x) => x.name === 'rule-km1.ifc');
      const out = { detected: m.crsDetected, crs: m.crs, toast: [...document.querySelectorAll('.toast')].some((x) => /from a rule/.test(x.textContent)) };
      out.saved = JSON.parse(localStorage.getItem('vispecta.crsRules')).rules.map((r) => `${r.pattern}=${r.code}`).join();
      localStorage.removeItem('vispecta.crsRules');
      return out;
    });
    await page2.evaluate(() => { const v = window.onlineIfc.viewer; v.removeModel(v.models.find((x) => x.name === 'rule-km1.ifc')); });
    check('coordinate system rule by file name for a file that does not name its system (#228)', !rule.detected && rule.crs === 'EPSG:25833' && rule.saved === 'RULE-*.ifc=EPSG:25833', JSON.stringify(rule));
    // digital signatures (#348): the signed fixture is valid (RSA + ECDSA), one changed byte makes both invalid
    const signedIfc = fs.readFileSync(path.join(FIX, 'signed.ifc'));
    const tampered = Buffer.from(signedIfc); tampered[5000] ^= 1;
    await page2.setInputFiles('#file-input', [{ name: 'signed.ifc', mimeType: 'application/x-step', buffer: signedIfc }, { name: 'tampered.ifc', mimeType: 'application/x-step', buffer: tampered }]);
    await page2.waitForFunction(() => ['signed.ifc', 'tampered.ifc'].every((n) => window.onlineIfc.viewer.models.some((m) => m.name === n)));
    const sig = await page2.evaluate(async () => {
      const v = window.onlineIfc.viewer, st = (n) => v.models.find((m) => m.name === n);
      const card = [...document.querySelectorAll('.model-card')].find((c) => c.querySelector('.card-name')?.title === 'signed.ifc');
      if (!card.querySelector('.card-body')) card.querySelector('.mg-caret').click();
      await new Promise((r) => setTimeout(r, 50));
      const c2 = [...document.querySelectorAll('.model-card')].find((c) => c.querySelector('.card-name')?.title === 'signed.ifc');
      const out = { signed: st('signed.ifc').signatures?.map((s) => s.status).join(), tampered: st('tampered.ifc').signatures?.map((s) => s.status).join(),
        unsigned: st('01-Alignment.ifc').signatures, truncated: st('signed.ifc').truncated, rows: [...c2.querySelectorAll('.sig-row')].map((r) => r.textContent).join('|') };
      for (const n of ['signed.ifc', 'tampered.ifc']) v.removeModel(st(n));
      return out;
    });
    check('digital signatures: valid, invalid after one changed byte, none when unsigned (#348)', sig.signed === 'valid,valid' && sig.tampered === 'invalid,invalid' && sig.unsigned === null && !sig.truncated && /Valid.*RSA test signer.*\|Valid.*EC test signer/.test(sig.rows), JSON.stringify(sig));
    // country filter: one country's systems plus Europe-wide, worldwide and added; the chosen one stays
    const cf = await page2.evaluate(async () => {
      document.querySelector('#crs-chip').click();
      const groups = () => [...document.querySelectorAll('#crs-ov-project optgroup')].map((g) => g.label).join('|');
      const all = groups();
      const c = document.querySelector('#crs-ov-country'); c.value = 'se'; c.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 50));
      const se = groups(), keeps = document.querySelector('#crs-ov-project').value, n = document.querySelectorAll('#crs-ov-project option[value="EPSG:3006"]').length;
      const saved = localStorage.getItem('vispecta.crs.country');
      const c2 = document.querySelector('#crs-ov-country'); c2.value = ''; c2.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 50));
      const back = groups() === all;
      document.querySelector('#crs-dialog').close();
      return { all, se, keeps, n, saved, back };
    });
    check('coordinate system lists filter by country', cf.se.split('|').length === 4 && cf.all.split('|').length > 10 && cf.keeps === 'EPSG:25833' && cf.n === 1 && cf.saved === 'se' && cf.back, JSON.stringify(cf));
    // LandXML in UTM 33N (the exported terrain, converted here) lands on the terrain
    const tr = proj4('+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs', '+proj=utm +zone=33 +ellps=GRS80 +units=m +no_defs');
    const lx33 = lxml.replace(/<CoordinateSystem[^>]*\/>/, '<CoordinateSystem name="ETRS89 / UTM zone 33N" epsgCode="25833"/>')
      .replace(/<P id="(\d+)">([-\d.]+) ([-\d.]+) ([-\d.]+)<\/P>/g, (_, id, n, e, z) => { const [x, y] = tr.forward([+e, +n]); return `<P id="${id}">${y.toFixed(4)} ${x.toFixed(4)} ${z}</P>`; });
    const nBefore = await page2.evaluate(() => window.onlineIfc.viewer.models.length);
    await page2.setInputFiles('#file-input', { name: 'terrain-utm33.xml', mimeType: 'application/xml', buffer: Buffer.from(lx33) });
    await page2.waitForFunction((n) => window.onlineIfc.viewer.models.length === n + 1, nBefore);
    await idle(page2);
    const lxd = await page2.evaluate(() => {
      const v = window.onlineIfc.viewer;
      const a = v.models.find((m) => m.name === '08-Terrain.ifc'), b = v.models.at(-1);
      const A = a.getBox(), B = b.getBox();
      return { name: b.name, d: Math.max(A.min.distanceTo(B.min), A.max.distanceTo(B.max)) };
    });
    check('LandXML in UTM 33N converted onto the terrain', lxd.d < 0.01, `${lxd.name}: box within ${(lxd.d * 1000).toFixed(1)} mm`);
    // #153: autosave of an edited model keeps one copy: the copy it replaces is deleted once no
    // project uses it; a copy that another project still uses is kept
    const copies = await page2.evaluate(async () => {
      const { projects, viewer } = window.onlineIfc;
      const flush = async () => { while (projects.saving) await projects.saving; await projects.saveNow(); while (projects.saving) await projects.saving; };
      const db = await new Promise((res, rej) => { const q = indexedDB.open('onlineifc'); q.onsuccess = () => res(q.result); q.onerror = rej; });
      const req = (store, mode, fn) => new Promise((res, rej) => { const q = fn(db.transaction(store, mode).objectStore(store)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const stored = () => req('files', 'readonly', (s) => s.getAllKeys());
      await flush();
      const m = viewer.models.find((x) => x.name === '07-Cables.ifc');
      const k0 = projects.keys.get(m);
      // another project that uses the file as it was opened
      await req('projects', 'readwrite', (s) => s.put({ id: 'smoke-153', name: 'smoke-153', created: 0, modified: 0, files: [{ key: k0, name: m.name }] }));
      const id = [...m.elementIds][0];
      const before = new Set(await stored());
      m.setAttribute(id, 'Name', 'smoke 153 a');
      await flush();
      const k1 = projects.keys.get(m);
      m.setAttribute(id, 'Name', 'smoke 153 bb');
      await flush();
      const k2 = projects.keys.get(m);
      const after = new Set(await stored());
      await req('projects', 'readwrite', (s) => s.delete('smoke-153'));
      db.close();
      const added = [...after].filter((k) => !before.has(k));
      return { distinct: new Set([k0, k1, k2]).size === 3, added: added.length, newest: after.has(k2), between: after.has(k1), original: after.has(k0) };
    });
    check('autosave keeps one copy of an edited model; a copy another project uses stays (#153)', copies.distinct && copies.added === 1 && copies.newest && !copies.between && copies.original, JSON.stringify(copies));
    // #149: merge with "replace the source models": when the merged model cannot be opened, the
    // source models stay and the merged file is downloaded; when it opens, they are replaced
    const mergeRun = async (fileName, fail) => {
      const picked = await page2.evaluate(({ fileName, fail }) => {
        const { viewer, projects } = window.onlineIfc;
        const a = viewer.models.find((x) => x.name === '07-Cables.ifc');
        const b = viewer.models.find((x) => x !== a && x.getBytes && +x.shownLengthScale.toPrecision(6) === +a.shownLengthScale.toPrecision(6) && x.schema === a.schema && !x.terrain);
        if (fail) {
          // the merged model fails to open (as when memory runs out)
          projects.geometryCacheFor = () => { delete projects.geometryCacheFor; window.__mergeFailed = true; throw new Error('simulated: out of memory'); };
        }
        document.querySelector('[data-action="merge"]').click();
        for (const i of document.querySelectorAll('#merge-models input')) i.checked = +i.value === a.uid || +i.value === b.uid;
        document.querySelector('#merge-name').value = fileName;
        document.querySelector('#merge-replace').checked = true;
        document.querySelector('#merge-download').checked = false;
        return { a: a.uid, b: b.uid, n: viewer.models.length };
      }, { fileName, fail });
      return picked;
    };
    const mFail = await mergeRun('merge-fail.ifc', true);
    const [mergeDl] = await Promise.all([page2.waitForEvent('download'), page2.evaluate(() => document.querySelector('[data-action="merge-run"]').click())]);
    await page2.waitForFunction(() => window.__toasts.some((x) => /merge-fail\.ifc could not be opened/.test(x)));
    await idle(page2);
    const afterFail = await page2.evaluate(({ a, b }) => {
      const { viewer, projects } = window.onlineIfc;
      return { simulated: !!window.__mergeFailed, sources: [a, b].every((u) => viewer.models.some((m) => m.uid === u)), merged: viewer.models.some((m) => m.name === 'merge-fail.ifc'), keys: [a, b].every((u) => projects.keys.has(viewer.models.find((m) => m.uid === u))), n: viewer.models.length };
    }, mFail);
    const mOk = await mergeRun('merge-ok.ifc', false);
    await page2.evaluate(() => document.querySelector('[data-action="merge-run"]').click());
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.some((m) => m.name === 'merge-ok.ifc'), null, { timeout: 60000 });
    await idle(page2);
    const afterOk = await page2.evaluate(({ a, b }) => ({ sources: [a, b].filter((u) => window.onlineIfc.viewer.models.some((m) => m.uid === u)).length, n: window.onlineIfc.viewer.models.length }), mOk);
    check('merge "replace": a merged model that fails to open keeps the source models and is downloaded; one that opens replaces them (#149)',
      afterFail.simulated && afterFail.sources && afterFail.keys && !afterFail.merged && afterFail.n === mFail.n && mergeDl.suggestedFilename() === 'merge-fail.ifc' && afterOk.sources === 0 && afterOk.n === mOk.n - 1,
      JSON.stringify({ afterFail, afterOk, download: mergeDl.suggestedFilename() }));
    // #326: Move model … on a model card moves the model, its box and its alignments; undo puts it back
    const mvName = await page2.evaluate(() => {
      const ms = window.onlineIfc.viewer.models.filter((x) => !x.terrain && !x.getBox().isEmpty()), m = ms.find((x) => x.alignments?.length) || ms[0];
      const card = [...document.querySelectorAll('.model-card')].find((c) => c.querySelector('.card-name')?.title === m.name);
      if (!card.classList.contains('open')) card.querySelector('.mg-caret').click();
      return m.name;
    });
    const mvState = () => page2.evaluate((name) => {
      const { viewer } = window.onlineIfc, m = viewer.models.find((x) => x.name === name);
      const c = viewer.toIfc(m.getBox().getCenter(new viewer.camera.position.constructor()));
      return { x: c.x, y: c.y, z: c.z, al: m.alignments?.[0]?.poly[0] || null, badge: !!document.querySelector('.move-badge'), move: m.move };
    }, mvName);
    const mv0 = await mvState();
    await page2.evaluate((name) => [...document.querySelectorAll('.model-card')].find((c) => c.querySelector('.card-name')?.title === name).querySelector('.move-btn').click(), mvName);
    await page2.fill('#mv-dx', '10');
    await page2.fill('#mv-dz', '-2');
    await page2.click('#mv-apply');
    await idle(page2);
    const mv1 = await mvState();
    await page2.evaluate(() => window.onlineIfc.history.commit());
    await page2.click('#undo-btn');
    await idle(page2);
    const mv2 = await mvState();
    const mvNear = (a, b) => Math.abs(a - b) < 1e-3;
    check('Move model: the model, its box and its alignment move by ΔX/ΔZ, the card says so, and undo puts it back (#326)',
      mvNear(mv1.x - mv0.x, 10) && mvNear(mv1.y, mv0.y) && mvNear(mv1.z - mv0.z, -2) && mv1.badge && (!mv0.al || mvNear(mv1.al[0] - mv0.al[0], 10))
        && mvNear(mv2.x, mv0.x) && mvNear(mv2.z, mv0.z) && !mv2.move && !mv2.badge,
      JSON.stringify({ mv0, mv1, mv2 }));
    // #331: change of class – a sign becomes a proxy, the proxy an IfcSignal (VISUAL), read back from
    // the file; undo goes back one class at a time
    const rcName = await page2.evaluate(() => {
      const { viewer, state } = window.onlineIfc;
      const m = viewer.models.find((x) => [...(x.elementIds || [])].some((i) => x.typeName(i) === 'IfcSign'));
      const id = [...m.elementIds].find((i) => m.typeName(i) === 'IfcSign');
      state.selection.clear(); state.selection.set(m, new Set([id])); state.active = null; // the edit form is open without an active element
      viewer.dispatchEvent(new Event('selectionchanged'));
      window.__rc = { name: m.name, id };
      if (!state.editMode) document.querySelector('[data-action="toggle-edit"]').click();
      return m.name;
    });
    const rcRead = () => page2.evaluate(async () => {
      const { viewer } = window.onlineIfc;
      const m = viewer.models.find((x) => x.name === window.__rc.name);
      const txt = new TextDecoder().decode(await m.getBytes());
      const rec = txt.split('\n').find((l) => l.startsWith(`#${window.__rc.id}=`)) || '';
      return { cls: m.typeName(window.__rc.id), rec: rec.replace(/\((.*)\)/, (a, b) => `(…${b.slice(-14)})`), n: viewer.models.length, changes: m.changes.length };
    });
    const rcTo = async (cls, pdt = '') => {
      await page2.click('#reclass-btn');
      await page2.fill('#rc-class', cls);
      await page2.dispatchEvent('#rc-class', 'input');
      if (pdt) await page2.selectOption('#rc-pdt', pdt);
      await page2.click('#rc-run');
      await page2.waitForFunction((c) => window.onlineIfc.viewer.models.find((x) => x.name === window.__rc.name)?.typeName(window.__rc.id) === c, cls, { timeout: 60000 });
      await idle(page2);
    };
    const rc0 = await rcRead();
    await rcTo('IfcBuildingElementProxy');
    const rc1 = await rcRead();
    await rcTo('IfcSignal', 'VISUAL');
    const rc2 = await rcRead();
    await page2.evaluate(() => window.onlineIfc.history.commit());
    await page2.click('#undo-btn');
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.find((x) => x.name === window.__rc.name)?.typeName(window.__rc.id) === 'IfcBuildingElementProxy', null, { timeout: 60000 });
    await idle(page2);
    const rc3 = await rcRead();
    await page2.click('#undo-btn');
    await page2.waitForFunction(() => window.onlineIfc.viewer.models.find((x) => x.name === window.__rc.name)?.typeName(window.__rc.id) === 'IfcSign', null, { timeout: 60000 });
    await idle(page2);
    const rc4 = await rcRead();
    await page2.evaluate(() => { const { state } = window.onlineIfc; if (state.editMode) document.querySelector('[data-action="toggle-edit"]').click(); state.selection.clear(); state.active = null; });
    check('Change class: a sign becomes a proxy and then an IfcSignal (VISUAL) in the file, and undo goes back step by step (#331)',
      rc0.cls === 'IfcSign' && rc1.cls === 'IfcBuildingElementProxy' && /=IFCBUILDINGELEMENTPROXY\(/.test(rc1.rec)
        && rc2.cls === 'IfcSignal' && /=IFCSIGNAL\(.*\.VISUAL\.\);$/.test(rc2.rec) && rc2.n === rc0.n && rc2.changes === rc0.changes + 2
        && rc3.cls === 'IfcBuildingElementProxy' && rc4.cls === 'IfcSign' && /=IFCSIGN\(/.test(rc4.rec),
      JSON.stringify({ rcName, rc0, rc1, rc2, rc3, rc4 }));
    // #331: properties by rule – in Node the template parses, bad rows are named, wildcards match; on
    // the sample a CSV writes a property and an attribute on every sign, and one undo takes both back
    {
      const tpl = parseRules(parseCsv(templateCsv()));
      const bad = parseRules(parseCsv('Class;Property set;Property;Value;Kind\r\nIfcWall;P;;1;\r\nIfcWall;P;X;1;colour\r\nIfcWall;;Height;1;\r\n;;Tag;T1;\r\n'));
      const idx = { data: new Map([[1, { 'attr:Class': 'IfcSignal', 'attr:Name': 'Mast 12' }], [2, { 'attr:Class': 'IfcSign', 'attr:Name': 'Board', 'pset:P.S': 'EXISTING' }]]) };
      const m = matchRules(parseRules([['Class', 'Name', 'If property', 'If value', 'Property', 'Value'], ['ifcsign*', 'mast ??', '', '', 'Tag', 'x'], ['*', '', 'P.S', 'EXIST*', 'Tag', 'y'], ['', '', 'P.S', '', 'Tag', 'z']]).rules, idx);
      const dec = matchRules(parseRules([['If property', 'If value', 'Property', 'Value'], ['P.L', '12,5', 'Tag', 'x']]).rules, { data: new Map([[1, { 'pset:P.L': 12.5 }], [2, { 'pset:P.L': 125 }]]) });
      check('Rule table: "If value" 12,5 (decimal comma) matches the number 12.5', dec[0][1].join() === '1', JSON.stringify(dec[0][1]));
      check('Rule table: the template parses, bad rows are named by row number, class/name/property wildcards match (#331)',
        tpl.rules.length === 3 && !tpl.errors.length && bad.errors.map((e) => `${e.row}:${e.key}`).join() === '2:noProp,3:kind,4:attr' && bad.rules.length === 1
          && m.map(([, ids]) => ids.join('+')).join() === '1,2,2', JSON.stringify({ tpl: tpl.errors, bad: bad.errors, m: m.map(([, ids]) => ids) }));
      // a CSV saved by Excel as "CSV (semicolon delimited)" is Windows-1252, not UTF-8: æ ø å are kept
      const ansi = await readCsvText(new Blob([Uint8Array.from([0x48, 0xf8, 0x6a, 0x65, 0x3b, 0xc6, 0xe5])]));
      const utf8 = await readCsvText(new Blob(['\uFEFFHøje;Æå']));
      check('CSV files read as UTF-8 or, from Excel, as Windows-1252', ansi === 'Høje;Æå' && utf8 === 'Høje;Æå', JSON.stringify({ ansi, utf8 }));
      const signs = await page2.evaluate(() => window.onlineIfc.viewer.models.reduce((n, m) => n + [...(m.elementIds || [])].filter((i) => m.typeName(i) === 'IfcSign').length, 0));
      await page2.evaluate(() => document.querySelector('[data-action="rules"]').click());
      await page2.setInputFiles('#rules-file', { name: 'rules.csv', mimeType: 'text/csv', buffer: Buffer.from('Class;Name;If property;If value;Property set;Property;Value;Kind\r\nIfcSign;*;;;Pset_Smoke;Checked;yes;text\r\nIfcSign;;;;;Description;smoke rule;\r\nIfcSign;;;;Pset_Smoke;Height;abc;number\r\n') });
      await page2.waitForFunction(() => document.querySelectorAll('#rules-dialog tbody tr').length === 2 && !document.querySelector('#rules-run').disabled, null, { timeout: 120000 });
      const counts = await page2.evaluate(() => [...document.querySelectorAll('#rules-dialog tbody td.num')].map((td) => td.textContent));
      // a value that is not of its kind is named before Run, and its row is not applied
      const badValue = await page2.evaluate(() => [...document.querySelectorAll('#rules-errors li')].map((li) => li.textContent).join(' | '));
      check('Rule table: a value that is not of its kind is named by its row before Run', /^Row 4: .*abc/.test(badValue), badValue);
      await page2.click('#rules-run');
      await idle(page2);
      const ruleRead = () => page2.evaluate(async () => {
        const out = [];
        for (const m of window.onlineIfc.viewer.models) {
          if (!m.buildPropertyIndex || !m.elementIds?.size) continue;
          const ix = await m.buildPropertyIndex();
          for (const [id, o] of ix.data) if (o['attr:Class'] === 'IfcSign') out.push(`${o['pset:Pset_Smoke.Checked'] || ''}|${o['attr:Description'] === 'smoke rule'}|${id > 0}`);
        }
        return out;
      });
      const r1 = await ruleRead();
      await page2.evaluate(() => window.onlineIfc.history.commit());
      await page2.click('#undo-btn');
      await idle(page2);
      const r2 = await ruleRead();
      check('Rule table: a CSV writes a property and an attribute on every sign, and one undo takes both back (#331)',
        signs > 0 && counts.join() === `${signs},${signs}` && r1.length === signs && r1.every((x) => x === 'yes|true|true') && r2.length === signs && r2.every((x) => x === '|false|true'),
        JSON.stringify({ signs, counts, r1: r1.slice(0, 3), r2: r2.slice(0, 3) }));
    }
    // #162: the menus open on top of the 3D view, also when the toolbar scrolls sideways (its fade
    // was a mask, which hid the menus below the bar); at a laptop width (no scrolling now) and a phone width
    const menusOnTop = [];
    for (const [width, height] of [[1280, 800], [390, 800]]) {
      await page2.setViewportSize({ width, height });
      // below 1970 px the bar is icon-only and fits at 1280 px; only the phone width scrolls
      if (width < 900) await page2.waitForFunction(() => document.querySelector('header.toolbar').classList.contains('more-right'));
      for (const name of await page2.$$eval('.menu-btn', (bs) => bs.filter((b) => b.offsetParent).map((b) => b.dataset.menu))) {
        await page2.evaluate((n) => document.querySelector(`.menu-btn[data-menu="${n}"]`).scrollIntoView({ inline: 'nearest' }), name);
        await page2.click(`.menu-btn[data-menu="${name}"]`);
        const hit = await page2.evaluate((n) => {
          const p = document.querySelector(`.menu-pop[data-pop="${n}"]`);
          if (p.hidden) return 'closed';
          if (p.closest('header.toolbar')) return 'inside the scrolling toolbar (Safari clips it there)';
          const r = p.getBoundingClientRect(), i = 16;
          const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + i, r.top + i], [r.right - i, r.top + i], [r.left + i, r.bottom - i], [r.right - i, r.bottom - i]];
          for (const el of document.querySelectorAll('.toast')) el.remove(); // messages may lie over the menu on purpose
          const off = pts.map(([x, y]) => document.elementFromPoint(x, y)).find((e) => !p.contains(e));
          return off === undefined ? 'ok' : `under ${off?.tagName}.${off?.className}`;
        }, name);
        menusOnTop.push(`${width}:${name}:${hit}`);
        await page2.evaluate(() => { for (const p of document.querySelectorAll('.menu-pop')) p.hidden = true; for (const b of document.querySelectorAll('.menu-btn.open')) b.classList.remove('open'); });
      }
    }
    const phoneBar = await page2.evaluate(() => ({ more: !!document.querySelector('.menu-btn[data-menu="more"]').offsetParent, theme: !!document.querySelector('#theme-btn').offsetParent,
      items: [...document.querySelectorAll('[data-pop="more"] [data-action]')].map((b) => b.dataset.action).join() }));
    check('phone: theme, settings, screenshot, help and about share one ⋯ menu', phoneBar.more && !phoneBar.theme && phoneBar.items === 'theme,settings,screenshot,help,about', JSON.stringify(phoneBar));
    check('every toolbar menu opens on top of the 3D view, also when the toolbar scrolls (#162)', menusOnTop.length >= 8 && menusOnTop.every((x) => x.endsWith(':ok')), menusOnTop.filter((x) => !x.endsWith(':ok')).join(', ') || `${menusOnTop.length} menus`);
    await page2.context().close();

    // ---------------------------------------------------------------- the about page's live 3D hero
    const ctxA = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const pa = await ctxA.newPage();
    pa.on('pageerror', (e) => errors.push(`about pageerror: ${e.message}`));
    pa.on('console', (m) => { if (m.type() === 'error') errors.push(`about console: ${m.text()}`); });
    await pa.goto(`${base}/about/`);
    await pa.waitForSelector('#hero-3d.is-live', { timeout: 60000 });
    const hero = await pa.evaluate(async () => {
      const fig = document.getElementById('hero-3d'), h = fig.hero;
      h.pause(); h.station(12205);
      const card = fig.querySelector('.sec-card canvas'), c = card.getContext('2d').getImageData(0, 0, card.width, card.height).data;
      let inked = 0; for (let i = 3; i < c.length; i += 4) if (c[i] > 0) inked++;
      const btn = fig.querySelector('.hero-pause');
      return { segments: h.segments(), inked, station: fig.querySelector('.sec-st').textContent, pressed: btn.getAttribute('aria-pressed'), label: btn.getAttribute('aria-label') };
    });
    check('about page: the 3D hero runs and cuts the model live', hero.segments > 100 && hero.inked > 500 && hero.station === '12+205.0', JSON.stringify(hero));
    await pa.selectOption('#lang', 'da');
    const heroDa = await pa.evaluate(() => ({ label: document.querySelector('.hero-pause').getAttribute('aria-label'), title: document.querySelector('.sec-title').textContent, alt: document.querySelector('.hero-poster').alt }));
    check('about page: pause button and hero texts follow the language', hero.pressed === 'true' && heroDa.label === 'Afspil animationen' && heroDa.title === 'Tværsnit' && /broen/.test(heroDa.alt), JSON.stringify(heroDa));
    await pa.evaluate(fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8'));
    const axeHero = await pa.evaluate(async () => {
      const res = await window.axe.run({ include: [['.hero']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target.join(' ')}`);
    });
    check('about page hero: no serious WCAG 2.2 AA violations (axe-core)', axeHero.length === 0, axeHero.slice(0, 3).join(' | '));
    await ctxA.close();
    // with reduced motion the poster stays, and the 3D code is not even loaded
    const ctxR = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
    const pr = await ctxR.newPage();
    const loaded = [];
    pr.on('request', (r) => loaded.push(r.url()));
    await pr.goto(`${base}/about/`);
    await pr.waitForTimeout(1500);
    const still = await pr.evaluate(() => ({ canvas: !!document.querySelector('.hero-canvas'), poster: document.querySelector('.hero-poster').complete && document.querySelector('.hero-poster').naturalWidth > 0 }));
    check('about page with reduced motion: the poster, no 3D', !still.canvas && still.poster && !loaded.some((u) => /hero\.js|rail\.bin/.test(u)), JSON.stringify(still));
    await ctxR.close();

    // ---------------------------------------------------------------- a first visit follows the browser's language
    // (nynorsk and "no" are shown in Norwegian bokmål), in the app and on the about page
    const ctxL = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'nn-NO', reducedMotion: 'reduce' });
    const pl = await ctxL.newPage();
    pl.on('pageerror', (e) => errors.push(`nn pageerror: ${e.message}`));
    pl.on('console', (m) => { if (m.type() === 'error') errors.push(`nn console: ${m.text()}`); });
    await pl.goto(`${base}/?app`);
    await pl.waitForFunction(() => window.onlineIfc?.viewer);
    const appNb = await pl.evaluate(() => ({ lang: document.documentElement.lang, open: document.querySelector('[data-i18n="tb.open"]').textContent, sel: document.querySelector('#lang-select').value }));
    await pl.goto(`${base}/about/`);
    const aboutNb = await pl.evaluate(() => ({ lang: document.documentElement.lang, sel: document.querySelector('#lang').value, langs: document.querySelector('[data-t="g8.t"]').textContent }));
    check('first visit in the browser language: nynorsk gets Norwegian bokmål (app and about page)',
      appNb.lang === 'nb' && appNb.open === 'Åpne IFC' && appNb.sel === 'nb' && aboutNb.lang === 'nb' && aboutNb.sel === 'nb' && aboutNb.langs === 'Ni språk',
      JSON.stringify({ appNb, aboutNb }));
    await ctxL.close();
  } catch (e) {
    check('smoke test ran to the end', false, e.message.split('\n')[0]);
  } finally {
    await browser.close();
    server.close();
  }
  // errors that are expected: the bad files (IFC, the BCF "zip bomb") are logged by the loaders on purpose
  const unexpected = errors.filter((e) => !/empty\.ifc|notes\.ifc|cut-off\.ifc|not an IFC file|ISO-10303-21|snapshot\.png: too large|simulated: out of memory|stand-in crash|Broken COPC hierarchy|\.ifc files: put one model|not ifcXML of IFC2X3/i.test(e));
  check('no page errors and no console errors', unexpected.length === 0, unexpected.slice(0, 5).join(' | '));
  console.log(`\n${failed ? 'FAILED' : 'OK'} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
