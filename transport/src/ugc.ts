import { parseSnapshot, type UgcSnapshot } from '@trip/contracts';
import type { Service } from './rail.js';

// D 的 v1 协议只包含当地 HH:mm，国内路线按北京时间展开。
export function createUgcStore(now = Date.now) {
  let current: UgcSnapshot | undefined;
  function replace(value: unknown) {
    const next = parseSnapshot(value);
    if (Date.parse(next.generatedAt) > now() || (current && (next.version <= current.version
      || Date.parse(next.generatedAt) < Date.parse(current.generatedAt)))) return false;
    current = structuredClone(next);
    return true;
  }
  function day(date: string, policy: Partial<Record<Service['mode'], {
    cutoffSec: number; entrySec: number; exitSec: number;
  }>> = {}) {
    const start = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== date) throw Error('invalid_date');
    const weekday = new Date(start).getUTCDay() || 7;
    const offers: Service[] = [], rejected: string[] = [];
    for (const row of current?.routes ?? []) {
      if (!row.serviceDays.includes(weekday)) continue;
      const departure = date + 'T' + row.departureTime + ':00+08:00';
      const dep = Date.parse(departure);
      if (Date.parse(row.validUntil) <= Math.max(now(), dep)) continue;
      const timing = policy[row.mode] ?? (['rail', 'flight'].includes(row.mode) ? null :
        { entrySec: 0, exitSec: 0, cutoffSec: 0 });
      if (!timing || row.originId === row.destinationId || row.durationMin > 10080) {
        rejected.push(row.id);
        continue;
      }
      offers.push({
        id: row.id, runId: date + '/' + row.id, productId: 'ugc', source: 'ugc',
        mode: row.mode, originId: row.originId, destinationId: row.destinationId,
        departure, arrival: new Date(dep + row.durationMin * 60000).toISOString(),
        boardingCutoff: new Date(dep - timing.cutoffSec * 1000).toISOString(),
        entrySec: timing.entrySec, exitSec: timing.exitSec, availableSeats: null,
        validUntil: row.validUntil, fareFen: row.fareFen, fareUnit: row.fareUnit,
      });
    }
    return { version: current?.version, offers, rejected };
  }
  function start(base: string, intervalMs: number, send: typeof fetch = fetch) {
    const endpoint = new URL('/internal/v1/ugc/routes', base);
    if (!Number.isSafeInteger(intervalMs) || intervalMs < 1000 || intervalMs > 2147483647) throw Error('invalid_interval');
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let status: 'pending' | 'ok' | 'failed' = 'pending';
    async function sync() {
      try {
        const response = await send(endpoint, { redirect: 'error', signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw Error('ugc_http');
        const data = await response.json();
        if (stopped) return;
        const changed = replace(data);
        status = changed || current?.version === data.version ? 'ok' : 'failed';
      } catch { status = 'failed'; }
      finally { if (!stopped) timer = setTimeout(sync, intervalMs); }
    }
    const ready = sync();
    return { ready, status: () => status, stop() { stopped = true; clearTimeout(timer); } };
  }
  return { replace, day, start };
}
