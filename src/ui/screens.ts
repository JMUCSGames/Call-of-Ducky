import { MAX_PLAYERS, PLAYER_COLORS, type Slot } from '../input/slots';
import { aimAssistName } from '../input/settings';
import type { InputSource } from '../input/sources';
import type { Menu } from './menu';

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

export interface LobbyMode {
  name: string;
  detail: string;
  prev: string;
  next: string;
  /** Earned stars, e.g. "★★☆", or empty. */
  stars: string;
  difficulty: { name: string; prev: string; next: string; ff: boolean } | null;
  /** Cosmetic theme and the button that cycles it. */
  theme: { name: string; blurb: string; key: string };
  /** Button that opens Settings. */
  settingsKey: string;
  /** Empty slots will be played by AI allies (Settings → AI allies, not on the range). */
  allies: boolean;
}

export interface LobbyRole {
  name: string;
  /** Team color (Battle). */
  color?: string;
  brief: string;
  /** HTML: how to change it. */
  hint: string;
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
    mode: LobbyMode,
    roles: (LobbyRole | null)[] = [],
  ): void {
    const cards = slots
      .slice(0, MAX_PLAYERS)
      .map((slot, i) => {
        const color = PLAYER_COLORS[i]!;
        if (!slot) {
          const ally = mode.allies ? '<div class="ally">AI ally until someone joins</div>' : '';
          return `<div class="slot empty" style="--c:${color}"><div class="p">P${i + 1}</div>${ally}<div class="msg">Press <b>A</b> or <b>Start</b><br>(<b>Enter</b> for keyboard)</div></div>`;
        }
        const assist = slot.source.kind === 'pad' ? `<div class="assist">Aim assist: <span>◀ ${esc(aimAssistName(slot.settings))} ▶</span><br><small>D-pad left/right</small></div>` : '';
        const r = roles[i];
        const role = r ? `<div class="role"${r.color ? ` style="color:${r.color}"` : ''}>${esc(r.name)} <small>${esc(r.brief)}<br>${r.hint}</small></div>` : '';
        const warn = slot.source.alert || slot.source.warning ? `<div class="warn">${esc(slot.source.alert ?? slot.source.warning!)}</div>` : '';
        return `<div class="slot${slot.source.alert ? ' alerting' : ''}" style="--c:${color}"><div class="p">P${i + 1}</div><div class="dev">${esc(describe(slot.source))}</div>${warn}${role}${assist}<div class="msg">${slot.source.kind === 'bot' ? 'Bot' : `Ready · <b>${esc(leaveHint(slot))}</b> to leave`}</div></div>`;
      })
      .join('');
    this.el.innerHTML = `
      <h1 class="logo"><img src="${import.meta.env.BASE_URL}logo.png" alt="Call of Ducky" /></h1>
      <div class="slots">${cards}</div>
      <div class="mode"><b>${esc(mode.prev)}</b> <span>${esc(mode.name)}</span>${mode.stars ? `<span class="stars">${mode.stars}</span>` : ''} <b>${esc(mode.next)}</b>${
        mode.difficulty
          ? `<span class="diff"><b>${esc(mode.difficulty.prev)}</b>${esc(mode.difficulty.name)}${mode.difficulty.ff ? ' · <span class="ff">FRIENDLY FIRE ON</span>' : ''}<b>${esc(mode.difficulty.next)}</b></span>`
          : ''
      }<small>${esc(mode.detail)}</small><div class="theme"><b>${esc(mode.theme.key)}</b> Theme: <span>${esc(mode.theme.name)}</span> <small>${esc(mode.theme.blurb)}</small></div></div>
      <div class="footer">${canStart ? `Press <b>${esc(startHint)}</b> to start · <b>${esc(mode.settingsKey)}</b> settings` : 'Waiting for players…'}</div>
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

/**
 * A gamepad-driven menu (pause, settings), drawn over the game. `owner` names
 * the player driving it, in their color.
 */
export class MenuScreen extends Screen {
  private signature = '';

  constructor() {
    super('menu');
  }

  /** `preview`: the panel moves aside so the 3D character preview behind it shows. */
  render(menu: Menu, o: { owner?: { name: string; color: string }; footer: string; note?: string; preview?: boolean }): void {
    this.el.classList.toggle('preview', !!o.preview);
    const item = menu.current;
    const rows = menu.items
      .map((it, i) => {
        const head = it.section ? `<div class="section">${esc(it.section)}</div>` : '';
        const value = it.value ? `<span class="value">${it.change ? '<i>◀</i>' : ''}${esc(it.value())}${it.change ? '<i>▶</i>' : ''}</span>` : '';
        return `${head}<div class="item${i === menu.cursor ? ' sel' : ''}"><span class="label">${esc(it.label)}</span>${value}</div>`;
      })
      .join('');
    const owner = o.owner ? `<div class="owner" style="--c:${o.owner.color}">${esc(o.owner.name)}</div>` : '';
    const html = `<div class="panel">${owner}<h1>${esc(menu.title)}</h1><div class="items">${rows}</div>
      <div class="hint">${esc(item?.hint ?? '')}</div>${o.note ? `<div class="note">${o.note}</div>` : ''}<div class="footer">${o.footer}</div></div>`;
    if (html === this.signature) return;
    this.signature = html;
    this.el.innerHTML = html;
    this.el.querySelector('.item.sel')?.scrollIntoView({ block: 'nearest' });
  }

  /** Force a redraw next render (after show/hide). */
  invalidate(): void {
    this.signature = '';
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

/** End of a run: won or failed, time, stars, and per-player stats. */
export class ResultsScreen extends Screen {
  constructor() {
    super('results');
  }

  render(o: { title: string; won: boolean; summary: string; reason?: string; stars?: string; rows: ResultRow[]; hints: string; killsLabel?: string }): void {
    const { won, rows } = o;
    const body = rows
      .map(
        (r) =>
          `<tr><td style="color:${r.color}">${esc(r.name)}</td><td>${r.kills}</td><td>${r.revives}</td><td>${r.downs}</td><td>${r.deaths}</td><td>${Math.round(r.accuracy * 100)}%</td></tr>`,
      )
      .join('');
    this.el.innerHTML = `
      <h1 class="${won ? 'won' : 'failed'}">${esc(o.title)}</h1>
      ${o.stars ? `<div class="stars">${o.stars}</div>` : ''}
      ${o.reason ? `<p class="reason">${esc(o.reason)}</p>` : ''}
      <p>${esc(o.summary)}</p>
      <table><tr><th></th><th>${esc(o.killsLabel ?? 'Kills')}</th><th>Revives</th><th>Downed</th><th>Bled out</th><th>Accuracy</th></tr>${body}</table>
      <p>${o.hints}</p>`;
  }
}
