// A small XLSX writer (Office Open XML): sheets of numbers and texts, a bold first row, column
// widths. No library: the format is a zip of a few XML files (fflate is in the app already).
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { escXml as esc } from './format.js';

const col = (i) => { let s = ''; for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
const sheetName = (s, i) => (String(s).replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`);

/**
 * sheets: [{name, rows: [[cell]], widths?: [chars], required?: [bool]}]; a cell is a number, a text,
 * or null. The first row is the header (bold, frozen). A required column has a yellow header and its
 * empty cells are filled red (COBie). Returns the .xlsx as a Uint8Array.
 */
export function writeXlsx(sheets, { title = '' } = {}) {
  const files = {};
  const names = [];
  sheets.forEach((sh, i) => {
    let name = sheetName(sh.name, i);
    while (names.includes(name)) name = `${name.slice(0, 28)} ${i + 1}`;
    names.push(name);
    const req = sh.required || [];
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${col(ci)}${ri + 1}`;
      if (v === null || v === undefined || v === '') return ri > 0 && req[ci] ? `<c r="${ref}" s="3"/>` : '';
      const st = ri === 0 ? (req[ci] ? ' s="2"' : ' s="1"') : '';
      return typeof v === 'number' && Number.isFinite(v) ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    const widths = sh.widths || (sh.rows[0] || []).map((_, ci) => Math.min(60, Math.max(8, ...sh.rows.slice(0, 200).map((r) => String(r[ci] ?? '').length + 2))));
    const cols = widths.length ? `<cols>${widths.map((w, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData></worksheet>`);
  });
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  files['docProps/core.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>Vispecta</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`);
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  files['xl/styles.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF99"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf fillId="3" applyFill="1"/></cellXfs></styleSheet>`);
  return zipSync(files, { level: 6 });
}

/** The first sheet of an .xlsx as rows of texts (numbers as Excel stores them). Needs DOMParser (browser). */
export function readXlsx(bytes) {
  const files = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const xml = (name) => files[name] && new DOMParser().parseFromString(strFromU8(files[name]), 'application/xml');
  const all = (doc, tag) => [...(doc?.getElementsByTagNameNS('*', tag) || [])];
  const text = (el) => all(el, 't').map((t) => t.textContent).join('');
  const shared = all(xml('xl/sharedStrings.xml'), 'si').map(text);
  const sheet = all(xml('xl/workbook.xml'), 'sheet')[0];
  const rid = sheet && [...sheet.attributes].find((a) => a.localName === 'id' && a.prefix)?.value;
  const target = all(xml('xl/_rels/workbook.xml.rels'), 'Relationship').find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target');
  const ws = xml(target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml');
  if (!ws) throw new Error('no sheet');
  const colIndex = (ref) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const rows = [];
  for (const r of all(ws, 'row')) {
    const cells = [];
    for (const c of all(r, 'c')) {
      const tp = c.getAttribute('t'), v = all(c, 'v')[0]?.textContent ?? '';
      cells[c.getAttribute('r') ? colIndex(c.getAttribute('r')) : cells.length] = tp === 's' ? shared[+v] ?? '' : tp === 'inlineStr' ? text(c) : tp === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v;
    }
    rows[(+r.getAttribute('r') || rows.length + 1) - 1] = Array.from(cells, (x) => x ?? '');
  }
  return Array.from(rows, (x) => x || []);
}
