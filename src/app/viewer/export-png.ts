import {AcApRasterImageConvertor, type AcTrView2d} from '@mlightcad/cad-simple-viewer';

const DRAW_CALLS = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'];
const MULTI_DRAW_CALLS = ['multiDrawArraysWEBGL', 'multiDrawElementsWEBGL'];

/**
 * Downloads the current view as an enlarged copy of what is on screen. The library's own export
 * renders off screen, where colours come out darker and lines stay 1px wide, so they all but
 * disappear once the image is scaled down to fit a window.
 */
export async function exportPng(view: AcTrView2d, longSide: number) {
  await view.waitUntilIdle();
  const renderer = view.renderer.internalRenderer;
  const scale = longSide / Math.max(view.width, view.height);
  const pixelRatio = renderer.getPixelRatio();
  let image: string;
  try {
    // also scales the lines that have a width of their own
    renderer.setPixelRatio(scale);
    withLineWidth(renderer.getContext() as WebGL2RenderingContext, Math.round(scale), () =>
      view.activeLayoutView.renderForExport(view.cadScene),
    );
    // the canvas is only readable until the browser paints
    image = renderer.domElement.toDataURL('image/png');
  } finally {
    renderer.setPixelRatio(pixelRatio);
    view.activeLayoutView.render(view.cadScene);
    view.isDirty = true;
  }
  new AcApRasterImageConvertor('png')['downloadDataUrl'](image);
}

/** WebGL only draws plain lines 1px wide, so this repeats them, shifted across `width` pixels. */
function withLineWidth(gl: WebGL2RenderingContext, width: number, draw: () => void) {
  if (width <= 1) {
    draw();
    return;
  }
  type Calls = Record<string, (...args: number[]) => void>;
  const context = gl as unknown as Calls;
  const multiDraw = gl.getExtension('WEBGL_multi_draw') as unknown as Calls | null;
  const shifts = Array.from({length: width}, (_, i) => i - Math.floor(width / 2));
  const offsets = [...shifts.map(i => [i, 0]), ...shifts.filter(i => i).map(i => [0, i])];
  const setViewport = gl.viewport.bind(gl);
  let [x, y, w, h]: number[] = gl.getParameter(gl.VIEWPORT);

  const thicken = (target: Calls, name: string) => {
    const call = target[name].bind(target);
    target[name] = (mode, ...args) => {
      if (mode !== gl.LINES && mode !== gl.LINE_STRIP && mode !== gl.LINE_LOOP) {
        call(mode, ...args);
        return;
      }
      for (const [dx, dy] of offsets) {
        setViewport(x + dx, y + dy, w, h);
        call(mode, ...args);
      }
      setViewport(x, y, w, h);
    };
  };
  try {
    gl.viewport = (...viewport) => {
      [x, y, w, h] = viewport;
      setViewport(x, y, w, h);
    };
    DRAW_CALLS.forEach(name => thicken(context, name));
    if (multiDraw) {
      MULTI_DRAW_CALLS.forEach(name => thicken(multiDraw, name));
    }
    draw();
  } finally {
    // uncovers the originals, which live on the prototypes
    ['viewport', ...DRAW_CALLS].forEach(name => delete context[name]);
    MULTI_DRAW_CALLS.forEach(name => delete multiDraw?.[name]);
  }
}
