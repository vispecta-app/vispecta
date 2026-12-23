// Offline 3D viewer (#349): the mesh export group (one Y-up mesh per element) as one HTML file that
// opens in any browser without Vispecta or a network: geometry inline, a small WebGL2 viewer with
// orbit, pick and an element list by class. The page's CSP blocks every request.

/** The mesh group from buildMeshScene (perElement, Y up) as {meta, bin}: per element its name, class,
 *  GlobalId, rgba and vertex/index counts; bin holds all positions (Float32) then all indices (Uint32). */
export function packGroup(group) {
  const els = [];
  let nv = 0, ni = 0;
  group.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position.array, i = o.geometry.index.array, c = o.material.color;
    els.push({ o, p, i, rec: { n: o.name, c: o.userData.class || '', g: o.userData.GlobalId || '', rgba: [c.r, c.g, c.b, o.material.opacity].map((x) => Math.round(x * 255)), v: p.length / 3, i: i.length } });
    nv += p.length; ni += i.length;
  });
  const bin = new ArrayBuffer(4 * (nv + ni)), P = new Float32Array(bin, 0, nv), I = new Uint32Array(bin, 4 * nv, ni);
  let ov = 0, oi = 0;
  for (const e of els) { P.set(e.p, ov); I.set(e.i, oi); ov += e.p.length; oi += e.i.length; }
  return { meta: { els: els.map((e) => e.rec), offset: group.userData.vispectaOffset || [0, 0, 0] }, bin };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** The HTML file as a Blob. texts: {title, sub, hint, fit, cls, lang}. */
export async function viewerHtml(group, texts) {
  const { meta, bin } = packGroup(group);
  const b64 = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(new Blob([bin]));
  });
  const json = JSON.stringify({ ...meta, texts }).replace(/</g, '\\u003c'); // names cannot close the script
  const head = `<!DOCTYPE html>
<html lang="${esc(texts.lang || 'en')}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Vispecta">
<title>${esc(texts.title)}</title>
<style>
html,body{margin:0;height:100%;font:14px/1.4 system-ui,sans-serif;color:#1b2430;background:#eef1f4}
body{display:grid;grid-template-columns:minmax(220px,22rem) 1fr;grid-template-rows:auto 1fr}
header{grid-column:1/3;padding:.6rem 1rem;background:#fff;border-bottom:1px solid #d5dbe1;display:flex;gap:1rem;align-items:baseline;flex-wrap:wrap}
h1{font-size:1.05rem;margin:0}header small{color:#4e5b69}
aside{overflow:auto;background:#fff;border-right:1px solid #d5dbe1;padding:.5rem}
#info{padding:.5rem;border-bottom:1px solid #d5dbe1;margin-bottom:.5rem;min-height:2.6rem;overflow-wrap:anywhere}
summary{cursor:pointer;padding:.25rem 0;font-weight:600}
aside button{display:block;width:100%;text-align:left;border:0;background:none;padding:.2rem .4rem;font:inherit;color:inherit;cursor:pointer;border-radius:4px}
aside button:hover,aside button[aria-pressed=true]{background:#dde7f3}
main{position:relative;min-height:0}canvas{width:100%;height:100%;display:block;touch-action:none}
#fit{position:absolute;right:.75rem;top:.75rem;padding:.4rem .8rem;font:inherit;border:1px solid #b9c3cd;border-radius:6px;background:#fff;cursor:pointer}
@media (max-width:640px){body{grid-template-columns:1fr;grid-template-rows:auto 55vh 1fr}main{grid-row:2}aside{grid-row:3;border-right:0}}
</style></head><body>
<header><h1>${esc(texts.title)}</h1><small>${esc(texts.sub)}</small><small>${esc(texts.hint)}</small></header>
<aside><div id="info" aria-live="polite"></div><div id="tree"></div></aside>
<main><canvas id="c"></canvas><button id="fit" type="button">${esc(texts.fit)}</button></main>
<script type="application/json" id="meta">${json}</script>
<script type="application/octet-stream" id="bin">`;
  const tail = `</script>
<script>(${runtime})();</script>
</body></html>
`;
  return new Blob([head, b64, tail], { type: 'text/html' });
}

