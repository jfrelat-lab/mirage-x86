// smoothing.js -- a machine's screen shown smaller than it is drawn is smoothed: image-rendering: pixelated, right when
// each pixel grows, drops whole columns then, and thin letters with them (a 1024x768 game in an 850-pixel stage).

/** Whether a `w` by `h` picture, fitted (object-fit: contain) in `cw` by `ch` CSS pixels, has fewer screen pixels than its own. */
export const shrunk = (w, h, cw, ch, dpr = 1) => cw > 0 && ch > 0 && Math.min(cw / w, ch / h) * dpr < 1;

/** Keep `canvas` smoothed while it is shrunk, as its size, its place on the page or its mode changes. */
export function smoothWhenShrunk(canvas) {
  const fit = () => { canvas.style.imageRendering = shrunk(canvas.width, canvas.height, canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1) ? 'auto' : ''; };
  new ResizeObserver(fit).observe(canvas);
  new MutationObserver(fit).observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
  fit();
}
