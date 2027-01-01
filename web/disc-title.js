// The first visit has no circuit yet. Print its headings with the poster alphabet.
import { words, lean, long, slab, clean } from './sign.js';
export function lettering() {
  const ink = '#191447', paper = '#fff9dc';
  for (const [selector, fill, type] of [['h1', null, paper], ['#disc h2', '#75d5d9', ink], ['#pickLabel', '#e83526', paper]]) {
    const el = document.querySelector(selector), c = document.createElement('canvas'), g = c.getContext('2d');
    c.setAttribute('aria-hidden', 'true'); el.append(c);
    const paint = () => {
      const t = clean(el.firstChild.data), size = fill ? 70 : 200, width = long(t, size, 3);
      c.width = 2 * (width + 160); c.height = 2 * (size + 90); g.scale(2,2);
      if (fill) {
        g.fillStyle = ink; slab(g, 37, 22, width + 104, size + 54);
        g.fillStyle = fill; slab(g, 26, 10, width + 104, size + 54);
      }
      lean(g, c.height / 4, () => {
        if (!fill) {
          g.strokeStyle = ink;
          for (let n = 23; n >= 0; n--) words(g, t, 68 + n, 32 + n, size, { stroke: 22, apart: 3 });
        }
        g.fillStyle = type; words(g, t, fill ? 78 : 68, fill ? 37 : 32, size, { apart: 3 });
      });
    };
    paint(); new MutationObserver(paint).observe(el.firstChild, { characterData: true });
  }
}
