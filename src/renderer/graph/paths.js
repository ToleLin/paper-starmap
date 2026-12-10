// Graph helpers: adjacency and the "closest path to the origin" in similarity space.

/** @returns {Map<string, Map<string, number>>} id -> (neighbour id -> weight) */
export function buildAdjacency(nodes, edges) {
  const adj = new Map(nodes.map(n => [n.id, new Map()]));
  for (const e of edges) {
    const s = typeof e.source === 'object' ? e.source.id : e.source;
    const t = typeof e.target === 'object' ? e.target.id : e.target;
    if (!adj.has(s) || !adj.has(t) || s === t) continue;
    adj.get(s).set(t, e.weight);
    adj.get(t).set(s, e.weight);
  }
  return adj;
}

/**
 * Dijkstra from `fromId` to the nearest of `targetIds`, where travelling along a link costs
 * 1 / weight (strong similarity = short hop). Returns the node ids along the path, or null.
 */
export function pathToNearest(adj, fromId, targetIds) {
  const targets = new Set(targetIds);
  if (!adj.has(fromId)) return null;
  if (targets.has(fromId)) return [fromId];
  const dist = new Map([[fromId, 0]]);
  const prev = new Map();
  const done = new Set();
  // The graphs here have a few dozen nodes, so a linear scan for the minimum is plenty.
  for (;;) {
    let current = null;
    let best = Infinity;
    for (const [id, d] of dist) if (!done.has(id) && d < best) { best = d; current = id; }
    if (current === null) return null;
    if (targets.has(current)) {
      const path = [current];
      while (prev.has(path[0])) path.unshift(prev.get(path[0]));
      return path;
    }
    done.add(current);
    for (const [next, weight] of adj.get(current)) {
      if (done.has(next)) continue;
      const d = best + 1 / Math.max(weight, 1e-6);
      if (d < (dist.get(next) ?? Infinity)) { dist.set(next, d); prev.set(next, current); }
    }
  }
}

export const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
