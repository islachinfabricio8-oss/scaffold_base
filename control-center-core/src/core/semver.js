// Subconjunto de semver suficiente para dependencias de módulos: *, x.y.z, ^x.y.z, ~x.y.z, >=x.y.z
const RE = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

export function parse(v) {
  const m = RE.exec(String(v).trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export const isValid = (v) => parse(v) !== null;

export function compare(a, b) {
  const pa = parse(a), pb = parse(b);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

export function isValidRange(range) {
  const r = String(range).trim();
  return r === '*' || isValid(r.replace(/^(\^|~|>=)/, ''));
}

export function satisfies(version, range) {
  const r = String(range).trim();
  if (r === '*') return isValid(version);
  const v = parse(version);
  if (!v) return false;
  const op = /^(\^|~|>=)/.exec(r)?.[1] ?? '';
  const base = parse(r.slice(op.length));
  if (!base) return false;
  const cmp = compare(version, r.slice(op.length));
  if (op === '') return cmp === 0;
  if (op === '>=') return cmp >= 0;
  if (op === '~') return cmp >= 0 && v[0] === base[0] && v[1] === base[1];
  // ^
  if (base[0] > 0) return cmp >= 0 && v[0] === base[0];
  if (base[1] > 0) return cmp >= 0 && v[0] === 0 && v[1] === base[1];
  return cmp === 0;
}
