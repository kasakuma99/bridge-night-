/* Bridge Rally: the three.js view. Builds the track once, then draws the cars every frame with a chase camera.
   Low-poly and rendered at a low resolution, scaled up with hard pixels (the same look as Chum's Revenge).
   World (x, z) from ./logic.ts maps straight onto three's (x, z); y is up. */
import * as THREE from "three";
import { GRASS_FROM, PAD, ROAD_HALF, WALL, type Track } from "./logic";

/** Internal render height in pixels; the width follows the canvas aspect. */
const RES_H = 400;

export interface CarDraw {
  key: string;
  x: number;
  z: number;
  h: number;
  color: number;
  /** Shown above the car (Versus). */
  label?: string;
  /** See-through (your ghost). */
  ghost?: boolean;
  steer?: number;
  speed?: number;
}

const lambert = (color: number, extra: Partial<THREE.MeshLambertMaterialParameters> = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A strip along the track between two lateral offsets, at height y (or a wall from y0 to y1 at one offset). */
function ribbon(t: Track, a: number, b: number, y: number, colorOf?: (i: number) => THREE.Color, wallTo?: number): THREE.BufferGeometry {
  const n = t.n;
  const pos = new Float32Array(n * 2 * 3);
  const col = colorOf ? new Float32Array(n * 2 * 3) : null;
  for (let i = 0; i < n; i++) {
    // left of the driving direction is (tz, -tx)
    const lx = t.tz[i];
    const lz = -t.tx[i];
    const x0 = t.xs[i] + lx * a;
    const z0 = t.zs[i] + lz * a;
    const x1 = wallTo === undefined ? t.xs[i] + lx * b : x0;
    const z1 = wallTo === undefined ? t.zs[i] + lz * b : z0;
    pos.set([x0, y, z0, x1, wallTo === undefined ? y : wallTo, z1], i * 6);
    if (col && colorOf) {
      const c = colorOf(i);
      col.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const p = i * 2;
    const q = j * 2;
    idx.push(p, p + 1, q, p + 1, q + 1, q);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  if (col) g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function makeCar(color: number, ghost: boolean): THREE.Group {
  const g = new THREE.Group();
  const o = ghost ? { transparent: true, opacity: 0.35, depthWrite: false } : {};
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 4.1), lambert(color, o));
  body.position.y = 0.6;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.3, 1), lambert(color, o));
  nose.position.set(0, 0.45, 2.3);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 1.8), lambert(0x1b2330, o));
  cabin.position.set(0, 1.1, -0.3);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(2, 0.12, 0.5), lambert(0x222222, o));
  wing.position.set(0, 1.15, -2);
  const strut = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.4, 0.15), lambert(0x222222, o));
  strut.position.set(0, 0.95, -2);
  g.add(body, nose, cabin, wing, strut);
  const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.4, 8);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = lambert(0x111111, o);
  for (const [x, z, front] of [
    [-1, 1.35, true],
    [1, 1.35, true],
    [-1, -1.35, false],
    [1, -1.35, false],
  ] as const) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(x, 0.42, z);
    w.userData.front = front;
    w.name = "wheel";
    g.add(w);
  }
  if (!ghost)
    g.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) c.castShadow = true;
    });
  return g;
}

function labelSprite(text: string, color: number): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const x = c.getContext("2d")!;
  x.font = "bold 34px Tahoma, Verdana, sans-serif";
  const w = Math.min(248, x.measureText(text).width + 24);
  x.fillStyle = "rgba(0,0,0,.6)";
  x.fillRect((256 - w) / 2, 8, w, 48);
  x.fillStyle = "#" + color.toString(16).padStart(6, "0");
  x.fillRect((256 - w) / 2, 52, w, 4);
  x.fillStyle = "#fff";
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText(text, 128, 32, 236);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(4, 1, 1);
  s.position.y = 2.6;
  s.renderOrder = 10;
  return s;
}

