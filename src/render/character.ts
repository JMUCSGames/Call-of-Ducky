import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ThemeDef } from '../content/themes';
import type { EyesId, HairId, LookValues, MouthId } from '../content/looks';
import { MOVE, type MotorState } from '../game/player/motor';

const slate = 0x333333,
  ice = 0x8ee4d7,
  purple = 0x450084,
  teal = 0x009698,
  gold = 0xf4efe1;
const ducks = [0xffd21c, purple, teal, ice];
const greens = [0x50892e, 0x38742c, 0x6b9937, 0x316835];

/** Battle: everyone on a team wears its color (toy soldiers: green vs tan; ducks: yellow vs purple). */
export function teamFinish(theme: ThemeDef, team: number, color: number) {
  if (theme.id === 'potty') return team ? purple : 0xffd21c;
  if (theme.id === 'toy') return team ? 0xc8a466 : greens[0]!;
  return color;
}

export function playerFinish(theme: ThemeDef, slot: number, color: number) {
  if (theme.id === 'potty') return ducks[slot % 4]!;
  if (theme.id === 'toy') return greens[slot % 4]!;
  return color;
}

// Bake sculpted details into one vertex-colored mesh per moving joint.
class Sculpt {
  private pieces: THREE.BufferGeometry[] = [];
  constructor(private mono?: number) {}

  private add(shape: THREE.BufferGeometry, color: number, x: number, y: number, z: number) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    const rgb = new THREE.Color(this.mono ?? color);
    const data = new Float32Array(g.attributes.position!.count * 3);
    for (let i = 0; i < data.length; i += 3) rgb.toArray(data, i);
    g.setAttribute('color', new THREE.BufferAttribute(data, 3));
    this.pieces.push(g.translate(x, y, z));
  }

  oval(c: number, x: number, y: number, z: number, w: number, h: number, d: number, tilt = 0, roll = 0, n = 16) {
    this.add(new THREE.SphereGeometry(1, n, n / 2).scale(w, h, d).rotateX(tilt).rotateZ(roll), c, x, y, z);
  }

  duckHull(color: number) {
    // Flatten the underside and carry the widest section below the waterline.
    const hull = new THREE.SphereGeometry(1, 36, 24);
    const pos = hull.attributes.position!;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const girth = 1 - 0.19 * y;
      pos.setXYZ(i, pos.getX(i) * 0.5 * girth, 0.5 + 0.63 * y + 0.14 * y * y, pos.getZ(i) * 0.61 * girth - 0.11 * y);
    }
    hull.computeVertexNormals();
    this.add(hull, color, 0, 0, 0.035);
  }

  /** Any geometry (arcs for mouths). */
  shape(g: THREE.BufferGeometry, c: number, x: number, y: number, z: number) {
    this.add(g, c, x, y, z);
  }

  box(c: number, x: number, y: number, z: number, w: number, h: number, d: number, tilt = 0, radius = 0.018) {
    this.add(new RoundedBoxGeometry(w, h, d, 1, radius).rotateX(tilt), c, x, y, z);
  }

  /** A box narrower at the top than the bottom (a brick figure torso). */
  wedge(c: number, x: number, y: number, z: number, bottom: number, top: number, h: number, d: number) {
    const g = new THREE.BoxGeometry(1, h, d);
    const pos = g.attributes.position!;
    for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) * (pos.getY(i) > 0 ? top : bottom));
    g.computeVertexNormals();
    this.add(g, c, x, y, z);
  }

  rod(c: number, a: THREE.Vector3Tuple, b: THREE.Vector3Tuple, radius: number, end = radius) {
    const delta = new THREE.Vector3(...b).sub(new THREE.Vector3(...a));
    const mid = new THREE.Vector3(...a).addScaledVector(delta, 0.5);
    const rot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    this.add(new THREE.CylinderGeometry(end, radius, mid.distanceTo(new THREE.Vector3(...a)) * 2, 12).applyQuaternion(rot), c, mid.x, mid.y, mid.z);
  }

  bake(parent: THREE.Group, mat: THREE.Material) {
    const mesh = new THREE.Mesh(mergeGeometries(this.pieces), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    this.pieces = [];
  }
}

function joint(parent: THREE.Group, x: number, y: number, z: number) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

