import crypto from 'node:crypto';

export const newId = (prefix) => `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
export const nowIso = () => new Date().toISOString();
