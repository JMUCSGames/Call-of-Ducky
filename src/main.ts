import './style.css';
import { App } from './app';
import { startPadDebug } from './debug/padDebug';
import { Renderer } from './render/renderer';
import { initNav } from './world/nav';
import { initPhysics } from './world/physics';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('#game canvas missing');

if (new URLSearchParams(location.search).get('debug') === 'pads') {
  canvas.remove();
  startPadDebug(document.getElementById('app')!);
} else {
  await Promise.all([initPhysics(), initNav()]);
  const app = new App(new Renderer(canvas));
  app.start();
  if (import.meta.env.DEV) Object.assign(window, { game: app.internals });
}
