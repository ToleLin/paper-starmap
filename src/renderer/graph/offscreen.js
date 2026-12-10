// Renders a graph in a detached, invisible container so it can be exported as an image even
// when the map itself is not on screen (for example while the Table view is open).
import { StarmapRenderer } from './renderer.js';

export function renderOffscreen(graph, { theme = 'light', dimmed = new Set(), width = 1200, height = 900 } = {}) {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;visibility:hidden;pointer-events:none;`;
  document.body.appendChild(host);
  const renderer = new StarmapRenderer(host);
  renderer.theme = theme;
  renderer.setGraph(graph);
  renderer.setDimmed(dimmed);
  return {
    toSvgString: options => renderer.toSvgString(options),
    toPngBlob: (options, scale) => renderer.toPngBlob(options, scale),
    dispose: () => { renderer.destroy(); host.remove(); },
  };
}
