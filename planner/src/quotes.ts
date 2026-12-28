import { Value } from '@sinclair/typebox/value';
import { DateTimeSchema, NullableFenSchema } from '@trip/contracts';
import { accumulate, emptyFees } from './fares.js';
import type { Edge } from './services.js';

type Component = 'ticketCostFen' | 'connectionCostFen' | 'baggageCostFen';
type Ticket = { source: string; id: string; runId?: string; productId?: string };

// 本地查找已有的同行整单报价。每项只覆盖 [start, end) 内的一类费用。
export type QuoteLookup = (tickets: readonly Ticket[], bagsByTraveler: readonly number[]) => readonly {
  start: number;
  end: number;
  component: Component;
  amountFen: number | null;
  validUntil: string;
  source: string;
}[] | null;

export interface Settlement {
  fees: typeof emptyFees;
  amounts: (number | null)[];
}

function combine(edges: Edge[], parts: ReturnType<QuoteLookup>, asOf: number): Settlement | undefined {
  if (!parts?.length) return;
  const rows = edges.map(edge => ({ ...edge.fees }));
  const covered = rows.map(() => new Set<Component>());
  const grouped = new Set<number>();
  let fees = emptyFees;
  for (const { start, end, component, amountFen, validUntil, source } of parts) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > rows.length
      || !['ticketCostFen', 'connectionCostFen', 'baggageCostFen'].includes(component)
      || !Value.Check(NullableFenSchema, amountFen) || !source.trim()
      || !Value.Check(DateTimeSchema, validUntil) || Date.parse(validUntil) <= asOf) return;
    for (let i = start; i < end; i++) {
      if (covered[i].has(component)) return;
      covered[i].add(component);
      // 多段合价只加入整单，不能随意拆给各段。其他费用仍按原规则累加。
      rows[i][component] = end === start + 1 ? amountFen : 0;
      if (end > start + 1) grouped.add(i);
    }
    if (end > start + 1) fees = accumulate(fees, { ...emptyFees, [component]: amountFen, totalCostFen: amountFen });
  }
  const amounts = rows.map((row, i) => {
    const { ticketCostFen: ticket, connectionCostFen: connection, baggageCostFen: bags } = row;
    const sum = ticket === null || connection === null || bags === null ? null : ticket + connection + bags;
    const totalCostFen = sum !== null && Number.isSafeInteger(sum) ? sum : null;
    fees = accumulate(fees, { ...row, totalCostFen });
    return grouped.has(i) ? null : totalCostFen;
  });
  return { fees, amounts };
}

export function quoteForRequest(lookup: QuoteLookup, bags: number[], asOf: number) {
  const cache = new Map<string, Settlement | undefined>();
  const luggage = Object.freeze([...bags]);
  return (edges: Edge[]) => {
    const key = JSON.stringify(edges.map(e => e.key));
    if (!cache.has(key)) {
      const tickets = edges.map(({ service: s }) => ({
        id: s.id, source: s.source, ...('runId' in s && { runId: s.runId, productId: s.productId }),
      }));
      try {
        cache.set(key, combine(edges, lookup(tickets, luggage), asOf));
      } catch {
        // 查价失败时沿用未核价状态，其他行程仍可比较。
        cache.set(key, undefined);
      }
    }
    return cache.get(key);
  };
}
