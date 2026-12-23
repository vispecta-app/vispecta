// 3D PDF (#349): the U3D model on an A4 landscape page with a title, the current view as the
// default 3D view and a hint for readers that show no 3D. Only Adobe Acrobat (Reader) shows the model,
// and only once 3D content is enabled there.
import { zlibSync } from 'fflate';
import { pdfBytes, pdfStr } from './drawing.js';
import { writeU3D } from './u3d.js';

const W = 842, H = 595, M = 20, HEAD = 56;
const num = (x) => (Math.abs(x) < 1e-9 ? 0 : +x.toFixed(6));

/**
 * PDF bytes. model: {els, P, I} for writeU3D (Z up, local coordinates). view: {c2w: 12 numbers
 * (camera x right, y down, z forward, then position), co: distance to the orbit centre, fov: degrees}.
 * texts: {title, sub, hint}.
 */
export function pdf3d(model, view, texts) {
  const u3d = zlibSync(writeU3D(model), { level: 6 });
  const rect = [M, M, W - M, H - HEAD];
  const rw = rect[2] - rect[0], rh = rect[3] - rect[1];
  const font = '<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> >> >>';
  const page = `BT /F1 16 Tf ${M} ${H - 30} Td (${pdfStr(texts.title)}) Tj ET\nBT /F1 9 Tf ${M} ${H - 46} Td (${pdfStr(texts.sub)}) Tj ET\n`;
  // what readers without 3D show in the frame
  const ap = `0.6 G 0.5 w 0.25 0.25 ${rw - 0.5} ${rh - 0.5} re S\nBT /F1 11 Tf 0.3 g 16 ${rh / 2} Td (${pdfStr(texts.hint)}) Tj ET\n`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources ${font} /Contents 4 0 R /Annots [5 0 R] >>`,
    { dict: `<< /Length ${page.length} >>`, stream: page },
    `<< /Type /Annot /Subtype /3D /Rect [${rect.join(' ')}] /F 4 /P 3 0 R /Contents (${pdfStr(texts.title)}) /3DD 6 0 R /3DV 0 /3DA << /A /PO /D /PC /TB true /NP true >> /3DI true /AP << /N 8 0 R >> >>`,
    { dict: `<< /Type /3D /Subtype /U3D /VA [7 0 R] /DV 0 /Filter /FlateDecode /Length ${u3d.length} >>`, bin: u3d },
    `<< /Type /3DView /XN (Default) /IN (Default) /MS /M /C2W [${view.c2w.map(num).join(' ')}] /CO ${num(view.co)} /P << /Subtype /P /FOV ${num(view.fov)} /PS /Min >> /BG << /Type /3DBG /Subtype /SC /CS /DeviceRGB /C [1 1 1] >> /LS << /Type /3DLightingScheme /Subtype /CAD >> >>`,
    { dict: `<< /Type /XObject /Subtype /Form /BBox [0 0 ${rw} ${rh}] /Resources ${font} /Length ${ap.length} >>`, stream: ap },
  ];
  return pdfBytes(objs, texts.title, '1.6');
}
