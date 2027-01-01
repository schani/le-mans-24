// Tap where the worker laid out the row, using the real canvas and pointer path.
export async function tap(b, id, fraction = 0.5, touch = false) {
  const row = `posterPanel()?.spots.find(s => s.id === '${id}')`;
  await b.until(`!!${row}`, 6000);
  const point = await b.eval(`(() => { const r = ${row}; return { x: innerWidth * (r.x + r.w * ${fraction}), y: innerHeight * (r.y + r.h / 2) }; })()`);
  if (touch) {
    for (const type of ['touchStart','touchEnd']) await b.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [point] : [] });
  } else for (const type of ['mousePressed','mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
}