/** Coordinates are in meters, feet at the origin, forward along -Z. */
/** `look`: a player's chosen face, hair and skin (none = the stock helmet and visor). */
export function sculptCharacter(theme: ThemeDef, color: number, slot: number, heavy = false, look?: LookValues) {
  const root = new THREE.Group();
  const duck = theme.id === 'potty';
  const toy = theme.id === 'toy';
  const paint = theme.id === 'paint';
  const brick = theme.figure === 'brick';
  const enemy = slot < 0;
  const body = joint(root, 0, 0, 0);
  if (brick) {
    sculptBrickFigure(theme, body, color, slot, heavy, look);
    return root;
  }
  const head = joint(body, 0, duck ? 1.14 : 1.43, duck ? -0.16 : -0.045);
  const aim = joint(body, 0, duck ? 0.76 : 1.32, 0);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: duck ? 0.31 : toy ? 0.34 : 0.62 });
  const s = new Sculpt(toy ? color : undefined);
  const sides = [-1, 1];
  if (duck) {
    const bill = slot === 0 ? 0xff7414 : enemy ? 0xff5535 : gold;
    const wing = [0xffb809, 0x631ba3, 0x007878, 0x58cdbf][slot] ?? 0x494949;
    // Full breast, flattened waterline, and upswept tail.
    s.duckHull(color);
    s.oval(color, 0, 0.75, 0.487, 0.24, 0.152, 0.395, -0.73, 0, 28);
    s.bake(body, mat);
    s.oval(color, 0, 0.21, 0, 0.432, 0.444, 0.425, 0, 0, 36);
    for (const side of sides) {
      const x = side * 0.205;
      if (look) eye(s, look.eyes, x, 0.295, -0.37, 2.2, side, color);
      else {
        s.oval(0x171523, x, 0.295, -0.362, 0.058, 0.078, 0.038, 0, 0, 24);
        s.oval(0xffffff, x - 0.012, 0.322, -0.393, 0.017, 0.021, 0.012);
        s.oval(0xffffff, x + 0.012, 0.273, -0.397, 0.008, 0.008, 0.005);
      }
      s.oval(color, side * 0.13, 0.635, 0.04, 0.065, 0.105, 0.065, -0.6, side * 0.33);
    }
    if (look) duckExtras(s, look);
    s.oval(color, 0, 0.66, 0.04, 0.084, 0.134, 0.085, -0.63);
    s.oval(bill, 0, 0.085, -0.434, 0.201, 0.062, 0.158, -0.06, 0, 32);
    s.oval(slot === 0 ? 0xae3811 : slate, 0, 0.125, -0.45, 0.21, 0.021, 0.166, 0, 0, 32);
    s.oval(bill, 0, 0.166, -0.445, 0.226, 0.072, 0.182, 0.04, 0, 32);
    for (const side of sides) s.oval(0x794322, side * 0.06, 0.23, -0.504, 0.014, 0.008, 0.022);
    if (heavy) s.oval(0xe9ab24, 0, 0.475, 0, 0.37, 0.052, 0.37);
    s.bake(head, mat);
    for (const side of sides) {
      const flap = joint(body, side * 0.387, 0.76, -0.07);
      s.oval(wing, side * 0.047, -0.097, 0.1, 0.132, 0.223, 0.357, -0.28, 0, 28);
      for (let i = 0; i < 3; i++) s.oval(color, side * 0.135, -0.19 + i * 0.079, 0.094 + i * 0.037, 0.05, 0.063, 0.19, -0.28);
      s.bake(flap, mat);
    }
    // A small side-mounted plunger leaves the bill and eyes unobstructed.
    s.rod(0x985424, [0.34, 0, -0.29], [0.34, 0, -0.76], 0.035);
    s.rod(0xc82c32, [0.34, 0, -0.7], [0.34, 0, -0.84], 0.05, 0.125);
    s.rod(0xa92025, [0.34, 0, -0.84], [0.34, 0, -0.865], 0.14);
    s.bake(aim, mat);
  } else {
    const dark = 0x202933,
      black = 0x111820;
    const vest = enemy ? (heavy ? theme.heavy.vest : theme.rifleman.vest) : dark;
    const lens = enemy ? (heavy ? theme.heavy.visor : theme.rifleman.visor) : 0x74daef;
    if (toy) {
      s.rod(color, [0, 0, 0], [0, 0.045, 0], 0.41, 0.39);
      s.bake(root, mat);
    }
    s.oval(color, 0, 0.84, 0, 0.259, 0.174, 0.165);
    s.oval(color, 0, 1.15, 0, 0.296, 0.35, 0.173);
    s.box(vest, 0, 1.15, 0, 0.49, 0.43, 0.358, 0, 0.078);
    s.box(black, 0, 0.92, 0, 0.54, 0.084, 0.37);
    s.box(color, 0, 0.92, -0.191, 0.11, 0.065, 0.026);
    s.box(vest, 0, 1.18, 0.205, 0.4, 0.44, 0.18, 0, 0.05);
    s.box(color, 0, 1.215, 0.296, 0.36, 0.12, 0.035);
    for (const side of sides) {
      s.box(color, side * 0.178, 1.25, -0.158, 0.068, 0.35, 0.075, -0.09);
      s.box(dark, side * 0.248, 0.95, 0.035, 0.104, 0.142, 0.19);
      s.box(vest, side * 0.25, 1.32, 0, 0.151, 0.174, 0.24, 0, 0.06);
    }
    for (let i = -1; i <= 1; i++) {
      s.box(vest, i * 0.128, 1.085, -0.198, 0.114, 0.18, 0.08);
      s.box(color, i * 0.128, 1.136, -0.24, 0.114, 0.046, 0.021);
    }
    if (slot === 3 || heavy) s.rod(dark, [0.16, 1.3, 0.25], [0.16, 1.87, 0.28], 0.012);
    s.rod(dark, [0, 1.32, 0], [0, 1.53, -0.04], 0.106);
    s.bake(body, mat);

    const skin = look?.skin ?? (toy ? color : 0xd6a27a);
    if (look) {
      // A face under the helmet, goggles pushed up on the brim.
      s.oval(skin, 0, 0.14, 0, 0.154, 0.192, 0.165, 0, 0, 24);
      face(s, look, -0.158, 0.165, 0.085);
      s.box(black, 0, 0.28, -0.168, 0.3, 0.055, 0.06, -0.3, 0.02);
      s.box(lens, 0, 0.284, -0.19, 0.26, 0.038, 0.03, -0.3, 0.012);
      hair(s, look, 0.39, 0.215, 0.17);
    } else {
      s.oval(dark, 0, 0.14, 0, 0.154, 0.192, 0.165, 0, 0, 24);
      s.box(dark, 0, 0.064, -0.052, 0.21, 0.136, 0.197, 0, 0.05);
    }
    if (look) {
      // The face is drawn above.
    } else if (toy) {
      s.oval(color, 0, 0.113, -0.154, 0.034, 0.046, 0.045);
      s.box(color, 0, 0.048, -0.15, 0.081, 0.014, 0.02);
      for (const side of sides) {
        s.oval(color, side * 0.065, 0.162, -0.149, 0.066, 0.02, 0.026, 0, side * 0.18);
        s.rod(color, [side * 0.16, 0.175, 0], [side * 0.083, 0, -0.096], 0.019);
      }
    } else {
      s.box(black, 0, 0.151, -0.113, 0.34, 0.139, 0.165, 0, 0.054);
      s.box(lens, 0, 0.155, -0.155, 0.312, 0.089, 0.098, 0, 0.039);
      for (let i = -2; i <= 2; i++) s.box(black, i * 0.031, 0.056, -0.152, 0.015, 0.058, 0.012);
    }
    s.oval(color, 0, 0.239, 0.012, 0.202, 0.151, 0.208, 0, 0, 28);
    s.oval(color, 0, 0.218, 0, slot === 1 ? 0.271 : 0.217, 0.038, slot === 1 ? 0.277 : 0.235, 0, 0, 28);
    s.oval(vest, 0, 0.266, 0.01, 0.203, 0.033, 0.211);
    if (slot === 2) s.oval(color, 0, 0.22, -0.181, 0.143, 0.02, 0.151);
    for (const side of sides) s.oval(dark, side * 0.153, 0.121, 0, 0.044, 0.078, 0.064);
    s.bake(head, mat);

    // Bent elbows join the shoulder to the grip and forward handguard.
    for (const side of sides) {
      const elbow: THREE.Vector3Tuple = [side * 0.335, -0.201, side > 0 ? -0.09 : -0.29];
      const hand: THREE.Vector3Tuple = [side > 0 ? 0.151 : 0.075, -0.077, side > 0 ? -0.32 : -0.58];
      s.rod(color, [side * 0.26, 0, 0], elbow, 0.105, 0.082);
      s.oval(color, ...elbow, 0.084, 0.086, 0.084);
      s.rod(color, elbow, hand, 0.08, 0.058);
      s.oval(dark, ...hand, 0.073, 0.08, 0.086);
    }
    s.box(dark, 0.132, 0, -0.195, 0.084, 0.116, 0.31);
    s.box(black, 0.132, 0, -0.466, 0.099, 0.13, 0.361);
    s.box(dark, 0.132, -0.122, -0.433, 0.07, 0.201, 0.096, 0.19);
    s.rod(black, [0.132, 0, -0.605], [0.132, 0, -0.905], 0.029);
    for (let i = 0; i < 5; i++) s.box(dark, 0.132, 0, -0.506 - i * 0.032, 0.109, 0.142, 0.016);
    if (paint) s.oval(color, 0.132, 0.143, -0.47, 0.09, 0.102, 0.15);
    else s.rod(dark, [0.132, 0.096, -0.32], [0.132, 0.096, -0.5], 0.042);
    s.bake(aim, mat);
    for (const side of sides) {
      const hip = joint(body, side * 0.145, 0.824, side * 0.045);
      const knee = joint(hip, 0, -0.372, 0);
      s.rod(color, [0, 0, 0], [0, -0.372, 0], 0.127, 0.098);
      s.box(vest, side * 0.091, -0.174, 0, 0.084, 0.16, 0.175);
      s.bake(hip, mat);
      s.oval(vest, 0, 0, -0.034, 0.108, 0.115, 0.121);
      s.rod(color, [0, 0, 0], [0, -0.298, 0], 0.1, 0.082);
      s.box(dark, 0, -0.232, 0, 0.178, 0.172, 0.184);
      const ankle = joint(knee, 0, -0.33, 0);
      s.bake(knee, mat);
      s.box(black, 0, -0.005, -0.051, 0.195, 0.134, 0.307, 0, 0.044);
      s.bake(ankle, mat);
    }
  }
  return root;
}

