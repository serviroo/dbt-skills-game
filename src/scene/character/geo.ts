import * as THREE from 'three';

export type Skin = [number, number][]; // [boneIndex, weight]

/** Accumulates a skinned mesh piece by piece; indices are local to each builder. */
export class MeshBuilder {
  pos: number[] = [];
  skinI: number[] = [];
  skinW: number[] = [];
  flutter: number[] = [];
  idx: number[] = [];

  get count() {
    return this.pos.length / 3;
  }

  vert(p: THREE.Vector3, skin: Skin, flutter = 0) {
    this.pos.push(p.x, p.y, p.z);
    const s = normSkin(skin);
    if (!s.length) throw new Error("vertex without skin weights");
    for (let i = 0; i < 4; i++) {
      this.skinI.push(s[i]?.[0] ?? 0);
      this.skinW.push(s[i]?.[1] ?? 0);
    }
    this.flutter.push(flutter);
    return this.count - 1;
  }

  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.skinI, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.skinW, 4));
    g.setAttribute('aFlutter', new THREE.Float32BufferAttribute(this.flutter, 1));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

export function normSkin(skin: Skin): Skin {
  const merged = new Map<number, number>();
  for (const [b, w] of skin) if (w > 1e-4) merged.set(b, (merged.get(b) ?? 0) + w);
  const arr = [...merged.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = arr.reduce((s, [, w]) => s + w, 0) || 1;
  return arr.map(([b, w]) => [b, w / sum]);
}

export function blendSkin(a: Skin, b: Skin, t: number): Skin {
  return [...a.map(([i, w]) => [i, w * (1 - t)] as [number, number]), ...b.map(([i, w]) => [i, w * t] as [number, number])];
}

export interface Ring {
  c: THREE.Vector3; // centre
  t?: THREE.Vector3; // tangent along the loft (computed if missing)
  ref?: THREE.Vector3; // forward reference for the ellipse's z axis
  rx: number;
  rz: number;
  skin: Skin;
  dyFn?: (theta: number) => number;
  /** angle-dependent radius multiplier. theta: 0 = +x (side), PI/2 = forward. */
  shape?: (theta: number) => number;
  /** optional additive offset in ring space (x side, z forward) */
  bend?: (theta: number) => [number, number];
}

const _tmp = new THREE.Vector3();

/** Closed loft through rings. Seamless (no duplicated seam vertices) so normals stay smooth. */
export function loft(
  mb: MeshBuilder,
  rings: Ring[],
  seg: number,
  opts: { capStart?: boolean; capEnd?: boolean } = {},
) {
  const defRef = new THREE.Vector3(0, 0, 1);
  const base = mb.count;
  const n = rings.length;
  for (let r = 0; r < n; r++) {
    const ring = rings[r];
    const t = ring.t
      ? ring.t.clone().normalize()
      : (r === 0
          ? rings[1].c.clone().sub(ring.c)
          : r === n - 1
            ? ring.c.clone().sub(rings[n - 2].c)
            : rings[r + 1].c.clone().sub(rings[r - 1].c)
        ).normalize();
    const ref = (ring.ref ?? defRef).clone();
    // forward axis z perpendicular to tangent
    const zA = ref.sub(_tmp.copy(t).multiplyScalar(ref.dot(t))).normalize();
    const xA = new THREE.Vector3().crossVectors(t, zA).normalize();
    // xA is +x when t is up and zA is forward
    for (let s = 0; s < seg; s++) {
      const th = (s / seg) * Math.PI * 2;
      const k = ring.shape ? ring.shape(th) : 1;
      let lx = Math.cos(th) * ring.rx * k;
      let lz = Math.sin(th) * ring.rz * k;
      if (ring.bend) {
        const [bx, bz] = ring.bend(th);
        lx += bx;
        lz += bz;
      }
      const p = ring.c.clone().addScaledVector(xA, lx).addScaledVector(zA, lz);
      if (ring.dyFn) p.y += ring.dyFn(th);
      mb.vert(p, ring.skin);
    }
  }
  for (let r = 0; r < n - 1; r++) {
    for (let s = 0; s < seg; s++) {
      const a = base + r * seg + s;
      const b = base + r * seg + ((s + 1) % seg);
      const c = base + (r + 1) * seg + ((s + 1) % seg);
      const d = base + (r + 1) * seg + s;
      mb.quad(a, d, c, b);
    }
  }
  if (opts.capStart) {
    const ring = rings[0];
    const tip = ring.c.clone();
    if (rings.length > 1) tip.addScaledVector(rings[0].c.clone().sub(rings[1].c).normalize(), Math.min(ring.rx, ring.rz) * 0.35);
    const ci = mb.vert(tip, ring.skin);
    for (let s = 0; s < seg; s++) mb.tri(ci, base + s, base + ((s + 1) % seg));
  }
  if (opts.capEnd) {
    const ring = rings[n - 1];
    const tip = ring.c.clone();
    if (rings.length > 1) tip.addScaledVector(ring.c.clone().sub(rings[n - 2].c).normalize(), Math.min(ring.rx, ring.rz) * 0.35);
    const ci = mb.vert(tip, ring.skin);
    const o = base + (n - 1) * seg;
    for (let s = 0; s < seg; s++) mb.tri(ci, o + ((s + 1) % seg), o + s);
  }
}

/**
 * A rectangular sheet given as a grid of points (rows x cols), extruded to a closed shell of the given thickness.
 * Used for coat panels and capes so the inverted-hull outline works and hems have visible thickness.
 */
export function shell(
  mb: MeshBuilder,
  grid: THREE.Vector3[][],
  skin: (r: number, c: number) => Skin,
  flutter: (r: number, c: number) => number,
  thickness: number,
) {
  const rows = grid.length, cols = grid[0].length;
  // normals of the sheet
  const normals: THREE.Vector3[][] = [];
  for (let r = 0; r < rows; r++) {
    normals.push([]);
    for (let c = 0; c < cols; c++) {
      const pu = grid[r][Math.min(cols - 1, c + 1)].clone().sub(grid[r][Math.max(0, c - 1)]);
      const pv = grid[Math.min(rows - 1, r + 1)][c].clone().sub(grid[Math.max(0, r - 1)][c]);
      normals[r].push(new THREE.Vector3().crossVectors(pu, pv).normalize());
    }
  }
  const outer = mb.count;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) mb.vert(grid[r][c], skin(r, c), flutter(r, c));
  const inner = mb.count;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      mb.vert(grid[r][c].clone().addScaledVector(normals[r][c], -thickness), skin(r, c), flutter(r, c));
  const O = (r: number, c: number) => outer + r * cols + c;
  const I = (r: number, c: number) => inner + r * cols + c;
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      mb.quad(O(r, c), O(r, c + 1), O(r + 1, c + 1), O(r + 1, c));
      mb.quad(I(r, c), I(r + 1, c), I(r + 1, c + 1), I(r, c + 1));
    }
  // rims
  for (let c = 0; c < cols - 1; c++) {
    mb.quad(O(0, c), I(0, c), I(0, c + 1), O(0, c + 1));
    mb.quad(O(rows - 1, c), O(rows - 1, c + 1), I(rows - 1, c + 1), I(rows - 1, c));
  }
  for (let r = 0; r < rows - 1; r++) {
    mb.quad(O(r, 0), O(r + 1, 0), I(r + 1, 0), I(r, 0));
    mb.quad(O(r, cols - 1), I(r, cols - 1), I(r + 1, cols - 1), O(r + 1, cols - 1));
  }
}

