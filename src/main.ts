import './style.css';
import { Assets } from './core/assets';
import { EventBus } from './core/events';
import { GameLoop } from './core/loop';
import { DebugOverlay } from './debug/overlay';
import { DemoScene } from './game/demoScene';
import { Renderer } from './render/renderer';

export type GameEvents = {
  'loop:tick': { tick: number };
};

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('#game canvas missing');

const renderer = new Renderer(canvas);
const events = new EventBus<GameEvents>();
const assets = new Assets();
const world = new DemoScene();

const loop = new GameLoop({
  step(dt, tick) {
    world.step(dt);
    events.emit('loop:tick', { tick });
  },
  render(alpha, frameSeconds) {
    renderer.beginFrame();
    world.sync(alpha);
    world.camera.aspect = renderer.aspect;
    world.camera.updateProjectionMatrix();
    renderer.gl.render(world.scene, world.camera);
    debug.update(frameSeconds);
  },
});

const debug = new DebugOverlay(renderer, loop);

// Pause the sim when the tab is hidden; rAF stops anyway, this keeps state clean.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) loop.stop();
  else loop.start();
});

loop.start();

// Handy in the browser console during development.
if (import.meta.env.DEV) {
  Object.assign(window, { game: { renderer, loop, events, assets, world } });
}