/** A blocky building-brick figure, on the same joints as the soldier so it shares its walk. */
function sculptBrickFigure(theme: ThemeDef, body: THREE.Group, color: number, slot: number, heavy: boolean, look?: LookValues) {
  const enemy = slot < 0;
  const yellow = look?.skin ?? 0xffd23a,
    black = 0x15181d,
    grey = 0x3b4250;
  const legs = enemy ? theme.rifleman.vest : grey;
  const hat = enemy ? (heavy ? theme.heavy.visor : theme.rifleman.vest) : color;
  const lens = enemy ? (heavy ? theme.heavy.visor : theme.rifleman.visor) : 0x74daef;
  const head = joint(body, 0, 1.45, 0);
  const aim = joint(body, 0, 1.32, 0);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 });
  const s = new Sculpt();
  const sides = [-1, 1];

  s.box(legs, 0, 0.865, 0, 0.44, 0.11, 0.25, 0, 0.012);
  s.wedge(color, 0, 1.13, 0, 0.5, 0.34, 0.44, 0.24);
  // Printed chest badge: a white star plate for players, a colored bar for enemies.
  if (enemy) s.box(lens, 0, 1.2, -0.122, 0.16, 0.05, 0.012, 0, 0.004);
  else {
    s.box(0xffffff, 0, 1.17, -0.121, 0.13, 0.13, 0.01, 0, 0.004);
    s.box(color, 0, 1.17, -0.127, 0.06, 0.06, 0.006, 0, 0.002);
  }
  s.rod(yellow, [0, 1.34, 0], [0, 1.46, 0], 0.075);
  if (slot === 3 || heavy) s.rod(black, [0.12, 1.3, 0.13], [0.12, 1.85, 0.15], 0.012);
  s.bake(body, mat);

  // Round head with a face, under a studded helmet.
  s.rod(yellow, [0, 0, 0], [0, 0.27, 0], 0.15);
  if (look) {
    face(s, look, -0.146, 0.16, 0.085);
    hair(s, look, 0.4, 0.222, 0.16);
  } else {
    for (const side of sides) s.oval(black, side * 0.055, 0.16, -0.146, 0.022, 0.03, 0.012);
    s.box(black, 0, 0.085, -0.147, 0.085, 0.016, 0.01, 0, 0.004);
  }
  s.oval(hat, 0, 0.25, 0, 0.172, 0.11, 0.172, 0, 0, 24);
  s.rod(hat, [0, 0.225, 0], [0, 0.245, 0], 0.19);
  s.rod(hat, [0, 0.33, 0], [0, 0.4, 0], 0.075);
  if (enemy) s.box(lens, 0, 0.205, -0.135, 0.24, 0.045, 0.06, 0, 0.01);
  s.bake(head, mat);

  // Straight arms out to C-hands on a studded blaster.
  for (const side of sides) {
    const hand: THREE.Vector3Tuple = [side > 0 ? 0.151 : 0.075, -0.077, side > 0 ? -0.32 : -0.58];
    s.rod(color, [side * 0.22, -0.02, 0], hand, 0.068, 0.058);
    s.oval(yellow, ...hand, 0.062, 0.07, 0.07);
  }
  const studs = enemy ? lens : color;
  s.box(grey, 0.132, 0, -0.45, 0.1, 0.12, 0.5, 0, 0.012);
  s.box(black, 0.132, -0.11, -0.33, 0.06, 0.16, 0.07, 0.2, 0.01);
  s.rod(black, [0.132, 0, -0.68], [0.132, 0, -0.905], 0.032);
  for (let i = 0; i < 4; i++) s.rod(studs, [0.132, 0.06, -0.28 - i * 0.11], [0.132, 0.09, -0.28 - i * 0.11], 0.028);
  s.bake(aim, mat);

  // Same leg lengths as the soldier (thigh 0.372, shin 0.33) so the leg solve fits.
  for (const side of sides) {
    const hip = joint(body, side * 0.112, 0.824, 0);
    const knee = joint(hip, 0, -0.372, 0);
    s.box(legs, 0, -0.17, 0, 0.21, 0.4, 0.24, 0, 0.012);
    s.bake(hip, mat);
    s.box(legs, 0, -0.165, 0, 0.205, 0.34, 0.235, 0, 0.012);
    const ankle = joint(knee, 0, -0.33, 0);
    s.bake(knee, mat);
    s.box(legs, 0, -0.005, -0.045, 0.21, 0.134, 0.32, 0, 0.02);
    s.bake(ankle, mat);
  }
}