export class RallyView {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(62, 16 / 9, 1, 900);
  private sun: THREE.DirectionalLight;
  private cars = new Map<string, THREE.Group>();
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camReady = false;
  private disposables: { dispose: () => void }[] = [];

  constructor(canvas: HTMLCanvasElement, private track: Track) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const th = track.def.theme;
    this.scene.background = new THREE.Color(th.sky);
    this.scene.fog = new THREE.Fog(th.fog, 160, 560);

    this.scene.add(new THREE.HemisphereLight(0xffffff, th.ground, 1.5));
    this.sun = new THREE.DirectionalLight(0xffffff, 1.8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = -40;
    sc.right = 40;
    sc.top = 40;
    sc.bottom = -40;
    sc.near = 1;
    sc.far = 160;
    this.scene.add(this.sun, this.sun.target);
    this.build();
  }

  private keep<T extends { dispose: () => void }>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  private build() {
    const t = this.track;
    const th = t.def.theme;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < t.n; i++) {
      minX = Math.min(minX, t.xs[i]);
      maxX = Math.max(maxX, t.xs[i]);
      minZ = Math.min(minZ, t.zs[i]);
      maxZ = Math.max(maxZ, t.zs[i]);
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;

    // ground
    const ground = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(1600, 1600)), this.keep(lambert(th.ground)));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, 0, cz);
    ground.receiveShadow = true;
    this.scene.add(ground);

    const vc = this.keep(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    const add = (g: THREE.BufferGeometry, m: THREE.Material, shadow = true) => {
      this.keep(g);
      const mesh = new THREE.Mesh(g, m);
      mesh.receiveShadow = shadow;
      this.scene.add(mesh);
      return mesh;
    };

    // run-off (a slightly different green / sand) up to the barrier
    const runoff = new THREE.Color(th.ground).offsetHSL(0, -0.05, 0.06);
    for (const side of [1, -1]) add(ribbon(t, side * GRASS_FROM, side * (WALL + 0.5), 0.03, () => runoff), vc);
    // tarmac, with darker patches so speed reads
    const road = new THREE.Color(th.road);
    const road2 = road.clone().offsetHSL(0, 0, -0.03);
    add(ribbon(t, -ROAD_HALF, ROAD_HALF, 0.08, (i) => (Math.floor(i / 6) % 2 ? road : road2)), vc);
    // kerbs
    const red = new THREE.Color(0xd23c3c);
    const white = new THREE.Color(0xf2f2f2);
    for (const side of [1, -1]) add(ribbon(t, side * ROAD_HALF, side * GRASS_FROM, 0.1, (i) => (Math.floor(i / 3) % 2 ? red : white)), vc);
    // dashed centre line
    const line = new THREE.Color(0xe8e2c8);
    const lineMesh = add(ribbon(t, -0.18, 0.18, 0.12, (i) => (Math.floor(i / 4) % 2 ? line : road)), vc);
    lineMesh.renderOrder = 1;
    // boost pads: glowing chevrons pointing the way you drive (unlit, so they read in any light)
    if (t.pads.length) {
      const pc = document.createElement("canvas");
      pc.width = 16;
      pc.height = 24;
      const px = pc.getContext("2d")!;
      px.fillStyle = "#0b4f73";
      px.fillRect(0, 0, 16, 24);
      px.fillStyle = "#5fe0ff";
      // the canvas top is the back of the pad, so the chevrons point down the canvas
      for (const y0 of [2, 10, 18])
        for (let k = 0; k < 4; k++) {
          px.fillRect(1 + k * 2, y0 + k, 2, 2);
          px.fillRect(13 - k * 2, y0 + k, 2, 2);
        }
      const ptex = this.keep(new THREE.CanvasTexture(pc));
      ptex.magFilter = THREE.NearestFilter;
      ptex.colorSpace = THREE.SRGBColorSpace;
      const padGeo = this.keep(new THREE.PlaneGeometry(PAD.halfWidth * 2, PAD.halfLen * 2));
      const padMat = this.keep(new THREE.MeshBasicMaterial({ map: ptex }));
      for (const p of t.pads) {
        const m = new THREE.Mesh(padGeo, padMat);
        m.rotation.x = -Math.PI / 2;
        m.rotation.z = Math.atan2(t.tx[p.i], t.tz[p.i]);
        m.position.set(t.xs[p.i] + t.tz[p.i] * p.lat, 0.13, t.zs[p.i] - t.tx[p.i] * p.lat);
        m.renderOrder = 2;
        this.scene.add(m);
      }
    }
    // barriers: tyre walls in two colours
    const tyreA = new THREE.Color(th.props === "trees" ? 0x2c64c8 : 0x8a2f1f);
    const tyreB = new THREE.Color(0xeeeeee);
    for (const side of [1, -1]) {
      const m = add(ribbon(t, side * WALL, 0, 0, (i) => (Math.floor(i / 4) % 2 ? tyreA : tyreB), 1.1), vc);
      m.castShadow = true;
    }

    // start line: a checkered strip and a gantry
    const cv = document.createElement("canvas");
    cv.width = 16;
    cv.height = 2;
    const cx2 = cv.getContext("2d")!;
    for (let i = 0; i < 16; i++)
      for (let j = 0; j < 2; j++) {
        cx2.fillStyle = (i + j) % 2 ? "#111" : "#fff";
        cx2.fillRect(i, j, 1, 1);
      }
    const tex = this.keep(new THREE.CanvasTexture(cv));
    tex.magFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    const h0 = Math.atan2(t.tx[0], t.tz[0]);
    const strip = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(ROAD_HALF * 2, 2)), this.keep(new THREE.MeshLambertMaterial({ map: tex })));
    strip.rotation.x = -Math.PI / 2;
    strip.rotation.z = h0;
    strip.position.set(t.xs[0], 0.14, t.zs[0]);
    strip.receiveShadow = true;
    this.scene.add(strip);
    const gantry = new THREE.Group();
    const postMat = this.keep(lambert(0x333a44));
    const postGeo = this.keep(new THREE.BoxGeometry(0.6, 7, 0.6));
    for (const s of [1, -1]) {
      const p = new THREE.Mesh(postGeo, postMat);
      p.position.set(s * (ROAD_HALF + 2), 3.5, 0);
      p.castShadow = true;
      gantry.add(p);
    }
    const beam = new THREE.Mesh(this.keep(new THREE.BoxGeometry(ROAD_HALF * 2 + 5, 1.4, 0.5)), this.keep(lambert(0xc4b550)));
    beam.position.y = 7;
    beam.castShadow = true;
    gantry.add(beam);
    gantry.position.set(t.xs[0], 0, t.zs[0]);
    gantry.rotation.y = h0;
    this.scene.add(gantry);

    // scenery, kept away from the barrier
    const r = rng(t.def.id === "meadow" ? 7 : 11);
    const spots: [number, number, number][] = [];
    const clear = (x: number, z: number, gap: number) => {
      for (let i = 0; i < t.n; i += 3) {
        const dx = x - t.xs[i];
        const dz = z - t.zs[i];
        if (dx * dx + dz * dz < gap * gap) return false;
      }
      return true;
    };
    for (let k = 0; k < 2400 && spots.length < 340; k++) {
      const x = minX - 120 + r() * (maxX - minX + 240);
      const z = minZ - 120 + r() * (maxZ - minZ + 240);
      if (clear(x, z, WALL + 5)) spots.push([x, z, 0.7 + r() * 0.9]);
    }
    const dummy = new THREE.Object3D();
    const instanced = (geo: THREE.BufferGeometry, mat: THREE.Material, place: (i: number, d: THREE.Object3D) => void) => {
      const m = new THREE.InstancedMesh(this.keep(geo), this.keep(mat), spots.length);
      spots.forEach((_, i) => {
        place(i, dummy);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
      });
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
    };
    if (th.props === "trees") {
      instanced(new THREE.CylinderGeometry(0.35, 0.45, 2, 5), lambert(0x6b4a2b), (i, d) => {
        const [x, z, s] = spots[i];
        d.position.set(x, s, z);
        d.scale.set(s, s, s);
        d.rotation.set(0, 0, 0);
      });
      instanced(new THREE.ConeGeometry(2.2, 5.5, 6), lambert(0x2f7a3a), (i, d) => {
        const [x, z, s] = spots[i];
        d.position.set(x, 2 * s + 2.6 * s, z);
        d.scale.set(s, s, s);
        d.rotation.set(0, i, 0);
      });
    } else {
      instanced(new THREE.DodecahedronGeometry(2.4, 0), lambert(0x9c5a32), (i, d) => {
        const [x, z, s] = spots[i];
        d.position.set(x, s * 1.2, z);
        d.scale.set(s * 1.3, s * (0.8 + (i % 3) * 0.5), s);
        d.rotation.set(i * 0.7, i * 1.3, 0);
      });
      // a few mesas on the horizon
      const mesaMat = this.keep(lambert(0xb0693a));
      const mesaGeo = this.keep(new THREE.CylinderGeometry(1, 1.25, 1, 7));
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2 + r();
        const d = 380 + r() * 120;
        const m = new THREE.Mesh(mesaGeo, mesaMat);
        m.scale.set(30 + r() * 40, 30 + r() * 50, 30 + r() * 40);
        m.position.set(cx + Math.cos(a) * d, m.scale.y / 2, cz + Math.sin(a) * d);
        this.scene.add(m);
      }
    }
  }

  resize(w: number, h: number) {
    if (w < 2 || h < 2) return;
    const rh = Math.min(RES_H, Math.round(h));
    const rw = Math.round((rh * w) / h);
    this.renderer.setSize(rw, rh, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Draw a frame. `me` is followed by the camera; `others` are the ghost and the other racers. */
  render(me: CarDraw, others: CarDraw[], dt: number) {
    const seen = new Set<string>();
    for (const c of [me, ...others]) {
      seen.add(c.key);
      let g = this.cars.get(c.key);
      if (!g) {
        g = makeCar(c.color, !!c.ghost);
        if (c.label) g.add(labelSprite(c.label, c.color));
        this.cars.set(c.key, g);
        this.scene.add(g);
      }
      g.position.set(c.x, 0, c.z);
      g.rotation.y = c.h;
      const spin = ((c.speed ?? 0) * dt) / 0.42;
      for (const w of g.children)
        if (w.name === "wheel") {
          w.rotation.x += spin;
          w.rotation.y = w.userData.front ? (c.steer ?? 0) * 0.45 : 0;
        }
    }
    for (const [k, g] of this.cars)
      if (!seen.has(k)) {
        this.scene.remove(g);
        disposeTree(g);
        this.cars.delete(k);
      }

    // chase camera
    const fx = Math.sin(me.h);
    const fz = Math.cos(me.h);
    const sp = me.speed ?? 0;
    const want = new THREE.Vector3(me.x - fx * 9, 3.8 + sp * 0.02, me.z - fz * 9);
    const look = new THREE.Vector3(me.x + fx * 6, 1.2, me.z + fz * 6);
    const k = this.camReady ? 1 - Math.exp(-dt * 7) : 1;
    this.camPos.lerp(want, k);
    this.camLook.lerp(look, k);
    this.camReady = true;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    const fov = 62 + Math.min(14, sp * 0.3);
    if (Math.abs(this.camera.fov - fov) > 0.1) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.sun.position.set(me.x + 30, 60, me.z + 20);
    this.sun.target.position.set(me.x, 0, me.z);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const g of this.cars.values()) disposeTree(g);
    this.cars.clear();
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
  }
}

function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.isMesh || (c as THREE.Sprite).isSprite) {
      m.geometry?.dispose();
      const mat = m.material;
      (Array.isArray(mat) ? mat : [mat]).forEach((x) => {
        (x as THREE.SpriteMaterial).map?.dispose();
        x.dispose();
      });
    }
  });
}
