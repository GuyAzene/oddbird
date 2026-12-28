import { expect, it } from "vite-plus/test";
import { pinchZoom } from "../src/lib/pinch";

function setup() {
  let size = 20;
  const view = Object.assign(new EventTarget(), {
    scrollLeft: 0,
    scrollTop: 0,
    querySelector: () => ({
      // A 16 × 21 grid, centered horizontally until it exceeds 400px.
      getBoundingClientRect: () => ({
        width: size * 16,
        height: size * 21,
        left: Math.max(0, 200 - size * 8) - view.scrollLeft,
        top: 100 - view.scrollTop,
      }),
    }),
  });
  const detach = pinchZoom(
    view as unknown as HTMLElement,
    () => size,
    async (next) => {
      size = Math.min(next, 60);
    },
  );
  function send(type: string, ...points: number[][]) {
    const event = new Event(type, { cancelable: true });
    const touches = points.map(([clientX, clientY]) => ({ clientX, clientY }));
    view.dispatchEvent(Object.assign(event, { touches }));
    return event.defaultPrevented;
  }
  return { view, send, detach, size: () => size };
}

it("holds the pinched square under the moving midpoint as the board grows and hits its limit", async () => {
  const { view, send, size } = setup();
  expect(send("touchstart", [150, 300], [250, 300])).toBe(true);
  expect(send("touchmove", [80, 320], [280, 320])).toBe(true);
  await Promise.resolve();
  expect(size()).toBe(40);
  expect(view.scrollLeft).toBe(140);
  expect(view.scrollTop).toBe(180);
  send("touchmove", [0, 300], [400, 300]);
  await Promise.resolve();
  expect(size()).toBe(60);
  expect(view.scrollLeft).toBe(280);
  expect(view.scrollTop).toBe(400);
  send("touchmove", [150, 300], [250, 300]);
  await Promise.resolve();
  expect(size()).toBe(20);
  expect(view.scrollLeft).toBe(0);
  expect(view.scrollTop).toBe(0);
});

it("keeps single-finger panning native and releases touch and Safari gesture listeners", () => {
  const { send, detach } = setup();
  expect(send("gesturestart")).toBe(true);
  for (const end of ["touchend", "touchcancel"]) {
    expect(send("touchstart", [10, 10])).toBe(false);
    expect(send("touchmove", [10, 20])).toBe(false);
    expect(send("touchstart", [10, 20], [50, 20])).toBe(true);
    expect(send(end)).toBe(true);
  }
  detach();
  expect(send("gesturestart")).toBe(false);
  expect(send("touchstart", [10, 10], [50, 10])).toBe(false);
});
