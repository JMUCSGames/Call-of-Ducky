import { Axis, BUTTON_COUNT, Btn } from '../input/buttons';
import { applyRadialDeadzone } from '../input/deadzone';
import { GamepadManager, type PadState } from '../input/gamepadManager';
import { glyph } from '../input/glyphs';
import { parseDeviceIds } from '../input/profiles';

/**
 * /?debug=pads — live view of every controller (PLAN.md §4.3): detected
 * profile, raw vs. normalized input, dead zones and a rumble test. Used to verify
 * mappings on each target controller/browser/OS.
 */
export function startPadDebug(root: HTMLElement): void {
  const pads = new GamepadManager();
  const page = document.createElement('div');
  page.className = 'pad-debug';
  page.innerHTML = `<h1>Controller test</h1>
    <p class="note">Press any button on a controller to make the browser expose it.
    Press <b>Y</b> (Nintendo: <b>X</b>) to test rumble. Remove <code>?debug=pads</code> from the URL to play.</p>
    <div class="cards"></div>`;
  root.append(page);
  const cards = page.querySelector<HTMLDivElement>('.cards')!;
  const views = new Map<number, PadCard>();

  const frame = () => {
    pads.poll();
    for (const [index, card] of views) {
      if (!pads.pads.has(index)) {
        card.el.remove();
        views.delete(index);
      }
    }
    for (const pad of pads.pads.values()) {
      let card = views.get(pad.index);
      if (!card) {
        card = new PadCard(pad);
        views.set(pad.index, card);
        cards.append(card.el);
      }
      card.update(pad);
      if (pad.justPressed(Btn.North)) pad.rumble(1, 0.6, 400);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  document.body.style.overflow = 'auto';
}

class PadCard {
  readonly el = document.createElement('div');
  private readonly info: HTMLPreElement;
  private readonly buttons: HTMLDivElement;
  private readonly sticks: HTMLCanvasElement;
  private readonly raw: HTMLPreElement;

  constructor(pad: PadState) {
    this.el.className = 'card';
    const { vendor, product } = parseDeviceIds(pad.id);
    const p = pad.profile;
    const actuator = pad.source.vibrationActuator ? 'present' : 'none';
    this.el.innerHTML = `<h2>#${pad.index} · ${esc(p.name)}</h2>
      <pre class="info"></pre>
      <div class="btns"></div>
      <canvas width="420" height="200"></canvas>
      <pre class="raw"></pre>`;
    this.info = this.el.querySelector('.info')!;
    this.info.textContent = [
      `id        ${pad.id}`,
      `vendor    ${vendor ?? '?'}   product ${product ?? '?'}`,
      `mapping   ${pad.standard ? 'standard (browser)' : p.rawMap ? 'non-standard → our remap table' : 'non-standard, NO remap: buttons may be wrong'}`,
      `profile   ${p.kind}   deadzone ${p.deadzone}   analog triggers ${p.analogTriggers}`,
      `rumble    profile ${p.rumble ? 'yes' : 'no'} · vibrationActuator ${actuator}`,
      p.hint ? `hint      ${p.hint}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    this.buttons = this.el.querySelector('.btns')!;
    for (let b = 0; b < BUTTON_COUNT; b++) {
      const d = document.createElement('div');
      d.className = 'btn';
      d.textContent = glyph(p.kind, b as Btn);
      this.buttons.append(d);
    }
    this.sticks = this.el.querySelector('canvas')!;
    this.raw = this.el.querySelector('.raw')!;
  }

  update(pad: PadState): void {
    for (let b = 0; b < BUTTON_COUNT; b++) {
      const d = this.buttons.children[b] as HTMLDivElement;
      const v = pad.values[b]!;
      d.classList.toggle('on', pad.held(b as Btn));
      d.style.setProperty('--v', String(v));
    }
    this.drawSticks(pad);
    const gp = pad.source;
    this.raw.textContent =
      (pad.standard ? '' : `hat axis    ${pad.hatAxisIndex ?? 'not found (D-pad unmapped)'}\n`) +
      `raw axes    ${gp.axes.map((a) => a.toFixed(2).padStart(5)).join(' ')}\n` +
      `raw buttons ${gp.buttons.map((b, i) => (b.pressed || b.value > 0.05 ? `${i}:${b.value.toFixed(2)}` : '')).filter(Boolean).join(' ') || '—'}`;
  }

  private drawSticks(pad: PadState): void {
    const ctx = this.sticks.getContext('2d')!;
    const W = this.sticks.width;
    const H = this.sticks.height;
    ctx.clearRect(0, 0, W, H);
    const dz = pad.profile.deadzone;
    const sticks: [number, number, string][] = [
      [pad.axes[Axis.LX]!, pad.axes[Axis.LY]!, 'Left stick'],
      [pad.axes[Axis.RX]!, pad.axes[Axis.RY]!, 'Right stick'],
    ];
    sticks.forEach(([x, y, label], i) => {
      const cx = 100 + i * 220;
      const cy = 95;
      const R = 80;
      ctx.strokeStyle = '#556';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,90,90,0.18)';
      ctx.beginPath();
      ctx.arc(cx, cy, R * dz, 0, Math.PI * 2);
      ctx.fill();
      // Raw (red) and after dead zone (green).
      const out = applyRadialDeadzone(x, y, dz);
      dot(ctx, cx + x * R, cy + y * R, '#f66');
      dot(ctx, cx + out.x * R, cy + out.y * R, '#6f9');
      ctx.fillStyle = '#aab';
      ctx.font = '12px ui-monospace, monospace';
      ctx.fillText(`${label}  raw ${Math.hypot(x, y).toFixed(2)}`, cx - R, H - 4);
    });
  }
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.fill();
}

function esc(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
}

const CSS = `
.pad-debug { padding: 24px 32px; font-family: system-ui, sans-serif; }
.pad-debug h1 { margin: 0 0 8px; }
.pad-debug .note { opacity: .75; }
.pad-debug b { background: #e8eef2; color: #111; padding: 0 .35em; border-radius: .3em; }
.pad-debug .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(460px, 1fr)); gap: 20px; margin-top: 16px; }
.pad-debug .card { background: #12161c; border: 1px solid #2a323c; border-radius: 10px; padding: 14px 16px; }
.pad-debug h2 { margin: 0 0 8px; font-size: 18px; }
.pad-debug pre { margin: 0 0 10px; font: 12px/1.45 ui-monospace, Menlo, monospace; white-space: pre-wrap; word-break: break-all; color: #cfe; }
.pad-debug .btns { display: grid; grid-template-columns: repeat(9, 1fr); gap: 4px; margin-bottom: 10px; }
.pad-debug .btn { --v: 0; font: 11px ui-monospace, monospace; text-align: center; padding: 6px 0; border-radius: 4px;
  background: linear-gradient(to top, #2f7 calc(var(--v) * 100%), #222a33 0); color: #dde; }
.pad-debug .btn.on { outline: 2px solid #6f9; color: #000; }
`;
