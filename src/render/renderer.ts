import * as THREE from 'three';
import { computePixelRatio } from './resolution';

export interface RenderSettings {
  /** Multiplier on the capped internal resolution (dynamic resolution adjusts this later). */
  renderScale: number;
}

/**
 * Owns the single WebGLRenderer. Split-screen (M1) will render each player's
 * viewport through this with setViewport/setScissor; M0 renders one full view.
 */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly settings: RenderSettings = { renderScale: 1 };
  private cssWidth = 0;
  private cssHeight = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;

    // Shadows are rendered once per frame, not once per viewport (PLAN.md §3):
    // callers set shadowMap.needsUpdate = true at the start of each frame.
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.shadowMap.autoUpdate = false;

    // With several viewports per frame we want totals for the whole frame.
    this.gl.info.autoReset = false;

    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  get aspect(): number {
    return this.cssHeight > 0 ? this.cssWidth / this.cssHeight : 1;
  }

  /** Internal drawing-buffer size in device pixels. */
  get drawingBufferSize(): THREE.Vector2 {
    return this.gl.getDrawingBufferSize(new THREE.Vector2());
  }

  setRenderScale(scale: number): void {
    this.settings.renderScale = scale;
    this.resize();
  }

  resize(): void {
    this.cssWidth = this.canvas.clientWidth;
    this.cssHeight = this.canvas.clientHeight;
    this.gl.setPixelRatio(
      computePixelRatio(this.cssHeight, window.devicePixelRatio, this.settings.renderScale),
    );
    // false: don't touch the canvas' CSS size; it's sized by the stylesheet.
    this.gl.setSize(this.cssWidth, this.cssHeight, false);
  }

  beginFrame(): void {
    this.gl.info.reset();
    this.gl.shadowMap.needsUpdate = true;
  }
}
