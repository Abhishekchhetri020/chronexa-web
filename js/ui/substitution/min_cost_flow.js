/* A small deterministic min-cost max-flow, for the whole-day fill.
 *
 * Input: a node count, edges [{ from, to, cap, cost }] with integer costs,
 * a source and a sink. Every edge object gets `flow` set to the amount sent.
 * Successive shortest paths (SPFA), edges in their given order, so the same
 * input always gives the same result. */

export function minCostMaxFlow(nodeCount, edges, source, sink) {
  const graph = Array.from({ length: nodeCount }, () => []);
  const added = [];
  for (const edge of edges) {
    const forward = { to: edge.to, rev: graph[edge.to].length, cap: edge.cap, cost: edge.cost };
    const backward = { to: edge.from, rev: graph[edge.from].length, cap: 0, cost: -edge.cost };
    graph[edge.from].push(forward);
    graph[edge.to].push(backward);
    added.push({ input: edge, cap: edge.cap, forward });
  }

  let flow = 0;
  let cost = 0;
  for (;;) {
    const dist = new Array(nodeCount).fill(Infinity);
    const prevNode = new Array(nodeCount).fill(-1);
    const prevEdge = new Array(nodeCount).fill(-1);
    const queued = new Array(nodeCount).fill(false);
    dist[source] = 0;
    const queue = [source];
    queued[source] = true;
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      queued[v] = false;
      const base = dist[v];
      const list = graph[v];
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.cap <= 0) continue;
        const next = base + e.cost;
        if (next < dist[e.to]) {
          dist[e.to] = next;
          prevNode[e.to] = v;
          prevEdge[e.to] = i;
          if (!queued[e.to]) { queue.push(e.to); queued[e.to] = true; }
        }
      }
    }
    if (prevNode[sink] === -1) break;

    let push = Infinity;
    for (let v = sink; v !== source; v = prevNode[v]) {
      push = Math.min(push, graph[prevNode[v]][prevEdge[v]].cap);
    }
    for (let v = sink; v !== source; v = prevNode[v]) {
      const e = graph[prevNode[v]][prevEdge[v]];
      e.cap -= push;
      graph[v][e.rev].cap += push;
    }
    flow += push;
    cost += push * dist[sink];
  }

  for (const record of added) record.input.flow = record.cap - record.forward.cap;
  return { flow, cost };
}
