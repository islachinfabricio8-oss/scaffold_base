#!/usr/bin/env node
// Punto de entrada del Control Center Hub.
import { Kernel } from './core/kernel.js';

const kernel = new Kernel();
let stopping = false;

async function shutdown(reason, code = 0) {
  if (stopping) return;
  stopping = true;
  try { await kernel.stop(reason); } catch (err) { console.error(err); }
  process.exit(code);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
// Un error no controlado del núcleo se registra y el proceso termina para que el
// gestor de procesos (Docker/systemd) lo reinicie en segundos (RT-016).
process.on('uncaughtException', (err) => {
  kernel.logger.error(`Excepción no controlada: ${err.stack}`);
  try { kernel.audit?.record({ event: 'system.crash', source: 'core:kernel', action: 'uncaught_exception', result: 'failure', severity: 'critical', finalState: 'reiniciando', details: { error: err.message } }); } catch {}
  shutdown('excepción no controlada', 1);
});
process.on('unhandledRejection', (err) => kernel.logger.error(`Promesa rechazada sin control: ${err?.stack ?? err}`));

try {
  await kernel.start();
  if (kernel.bootstrapCredentials) {
    process.stderr.write(`\n  Usuario administrador inicial creado.\n  usuario: ${kernel.bootstrapCredentials.username}\n  contraseña: ${kernel.bootstrapCredentials.password}\n  Esta contraseña no se volverá a mostrar: cámbiela tras el primer acceso.\n\n`);
  }
} catch (err) {
  kernel.logger.error(`No se pudo iniciar: ${err.message}`);
  process.exit(1);
}
