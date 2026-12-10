// Draws the starmap: an SVG force-directed graph with zoom, pan, drag, hover and selection.
// The Preact component in GraphView.jsx owns one instance and feeds it state.
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from 'd3-force';
import { select } from 'd3-selection';
import { zoom as d3zoom, zoomIdentity } from 'd3-zoom';
import { drag as d3drag } from 'd3-drag';
import 'd3-transition';
import { CHART, makeYearScale, rampColor } from '../lib/theme.js';
import { nodeLabel } from '../lib/format.js';
import { buildAdjacency, pathToNearest, edgeKey } from './paths.js';

const R_MIN = 5.5;
const R_MAX = 26;
const LABEL_FONT = '11px system-ui, -apple-system, "Segoe UI", "Microsoft JhengHei UI", "PingFang TC", sans-serif';
const LABEL_H = 14;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

let measureCtx = null;
const widthCache = new Map();
function textWidth(text) {
  let w = widthCache.get(text);
  if (w !== undefined) return w;
  if (!measureCtx) {
    measureCtx = document.createElement('canvas').getContext('2d');
    if (measureCtx) measureCtx.font = LABEL_FONT;
  }
  w = measureCtx ? measureCtx.measureText(text).width : text.length * 6.4;
  widthCache.set(text, w);
  return w;
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const escapeXml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

export class StarmapRenderer {
  /**
   * @param {HTMLElement} container
   * @param {{onSelect?: (id: string|null) => void, onHover?: (id: string|null) => void, onLayout?: (positions: Record<string,[number,number]>) => void}} callbacks
   */
  constructor(container, callbacks = {}) {
    this.container = container;
    this.cb = callbacks;
    this.theme = 'light';
    this.showLabels = true;
    this.nodes = [];
    this.edges = [];
    this.byId = new Map();
    this.adj = new Map();
    this.originIds = [];
    this.selectedId = null;
    this.hoverId = null;
    this.dimmed = new Set();
    this.focus = null;
    this.transform = zoomIdentity;
    this.width = container.clientWidth || 800;
    this.height = container.clientHeight || 600;
    this.yearScale = makeYearScale([]);
    this.userMovedView = false;
    this.labelFrame = 0;

    this.svg = select(container).append('svg')
      .attr('class', 'starmap-svg')
      .attr('role', 'img')
      .attr('width', '100%')
      .attr('height', '100%');
    this.viewport = this.svg.append('g').attr('class', 'viewport');
    this.edgeLayer = this.viewport.append('g').attr('class', 'edges');
    this.nodeLayer = this.viewport.append('g').attr('class', 'nodes');
    this.labelLayer = this.svg.append('g').attr('class', 'labels').attr('aria-hidden', 'true');

    this.zoom = d3zoom()
      .scaleExtent([0.15, 8])
      .on('zoom', event => {
        this.transform = event.transform;
        this.viewport.attr('transform', event.transform);
        if (event.sourceEvent) this.userMovedView = true;
        this.scheduleLabels();
      });
    this.svg.call(this.zoom).on('dblclick.zoom', null);
    this.svg.on('click', event => {
      if (event.defaultPrevented) return;
      if (event.target.closest && event.target.closest('.node')) return;
      this.cb.onSelect?.(null);
    });

    this.simulation = forceSimulation()
      .force('link', forceLink().id(d => d.id))
      .force('charge', forceManyBody().strength(-260).distanceMax(700))
      .force('collide', forceCollide().radius(d => d.r + 9).strength(0.9).iterations(2))
      .force('x', forceX(0).strength(0.035))
      .force('y', forceY(0).strength(0.045))
      .on('tick', () => this.renderPositions())
      .on('end', () => this.emitLayout())
      .stop();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
  }

  destroy() {
    this.simulation.stop();
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.labelFrame);
    this.svg.on('.zoom', null).remove();
  }

  // ----------------------------------------------------------------------------- data
  setGraph(graph, { ariaLabel } = {}) {
    this.simulation.stop();
    if (ariaLabel) this.svg.attr('aria-label', ariaLabel);
    const cites = graph.nodes.map(n => n.citedByCount || 0).sort((a, b) => a - b);
    const cRef = Math.max(1, quantile(cites, 0.95));
    this.yearScale = makeYearScale(graph.nodes.map(n => n.year));
    this.originIds = graph.nodes.filter(n => n.isOrigin).map(n => n.id);

    const hasLayout = graph.nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y));
    const ranked = [...graph.nodes].sort((a, b) => (b.isOrigin - a.isOrigin) || (b.similarity - a.similarity));
    const rankOf = new Map(ranked.map((n, i) => [n.id, i]));
    const nOrigins = Math.max(1, this.originIds.length);

    this.nodes = graph.nodes.map(n => {
      const r = Math.max(n.isOrigin ? 9 : R_MIN, R_MIN + (R_MAX - R_MIN) * Math.sqrt(Math.min(1, (n.citedByCount || 0) / cRef)));
      let x, y;
      if (hasLayout) { x = n.x; y = n.y; }
      else if (n.isOrigin) {
        const k = this.originIds.indexOf(n.id);
        const a = (k / nOrigins) * Math.PI * 2;
        x = nOrigins > 1 ? Math.cos(a) * 70 : 0;
        y = nOrigins > 1 ? Math.sin(a) * 70 : 0;
      } else {
        // Start on a spiral: the more similar to the origin, the closer to the centre.
        const i = rankOf.get(n.id);
        const radius = 70 + (1 - Math.min(1, n.similarity || 0)) * 240 + i * 1.5;
        x = Math.cos(i * GOLDEN_ANGLE) * radius;
        y = Math.sin(i * GOLDEN_ANGLE) * radius;
      }
      return { id: n.id, paper: n, isOrigin: Boolean(n.isOrigin), r, x, y, label: nodeLabel(n) };
    });
    this.byId = new Map(this.nodes.map(n => [n.id, n]));

    const maxW = Math.max(1e-9, ...graph.edges.map(e => e.weight));
    this.edges = graph.edges
      .filter(e => this.byId.has(e.source) && this.byId.has(e.target) && e.source !== e.target)
      .map(e => ({ source: this.byId.get(e.source), target: this.byId.get(e.target), weight: e.weight, wn: Math.min(1, e.weight / maxW), key: edgeKey(e.source, e.target) }));
    this.adj = buildAdjacency(this.nodes, this.edges);

    const degree = new Map(this.nodes.map(n => [n.id, 0]));
    for (const e of this.edges) { degree.set(e.source.id, degree.get(e.source.id) + 1); degree.set(e.target.id, degree.get(e.target.id) + 1); }

    this.simulation.nodes(this.nodes);
    this.simulation.force('link')
      .links(this.edges)
      .distance(e => 46 + (1 - e.wn) * 190 + e.source.r + e.target.r)
      .strength(e => (0.25 + 0.75 * e.wn) / Math.max(1, Math.min(degree.get(e.source.id), degree.get(e.target.id)) * 0.6));

    this.buildDom();
    this.selectedId = this.byId.has(this.selectedId) ? this.selectedId : null;
    this.hoverId = null;
    this.userMovedView = false;

    if (!hasLayout) {
      this.simulation.alpha(1);
      for (let i = 0; i < 320; i++) this.simulation.tick();
    }
    this.simulation.alpha(0);
    this.renderPositions();
    this.applyHighlight();
    this.fit({ animate: false });
    if (!hasLayout) this.emitLayout();
  }

  buildDom() {
    const edgeSel = this.edgeLayer.selectAll('line').data(this.edges, d => d.key);
    edgeSel.exit().remove();
    this.edgeSel = edgeSel.enter().append('line').attr('class', 'edge').merge(edgeSel)
      .attr('stroke-width', d => 0.7 + d.wn * 3.3)
      .style('--edge-alpha', d => (0.12 + d.wn * 0.5).toFixed(3));

    const nodeSel = this.nodeLayer.selectAll('g.node').data(this.nodes, d => d.id);
    nodeSel.exit().remove();
    const enter = nodeSel.enter().append('g').attr('class', 'node');
    enter.append('circle').attr('class', 'node-hit');
    enter.append('circle').attr('class', 'node-origin-ring');
    enter.append('circle').attr('class', 'node-select-ring');
    enter.append('circle').attr('class', 'node-gap');
    enter.append('circle').attr('class', 'node-core');
    this.nodeSel = enter.merge(nodeSel)
      .attr('data-id', d => d.id)
      .classed('is-origin', d => d.isOrigin);
    this.nodeSel.select('.node-hit').attr('r', d => Math.max(d.r + 5, 13));
    this.nodeSel.select('.node-origin-ring').attr('r', d => d.r + 5.5);
    this.nodeSel.select('.node-select-ring').attr('r', d => d.r + (d.isOrigin ? 9.5 : 4.5));
    this.nodeSel.select('.node-gap').attr('r', d => d.r + 2);
    this.nodeSel.select('.node-core').attr('r', d => d.r);
    this.paintNodes();

    this.nodeSel
      .on('pointerenter', (event, d) => { if (event.pointerType !== 'touch') this.cb.onHover?.(d.id); })
      .on('pointerleave', (event) => { if (event.pointerType !== 'touch') this.cb.onHover?.(null); })
      .on('click', (event, d) => {
        if (event.defaultPrevented) return;
        event.stopPropagation();
        this.cb.onSelect?.(d.id);
      })
      .call(d3drag()
        .container(() => this.viewport.node())
        .clickDistance(4)
        .on('start', (event, d) => {
          if (!event.active) this.simulation.alphaTarget(0.12).restart();
          d.fx = d.x; d.fy = d.y;
          this.dragging = d.id;
        })
        .on('drag', (event, d) => { d.fx = event.x; d.fy = event.y; })
        .on('end', (event) => {
          if (!event.active) this.simulation.alphaTarget(0);
          this.dragging = null;
        }));

    const labelSel = this.labelLayer.selectAll('text').data(this.nodes, d => d.id);
    labelSel.exit().remove();
    this.labelSel = labelSel.enter().append('text').attr('class', 'node-label').merge(labelSel)
      .attr('data-id', d => d.id)
      .classed('is-origin', d => d.isOrigin)
      .text(d => d.label);
  }

  paintNodes() {
    if (!this.nodeSel) return;
    const palette = CHART[this.theme] || CHART.light;
    this.nodeSel.select('.node-core').attr('fill', d => {
      const t = this.yearScale.t(d.paper.year);
      return t === null ? palette.nullNode : rampColor(this.theme, t);
    });
  }

  // ----------------------------------------------------------------------------- state
  setTheme(theme) {
    if (theme === this.theme) return;
    this.theme = theme;
    this.paintNodes();
  }

  setShowLabels(show) {
    this.showLabels = Boolean(show);
    this.scheduleLabels();
  }

  setSelected(id) {
    this.selectedId = id && this.byId.has(id) ? id : null;
    this.applyHighlight();
  }

  setHover(id) {
    this.hoverId = id && this.byId.has(id) ? id : null;
    this.applyHighlight();
  }

  setDimmed(ids) {
    this.dimmed = ids instanceof Set ? ids : new Set(ids || []);
    this.applyHighlight();
  }

  /** Highlights a set of nodes (the map papers linked to a prior / derivative work). */
  setFocus(ids) {
    this.focus = ids && ids.length ? new Set(ids.filter(id => this.byId.has(id))) : null;
    this.applyHighlight();
  }

  /** Node ids from the selected node to the nearest origin, following the strongest links. */
  pathFromSelection() {
    if (!this.selectedId || this.originIds.includes(this.selectedId)) return null;
    return pathToNearest(this.adj, this.selectedId, this.originIds);
  }

  /** The node whose neighbourhood is emphasised: the hovered one, else a selected non-origin paper. */
  activeId() {
    if (this.hoverId) return this.hoverId;
    // A selected origin shows its ring but does not fade the rest: it is the default state of a
    // freshly opened map, and the whole map should be readable then.
    if (this.selectedId && !this.originIds.includes(this.selectedId)) return this.selectedId;
    return null;
  }

  applyHighlight() {
    if (!this.nodeSel) return;
    const active = this.activeId();
    const neighbours = active ? this.adj.get(active) : null;
    const path = this.pathFromSelection();
    const pathNodes = new Set(path || []);
    const pathEdges = new Set();
    if (path) for (let i = 0; i + 1 < path.length; i++) pathEdges.add(edgeKey(path[i], path[i + 1]));
    const focus = this.focus;

    const lit = id => {
      if (focus) return focus.has(id);
      if (!active) return true;
      return id === active || id === this.selectedId || neighbours?.has(id) || pathNodes.has(id);
    };
    this.litFn = lit;

    this.nodeSel
      .classed('is-selected', d => d.id === this.selectedId)
      .classed('is-hover', d => d.id === this.hoverId)
      .classed('is-focus', d => Boolean(focus?.has(d.id)))
      .classed('is-faded', d => !lit(d.id))
      .classed('is-dimmed', d => this.dimmed.has(d.id));

    this.edgeSel
      .classed('is-hot', d => !focus && Boolean(active) && (d.source.id === active || d.target.id === active))
      .classed('is-path', d => !focus && pathEdges.has(d.key))
      .classed('is-faded', d => {
        if (this.dimmed.has(d.source.id) || this.dimmed.has(d.target.id)) return true;
        if (focus) return !(focus.has(d.source.id) && focus.has(d.target.id));
        if (!active) return false;
        return !(d.source.id === active || d.target.id === active || pathEdges.has(d.key));
      });

    // Draw the selected node above its neighbours. The DOM is only touched when really needed,
    // and never for a mere hover: re-inserting the element under the pointer makes the browser
    // drop the click that is in progress.
    if (this.selectedId && !this.dragging) {
      const el = this.nodeSel.filter(d => d.id === this.selectedId).node();
      if (el && el.nextSibling) el.parentNode.appendChild(el);
    }
    this.scheduleLabels();
  }

  // ----------------------------------------------------------------------------- drawing
  renderPositions() {
    if (!this.nodeSel) return;
    this.edgeSel
      .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
      .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
    this.nodeSel.attr('transform', d => `translate(${d.x},${d.y})`);
    this.scheduleLabels();
  }

  scheduleLabels() {
    if (this.labelFrame) return;
    this.labelFrame = requestAnimationFrame(() => {
      this.labelFrame = 0;
      this.layoutLabels();
    });
  }

  /** Greedy label placement in screen space: important labels first, skip any that would collide. */
  layoutLabels() {
    if (!this.labelSel) return;
    const t = this.transform;
    const lit = this.litFn || (() => true);
    const active = this.activeId();
    const items = this.nodes.map(n => {
      const sx = t.applyX(n.x), sy = t.applyY(n.y), rs = n.r * t.k;
      let priority = n.r;
      if (n.isOrigin) priority += 4000;
      if (n.id === this.selectedId) priority += 3000;
      if (n.id === this.hoverId) priority += 2500;
      if (this.focus?.has(n.id)) priority += 1500;
      if (active && this.adj.get(active)?.has(n.id)) priority += 600;
      return { n, sx, sy, rs, priority, forced: n.isOrigin || n.id === this.selectedId || n.id === this.hoverId };
    }).sort((a, b) => b.priority - a.priority);

    const placed = [];
    const visible = new Map();
    const hits = (b, o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0;
    for (const it of items) {
      const { n, sx, sy, rs } = it;
      let show = it.forced || (this.showLabels && !this.dimmed.has(n.id) && lit(n.id));
      if (show && (sx < -60 || sy < -40 || sx > this.width + 60 || sy > this.height + 40)) show = false;
      let box = null;
      if (show) {
        const w = textWidth(n.label) + 6;
        const y0 = sy + rs + (n.isOrigin ? 9 : 3);
        box = { x0: sx - w / 2, x1: sx + w / 2, y0, y1: y0 + LABEL_H };
        if (!it.forced) {
          for (const o of placed) if (hits(box, o)) { show = false; break; }
          if (show) {
            // Do not print a label across another (clearly visible) circle.
            for (const other of items) {
              if (other.n === n || other.rs < 5) continue;
              const cx = Math.max(box.x0, Math.min(other.sx, box.x1));
              const cy = Math.max(box.y0, Math.min(other.sy, box.y1));
              if ((cx - other.sx) ** 2 + (cy - other.sy) ** 2 < (other.rs + 1) ** 2) { show = false; break; }
            }
          }
        }
      }
      if (show && box) { placed.push(box); visible.set(n.id, box); }
    }

    this.labelSel
      .attr('display', d => (visible.has(d.id) ? null : 'none'))
      .attr('x', d => (visible.has(d.id) ? (visible.get(d.id).x0 + visible.get(d.id).x1) / 2 : 0))
      .attr('y', d => (visible.has(d.id) ? visible.get(d.id).y0 + 11 : 0))
      .classed('is-strong', d => d.isOrigin || d.id === this.selectedId || d.id === this.hoverId);
    this.visibleLabels = visible;
  }

  // ----------------------------------------------------------------------------- view
  handleResize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h || (w === this.width && h === this.height)) return;
    const first = this.width === 0 || this.height === 0;
    this.width = w; this.height = h;
    if (!this.nodes.length) return;
    if (first || !this.userMovedView) this.fit({ animate: false });
    else this.scheduleLabels();
  }

  bounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of this.nodes) {
      x0 = Math.min(x0, n.x - n.r - 8); x1 = Math.max(x1, n.x + n.r + 8);
      y0 = Math.min(y0, n.y - n.r - 8); y1 = Math.max(y1, n.y + n.r + 8);
    }
    if (!Number.isFinite(x0)) return { x0: -100, y0: -100, x1: 100, y1: 100 };
    return { x0, y0, x1, y1 };
  }

  fitTransform(width = this.width, height = this.height, pad = 44) {
    const b = this.bounds();
    const bw = Math.max(1, b.x1 - b.x0), bh = Math.max(1, b.y1 - b.y0);
    // Leave room below for labels, which are drawn in screen space.
    const k = Math.min(2.4, Math.max(0.15, Math.min((width - pad * 2) / bw, (height - pad * 2 - LABEL_H) / bh)));
    const tx = width / 2 - k * (b.x0 + b.x1) / 2;
    const ty = (height - LABEL_H) / 2 - k * (b.y0 + b.y1) / 2;
    return zoomIdentity.translate(tx, ty).scale(k);
  }

  fit({ animate = true } = {}) {
    if (!this.nodes.length || !this.width || !this.height) return;
    const target = this.fitTransform();
    this.userMovedView = false;
    if (animate) this.svg.transition().duration(380).call(this.zoom.transform, target);
    else this.svg.call(this.zoom.transform, target);
  }

  zoomBy(factor) {
    this.userMovedView = true;
    this.svg.transition().duration(200).call(this.zoom.scaleBy, factor);
  }

  /** Pans so the node is comfortably inside the view (no zoom change), if it is not already. */
  reveal(id) {
    const n = this.byId.get(id);
    if (!n) return;
    const t = this.transform;
    const sx = t.applyX(n.x), sy = t.applyY(n.y);
    const margin = 70;
    if (sx > margin && sx < this.width - margin && sy > margin && sy < this.height - margin) return;
    const target = zoomIdentity.translate(this.width / 2 - t.k * n.x, this.height / 2 - t.k * n.y).scale(t.k);
    this.svg.transition().duration(320).call(this.zoom.transform, target);
  }

  /** Screen position (relative to the container) and radius of a node, for the tooltip. */
  screenPosition(id) {
    const n = this.byId.get(id);
    if (!n) return null;
    return { x: this.transform.applyX(n.x), y: this.transform.applyY(n.y), r: n.r * this.transform.k };
  }

  emitLayout() {
    if (!this.cb.onLayout || !this.nodes.length) return;
    const positions = {};
    for (const n of this.nodes) positions[n.id] = [Math.round(n.x * 10) / 10, Math.round(n.y * 10) / 10];
    this.cb.onLayout(positions);
  }

  // ----------------------------------------------------------------------------- export
  /** A self-contained SVG of the whole map (inline colours, no CSS variables). */
  toSvgString({ title = '', footer = '' } = {}) {
    const palette = CHART[this.theme] || CHART.light;
    const b = this.bounds();
    const pad = 36;
    const head = title ? 46 : 0;
    const foot = footer ? 28 : 0;
    const width = Math.ceil(b.x1 - b.x0 + pad * 2);
    const height = Math.ceil(b.y1 - b.y0 + pad * 2 + head + foot + LABEL_H);
    const ox = pad - b.x0, oy = pad + head - b.y0;
    const font = 'system-ui, -apple-system, Segoe UI, Microsoft JhengHei UI, PingFang TC, sans-serif';
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${escapeXml(font)}">`);
    out.push(`<rect width="100%" height="100%" fill="${palette.surface}"/>`);
    if (title) out.push(`<text x="${pad}" y="${pad + 4}" font-size="15" font-weight="600" fill="${palette.ink}">${escapeXml(title.length > 110 ? `${title.slice(0, 108)}…` : title)}</text>`);
    out.push('<g>');
    for (const e of this.edges) {
      if (this.dimmed.has(e.source.id) || this.dimmed.has(e.target.id)) continue;
      out.push(`<line x1="${(e.source.x + ox).toFixed(1)}" y1="${(e.source.y + oy).toFixed(1)}" x2="${(e.target.x + ox).toFixed(1)}" y2="${(e.target.y + oy).toFixed(1)}" stroke="rgb(${palette.edge})" stroke-opacity="${(0.12 + e.wn * 0.5).toFixed(3)}" stroke-width="${(0.7 + e.wn * 3.3).toFixed(2)}" stroke-linecap="round"/>`);
    }
    out.push('</g><g>');
    const ordered = [...this.nodes].sort((a, c) => c.r - a.r);
    for (const n of ordered) {
      const t = this.yearScale.t(n.paper.year);
      const fill = t === null ? palette.nullNode : rampColor(this.theme, t);
      const cx = (n.x + ox).toFixed(1), cy = (n.y + oy).toFixed(1);
      const opacity = this.dimmed.has(n.id) ? ' opacity="0.14"' : '';
      out.push(`<g${opacity}>`);
      if (n.isOrigin) out.push(`<circle cx="${cx}" cy="${cy}" r="${(n.r + 5.5).toFixed(1)}" fill="none" stroke="${palette.gold}" stroke-width="2.5"/>`);
      out.push(`<circle cx="${cx}" cy="${cy}" r="${(n.r + 2).toFixed(1)}" fill="${palette.surface}"/>`);
      out.push(`<circle cx="${cx}" cy="${cy}" r="${n.r.toFixed(1)}" fill="${fill}"/>`);
      out.push('</g>');
    }
    out.push('</g><g font-size="11" text-anchor="middle">');
    // Labels: same greedy placement as on screen, at scale 1.
    const placed = [];
    const byPriority = [...this.nodes].sort((a, c) => (c.isOrigin - a.isOrigin) || (c.r - a.r));
    for (const n of byPriority) {
      if (this.dimmed.has(n.id)) continue;
      const w = textWidth(n.label) + 6;
      const x = n.x + ox, y0 = n.y + oy + n.r + (n.isOrigin ? 9 : 3);
      const box = { x0: x - w / 2, x1: x + w / 2, y0, y1: y0 + LABEL_H };
      if (!n.isOrigin && placed.some(o => box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0)) continue;
      placed.push(box);
      out.push(`<text x="${x.toFixed(1)}" y="${(y0 + 11).toFixed(1)}" fill="${n.isOrigin ? palette.ink : palette.ink2}" font-weight="${n.isOrigin ? 600 : 400}" stroke="${palette.surface}" stroke-width="3" paint-order="stroke" stroke-linejoin="round">${escapeXml(n.label)}</text>`);
    }
    out.push('</g>');
    if (footer) out.push(`<text x="${pad}" y="${height - 14}" font-size="11" fill="${palette.ink2}">${escapeXml(footer)}</text>`);
    out.push('</svg>');
    return { svg: out.join(''), width, height };
  }

  /** Rasterises the export SVG to a PNG blob. */
  async toPngBlob(options = {}, scale = 2) {
    const { svg, width, height } = this.toSvgString(options);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const img = new Image();
      await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('Could not render the map image')); img.src = url; });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      return await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not encode the PNG'))), 'image/png'));
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
