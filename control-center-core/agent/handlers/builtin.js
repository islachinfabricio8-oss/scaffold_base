// Manejadores integrados del agente receptor. Cada uno declara su esquema de parámetros.
import os from 'node:os';

export default {
  ping: {
    description: 'Comprueba que el agente responde.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    run: async () => ({ pong: true, at: new Date().toISOString() }),
  },
  'system.info': {
    description: 'Información del equipo donde corre el agente.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    run: async () => ({
      hostname: os.hostname(), platform: `${os.type()} ${os.release()} (${os.arch()})`, node: process.version,
      cpus: os.cpus().length, loadAvg: os.loadavg(), memory: { totalMb: Math.round(os.totalmem() / 1048576), freeMb: Math.round(os.freemem() / 1048576) },
      uptimeSeconds: Math.round(os.uptime()),
    }),
  },
  echo: {
    description: 'Devuelve el mensaje recibido.',
    params: { type: 'object', required: ['message'], properties: { message: { type: 'string', maxLength: 2000 }, contexto: { type: ['string', 'object'] } }, additionalProperties: false },
    run: async ({ message }) => ({ message }),
  },
};