const INK = 0x15181d;
const WHITE = 0xffffff;

/** Eyes and mouth on the front of a round head (`z` = the face's front surface). */
function face(s: Sculpt, look: LookValues, z: number, eyeY: number, mouthY: number) {
  if (look.eyes === 'shades') {
    s.box(INK, 0, eyeY, z - 0.004, 0.2, 0.05, 0.016, 0, 0.012);
    s.box(0x3a6f9a, 0, eyeY + 0.004, z - 0.012, 0.17, 0.03, 0.006, 0, 0.006);
  } else for (const side of [-1, 1]) eye(s, look.eyes, side * 0.058, eyeY, z, 1, side, INK);
  // The beard sits in front of the chin; the mouth goes on the beard.
  const mz = look.hair === 'beard' ? z - 0.022 : z;
  mouth(s, look.mouth, mouthY, mz, 1);
}

/** One eye centred at x, y on a surface at z, scaled by k (1 = a person's head). */
function eye(s: Sculpt, style: EyesId, x: number, y: number, z: number, k: number, side: number, lid: number) {
  const f = z + 0.004 * k; // sink slightly into the surface
  switch (style) {
    case 'big':
      s.oval(WHITE, x, y, f, 0.032 * k, 0.038 * k, 0.012 * k);
      s.oval(INK, x, y - 0.004 * k, f - 0.008 * k, 0.019 * k, 0.023 * k, 0.008 * k);
      s.oval(WHITE, x - 0.006 * k, y + 0.004 * k, f - 0.014 * k, 0.006 * k, 0.007 * k, 0.004 * k);
      return;
    case 'happy':
      s.rod(INK, [x - 0.024 * k, y - 0.008 * k, f - 0.004 * k], [x, y + 0.01 * k, f - 0.004 * k], 0.007 * k);
      s.rod(INK, [x, y + 0.01 * k, f - 0.004 * k], [x + 0.024 * k, y - 0.008 * k, f - 0.004 * k], 0.007 * k);
      return;
    case 'sleepy':
      s.oval(INK, x, y - 0.006 * k, f, 0.024 * k, 0.012 * k, 0.01 * k);
      s.rod(lid === INK ? INK : lid, [x - 0.03 * k, y + 0.004 * k, f - 0.006 * k], [x + 0.03 * k, y + 0.004 * k, f - 0.006 * k], 0.008 * k);
      return;
    case 'shades':
      s.oval(INK, x, y, f - 0.004 * k, 0.04 * k, 0.03 * k, 0.012 * k);
      return;
    default:
      // Round (angry adds a brow sloping down toward the nose).
      if (style === 'angry') s.rod(INK, [x + side * 0.03 * k, y + 0.05 * k, f - 0.006 * k], [x - side * 0.022 * k, y + 0.032 * k, f - 0.006 * k], 0.007 * k);
      s.oval(INK, x, y, f, 0.022 * k, 0.03 * k, 0.012 * k);
      s.oval(WHITE, x - 0.007 * k, y + 0.01 * k, f - 0.01 * k, 0.007 * k, 0.008 * k, 0.004 * k);
  }
}

