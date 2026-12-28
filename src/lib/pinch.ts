function fingers(touches: TouchList) {
  const [a, b] = [touches[0], touches[1]];
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  };
}

// Anchor the same point on the grid under the fingers, even when the grid
// switches from centered to scrollable or the requested scale hits a limit.
export function pinchZoom(
  view: HTMLElement,
  size: () => number,
  resize: (pixels: number) => Promise<void>,
) {
  let pinch: { board: Element; x: number; y: number; ratio: number } | undefined;
  const events = new AbortController();
  const options = { passive: false, signal: events.signal };
  function prevent(event: Event) {
    if (event.cancelable) event.preventDefault();
  }
  function start(event: TouchEvent) {
    if (event.touches.length !== 2) return;
    const board = view.querySelector("[data-grid]");
    if (!board) return;
    prevent(event);
    const { x, y, distance } = fingers(event.touches);
    const rect = board.getBoundingClientRect();
    if (!rect.width || !rect.height || !distance) return;
    pinch = {
      board,
      x: (x - rect.left) / rect.width,
      y: (y - rect.top) / rect.height,
      ratio: size() / distance,
    };
  }
  async function move(event: TouchEvent) {
    const anchor = pinch;
    if (!anchor) return;
    prevent(event);
    if (event.touches.length !== 2) return;
    const { x, y, distance } = fingers(event.touches);
    await resize(anchor.ratio * distance);
    const rect = anchor.board.getBoundingClientRect();
    view.scrollLeft += rect.left + rect.width * anchor.x - x;
    view.scrollTop += rect.top + rect.height * anchor.y - y;
  }
  function end(event: TouchEvent) {
    if (!pinch) return;
    prevent(event);
    if (event.touches.length === 2) start(event);
    else if (event.touches.length === 0 || event.type === "touchcancel") pinch = undefined;
  }
  // Leave one-finger scrolling native. Safari also fires its own gesture events.
  view.addEventListener("touchstart", start, options);
  view.addEventListener("touchmove", move, options);
  view.addEventListener("touchend", end, options);
  view.addEventListener("touchcancel", end, options);
  view.addEventListener("gesturestart", prevent, options);
  view.addEventListener("gesturechange", prevent, options);
  return () => events.abort();
}
