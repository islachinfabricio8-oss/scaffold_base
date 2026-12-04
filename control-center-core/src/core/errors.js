export class CccError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new CccError(400, 'BAD_REQUEST', msg, details);
export const unauthorized = (msg = 'No autenticado', code = 'UNAUTHORIZED') => new CccError(401, code, msg);
export const forbidden = (msg = 'Permiso denegado') => new CccError(403, 'FORBIDDEN', msg);
export const notFound = (msg = 'No encontrado') => new CccError(404, 'NOT_FOUND', msg);
export const conflict = (msg, details) => new CccError(409, 'CONFLICT', msg, details);
export const locked = (msg) => new CccError(423, 'LOCKED', msg);
export const tooMany = (msg = 'Demasiadas solicitudes') => new CccError(429, 'RATE_LIMITED', msg);
export const unavailable = (msg) => new CccError(503, 'UNAVAILABLE', msg);