function mouth(s: Sculpt, style: MouthId, y: number, z: number, k: number) {
  const f = z + 0.004 * k;
  const arc = (up: boolean) => {
    const g = new THREE.TorusGeometry(0.034 * k, 0.0065 * k, 6, 16, Math.PI);
    if (!up) g.rotateZ(Math.PI);
    s.shape(g, INK, 0, up ? y - 0.02 * k : y + 0.018 * k, f - 0.004 * k);
  };
  switch (style) {
    case 'grin':
      s.box(INK, 0, y, f, 0.09 * k, 0.036 * k, 0.012 * k, 0, 0.012 * k);
      s.box(WHITE, 0, y + 0.006 * k, f - 0.006 * k, 0.076 * k, 0.014 * k, 0.006 * k, 0, 0.004 * k);
      return;
    case 'flat':
      s.box(INK, 0, y, f, 0.06 * k, 0.011 * k, 0.012 * k, 0, 0.004 * k);
      return;
    case 'open':
      s.oval(INK, 0, y, f, 0.02 * k, 0.026 * k, 0.012 * k);
      return;
    case 'tongue':
      arc(false);
      s.oval(0xff6f8a, 0.012 * k, y - 0.024 * k, f - 0.008 * k, 0.016 * k, 0.02 * k, 0.008 * k);
      return;
    case 'frown':
      arc(true);
      return;
    default:
      arc(false);
  }
}

