import * as THREE from 'three';
import type { TextureKind } from '../content/themes';

/** Meters of world one texture repeat covers. */
export const TEXTURE_METERS: Record<TextureKind, number> = { bathFloor: 1.2, subwayTile: 0.9, cast: 2.4, ground: 3, wood: 1.6, studs: 1.6, blocks: 2, turf: 4, arena: 16 };

/**
 * Small procedural textures drawn on a canvas (no image assets to load). They
 * are near-white so the material color tints them.
 */
export function makeTexture(kind: TextureKind): THREE.CanvasTexture {
  const size = kind === 'arena' ? 1024 : 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  // Fixed seed keeps surface wear identical across mission restarts.
  let seed = 417;
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
  function rect(color: string, x: number, y: number, w: number, h: number) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  }
  function disc(color: string | CanvasGradient, x: number, y: number, r: number) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  rect('#fafafa', 0, 0, size, size);
  if (kind === 'studs') {
    for (let x = 32; x < size; x += 64) {
      for (let y = 32; y < size; y += 64) {
        disc('#0003', x, y + 4, 19);
        const rim = g.createLinearGradient(x, y - 18, x, y + 18);
        rim.addColorStop(0, '#fff');
        rim.addColorStop(1, '#aaa');
        disc(rim, x, y, 18);
        disc('#efefef', x, y - 1, 15);
      }
    }
  } else if (kind === 'arena') {
    // Jitter each burst within a cell, leaving room for the longest drip.
    const inks = ['#00bada', '#ff498b', '#ffbf16', '#754be8'];
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 6; col++) {
        if (random() < 0.28) continue;
        const scale = 0.4 + random() * 0.9;
        const margin = 48 * scale;
        const offset = () => margin + random() * (size / 6 - 2 * margin);
        const x = col * size / 6 + offset();
        const y = row * size / 6 + offset();
        const color = inks[Math.floor(random() * inks.length)]!;
        disc(color, x, y, 20 * scale);
        for (let i = 0; i < 40; i++) {
          const a = random() * Math.PI * 2;
          const r = random() * 40;
          disc(color, x + Math.sin(a) * r * scale, y + Math.cos(a) * r * scale,
            (44 - r) * random() * 0.34 * scale);
        }
        const drip = (22 + random() * 21) * scale;
        rect(color, x - 8 * scale, y, 3 * scale, drip);
        disc(color, x - 6.5 * scale, y + drip, 2 * scale);
      }
    }
  } else if (kind === 'blocks' || kind === 'cast') {
    const plastic = kind === 'blocks';
    const w = plastic ? 128 : 256;
    const h = w / 2;
    for (let y = 0; y < size; y += h) {
      for (let x = plastic && y % w ? -w/2 : 0; x < size; x += w) {
        rect('#0004',x,y,w,h);
        rect('#fff',x+1,y+1,w-2,h-2);
        rect('#eeeeee',x+2,y+3,w-5,h-6);
        if (!plastic) {
          for (const u of [14,w-14]) for (const v of [14,h-14]) {
            disc('#fff',x+u,y+v+1,3);
            disc('#999',x+u,y+v,3);
          }
        }
      }
    }
  } else if (kind === 'wood') {
    for (let y = 0; y < size; y += 32) {
      rect('#0006',0,y,size,2);
      rect('#00000012',0,y,size,random()*30);
    }
  } else if (kind === 'turf') {
    rect('#0001',0,0,128,size);
  }
  if (['ground','cast','wood','turf'].includes(kind)) {
    for (let i = 0; i < 12500; i++) {
      const width = kind === 'wood' ? random()*42 : random()*2;
      rect(random() < 0.5 ? '#0002' : '#fff6',random()*size,random()*size,width,kind === 'turf' ? 5 : 1.6);
    }
  }
  if (kind === 'bathFloor') {
    // 6 × 6 small square tiles, pale blue checkers on white, grey grout.
    const n = 6;
    const t = size / n;
    g.fillStyle = '#9aa3a6';
    g.fillRect(0, 0, size, size);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        g.fillStyle = (x + y) % 2 ? '#bfe0ea' : '#f7f9fa';
        g.fillRect(x * t + 1, y * t + 1, t - 2, t - 2);
        rect('#fffc', x * t + 2, y * t + 2, t - 4, 2);
        rect('#30596833', x * t + 2, (y + 1) * t - 3, t - 4, 2);
        if ((x + y) % 2) {
          disc('#ffffff99', x * t + 12, y * t + 13, 4);
          disc('#ffffffbb', x * t + 19, y * t + 8, 2);
        }
      }
    }
  } else if (kind === 'subwayTile') {
    // Subway tile: offset white bricks with light grout.
    const rows = 8;
    const h = size / rows;
    const w = size / 4;
    g.fillStyle = '#b9c4c6';
    g.fillRect(0, 0, size, size);
    for (let r = 0; r < rows; r++) {
      const off = r % 2 ? w / 2 : 0;
      for (let x = -1; x < 5; x++) {
        g.fillStyle = '#f4f8f8';
        g.fillRect(x * w + off + 2, r * h + 2, w - 4, h - 4);
        // A soft highlight along the top edge sells the glaze.
        g.fillStyle = 'rgba(255,255,255,0.8)';
        g.fillRect(x * w + off + 4, r * h + 3, w - 8, 3);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Replace a geometry's UVs with a box projection in world space, so a texture
 * keeps the same scale across merged boxes of any size.
 */
export function worldUVs(geo: THREE.BufferGeometry, meters: number): void {
  const pos = geo.attributes.position!;
  const nor = geo.attributes.normal!;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else if (nx >= nz) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv[i * 2] = u / meters;
    uv[i * 2 + 1] = v / meters;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
