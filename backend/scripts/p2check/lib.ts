import { execFileSync } from 'node:child_process';
import { io, type Socket } from 'socket.io-client';

/** Helpers for the M2 / Phase 2 evaluation script (two or more socket.io-client connections through Nginx). */

export const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';
export const PASSWORD = process.env.SEED_PASSWORD ?? 'password123';

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let counter = 0;
export const newId = (prefix = 'chk') =>
  `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export interface Session {
  token: string;
  user: { id: number; email: string; displayName: string; role: string };
}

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
  if (r.status !== 200) throw new Error(`login ${email} failed: ${r.status}`);
  return r.body;
}

export function connect(token: string | undefined): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, {
      transports: ['websocket'],
      auth: token === undefined ? {} : { token },
      reconnection: false,
      forceNew: true,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.close();
      reject(err);
    });
  });
}

export function emit<T = any>(
  socket: Socket,
  event: string,
  payload: unknown,
  ms = 15_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), ms);
    socket.emit(event, payload, (ack: T) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

/** Opens sockets until one is found on each instance; returns them keyed by instanceId. */
export async function connectOnEachInstance(
  token: string,
  tries = 40,
): Promise<Record<string, Socket>> {
  const found: Record<string, Socket> = {};
  const extra: Socket[] = [];
  for (let i = 0; i < tries && Object.keys(found).length < 2; i++) {
    const s = await connect(token);
    const { instanceId } = await emit(s, 'time:ping', { t0: Date.now() });
    if (found[instanceId]) extra.push(s);
    else found[instanceId] = s;
  }
  extra.forEach((s) => s.close());
  return found;
}

export function waitFor<T>(
  socket: Socket,
  event: string,
  pred: (p: T) => boolean,
  ms = 60_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, ms);
    const handler = (p: T) => {
      if (!pred(p)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(p);
    };
    socket.on(event, handler);
  });
}

/** Collects every payload of an event, for "exactly one auction:ended" style assertions. */
export function collect<T>(socket: Socket, event: string): T[] {
  const items: T[] = [];
  socket.on(event, (p: T) => items.push(p));
  return items;
}

export function sql(statement: string): string {
  return execFileSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'postgres',
      'psql',
      '-U',
      'auction',
      '-d',
      'auctionverse',
      '-tA',
      '-c',
      statement,
    ],
    { encoding: 'utf8' },
  ).trim();
}

export function compose(...args: string[]): string {
  return execFileSync('docker', ['compose', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export class Reporter {
  readonly results: { id: string; ok: boolean; note: string }[] = [];

  async run(id: string, title: string, fn: () => Promise<string | void>): Promise<void> {
    try {
      const note = (await fn()) ?? '';
      this.results.push({ id, ok: true, note });
      console.log(`PASS  ${id}  ${title}${note ? `  (${note})` : ''}`);
    } catch (err) {
      const note = (err as Error).message;
      this.results.push({ id, ok: false, note });
      console.log(`FAIL  ${id}  ${title}\n      ${note}`);
    }
  }

  summary(): number {
    const failed = this.results.filter((r) => !r.ok);
    console.log(`\n${this.results.length - failed.length}/${this.results.length} passed`);
    return failed.length === 0 ? 0 : 1;
  }
}

export function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`assertion failed: ${message}`);
}

/** JSON with sorted keys, so JSONB round trips (which reorder keys) compare equal. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y)))
      : v,
  );
}

export function eq<T>(actual: T, expected: T, what: string): void {
  if (stable(actual) !== stable(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