/**
 * Hair showing under (or over) a helmet: `top` = helmet top, `brim` = brim
 * height, `r` = head radius, all in head-joint space (face toward -Z).
 */
function hair(s: Sculpt, look: LookValues, top: number, brim: number, r: number) {
  const c = look.hairColor;
  const style: HairId = look.hair;
  const below = brim - 0.05;
  switch (style) {
    case 'short':
      for (const side of [-1, 1]) s.box(c, side * (r - 0.018), below + 0.01, 0.02, 0.03, 0.07, 0.07, 0, 0.012);
      s.box(c, 0, below, r * 0.8, r * 1.3, 0.07, 0.05, 0, 0.02);
      return;
    case 'long':
      s.oval(c, 0, below - 0.07, r * 0.62, r * 1.05, 0.2, 0.08);
      for (const side of [-1, 1]) s.oval(c, side * r * 0.9, below - 0.07, 0.03, 0.04, 0.17, 0.1);
      return;
    case 'ponytail':
      s.box(c, 0, below, r * 0.8, r * 1.2, 0.06, 0.05, 0, 0.02);
      s.oval(c, 0, below + 0.01, r + 0.02, 0.04, 0.04, 0.04);
      s.rod(c, [0, below, r + 0.04], [0, below - 0.26, r + 0.12], 0.045, 0.02);
      return;
    case 'pigtails':
      for (const side of [-1, 1]) {
        s.oval(c, side * (r + 0.03), below, 0.04, 0.045, 0.045, 0.045);
        s.rod(c, [side * (r + 0.04), below - 0.02, 0.05], [side * (r + 0.07), below - 0.24, 0.08], 0.038, 0.018);
      }
      return;
    case 'curly':
      for (let i = 0; i <= 8; i++) {
        const a = (-110 + i * 27.5) * (Math.PI / 180);
        s.oval(c, Math.sin(a) * (r + 0.01), below - 0.01 + (i % 2) * 0.03, Math.cos(a) * (r + 0.01), 0.05, 0.05, 0.05);
      }
      return;
    case 'mohawk':
      for (let i = 0; i < 6; i++) s.oval(c, 0, top + 0.03 + Math.sin((i / 5) * Math.PI) * 0.04, -0.14 + i * 0.06, 0.025, 0.07, 0.04);
      return;
    case 'beard':
      s.oval(c, 0, 0.055, -0.095, 0.125, 0.085, 0.08);
      for (const side of [-1, 1]) s.box(c, side * (r - 0.02), below + 0.01, 0.0, 0.03, 0.09, 0.08, 0, 0.012);
      return;
    default:
  }
}