// Runs inside the exported page: no imports and nothing from this module's scope.
/* global document, window, fetch */
function runtime() {
  const meta = JSON.parse(document.getElementById('meta').textContent);
  const cv = document.getElementById('c');
  const gl = cv.getContext('webgl2', { antialias: true });
  if (!gl) { document.getElementById('info').textContent = 'WebGL2 is not available in this browser.'; return; }
  fetch(`data:application/octet-stream;base64,${document.getElementById('bin').textContent.trim()}`).then((r) => r.arrayBuffer()).then(start);

  function start(buf) {
    const els = meta.els;
    const nv = els.reduce((s, e) => s + e.v, 0);
    const P = new Float32Array(buf, 0, nv * 3), I = new Uint32Array(buf, nv * 12);
    const col = new Uint8Array(nv * 4), ids = new Float32Array(nv);
    const opaque = [], glass = [];
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let v0 = 0, i0 = 0;
    els.forEach((e, k) => {
      e.v0 = v0;
      for (let j = v0; j < v0 + e.v; j++) {
        col.set(e.rgba, j * 4); ids[j] = k + 1;
        for (let a = 0; a < 3; a++) { const x = P[j * 3 + a]; if (x < lo[a]) lo[a] = x; if (x > hi[a]) hi[a] = x; }
      }
      const out = e.rgba[3] < 250 ? glass : opaque;
      for (let j = i0; j < i0 + e.i; j++) out.push(I[j] + v0);
      v0 += e.v; i0 += e.i;
    });
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, `#version 300 es
in vec3 p; in vec4 c; in float id; uniform mat4 mv, pr; out vec3 vp; out vec4 vc; flat out float vid;
void main(){ vec4 q = mv * vec4(p, 1.0); vp = q.xyz; vc = c; vid = id; gl_Position = pr * q; }`));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; in vec3 vp; in vec4 vc; flat in float vid; uniform float sel; uniform int pick; out vec4 o;
void main(){
  if (pick == 1) { float i = vid; o = vec4(mod(i, 256.0), mod(floor(i / 256.0), 256.0), floor(i / 65536.0), 255.0) / 255.0; return; }
  vec3 n = normalize(cross(dFdx(vp), dFdy(vp)));
  float l = 0.35 + 0.65 * abs(dot(n, normalize(vec3(0.3, 0.6, 1.0))));
  vec3 rgb = vid == sel ? mix(vc.rgb, vec3(1.0, 0.55, 0.1), 0.65) : vc.rgb;
  o = vec4(rgb * l, vid == sel ? max(vc.a, 0.8) : vc.a);
}`));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const U = (n) => gl.getUniformLocation(prog, n);
    const attr = (name, data, size, type, norm) => {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type, norm, 0, 0);
    };
    gl.bindVertexArray(gl.createVertexArray());
    attr('p', P, 3, gl.FLOAT, false); attr('c', col, 4, gl.UNSIGNED_BYTE, true); attr('id', ids, 1, gl.FLOAT, false);
    const ib = (list) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(list), gl.STATIC_DRAW); return { b, n: list.length }; };
    const parts = [ib(opaque), ib(glass)];

    // camera: orbit around a target, Y up
    const cam = { t: [0, 0, 0], d: 10, yaw: 0.8, pitch: 0.5 };
    let sel = 0, size = 1;
    const fit = (a, b) => {
      cam.t = [0, 1, 2].map((k) => (a[k] + b[k]) / 2);
      size = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 0.1);
      cam.d = size * 1.1;
      draw();
    };
    const eye = () => [cam.t[0] + cam.d * Math.cos(cam.pitch) * Math.sin(cam.yaw), cam.t[1] + cam.d * Math.sin(cam.pitch), cam.t[2] + cam.d * Math.cos(cam.pitch) * Math.cos(cam.yaw)];
    function view() {
      const e = eye(), f = cam.t.map((x, k) => x - e[k]), fl = Math.hypot(...f);
      const z = f.map((x) => -x / fl);
      let x = [z[2], 0, -z[0]]; const xl = Math.hypot(...x) || 1; x = x.map((q) => q / xl); // right = up × z
      const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      const dot = (a) => a[0] * e[0] + a[1] * e[1] + a[2] * e[2];
      return { m: [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x), -dot(y), -dot(z), 1], x, y };
    }
    function draw(pick = false) {
      const w = cv.clientWidth * devicePixelRatio | 0, h = cv.clientHeight * devicePixelRatio | 0;
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      gl.viewport(0, 0, w, h);
      const near = Math.max(cam.d - size * 2, cam.d / 1000, 0.01), far = cam.d + size * 2, f = 1 / Math.tan(0.4);
      gl.uniformMatrix4fv(U('pr'), false, [f / (w / h), 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
      gl.uniformMatrix4fv(U('mv'), false, view().m);
      gl.uniform1f(U('sel'), sel); gl.uniform1i(U('pick'), pick ? 1 : 0);
      gl.clearColor(pick ? 0 : 0.93, pick ? 0 : 0.945, pick ? 0 : 0.957, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND); gl.depthMask(true);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, parts[0].b); gl.drawElements(gl.TRIANGLES, parts[0].n, gl.UNSIGNED_INT, 0);
      if (!pick) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, parts[1].b); gl.drawElements(gl.TRIANGLES, parts[1].n, gl.UNSIGNED_INT, 0);
    }
    function pickAt(cx, cy) {
      draw(true);
      const r = cv.getBoundingClientRect(), px = new Uint8Array(4);
      gl.readPixels((cx - r.left) * devicePixelRatio | 0, (r.bottom - cy) * devicePixelRatio | 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      select(px[0] + px[1] * 256 + px[2] * 65536);
    }

    // element list by class, and the info line
    const info = document.getElementById('info'), btns = [];
    function select(k, frame = false) {
      sel = k;
      btns.forEach((b, j) => b.setAttribute('aria-pressed', String(j + 1 === k)));
      const e = els[k - 1];
      info.textContent = '';
      if (e) {
        const b = document.createElement('b'); b.textContent = e.n; info.append(b, document.createElement('br'), `${meta.texts.cls}: ${e.c}`);
        if (e.g) info.append(document.createElement('br'), `GlobalId: ${e.g}`);
        const btn = btns[k - 1]; btn.closest('details').open = true; btn.scrollIntoView({ block: 'nearest' });
        if (frame) {
          const a = [Infinity, Infinity, Infinity], b2 = [-Infinity, -Infinity, -Infinity];
          for (let j = e.v0; j < e.v0 + e.v; j++) for (let q = 0; q < 3; q++) { a[q] = Math.min(a[q], P[j * 3 + q]); b2[q] = Math.max(b2[q], P[j * 3 + q]); }
          return fit(a, b2);
        }
      }
      draw();
    }
    const byClass = new Map();
    els.forEach((e, k) => { if (!byClass.has(e.c)) byClass.set(e.c, []); byClass.get(e.c).push(k); });
    const tree = document.getElementById('tree');
    for (const [c, list] of [...byClass].sort((a, b) => a[0].localeCompare(b[0]))) {
      const d = document.createElement('details'), s = document.createElement('summary');
      s.textContent = `${c || '–'} (${list.length})`;
      d.append(s);
      for (const k of list) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = els[k].n; b.setAttribute('aria-pressed', 'false');
        b.onclick = () => select(k + 1, true);
        btns[k] = b; d.append(b);
      }
      tree.append(d);
    }

    // pointer: drag orbits, right/shift drag pans, wheel and pinch zoom, click picks
    const ptrs = new Map();
    let moved = 0, pinch = 0;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY, e.button === 2 || e.shiftKey]); moved = 0; pinch = 0; });
    cv.addEventListener('pointermove', (e) => {
      const q = ptrs.get(e.pointerId);
      if (!q) return;
      const dx = e.clientX - q[0], dy = e.clientY - q[1];
      moved += Math.abs(dx) + Math.abs(dy);
      if (ptrs.size === 2) {
        q[0] = e.clientX; q[1] = e.clientY;
        const [a, b] = [...ptrs.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) cam.d *= pinch / dist;
        pinch = dist;
      } else if (q[2]) {
        const { x, y } = view(), k = cam.d / cv.clientHeight * 0.85;
        cam.t = cam.t.map((t, j) => t - (x[j] * dx - y[j] * dy) * k);
      } else {
        cam.yaw -= dx * 0.008;
        cam.pitch = Math.max(-1.55, Math.min(1.55, cam.pitch + dy * 0.008));
      }
      q[0] = e.clientX; q[1] = e.clientY;
      draw();
    });
    const up = (e) => { if (ptrs.delete(e.pointerId) && moved < 4 && !ptrs.size) pickAt(e.clientX, e.clientY); };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', (e) => ptrs.delete(e.pointerId));
    cv.addEventListener('wheel', (e) => { e.preventDefault(); cam.d *= Math.exp(e.deltaY * 0.001); draw(); }, { passive: false });
    document.getElementById('fit').onclick = () => fit(lo, hi);
    window.addEventListener('resize', () => draw());
    window.vispectaViewer = { elements: els.length, triangles: (opaque.length + glass.length) / 3, select, pickAt };
    fit(lo, hi);
  }
}
