// iOS and Android can shrink only the visual viewport while typing. Keep dialogs
// and the pinned clue above the keyboard without fighting browser pinch zoom.
export function fitViewport(node: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return;
  function resize() {
    if (!viewport || Math.abs(viewport.scale - 1) > 0.01) return;
    node.style.setProperty("--view-top", viewport.offsetTop + "px");
    node.style.setProperty("--view-height", viewport.height + "px");
    // Safari also pans the visual viewport on focus, even with a fixed body.
    if (node instanceof HTMLDialogElement) {
      document.body.style.setProperty("--dialog-offset", viewport.offsetTop + "px");
    }
    node.toggleAttribute("data-compact", viewport.height < 570);
    node.toggleAttribute(
      "data-keyboard",
      document.documentElement.clientHeight - viewport.height > 110,
    );
  }
  resize();
  window.addEventListener("resize", resize);
  viewport.addEventListener("resize", resize);
  viewport.addEventListener("scroll", resize);
  return () => {
    window.removeEventListener("resize", resize);
    viewport.removeEventListener("resize", resize);
    viewport.removeEventListener("scroll", resize);
  };
}
