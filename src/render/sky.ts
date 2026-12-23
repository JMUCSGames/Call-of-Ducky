import * as THREE from 'three';
import type { ThemeId } from '../content/themes';

const zenith = { classic: 0x416987, toy: 0xb78b79, paint: 0x2087e6, bricks: 0x3d8fe0, potty: 0x5fbac9 };

/** Camera-relative sky at the far plane, shared by all split-screen views. */
export function makeSky(horizon: number, theme: ThemeId, sunlight: THREE.Vector3) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      horizon: { value: new THREE.Color(horizon) },
      topColor: { value: new THREE.Color(zenith[theme]) },
      sunDir: { value: sunlight.clone().normalize() },
    },
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: `
      varying vec3 ray;
      uniform vec3 horizon, topColor, sunDir;
      void main() {
        vec3 dir = normalize(ray);
        vec3 sky = mix(horizon, topColor, smoothstep(-0.1, 0.85, dir.y));
        float light = max(dot(dir, sunDir), 0.);
        sky += vec3(1., 0.84, 0.62) * (0.32 * pow(light, 14.) +
          0.55 * pow(light, 180.) + smoothstep(0.9988, 0.9991, light));
        gl_FragColor = vec4(sky, 1.);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.BoxGeometry(), material);
  sky.frustumCulled = false;
  sky.renderOrder = 100;
  return sky;
}
