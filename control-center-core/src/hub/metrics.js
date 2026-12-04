// Métricas operativas en memoria (latencia, tasa de solicitudes, entrega de mensajes).
export class Metrics {
  constructor() {
    this.startedAt = Date.now();
    this.latencies = [];
    this.requestTimes = [];
    this.counters = { requests: 0, errors: 0, msgIn: 0, msgOut: 0, reliableSent: 0, reliableAcked: 0, reliableFailed: 0, invalidMessages: 0 };
  }

  recordRequest(ms, status) {
    this.counters.requests++;
    if (status >= 500) this.counters.errors++;
    this.latencies.push(ms);
    if (this.latencies.length > 1000) this.latencies.shift();
    const now = Date.now();
    this.requestTimes.push(now);
    while (this.requestTimes.length && now - this.requestTimes[0] > 60000) this.requestTimes.shift();
  }

  inc(name, n = 1) { this.counters[name] = (this.counters[name] ?? 0) + n; }

  snapshot() {
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const pct = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] * 10) / 10 : null);
    const settled = this.counters.reliableAcked + this.counters.reliableFailed;
    return {
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      requestsPerMinute: this.requestTimes.filter((t) => Date.now() - t <= 60000).length,
      latencyMs: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) },
      deliveryRate: settled ? Math.round((this.counters.reliableAcked / settled) * 10000) / 100 : 100,
      ...this.counters,
    };
  }
}
