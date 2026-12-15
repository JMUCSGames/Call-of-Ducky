import GUI from 'lil-gui';
import type { GameLoop } from '../core/loop';
import type { Renderer } from '../render/renderer';

const HISTORY = 120;

/**
 * Dev overlay: fps, frame-time graph, sim tick, draw calls, triangles and internal
 * resolution, plus a lil-gui panel for live tuning. Toggle with ` (backquote) or F3;
 * starts visible with ?debug in the URL.
 */
export class DebugOverlay {
  readonly gui: GUI;
  private readonly root: HTMLDivElement;
  private readonly text: HTMLPreElement;
  private readonly graph: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly frameMs = new Float32Array(HISTORY);
  private head = 0;
  private visible: boolean;
  private lastTextUpdate = 0;

  constructor(
    private readonly renderer: Renderer,
    private readonly loop: GameLoop,
  ) {
    this.visible = new URLSearchParams(location.search).has('debug');

    this.root = document.createElement('div');
    Object.assign(this.root.style, {
      position: 'fixed',
      top: '8px',
      left: '8px',
      padding: '6px 8px',
      background: 'rgba(0,0,0,0.6)',
      font: '12px/1.35 ui-monospace, Menlo, monospace',
      color: '#cfe',
      pointerEvents: 'none',
      zIndex: '10',
      borderRadius: '4px',
    } satisfies Partial<CSSStyleDeclaration>);

    this.text = document.createElement('pre');
    this.text.style.margin = '0 0 4px';
    this.graph = document.createElement('canvas');
    this.graph.width = HISTORY * 2;
    this.graph.height = 40;
    this.ctx = this.graph.getContext('2d')!;
    this.root.append(this.text, this.graph);
    document.body.append(this.root);

    this.gui = new GUI({ title: 'Debug' });
    const render = this.gui.addFolder('Render');
    render
      .add(this.renderer.settings, 'renderScale', 0.25, 1, 0.05)
      .name('render scale')
      .onChange((v: number) => this.renderer.setRenderScale(v));
    render.add(this.loop, 'maxRenderFps', [0, 30, 60, 120]).name('fps cap (0 = off)');

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote' || e.code === 'F3') {
        e.preventDefault();
        this.setVisible(!this.visible);
      }
    });
    this.setVisible(this.visible);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.style.display = v ? 'block' : 'none';
    this.gui.show(v);
  }

  /** Call once per rendered frame, after rendering. */
  update(frameSeconds: number): void {
    this.frameMs[this.head] = frameSeconds * 1000;
    this.head = (this.head + 1) % HISTORY;
    if (!this.visible) return;

    const now = performance.now();
    if (now - this.lastTextUpdate > 250) {
      this.lastTextUpdate = now;
      let sum = 0;
      let worst = 0;
      for (const ms of this.frameMs) {
        sum += ms;
        worst = Math.max(worst, ms);
      }
      const avg = sum / HISTORY;
      const info = this.renderer.gl.info;
      const size = this.renderer.drawingBufferSize;
      this.text.textContent = [
        `fps     ${avg > 0 ? (1000 / avg).toFixed(0) : '-'}  (avg ${avg.toFixed(1)} ms, worst ${worst.toFixed(1)} ms)`,
        `tick    ${this.loop.tick}`,
        `draws   ${info.render.calls}   tris ${info.render.triangles.toLocaleString()}`,
        `buffer  ${size.x}×${size.y}  (dpr ${window.devicePixelRatio}, px ratio ${this.renderer.gl.getPixelRatio().toFixed(2)})`,
        `geo/tex ${info.memory.geometries} / ${info.memory.textures}`,
      ].join('\n');
    }
    this.drawGraph();
  }

  private drawGraph(): void {
    const { ctx, graph } = this;
    const h = graph.height;
    const msToY = (ms: number) => h - Math.min(ms / 50, 1) * h; // 0–50 ms range
    ctx.clearRect(0, 0, graph.width, h);
    // Reference lines: 16.7 ms (60 fps) and 33.3 ms (30 fps, the 4P floor).
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(0, msToY(1000 / 60), graph.width, 1);
    ctx.fillStyle = 'rgba(255,120,120,0.4)';
    ctx.fillRect(0, msToY(1000 / 30), graph.width, 1);
    for (let i = 0; i < HISTORY; i++) {
      const ms = this.frameMs[(this.head + i) % HISTORY]!;
      ctx.fillStyle = ms > 1000 / 30 ? '#f66' : ms > 1000 / 55 ? '#fc6' : '#6f9';
      const y = msToY(ms);
      ctx.fillRect(i * 2, y, 2, h - y);
    }
  }
}
