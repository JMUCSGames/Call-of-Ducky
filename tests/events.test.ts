import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/core/events';

type E = { hit: { damage: number }; ping: undefined };

describe('EventBus', () => {
  it('delivers payloads and unsubscribes', () => {
    const bus = new EventBus<E>();
    const fn = vi.fn();
    const off = bus.on('hit', fn);
    bus.emit('hit', { damage: 5 });
    off();
    bus.emit('hit', { damage: 6 });
    expect(fn).toHaveBeenCalledExactlyOnceWith({ damage: 5 });
  });

  it('once fires a single time', () => {
    const bus = new EventBus<E>();
    const fn = vi.fn();
    bus.once('ping', fn);
    bus.emit('ping', undefined);
    bus.emit('ping', undefined);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
