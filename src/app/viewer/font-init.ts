import {MainThreadRenderer} from '@mlightcad/mtext-renderer';

// The library only marks itself initialised once the font list has loaded, and until then every
// shape reads all the cached fonts again. A line type made of shapes draws thousands of them at
// once, which took gigabytes of memory and crashed the tab. Share the first run instead.
const renderer = MainThreadRenderer.prototype;
const initialize = renderer['ensureInitialized'];
const running = new WeakMap<MainThreadRenderer, Promise<void>>();
renderer['ensureInitialized'] = function (this: MainThreadRenderer) {
  const current = running.get(this);
  if (current) {
    return current;
  }
  const started: Promise<void> = initialize.call(this).finally(() => running.delete(this));
  running.set(this, started);
  return started;
};
