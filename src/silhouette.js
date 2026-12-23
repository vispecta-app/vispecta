// Silhouettes in the longitudinal profile (#296): the triangles of one element near the path, unrolled to
// (distance along, height), merged into outlines. No UI here (testable in Node).

/**
 * The outline of triangles tri = [s, z, s, z, s, z, ...] (three points each) between distances s0 and s1:
 * per step of res along, the lowest and highest height the triangles reach there, so holes inside an
 * element are filled. Returns closed polygons [[s, z], ...]; the ends follow the element, not the steps.
 */
export function envelope(tri, s0, s1, res) {
  const lo = new Map(), hi = new Map();
  let sMin = Infinity, sMax = -Infinity;
  const put = (i, z) => {
    if (!(z >= lo.get(i))) lo.set(i, z);
    if (!(z <= hi.get(i))) hi.set(i, z);
  };
  for (let k = 0; k + 5 < tri.length; k += 6) {
    const ts0 = Math.max(s0, Math.min(tri[k], tri[k + 2], tri[k + 4])), ts1 = Math.min(s1, Math.max(tri[k], tri[k + 2], tri[k + 4]));
    if (ts0 > ts1) continue;
    sMin = Math.min(sMin, ts0); sMax = Math.max(sMax, ts1);
    for (let i = Math.floor((ts0 - s0) / res); i <= Math.floor((ts1 - s0) / res); i++) {
      // the heights of the triangle inside the slab a..b: its corners there and where its edges cross a and b
      const a = s0 + i * res, b = a + res;
      for (let q = 0; q < 3; q++) {
        const sa = tri[k + q * 2], za = tri[k + q * 2 + 1], sb = tri[k + ((q + 1) % 3) * 2], zb = tri[k + ((q + 1) % 3) * 2 + 1];
        if (sa >= a && sa <= b) put(i, za);
        for (const x of [a, b]) if ((sa - x) * (sb - x) < 0) put(i, za + ((zb - za) * (x - sa)) / (sb - sa));
      }
    }
  }
  const keys = [...lo.keys()].sort((x, y) => x - y), out = [];
  for (let j = 0; j < keys.length;) {
    let e = j;
    while (e + 1 < keys.length && keys[e + 1] === keys[e] + 1) e++;
    const top = [], bot = [];
    for (let m = j; m <= e; m++) {
      const i = keys[m], a = Math.max(sMin, s0 + i * res), b = Math.min(sMax, s0 + (i + 1) * res);
      top.push([a, hi.get(i)], [b, hi.get(i)]);
      bot.push([a, lo.get(i)], [b, lo.get(i)]);
    }
    const pts = [...top, ...bot.reverse()].filter((p, n, all) => !n || p[0] !== all[n - 1][0] || p[1] !== all[n - 1][1]);
    const poly = pts.filter((p, n, all) => {
      const pr = all[(n - 1 + all.length) % all.length], nx = all[(n + 1) % all.length];
      return !(pr[1] === p[1] && nx[1] === p[1]) && !(pr[0] === p[0] && nx[0] === p[0]); // drop points inside straight runs
    });
    if (poly.length > 2) out.push(poly);
    j = e + 1;
  }
  return out;
}
