// Módulo de referencia. Un módulo exporta activate(ctx) y devuelve sus manejadores de acciones.
import os from 'node:os';

export default {
  async activate(ctx) {
    ctx.log.info(`system-info activo (${ctx.config.label})`);
    return {
      async info() {
        const queries = ((await ctx.storage.get('queries')) ?? 0) + 1;
        await ctx.storage.set('queries', queries);
        return {
          label: ctx.config.label,
          platform: `${os.type()} ${os.release()} (${os.arch()})`,
          node: process.version,
          cpus: os.cpus().length,
          loadAvg: os.loadavg(),
          memory: { totalMb: Math.round(os.totalmem() / 1048576), freeMb: Math.round(os.freemem() / 1048576) },
          uptimeSeconds: Math.round(os.uptime()),
          queries,
        };
      },
      async echo({ message }) {
        ctx.emit('echoed', { length: message.length });
        return { message, at: new Date().toISOString() };
      },
    };
  },
  async deactivate() {},
};
