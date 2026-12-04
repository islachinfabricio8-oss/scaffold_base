// Validador de esquemas minimalista (subconjunto de JSON Schema) usado para
// mensajes, cuerpos de API, parámetros de acciones de módulos, manifiestos e intenciones.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

export function validate(schema, value, path = '$') {
  const errors = [];
  check(schema, value, path, errors);
  return errors;
}

function check(s, v, p, errors) {
  if (!s || s.type === 'any') return;
  if (v === undefined) return;
  if (s.type) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    const t = typeOf(v);
    const ok = types.some((x) => x === t || (x === 'number' && t === 'integer'));
    if (!ok) { errors.push(`${p}: se esperaba ${types.join('|')}, se recibió ${t}`); return; }
  }
  if (s.enum && !s.enum.includes(v)) errors.push(`${p}: valor no permitido (${s.enum.join(', ')})`);
  if (typeof v === 'string') {
    if (s.minLength !== undefined && v.length < s.minLength) errors.push(`${p}: longitud mínima ${s.minLength}`);
    if (s.maxLength !== undefined && v.length > s.maxLength) errors.push(`${p}: longitud máxima ${s.maxLength}`);
    if (s.pattern && !new RegExp(s.pattern).test(v)) errors.push(`${p}: formato inválido`);
  }
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) errors.push(`${p}: mínimo ${s.minimum}`);
    if (s.maximum !== undefined && v > s.maximum) errors.push(`${p}: máximo ${s.maximum}`);
  }
  if (Array.isArray(v)) {
    if (s.maxItems !== undefined && v.length > s.maxItems) errors.push(`${p}: máximo ${s.maxItems} elementos`);
    if (s.items) v.forEach((item, i) => check(s.items, item, `${p}[${i}]`, errors));
  }
  if (typeOf(v) === 'object') {
    for (const r of s.required ?? []) if (v[r] === undefined) errors.push(`${p}.${r}: requerido`);
    const props = s.properties ?? {};
    for (const [k, val] of Object.entries(v)) {
      if (props[k]) check(props[k], val, `${p}.${k}`, errors);
      else if (s.additionalProperties === false) errors.push(`${p}.${k}: propiedad no permitida`);
      else if (typeof s.additionalProperties === 'object') check(s.additionalProperties, val, `${p}.${k}`, errors);
    }
  }
}

export function applyDefaults(schema, value) {
  if (!schema?.properties || typeOf(value) !== 'object') return value;
  const out = { ...value };
  for (const [k, s] of Object.entries(schema.properties)) if (out[k] === undefined && s.default !== undefined) out[k] = structuredClone(s.default);
  return out;
}
