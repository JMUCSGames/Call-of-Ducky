import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Cached asset loading. Each URL is fetched once; later calls share the same
 * promise. Asset URLs are relative to the site root (files live in /public).
 */
export class Assets {
  private readonly manager = new THREE.LoadingManager();
  private readonly gltfLoader = new GLTFLoader(this.manager);
  private readonly textureLoader = new THREE.TextureLoader(this.manager);
  private readonly cache = new Map<string, Promise<unknown>>();
  private audioContext: AudioContext | null = null;

  /** Called with (loaded, total) as files finish, for loading screens. */
  onProgress: ((loaded: number, total: number) => void) | null = null;

  constructor() {
    this.manager.onProgress = (_url, loaded, total) => this.onProgress?.(loaded, total);
  }

  gltf(url: string): Promise<GLTF> {
    return this.cached(`gltf:${url}`, () => this.gltfLoader.loadAsync(resolve(url)));
  }

  texture(url: string, colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace): Promise<THREE.Texture> {
    return this.cached(`tex:${url}`, async () => {
      const tex = await this.textureLoader.loadAsync(resolve(url));
      tex.colorSpace = colorSpace;
      return tex;
    });
  }

  audio(url: string): Promise<AudioBuffer> {
    return this.cached(`audio:${url}`, async () => {
      const res = await fetch(resolve(url));
      if (!res.ok) throw new Error(`Failed to load audio ${url}: ${res.status}`);
      return this.getAudioContext().decodeAudioData(await res.arrayBuffer());
    });
  }

  /** Shared AudioContext. Browsers keep it suspended until a user gesture (e.g. a pad press on the join screen). */
  getAudioContext(): AudioContext {
    this.audioContext ??= new AudioContext();
    return this.audioContext;
  }

  private cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    let p = this.cache.get(key) as Promise<T> | undefined;
    if (!p) {
      p = load();
      // Don't cache failures, so a retry can succeed.
      p.catch(() => this.cache.delete(key));
      this.cache.set(key, p);
    }
    return p;
  }
}

/** Resolve a root-relative asset path against Vite's base URL (base is './' for static deploys). */
function resolve(url: string): string {
  if (/^(https?:|data:|blob:)/.test(url)) return url;
  return import.meta.env.BASE_URL + url.replace(/^\//, '');
}
