import * as THREE from 'three';
import type { TextureKind } from '../content/themes';

/** Meters of world one texture repeat covers. */
export const TEXTURE_METERS: Record<TextureKind, number> = { bathFloor: 1.2, subwayTile: 0.9 };

/**
 * Small procedural textures drawn on a canvas (no image assets to load). They
 * are near-white so the material color tints them.
 */
export function makeTexture(kind: TextureKind): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  if (kind === 'bathFloor') {
    // 6 × 6 small square tiles, pale blue checkers on white, grey grout.
    const n = 6;
    const t = size / n;
    g.fillStyle = '#9aa3a6';
    g.fillRect(0, 0, size, size);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        g.fillStyle = (x + y) % 2 ? '#bfe0ea' : '#f7f9fa';
        g.fillRect(x * t + 2, y * t + 2, t - 4, t - 4);
      }
    }
  } else {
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
