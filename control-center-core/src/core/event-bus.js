// Bus de eventos interno: desacopla los componentes del núcleo (diseño orientado a eventos).
import { EventEmitter } from 'node:events';

export class EventBus extends EventEmitter {
  constructor() {
    super({ captureRejections: true });
    this.setMaxListeners(200);
  }

  publish(topic, data) {
    const evt = { topic, ts: Date.now(), data };
    // Un suscriptor defectuoso nunca debe tumbar al emisor.
    for (const l of [...this.listeners(topic), ...this.listeners('*')]) {
      try { l(evt); } catch (err) { queueMicrotask(() => this.emit('subscriber.error', { topic, err })); }
    }
    return evt;
  }

  subscribe(topic, fn) {
    this.on(topic, fn);
    return () => this.off(topic, fn);
  }
}
