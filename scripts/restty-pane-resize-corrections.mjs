// The only resize observer watched the canvas's first parent, the native scroll
// host. A release destroys that host and builds another around the new canvas,
// so a restored pane kept its old grid when its box changed. Watch the pane
// around the scroll host, which outlives every canvas.
export const paneResizeCorrections = [
  {
    original: `      const target = deps.getCanvas().parentElement ?? document.body;
      ro.observe(target);`,
    corrected: `      const canvas = deps.getCanvas();
      const target = canvas.closest(".restty-native-scroll-root")?.parentElement ?? canvas.parentElement ?? document.body;
      ro.observe(target);`,
  },
];
