/**
 * Thin REST client (§6.1). Adds the JWT bearer token, normalises error bodies, and funnels every
 * 401 into a single handler so an expired session sends the user back to /login (EC-P4-07).
 * Same-origin: requests go to `/api` through Nginx (proxied by Vite during development).
 */

const TOKEN_KEY = 'auctionverse.token';
const API_BASE = '/api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* storage unavailable (private mode); the in-memory session still works this page load */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

let unauthorizedHandler: (() => void) | null = null;

/** Registers the callback invoked when any REST call returns 401 (session expiry). */
export function onUnauthorized(handler: () => void): void {
  unauthorizedHandler = handler;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  return handleResponse<T>(res, token !== null);
}

/** Multipart upload (listing photos, P5.4). The browser sets the multipart boundary itself. */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers,
    body: form,
  });
  return handleResponse<T>(res, token !== null);
}

async function handleResponse<T>(res: Response, hadToken: boolean): Promise<T> {
  if (res.status === 401 && hadToken) {
    // A 401 on a request that carried a token means the session expired (EC-P4-07): clear it and
    // let the app route back to /login. A 401 on the login request (no token) falls through to the
    // generic handler below, so wrong credentials surface the server's own message.
    clearToken();
    unauthorizedHandler?.();
    throw new ApiError(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
  }

  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;

  if (!res.ok) {
    throw toApiError(res.status, data);
  }
  return data as T;
}

function toApiError(status: number, data: unknown): ApiError {
  const body = (data ?? {}) as {
    error?: { code?: string; message?: string };
    code?: string;
    message?: string;
  };
  const code = body.error?.code ?? body.code ?? 'REQUEST_FAILED';
  const message = body.error?.message ?? body.message ?? `Request failed (${status})`;
  return new ApiError(status, code, message);
}
