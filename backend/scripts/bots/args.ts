/** Tiny `--flag value` / `--flag=value` parser shared by the P3 scripts (no dependency). */

export type Flags = Map<string, string>;

export function parseFlags(argv: string[]): Flags {
  const flags: Flags = new Map();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const eq = key.indexOf('=');
    if (eq >= 0) {
      flags.set(key.slice(0, eq), key.slice(eq + 1));
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(key, next);
      i++;
    } else {
      flags.set(key, 'true');
    }
  }
  return flags;
}

function toInt(key: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value)) throw new Error(`--${key} must be an integer, got "${raw}"`);
  return value;
}

export function flagInt(flags: Flags, key: string, def: number): number {
  const raw = flags.get(key);
  return raw === undefined ? def : toInt(key, raw);
}

export function flagOptionalInt(flags: Flags, key: string): number | null {
  const raw = flags.get(key);
  return raw === undefined ? null : toInt(key, raw);
}

export function flagStr(flags: Flags, key: string, def: string): string {
  return flags.get(key) ?? def;
}

/** `--max 50000` -> { min: null, max: 50000 }; `--max 10000-50000` -> { min: 10000, max: 50000 }. */
export function flagRange(flags: Flags, key: string): { min: number | null; max: number } | null {
  const raw = flags.get(key);
  if (raw === undefined) return null;
  const dash = raw.indexOf('-');
  if (dash < 0) return { min: null, max: toInt(key, raw) };
  return { min: toInt(key, raw.slice(0, dash)), max: toInt(key, raw.slice(dash + 1)) };
}
