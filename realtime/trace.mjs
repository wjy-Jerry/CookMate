export class TraceBuffer {
  constructor(limit = 160, now = () => performance.now()) {
    this.limit = limit;
    this.now = now;
    this.events = [];
  }

  add(event, { traceId, ms, status } = {}) {
    this.events.push({ event, traceId: traceId || null, ms: Number.isFinite(ms) ? Math.round(ms * 1000) / 1000 : null,
      status: status ?? null, atMs: Math.round(this.now() * 10) / 10 });
    if (this.events.length > this.limit) this.events.shift();
  }

  summary() {
    const groups = new Map();
    for (const row of this.events) {
      if (row.ms === null) continue;
      if (!groups.has(row.event)) groups.set(row.event, []);
      groups.get(row.event).push(row.ms);
    }
    return [...groups].map(([event, values]) => {
      values.sort((a, b) => a - b);
      return { event, count: values.length, p50: values[Math.ceil(values.length / 2) - 1],
        p95: values[Math.ceil(values.length * 0.95) - 1] };
    });
  }
}
