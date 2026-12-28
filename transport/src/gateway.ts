// 每个客户端共享一个预算。先扣预算再发送，失败也占用，不隐式重试。
export interface GatewayOptions {
  tripmatchKey?: string;
  amapKey?: string;
  points?: number;
  mapCalls?: number;
  cacheMs?: number;
  timeoutMs?: number;
  now?: () => number;
  send?: typeof fetch;
}

export function object(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
}
export function items(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }
export function business(v: unknown) {
  const row = object(v);
  if ((row.error_code != null && String(row.error_code) !== '0') ||
      (row.code != null && !['0', '200'].includes(String(row.code)))) throw Error('business');
  return row.data ?? v;
}

// Tripmatch 的文本可能是 Python 字典字面量。仅转写字符串和布尔/空值，
// 其余结构必须通过 JSON.parse，绝不执行供应商返回的表达式。
function literalJson(s: string) {
  const parts: string[] = [];
  let start = 0;
  const outside = (end: number) => parts.push(s.slice(start, end)
    .replace(/\bNone\b/g, 'null').replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false'));
  for (let i = 0; i < s.length; i++) {
    const quote = s[i];
    if (quote !== "'" && quote !== '"') continue;
    outside(i);
    let value = '"';
    for (i++; i < s.length && s[i] !== quote; i++) {
      const ch = s[i];
      if (ch === '\\') {
        const escaped = s[++i];
        value += escaped === "'" ? "'" : '\\' + escaped;
      } else value += ch === '"' ? '\\"' : ch;
    }
    if (i >= s.length) throw Error('mcp_invalid_json');
    parts.push(value + '"');
    start = i + 1;
  }
  outside(s.length);
  return parts.join('');
}

// 只解析完整的 JSON 文档。允许标题、围栏及单独的说明块，不从残缺票价中截取子对象。
export function decodeTripmatch(result: Record<string, unknown>): unknown {
  if (result.isError) throw Error('rpc');
  if (result.structuredContent != null) return business(result.structuredContent);
  const blocks = items(result.content).map(b => object(b).text)
    .filter((v): v is string => typeof v === 'string' && !!v.trim());
  if (!blocks.length) throw Error('mcp_empty');
  function parse(text: string): unknown {
    let s = text.trim();
    const fence = s.match(/^```(?:json)?\s*([\s\S]+?)\s*```$/i);
    if (fence) s = fence[1].trim();
    s = s.replace(/^[^\[\]{}\n]{1,100}[:：]\s*(?=[\[{])/, '');
    try {
      let value: unknown;
      try { value = JSON.parse(s); }
      catch { value = JSON.parse(literalJson(s)); }
      if (typeof value === 'string') value = JSON.parse(value);
      if (value && typeof value === 'object') return value;
    } catch { /* 另一个文本块可能包含剩余内容 */ }
    return undefined;
  }
  const parsed = blocks.map(parse);
  const docs = parsed.filter(v => v !== undefined);
  if (docs.length > 1) throw Error('mcp_ambiguous');
  if (docs.length === 1 && !blocks.some((b, i) => /[\[\]{}]/.test(b) && parsed[i] === undefined)) {
    return business(docs[0]);
  }
  const joined = blocks.length > 1 ? parse(blocks.join('')) : undefined;
  if (joined !== undefined) return business(joined);
  throw Error(blocks.some(b => /[\[{]/.test(b)) ? 'mcp_invalid_json' : 'mcp_text');
}

export function createGateway(options: GatewayOptions) {
  const { tripmatchKey, amapKey, now = Date.now, send = fetch, timeoutMs = 7000, cacheMs = 0 } = options;
  let { points = 0, mapCalls = 0 } = options;
  if (![points, mapCalls, cacheMs, timeoutMs].every(v => Number.isSafeInteger(v) && v >= 0)
    || timeoutMs < 1 || timeoutMs > 60000 || cacheMs > 300000) throw Error('invalid_limits');
  const cache = new Map<string, { value: unknown; fetched: number }>();
  const pending = new Map<string, Promise<{ value: unknown; fetched: number }>>();
  async function request(url: string, init: RequestInit) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await send(url, { ...init, redirect: 'error', signal });
      if (!response.ok) throw Error('http_' + response.status);
      return await response.json() as unknown;
    } catch (error) {
      if (error instanceof Error && /^http_\d{3}$/.test(error.message)) throw error;
      throw Error(signal.aborted ? 'timeout' : 'transport');
    }
  }
  async function shared(key: string, load: () => Promise<unknown>) {
    const hit = cache.get(key);
    if (hit && now() < hit.fetched + cacheMs) return structuredClone(hit);
    let task = pending.get(key);
    if (!task) {
      task = load().then(value => {
        const result = { value, fetched: now() };
        if (cacheMs) {
          if (cache.size >= 64) cache.delete(cache.keys().next().value!);
          cache.set(key, result);
        }
        return result;
      }).finally(() => pending.delete(key));
      pending.set(key, task);
    }
    return structuredClone(await task);
  }

  async function rpc(method: string, params?: unknown) {
    if (!tripmatchKey?.trim()) throw Error('missing_tripmatch_key');
    const response = object(await request('https://ai.variflight.com/servers/tripmatch/mcp', {
      method: 'POST', headers: { 'X-API-Key': tripmatchKey, 'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }));
    const result = object(response.result);
    if (response.error || result.isError || response.id !== 1) throw Error('rpc');
    return result;
  }
  let catalog: Promise<Record<string, unknown>[]> | undefined;
  let paused = false;
  // 仅保留最后一次解码失败的响应，供同进程回放；不写入日志、文件或异常消息。
  let failed: { result: Record<string, unknown>; until: number } | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function forgetFailure() {
    clearTimeout(expiry);
    failed = undefined;
  }
  function replayFailure(decode: typeof decodeTripmatch = decodeTripmatch) {
    if (!failed || failed.until <= now()) {
      forgetFailure();
      throw Error('no_replay');
    }
    return decode(structuredClone(failed.result));
  }
  function tools() {
    return catalog ??= rpc('tools/list').then(r => {
      if (!items(r.tools).length) throw Error('schema');
      return items(r.tools).map(object);
    }).catch(e => { catalog = undefined; throw e; });
  }

  async function tickets(mode: 'rail' | 'flight', from: string, to: string, date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
      || new Date(date).toISOString().slice(0, 10) !== date || !from.trim() || !to.trim() || from === to
      || (mode === 'flight' && ![from, to].every(x => /^[A-Z]{3}$/.test(x)))) throw Error('invalid_query');
    return shared(JSON.stringify([mode, from, to, date]), async () => {
      if (paused) throw Error('tripmatch_paused');
      if (points < 25) throw Error('points_limit');
      const list = await tools();
      const names = mode === 'rail' ? ['searchTrainTicketsByCity', 'searchTrainTickets'] : ['getFlightPriceByCities'];
      const tool = names.map(n => list.find(t => t.name === n)).find(Boolean);
      const schema = object(tool?.inputSchema);
      const fields = object(schema.properties);
      const args: Record<string, string> = mode === 'flight' ? { dep_city: from, arr_city: to, dep_date: date }
        : 'from_city' in fields ? { from_city: from, to_city: to, date } : { from, to, date };
      if (!tool || !Object.keys(args).every(k => Object.hasOwn(fields, k))
        || items(schema.required).some(k => !Object.hasOwn(args, String(k)))) throw Error('schema');
      if (points < 25) throw Error('points_limit');
      if (paused) throw Error('tripmatch_paused');
      points -= 25;
      try {
        const result = await rpc('tools/call', { name: tool.name, arguments: args });
        try { return decodeTripmatch(result); }
        catch (error) {
          forgetFailure();
          failed = { result, until: now() + 60000 };
          expiry = setTimeout(forgetFailure, 60000);
          expiry.unref();
          throw error;
        }
      } catch (error) {
        paused = true;
        throw error;
      }
    });
  }

  async function transit(origin: string, destination: string, city: string, date: string, time: string) {
    const valid = (s: string) => /^-?\d+(\.\d{1,6})?,-?\d+(\.\d{1,6})?$/.test(s)
      && s.split(',').every((n, i) => Math.abs(Number(n)) <= (i ? 90 : 180));
    if (!valid(origin) || !valid(destination) || origin === destination || !/^\d{3,4}$/.test(city)
      || !/^\d{4}-\d\d-\d\d$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('invalid_query');
    const params = new URLSearchParams({ origin, destination, city1: city, city2: city, date,
      time: time.replace(':', '-'), show_fields: 'cost' });
    return shared(params.toString(), async () => {
      if (!amapKey?.trim()) throw Error('missing_amap_key');
      if (mapCalls < 1) throw Error('map_limit');
      mapCalls--;
      params.set('key', amapKey);
      const r = object(await request('https://restapi.amap.com/v5/direction/transit/integrated?' + params, {}));
      if (String(r.status) !== '1') throw Error('map_business');
      return r.route;
    });
  }
  return { tickets, transit, cacheMs, injected: options.send !== undefined, remaining: () => ({ points, mapCalls }),
    pauseTickets() { paused = true; },
    replayFailure, forgetFailure,
    async check() { return (await tools()).map(t => String(t.name)); } };
}
export type Gateway = ReturnType<typeof createGateway>;
