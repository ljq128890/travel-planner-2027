import type { RouteQuote, Trip } from '@trip/contracts';

type Fen = number | null;
type Fees = Pick<RouteQuote, 'ticketCostFen' | 'connectionCostFen' | 'baggageCostFen' | 'totalCostFen'>;

// B 内部把每种实际可买的票作为独立选项。需要核销的接驳也有自己的实付单价。
export interface FareRule {
  fareUnit: Trip['fareUnit'];
  fareFen: Fen;
  feeKind: 'ticket' | 'connection';
  capacity?: number | null;
  includedBags?: number | null;
  extraBagFen?: Fen;
  requiresQuote?: boolean;
  requires?: string;
  redeem?: string;
  grant?: string;
}

export const emptyFees: Fees = {
  ticketCostFen: 0, connectionCostFen: 0, baggageCostFen: 0, totalCostFen: 0,
};

function amount(value: number): Fen {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function add(a: Fen, b: Fen): Fen {
  return a === null || b === null ? null : amount(a + b);
}

function bagsCost(rule: FareRule, bags: readonly number[]): Fen {
  const { includedBags, extraBagFen } = rule;
  if (includedBags === undefined && extraBagFen === undefined) return 0;
  let cost = 0;
  for (const count of bags) {
    if (!count) continue;
    if (includedBags == null || amount(includedBags) === null) return null;
    if (count <= includedBags) continue;
    if (extraBagFen == null || amount(extraBagFen) === null) return null;
    cost += (count - includedBags) * extraBagFen;
  }
  return amount(cost);
}

// 每个选项每次查询只计算一次。待整单核价的选项不能使用单买金额填补。
export function charge(rule: FareRule, bags: readonly number[]): Fees {
  const { capacity, fareFen } = rule;
  const units = rule.fareUnit === 'person' ? bags.length
    : capacity && capacity > 0 && Number.isSafeInteger(capacity) ? Math.ceil(bags.length / capacity) : null;
  const base = rule.requiresQuote || fareFen === null || amount(fareFen) === null || units === null
    ? null : amount(fareFen * units);
  const baggageCostFen = bagsCost(rule, bags);
  return {
    ticketCostFen: rule.feeKind === 'ticket' ? base : 0,
    connectionCostFen: rule.feeKind === 'connection' ? base : 0,
    baggageCostFen, totalCostFen: add(base, baggageCostFen),
  };
}

export function accumulate(a: Fees, b: Fees): Fees {
  return {
    ticketCostFen: add(a.ticketCostFen, b.ticketCostFen),
    connectionCostFen: add(a.connectionCostFen, b.connectionCostFen),
    baggageCostFen: add(a.baggageCostFen, b.baggageCostFen),
    totalCostFen: add(a.totalCostFen, b.totalCostFen),
  };
}

export function settle(fees: Fees, travelers: number): RouteQuote {
  const { totalCostFen } = fees;
  const n = BigInt(travelers);
  const perPersonCostFen = totalCostFen === null ? null
    : Number((2n * BigInt(totalCostFen) + n) / (2n * n));
  return { ...fees, perPersonCostFen, complete: totalCostFen !== null };
}

// 权益归属本条路径。返回 undefined 表示不具备购票条件，兄弟分支不受核销影响。
export function useTicket(rights: readonly string[], rule: FareRule): readonly string[] | undefined {
  if (rule.requires && !rights.includes(rule.requires)) return;
  let next = rights;
  if (rule.redeem) {
    const at = rights.indexOf(rule.redeem);
    if (at < 0) return;
    next = rights.toSpliced(at, 1);
  }
  if (rule.grant) next = [...next, rule.grant].sort();
  return next;
}