/** Duck extras: a feather do on top, a beard, and what the bill is doing. */
function duckExtras(s: Sculpt, look: LookValues) {
  const c = look.hairColor;
  switch (look.hair) {
    case 'short':
      for (let i = -1; i <= 1; i++) s.oval(c, i * 0.035, 0.66, -0.05, 0.03, 0.09, 0.03, -0.2, i * 0.4);
      break;
    case 'long':
      s.oval(c, 0, 0.6, 0.12, 0.2, 0.1, 0.32, 0.4);
      break;
    case 'ponytail':
      s.rod(c, [0, 0.58, 0.28], [0, 0.32, 0.58], 0.07, 0.03);
      break;
    case 'pigtails':
      for (const side of [-1, 1]) s.rod(c, [side * 0.3, 0.52, 0.12], [side * 0.48, 0.3, 0.16], 0.06, 0.025);
      break;
    case 'curly':
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        s.oval(c, Math.sin(a) * 0.14, 0.64, Math.cos(a) * 0.14, 0.06, 0.06, 0.06);
      }
      break;
    case 'mohawk':
      for (let i = 0; i < 6; i++) s.oval(c, 0, 0.62 + Math.sin((i / 5) * Math.PI) * 0.06, -0.24 + i * 0.1, 0.03, 0.1, 0.05);
      break;
    case 'beard':
      s.oval(c, 0, -0.03, -0.31, 0.16, 0.09, 0.11);
      break;
    default:
  }
  if (look.mouth === 'open' || look.mouth === 'grin') s.oval(0x3a1010, 0, 0.125, -0.52, 0.15, 0.03, 0.08);
  if (look.mouth === 'tongue') s.oval(0xff6f8a, 0.03, 0.1, -0.6, 0.05, 0.018, 0.07);
}

export function releaseSculpt(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      materials.add(o.material);
    }
  });
  materials.forEach((m) => m.dispose());
}

/** Clones share geometry, but keep their own joints and damage flash. */
export class Character {
  readonly root: THREE.Group;
  readonly material: THREE.MeshStandardMaterial;
  readonly aim: THREE.Group;
  private readonly head: THREE.Group;
  private readonly body: THREE.Group;
  private readonly limbs: THREE.Group[];
  private readonly feetY: number;
  private phase = 0;
  private time = 0;
  private movement = 0;
  private kick = 0;