/** Tapered flat strand along an arbitrary polyline (smoothed). */
export function strandPts(
  mb: MeshBuilder,
  ctrl: THREE.Vector3[],
  o: {
    width: number;
    thick: number;
    widthDir: THREE.Vector3;
    rings?: number;
    seg?: number;
    skin: Skin;
    profile?: (t: number) => number;
  },
) {
  const rings = o.rings ?? 12;
  const seg = o.seg ?? 6;
  const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
  const base = mb.count;
  let prevT = curve.getTangentAt(0).normalize();
  const wDir = o.widthDir.clone();
  wDir.sub(prevT.clone().multiplyScalar(wDir.dot(prevT))).normalize();
  for (let r = 0; r < rings; r++) {
    const t = r / (rings - 1);
    const c = curve.getPointAt(t);
    const tan = curve.getTangentAt(t).normalize();
    wDir.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(prevT, tan));
    wDir.sub(tan.clone().multiplyScalar(wDir.dot(tan))).normalize();
    prevT = tan;
    const tDir = new THREE.Vector3().crossVectors(tan, wDir).normalize();
    const prof = o.profile ? o.profile(t) : Math.pow(1 - t, 0.9) * (0.8 + 0.2 * Math.sin(Math.min(1, t * 4) * Math.PI * 0.5));
    if (r === rings - 1) {
      mb.vert(c, o.skin);
      break;
    }
    for (let s = 0; s < seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const lens = Math.sign(sa) * Math.pow(Math.abs(sa), 0.8);
      const p = c.clone().addScaledVector(wDir, ca * o.width * prof).addScaledVector(tDir, lens * o.thick * prof);
      mb.vert(p, o.skin);
    }
  }
  for (let r = 0; r < rings - 2; r++)
    for (let s = 0; s < seg; s++) {
      const a = base + r * seg + s;
      const b = base + r * seg + ((s + 1) % seg);
      const c = base + (r + 1) * seg + ((s + 1) % seg);
      const d = base + (r + 1) * seg + s;
      mb.quad(a, b, c, d);
    }
  const tip = base + (rings - 1) * seg;
  const last = base + (rings - 2) * seg;
  for (let s = 0; s < seg; s++) mb.tri(last + s, last + ((s + 1) % seg), tip);
  const rc = mb.vert(ctrl[0].clone().addScaledVector(curve.getTangentAt(0), -o.thick * 0.6), o.skin);
  for (let s = 0; s < seg; s++) mb.tri(rc, base + ((s + 1) % seg), base + s);
}
