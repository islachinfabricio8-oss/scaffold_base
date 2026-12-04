// RT-013: verificación obligatoria de integridad antes de ejecutar cualquier módulo.
// - Todo archivo de código del módulo debe figurar en manifest.integrity.files con su SHA-256.
// - Opcionalmente (o de forma obligatoria si modules.requireSignature) firma Ed25519 de un editor de confianza.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.node', '.wasm']);
const SKIP_DIRS = new Set(['data', '.git']);

export function listCodeFiles(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) { out.push(path.relative(base, full)); continue; } // los enlaces se rechazan abajo
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) out.push(...listCodeFiles(full, base)); }
    else if (CODE_EXT.has(path.extname(e.name))) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.sort();
}

export const fileHash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export function computeIntegrity(dir) {
  const files = {};
  for (const rel of listCodeFiles(dir)) files[rel] = fileHash(path.join(dir, rel));
  return { algorithm: 'sha256', files };
}

export function signaturePayload(manifest) {
  const files = Object.fromEntries(Object.entries(manifest.integrity.files).sort(([a], [b]) => a.localeCompare(b)));
  return Buffer.from(JSON.stringify({ id: manifest.id, version: manifest.version, main: manifest.main, permissions: manifest.permissions ?? [], files }));
}

export function verifyModule(dir, manifest, { trustedKeysDir, requireSignature = false } = {}) {
  const errors = [];
  const declared = manifest.integrity?.files ?? {};
  const mainRel = path.relative(dir, path.resolve(dir, manifest.main)).split(path.sep).join('/');
  if (!declared[mainRel]) errors.push(`el punto de entrada ${mainRel} no figura en integrity.files`);
  for (const [rel, expected] of Object.entries(declared)) {
    const full = path.resolve(dir, rel);
    if (!full.startsWith(path.resolve(dir) + path.sep)) { errors.push(`ruta fuera del módulo: ${rel}`); continue; }
    if (!fs.existsSync(full)) { errors.push(`falta el archivo ${rel}`); continue; }
    if (fs.lstatSync(full).isSymbolicLink()) { errors.push(`enlace simbólico no permitido: ${rel}`); continue; }
    if (fileHash(full) !== expected) errors.push(`hash no coincide: ${rel}`);
  }
  for (const rel of listCodeFiles(dir)) if (!declared[rel]) errors.push(`archivo de código no declarado: ${rel}`);

  let signedBy = null;
  if (manifest.signature) {
    const keyFile = trustedKeysDir && path.join(trustedKeysDir, `${manifest.signature.keyId}.pem`);
    if (!keyFile || !fs.existsSync(keyFile)) errors.push(`clave de firma no confiable: ${manifest.signature.keyId}`);
    else {
      const ok = crypto.verify(null, signaturePayload(manifest), crypto.createPublicKey(fs.readFileSync(keyFile)), Buffer.from(manifest.signature.value, 'base64'));
      if (ok) signedBy = manifest.signature.keyId; else errors.push('firma inválida');
    }
  } else if (requireSignature) errors.push('se requiere firma y el módulo no está firmado');
  return { ok: errors.length === 0, errors, signedBy };
}