  constructor(
    model: THREE.Group,
    private readonly duck: boolean,
    clone = false,
  ) {
    this.root = clone ? model.clone() : model;
    const groups = (parent: THREE.Group) => parent.children.filter((o): o is THREE.Group => o instanceof THREE.Group);
    this.feetY = this.root.children.some((o) => o instanceof THREE.Mesh) ? 0.045 : 0;
    this.body = groups(this.root)[0]!;
    const joints = groups(this.body);
    this.head = joints[0]!;
    this.aim = joints[1]!;
    this.limbs = joints.slice(2);
    const finish = (this.body.children.find((o) => o instanceof THREE.Mesh) as THREE.Mesh).material as THREE.MeshStandardMaterial;
    this.material = clone ? finish.clone() : finish;
    if (clone)
      this.root.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = this.material;
      });
  }

  fire() {
    this.kick = 1;
  }

  update(state: MotorState, dt: number, eye: number, pitch: number, reload = -1, down = false) {
    const speed = Math.hypot(state.vel.x, state.vel.z);
    const crouch = THREE.MathUtils.clamp((MOVE.standEye - eye) / (MOVE.standEye - MOVE.crouchEye), 0, 1);
    this.time += dt;
    this.phase += dt * (4 + Math.min(11, speed * 1.85));
    this.movement = THREE.MathUtils.damp(this.movement, state.grounded && !down ? Math.min(1, speed / 3) : 0, 14, dt);
    this.kick *= Math.exp(-dt * 13);
    const wave = Math.sin(this.phase) * this.movement;
    const breath = Math.sin(this.time * 3);
    const lift = Math.abs(wave);
    const tilt = THREE.MathUtils.clamp(pitch, -1.15, 1.15);
    const loading = reload < 0 ? 0 : Math.sin(reload * Math.PI);
    this.head.rotation.set(tilt * 0.69 + this.kick * 0.09 + breath * 0.022, 0, -wave * 0.055);
    this.aim.rotation.set(tilt * 0.76 + this.kick * 0.16 - loading * 0.62 - (state.sprinting ? 0.25 : 0), 0, loading * 0.5);
    this.aim.position.z = this.kick * 0.047;
    this.body.rotation.z = wave * (this.duck ? 0.15 : 0.02);
    this.body.rotation.y = wave * (this.duck ? 0.12 : 0.075);
    this.body.position.y = lift * 0.048 + breath * 0.009;
    this.root.scale.y = down ? 1 : this.duck ? eye / MOVE.standEye : 1 - crouch * 0.13;
    this.root.rotation.x = down ? -1.36 : 0;
    this.root.position.y = down ? 0.28 : 0;
    if (this.duck) {
      if (down) this.root.scale.setScalar(0.68);
      else this.root.scale.x = this.root.scale.z = 1;
      this.body.position.y += this.kick * 0.048;
      this.head.rotation.z += Math.sin(this.time * 1.7) * 0.055;
      this.limbs.forEach((wing, i) => {
        wing.rotation.z = (i ? 1 : -1) * (0.12 + breath * 0.058 + lift * 0.53 + (state.grounded ? 0 : 1.15) + loading);
      });
    } else {
      // Two-link leg solve. The stance boot stays level while the opposite
      // foot rises through the swing half of the cycle.
      const reach = state.sprinting ? 0.345 : 0.265;
      const travel = reach * wave * (1 - 0.45 * crouch);
      const height = Math.sqrt(0.665 ** 2 - travel ** 2) - 0.39 * crouch + breath * 0.006;
      this.body.position.y = height + (this.feetY + 0.072) / this.root.scale.y - 0.824;
      this.body.rotation.x = 0;
      this.limbs.forEach((hip, i) => {
        const side = i ? 1 : -1;
        const step = Math.max(0, side * Math.cos(this.phase)) * this.movement;
        const rise = state.grounded ? step * (state.sprinting ? 0.22 : 0.13) : i ? 0.22 : 0.1;
        const forward = side * (travel + 0.09 * (1 - this.movement)) - 0.055 * crouch;
        const drop = Math.max(0.13, height - rise);
        const thigh = 0.372,
          shin = 0.33;
        const angle = Math.acos(THREE.MathUtils.clamp((drop ** 2 + forward ** 2 - thigh ** 2 - shin ** 2) / (2 * thigh * shin), -1, 1));
        hip.rotation.x = Math.atan2(forward, drop) + Math.atan2(shin * Math.sin(angle), thigh + shin * Math.cos(angle));
        const knee = hip.children[0]!;
        knee.rotation.x = -angle;
        const ankle = knee.children[0]!;
        ankle.rotation.x = angle - hip.rotation.x - step * 0.31;
      });
    }
  }
}

/** First-person grip follows the weapon rig through sway, recoil and reloads. */
export function addGrip(group: THREE.Group, theme: ThemeDef, color: number, length: number) {
  const s = new Sculpt(theme.id === 'toy' ? color : undefined);
  const z = -length * 0.65;
  const rubber = theme.id === 'potty';
  if (rubber) {
    s.oval(color, 0.075, -0.072, 0.081, 0.067, 0.059, 0.16, 0.44, 0, 24);
    s.oval(color, -0.085, -0.073, z + 0.077, 0.069, 0.058, 0.171, 0.52, 0, 24);
    for (let i = 0; i < 3; i++) {
      s.oval(color, -0.053 - i * 0.022, -0.018 - i * 0.016, z + i * 0.029, 0.031, 0.032, 0.076, 0.45, 0, 24);
    }
  } else {
    const glove = theme.figure === 'brick' ? 0xffd23a : 0x252b33;
    s.rod(color, [0.056, -0.07, 0.07], [0.142, -0.21, 0.21], 0.052, 0.075);
    s.oval(glove, 0.025, -0.06, 0.036, 0.052, 0.054, 0.073, 0.55);
    s.rod(color, [-0.066, -0.07, z + 0.023], [-0.195, -0.21, 0.035], 0.052, 0.073);
    s.oval(glove, -0.037, -0.043, z, 0.06, 0.043, 0.071);
    s.oval(glove, -0.04, -0.003, z, 0.021, 0.023, 0.057, 0.25);
    for (let i = 0; i < 4; i++) s.oval(glove, 0.026, -0.033, z - 0.045 + i * 0.027, 0.019, 0.031, 0.015);
  }
  s.bake(group, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rubber || theme.id === 'toy' || theme.figure === 'brick' ? 0.35 : 0.67 }));
}
