#!/usr/bin/env node
// Calcula (y opcionalmente firma) el bloque de integridad de un módulo.
//   node scripts/module-integrity.js <dir-del-módulo> [--sign clave-privada.pem --key-id editor]
//   node scripts/module-integrity.js --keygen <key-id>     (genera par Ed25519 en settings/trusted-keys)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computeIntegrity, signaturePayload } from '../src/modules/integrity.js';
import { ROOT } from '../src/core/config.js';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

if (args[0] === '--keygen') {
  const keyId = args[1];
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(keyId ?? '')) { console.error('Uso: --keygen <key-id>'); process.exit(1); }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const dir = path.join(ROOT, 'settings', 'trusted-keys');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${keyId}.pem`), publicKey.export({ type: 'spki', format: 'pem' }));
  const priv = path.resolve(`${keyId}.private.pem`);
  fs.writeFileSync(priv, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  console.log(`Clave pública de confianza: settings/trusted-keys/${keyId}.pem\nClave privada (guárdela fuera del servidor): ${priv}`);
  process.exit(0);
}

const dir = args[0];
if (!dir || !fs.existsSync(path.join(dir, 'module.json'))) { console.error('Uso: module-integrity.js <dir-del-módulo> [--sign key.pem --key-id id]'); process.exit(1); }
const file = path.join(dir, 'module.json');
const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
manifest.integrity = computeIntegrity(dir);
delete manifest.signature;
const keyFile = opt('--sign');
if (keyFile) {
  const keyId = opt('--key-id');
  if (!keyId) { console.error('--sign requiere --key-id'); process.exit(1); }
  const sig = crypto.sign(null, signaturePayload(manifest), crypto.createPrivateKey(fs.readFileSync(keyFile)));
  manifest.signature = { keyId, value: sig.toString('base64') };
}
fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Integridad actualizada para ${manifest.id}@${manifest.version}: ${Object.keys(manifest.integrity.files).length} archivo(s)${keyFile ? ', firmado' : ''}`);
