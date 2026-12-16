import { MAX_PLAYERS, PLAYER_COLORS, type Slot } from '../input/slots';
import { aimAssistName } from '../input/settings';
import type { InputSource } from '../input/sources';

/** A full-screen DOM overlay (lobby, pause). */
class Screen {
  readonly el: HTMLDivElement;

  constructor(className: string) {
    this.el = document.createElement('div');
    this.el.className = `screen ${className}`;
    this.el.style.display = 'none';
    document.getElementById('app')!.append(this.el);
  }

  show(v: boolean): void {
    this.el.style.display = v ? 'flex' : 'none';
  }
}

/** Join screen: four slots, "press A to join" (PLAN.md §9). */
export class LobbyScreen extends Screen {
  constructor() {
    super('lobby');
  }

  render(
    slots: (Slot | null)[],
    describe: (s: InputSource) => string,
    leaveHint: (s: Slot) => string,
    canStart: boolean,
    startHint: string,
    soundOn: boolean,
    mode: { name: string; detail: string; prev: string; next: string },
  ): void {
    const cards = slots
      .slice(0, MAX_PLAYERS)
      .map((slot, i) => {
        const color = PLAYER_COLORS[i]!;
        if (!slot) {
          return `<div class="slot empty" style="--c:${color}"><div class="p">P${i + 1}</div><div class="msg">Press <b>A</b> or <b>Start</b><br>(<b>Enter</b> for keyboard)</div></div>`;
        }
        const assist = slot.source.kind === 'pad' ? `<div class="assist">Aim assist: <span>◀ ${esc(aimAssistName(slot.settings))} ▶</span><br><small>D-pad left/right</small></div>` : '';
        return `<div class="slot" style="--c:${color}"><div class="p">P${i + 1}</div><div class="dev">${esc(describe(slot.source))}</div>${assist}<div class="msg">${slot.source.kind === 'bot' ? 'Bot' : `Ready · <b>${esc(leaveHint(slot))}</b> to leave`}</div></div>`;
      })
      .join('');
    this.el.innerHTML = `
      <h1 class="logo"><img src="${import.meta.env.BASE_URL}logo.png" alt="Call of Ducky" /></h1>
      <div class="slots">${cards}</div>
      <div class="mode"><b>${esc(mode.prev)}</b> <span>${esc(mode.name)}</span> <b>${esc(mode.next)}</b><small>${esc(mode.detail)}</small></div>
      <div class="footer">${canStart ? `Press <b>${esc(startHint)}</b> to start` : 'Waiting for players…'}</div>
      ${soundOn ? '' : '<div class="sub">Sound is off until you click or press a key.</div>'}
      <div class="sub">Controller not showing up? Press any button on it. Open <code>?debug=pads</code> to inspect controllers.</div>`;
  }
}

export class PauseScreen extends Screen {
  constructor() {
    super('pause');
  }

  render(title: string, lines: string[]): void {
    this.el.innerHTML = `<h1>${esc(title)}</h1>${lines.map((l) => `<p>${l}</p>`).join('')}`;
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

export interface ResultRow {
  color: string;
  name: string;
  kills: number;
  downs: number;
  revives: number;
  deaths: number;
  /** Hits / shots, 0..1. */
  accuracy: number;
}

/** End of an arena run: won or failed, time, and per-player stats. */
export class ResultsScreen extends Screen {
  constructor() {
    super('results');
  }

  render(won: boolean, summary: string, rows: ResultRow[], hints: string): void {
    const body = rows
      .map(
        (r) =>
          `<tr><td style="color:${r.color}">${esc(r.name)}</td><td>${r.kills}</td><td>${r.revives}</td><td>${r.downs}</td><td>${r.deaths}</td><td>${Math.round(r.accuracy * 100)}%</td></tr>`,
      )
      .join('');
    this.el.innerHTML = `
      <h1 class="${won ? 'won' : 'failed'}">${won ? 'ARENA CLEARED' : 'MISSION FAILED'}</h1>
      <p>${esc(summary)}</p>
      <table><tr><th></th><th>Kills</th><th>Revives</th><th>Downed</th><th>Bled out</th><th>Accuracy</th></tr>${body}</table>
      <p>${hints}</p>`;
  }
}
