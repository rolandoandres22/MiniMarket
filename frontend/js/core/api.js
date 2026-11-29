/**
 * Cliente HTTP único. Todas las peticiones usan la misma origin que el
 * frontend: `/api` en local (proxy) y en Vercel. Las cookies HttpOnly viajan
 * con `credentials: 'include'`; el token CSRF se copia de su cookie legible.
 */

const API_BASE = '/api';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export class ApiError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = Array.isArray(details) ? details : [];
  }
}

export function readCookie(name) {
  const prefix = `${encodeURIComponent(name)}=`;
  for (const part of document.cookie.split(';')) {
    const cookie = part.trim();
    if (cookie.startsWith(prefix)) return decodeURIComponent(cookie.slice(prefix.length));
  }
  return '';
}

export function toQuery(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.append(key, String(value));
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : '';
}

/**
 * @param {string} path ruta relativa a /api, por ejemplo '/products/search?q=...'
 * @param {object} options method, body, headers, csrf, raw, idempotencyKey
 */
export async function apiFetch(path, options = {}) {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = { ...(options.headers ?? {}) };
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;

  if (options.body !== undefined && options.body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  if (MUTATING_METHODS.has(method) && options.csrf !== false) {
    const token = readCookie('XSRF-TOKEN');
    if (token) headers['X-CSRF-Token'] = token;
  }

  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: options.body === undefined || options.body === null
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body),
      credentials: 'include'
    });
  } catch (error) {
    throw new ApiError(0, 'NETWORK_ERROR', 'No se pudo conectar con la API', []);
  }

  if (options.raw) {
    if (!response.ok) throw await buildApiError(response);
    return response;
  }

  if (response.status === 204) return null;

  const payload = await parseBody(response);
  if (!response.ok) throw buildApiErrorFromPayload(response.status, payload);
  return payload;
}

async function parseBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function buildApiError(response) {
  return buildApiErrorFromPayload(response.status, await parseBody(response));
}

function buildApiErrorFromPayload(status, payload) {
  const error = payload?.error ?? {};
  return new ApiError(
    status,
    error.code ?? 'INTERNAL_ERROR',
    error.message ?? 'La solicitud no pudo completarse',
    error.details ?? []
  );
}

export function errorMessage(error) {
  if (error instanceof ApiError) {
    const detail = error.details?.[0]?.message ?? error.details?.[0]?.msg;
    return detail ? `${error.message}: ${detail}` : error.message;
  }
  return error?.message ?? 'Error inesperado';
}
