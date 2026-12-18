import { unzipSync, strFromU8 } from "fflate";

/**
 * Server-side model readers for upload-to-buy custom prints. They turn STL, OBJ and 3MF
 * files into a triangle soup (x,y,z per vertex, millimetres) for analyzeTriangles(), so the
 * price is always computed from the stored file and never taken from the browser.
 * Pure and dependency-light (fflate for 3MF zips); unit tested in custom-print.test.ts.
 */

export class ModelParseError extends Error {}

/** Refuse meshes bigger than this: they are quoted manually instead. */
export const MAX_TRIANGLES = 2_000_000;
/** 3MF is a zip: refuse models that expand beyond this (zip bombs). */
const MAX_UNZIPPED_BYTES = 400 * 1024 * 1024;

function tooMany(n: number) {
  if (n > MAX_TRIANGLES) throw new ModelParseError("TOO_COMPLEX");
}

// ── STL ─────────────────────────────────────────────────────────────────────
export function parseStl(buf: Uint8Array): Float32Array {
  if (buf.length >= 84) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const count = view.getUint32(80, true);
    if (84 + count * 50 === buf.length) {
      tooMany(count);
      const out = new Float32Array(count * 9);
      for (let t = 0; t < count; t++) {
        const o = 84 + t * 50 + 12; // skip the normal
        for (let k = 0; k < 9; k++) out[t * 9 + k] = view.getFloat32(o + k * 4, true);
      }
      return out;
    }
  }
  // ASCII STL: every "vertex x y z" line, three per facet.
  const text = strFromU8(buf);
  if (!/^\s*solid/i.test(text)) throw new ModelParseError("This doesn't look like a valid STL file.");
  const nums: number[] = [];
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    nums.push(+m[1], +m[2], +m[3]);
    if (nums.length % 9 === 0) tooMany(nums.length / 9);
  }
  return finite(Float32Array.from(nums.slice(0, nums.length - (nums.length % 9))));
}

// ── OBJ ─────────────────────────────────────────────────────────────────────
export function parseObj(text: string): Float32Array {
  const verts: number[] = [];
  const out: number[] = [];
  const idx = (token: string, count: number) => {
    const i = parseInt(token.split("/")[0], 10);
    if (!Number.isFinite(i) || i === 0) return -1;
    const k = i < 0 ? count + i : i - 1;
    return k >= 0 && k < count ? k : -1;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("v ")) {
      const p = line.slice(2).trim().split(/\s+/).map(Number);
      verts.push(p[0], p[1], p[2]);
    } else if (line.startsWith("f ")) {
      const count = verts.length / 3;
      const f = line.slice(2).trim().split(/\s+/).map((t) => idx(t, count));
      if (f.some((k) => k < 0)) continue;
      // Polygons are fanned into triangles.
      for (let i = 1; i + 1 < f.length; i++) {
        for (const k of [f[0], f[i], f[i + 1]]) out.push(verts[k * 3], verts[k * 3 + 1], verts[k * 3 + 2]);
      }
      tooMany(out.length / 9);
    }
  }
  return finite(Float32Array.from(out));
}

// ── 3MF ─────────────────────────────────────────────────────────────────────
const UNIT_MM: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

type Mat = number[]; // 3×4 affine, row-major: [m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32] as in the 3MF spec
const IDENTITY: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function parseTransform(s: string | undefined): Mat {
  if (!s) return IDENTITY;
  const n = s.trim().split(/\s+/).map(Number);
  return n.length === 12 && n.every(Number.isFinite) ? n : IDENTITY;
}
/** a then b (3MF uses row vectors: p' = p · M). */
function compose(a: Mat, b: Mat): Mat {
  const r = new Array(12).fill(0);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      let v = row === 3 ? b[9 + col] : 0;
      for (let k = 0; k < 3; k++) v += a[row * 3 + k] * b[k * 3 + col];
      r[row * 3 + col] = v;
    }
  }
  return r;
}
const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1];

type Obj3mf = { vertices: number[]; triangles: number[]; components: { id: string; transform: Mat }[] };

