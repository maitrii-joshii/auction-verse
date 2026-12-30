import fs from 'node:fs';

/**
 * Background processes (worker, automation) have no HTTP port, so their Docker health check reads
 * the age of a heartbeat file instead. The file is touched every `intervalMs` while the event loop
 * is alive.
 */
export const DEFAULT_HEARTBEAT_FILE = '/tmp/heartbeat';

export function startHeartbeat(file: string = DEFAULT_HEARTBEAT_FILE, intervalMs = 5_000): void {
  const beat = () => {
    try {
      const now = new Date();
      if (!fs.existsSync(file)) fs.writeFileSync(file, '');
      fs.utimesSync(file, now, now);
    } catch {
      // Health reporting must never crash the process.
    }
  };
  beat();
  setInterval(beat, intervalMs).unref();
}
