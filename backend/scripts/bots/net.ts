import { io, type Socket } from 'socket.io-client';
import type { Session } from './types';

/**
 * Minimal HTTP + Socket.IO helpers for the P3 scripts. Everything goes through Nginx (BASE_URL,
 * default http://localhost:8080), so the `instanceId` on every ack is real (P3.1). Deliberately
 * self-contained so the P3 tools do not depend on the P2 check script.
 */

export const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';
export const PASSWORD = process.env.SEED_PASSWORD ?? 'password123';

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let counter = 0;
export const newId = (prefix = 'bot'): string =>
  `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function api<T = any>(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const res = await fetch(`${BASE_URL}/api${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

export async function login(email: string): Promise<Session> {
  const r = await api<Session>('POST', '/auth/login', undefined, { email, password: PASSWORD });
  if (r.status !== 200) throw new Error(`login ${email} failed: HTTP ${r.status}`);
  return r.body;
}

export function connect(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, {
      transports: ['websocket'],
      auth: { token },
      reconnection: false,
      forceNew: true,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.close();
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

export function emit<T = any>(
  socket: Socket,
  event: string,
  payload: unknown,
  ms = 15_000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), ms);
    socket.emit(event, payload, (ack: T) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

export function waitFor<T>(
  socket: Socket,
  event: string,
  pred: (p: T) => boolean,
  ms: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, ms);
    const handler = (p: T): void => {
      if (!pred(p)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(p);
    };
    socket.on(event, handler);
  });
}

export const waitUntil = async (atMs: number): Promise<void> => {
  const delta = atMs - Date.now();
  if (delta > 0) await sleep(delta);
};