export function parse3mf(buf: Uint8Array): Float32Array {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(buf, {
      filter: (f) => {
        if (!/\.model$/i.test(f.name)) return false;
        total += f.originalSize;
        if (total > MAX_UNZIPPED_BYTES) throw new ModelParseError("TOO_COMPLEX");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ModelParseError) throw e;
    throw new ModelParseError("This doesn't look like a valid 3MF file.");
  }
  const names = Object.keys(files);
  const main = names.find((n) => /^\/?3D\/3dmodel\.model$/i.test(n)) ?? names[0];
  if (!main) throw new ModelParseError("The 3MF file has no 3D model inside.");

  // Objects from every model part (production extension files may hold the meshes).
  const objects = new Map<string, Obj3mf>();
  let scale = 1;
  let build: { id: string; transform: Mat }[] = [];
  for (const name of names) {
    const xml = strFromU8(files[name]);
    const modelTag = /<(?:\w+:)?model\b[^>]*>/.exec(xml)?.[0] ?? "";
    const unit = (attr(modelTag, "unit") ?? "millimeter").toLowerCase();
    const s = UNIT_MM[unit] ?? 1;
    if (name === main) scale = s;
    const objRe = /<(?:\w+:)?object\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/g;
    let om: RegExpExecArray | null;
    while ((om = objRe.exec(xml))) {
      const id = attr(` ${om[1]}`, "id");
      if (!id) continue;
      const body = om[2];
      const o: Obj3mf = { vertices: [], triangles: [], components: [] };
      const vRe = /<(?:\w+:)?vertex\b([^>]*)\/?>/g;
      let vm: RegExpExecArray | null;
      while ((vm = vRe.exec(body))) o.vertices.push(Number(attr(vm[1], "x")) * s, Number(attr(vm[1], "y")) * s, Number(attr(vm[1], "z")) * s);
      const tRe = /<(?:\w+:)?triangle\b([^>]*)\/?>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(body))) {
        o.triangles.push(Number(attr(tm[1], "v1")), Number(attr(tm[1], "v2")), Number(attr(tm[1], "v3")));
        tooMany(o.triangles.length / 3);
      }
      const cRe = /<(?:\w+:)?component\b([^>]*)\/?>/g;
      let cm: RegExpExecArray | null;
      while ((cm = cRe.exec(body))) {
        const cid = attr(cm[1], "objectid");
        if (cid) o.components.push({ id: cid, transform: parseTransform(attr(cm[1], "transform")) });
      }
      // Keep the first definition (the main model wins over parts with clashing ids).
      if (!objects.has(id) || name === main) objects.set(id, o);
    }
    if (name === main) {
      const items: typeof build = [];
      const iRe = /<(?:\w+:)?item\b([^>]*)\/?>/g;
      let im: RegExpExecArray | null;
      const buildXml = /<(?:\w+:)?build\b[\s\S]*?<\/(?:\w+:)?build>/.exec(xml)?.[0] ?? "";
      while ((im = iRe.exec(buildXml))) {
        const oid = attr(im[1], "objectid");
        if (oid) items.push({ id: oid, transform: parseTransform(attr(im[1], "transform")) });
      }
      build = items;
    }
  }
  if (!build.length) build = [...objects.keys()].map((id) => ({ id, transform: IDENTITY }));

  const out: number[] = [];
  // Transforms are in model units; translation parts need the same scale as the vertices.
  const scaled = (m: Mat): Mat => [...m.slice(0, 9), m[9] * scale, m[10] * scale, m[11] * scale];
  const emit = (id: string, m: Mat, depth: number) => {
    const o = objects.get(id);
    if (!o || depth > 16) return;
    const v = o.vertices;
    for (let t = 0; t < o.triangles.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const i = o.triangles[t + k];
        if (!Number.isInteger(i) || i < 0 || i * 3 + 2 >= v.length) continue;
        const x = v[i * 3], y = v[i * 3 + 1], z = v[i * 3 + 2];
        out.push(x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]);
      }
      tooMany(out.length / 9);
    }
    for (const c of o.components) emit(c.id, compose(scaled(c.transform), m), depth + 1);
  };
  for (const item of build) emit(item.id, scaled(item.transform), 0);
  return finite(Float32Array.from(out.slice(0, out.length - (out.length % 9))));
}

function finite(a: Float32Array): Float32Array {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) throw new ModelParseError("The model contains invalid coordinates.");
  if (a.length < 9) throw new ModelParseError("No 3D geometry was found in the file.");
  return a;
}

export function parseModel(ext: string, buf: Uint8Array): Float32Array {
  if (ext === "stl") return parseStl(buf);
  if (ext === "obj") return parseObj(strFromU8(buf));
  if (ext === "3mf") return parse3mf(buf);
  throw new ModelParseError("Unsupported format.");
}
