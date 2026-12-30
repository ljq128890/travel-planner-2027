import type { Replay } from './replay.js';
import { exampleQuery, exampleResponse, parsePlanRequest, type PlanRequest } from '@trip/contracts';

// 只使用共享样例与仓库联调请求中已有的地点 ID。
export const campusStops = [
  { placeId: 'szu', name: '深圳大学（粤海校区）' },
  { placeId: 'zzu', name: '郑州大学（主校区）' },
];
export const places = [...new Map([
  ...campusStops,
  exampleQuery.origin, exampleQuery.destination,
  ...exampleResponse.routes.flatMap(route => route.segments.flatMap(segment => [
    { placeId: segment.originId, name: segment.from },
    { placeId: segment.destinationId, name: segment.to },
  ])),
].map(place => [place.placeId, place])).values()];

export const profiles = {
  student: { name: '学生 · 预算优先', weights: [60, 30, 10] },
  efficient: { name: '时间优先', weights: [20, 70, 10] },
  simple: { name: '少换乘', weights: [20, 20, 60] },
  balanced: { name: '均衡出行', weights: [34, 33, 33] },
} as const;
export type Profile = keyof typeof profiles | 'custom';
export interface QueryForm {
  originId: string;
  destinationId: string;
  departure: string;
  timezone: string;
  bags: string[];
  profile: Profile;
  cost: string;
  duration: string;
  transfers: string;
  budget: string;
  maxTransfers: string;
  latestArrival: string;
}
export type FormErrors = Partial<Record<keyof QueryForm | 'preferences', string>>;

export function initialForm(replay?: Replay): QueryForm {
  if (replay) return replay.defaults();
  return {
    originId: exampleQuery.origin.placeId, destinationId: exampleQuery.destination.placeId,
    departure: exampleQuery.departure.slice(0, 16), timezone: '+08:00',
    bags: exampleQuery.bagsByTraveler.map(String), profile: 'student',
    cost: '60', duration: '30', transfers: '10',
    budget: '3000', maxTransfers: '3', latestArrival: '',
  };
}

export function yuanToFen(value: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new TypeError('金额须为非负数，最多两位小数');
  const [yuan, decimal = ''] = value.split('.');
  const fen = Number(yuan) * 100 + Number(decimal.padEnd(2, '0'));
  if (!Number.isSafeInteger(fen)) throw new TypeError('金额过大');
  return fen;
}

function timestamp(value: string, timezone: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) {
    throw new TypeError('请选择完整的日期和时间');
  }
  const iso = value + (value.length === 16 ? ':00' : '') + timezone;
  // 使用共享契约的日历校验，保持填写的当地时间，不按设备时区转换。
  parsePlanRequest({ ...structuredClone(exampleQuery), departure: iso,
    constraints: { ...exampleQuery.constraints, latestArrival: null } });
  return iso;
}

function count(value: string): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new TypeError('请填写非负整数');
  return Number(value);
}

export function readQuery(form: QueryForm, replay?: Replay): { query?: PlanRequest; errors: FormErrors } {
  const errors: FormErrors = {};
  const origin = places.find(place => place.placeId === form.originId);
  const destination = places.find(place => place.placeId === form.destinationId);
  if (!origin) errors.originId = '请选择出发地';
  if (!destination) errors.destinationId = '请选择目的地';
  if (origin && destination && origin.placeId === destination.placeId) errors.destinationId = '目的地须与出发地不同';
  if (!/^[+-](?:[01]\d|2[0-3]):[0-5]\d$/.test(form.timezone)) errors.timezone = '时区格式应为 +08:00 或 -05:00';
  let departure = '', latestArrival: string | null = null;
  try { departure = timestamp(form.departure, form.timezone); }
  catch { errors.departure = '请选择有效的出发日期、时间和时区'; }
  if (form.latestArrival) {
    try {
      latestArrival = timestamp(form.latestArrival, form.timezone);
      if (Date.parse(latestArrival) <= Date.parse(departure)) errors.latestArrival = '最晚到达须晚于出发时间';
    } catch { errors.latestArrival = '请选择有效的最晚到达时间'; }
  }
  let bagsByTraveler: number[] = [], maxTransfers: number | null = null, budget: number | null = null;
  try {
    if (!form.bags.length) throw new TypeError();
    bagsByTraveler = form.bags.map(count);
  } catch { errors.bags = '请按每位旅客填写非负整数件托运行李'; }
  try { if (form.budget.trim()) budget = yuanToFen(form.budget.trim()); }
  catch (error) { errors.budget = (error as Error).message; }
  try { if (form.maxTransfers.trim()) maxTransfers = count(form.maxTransfers.trim()); }
  catch { errors.maxTransfers = '换乘上限须为非负整数，留空表示不限'; }
  const preferences = { cost: Number(form.cost), duration: Number(form.duration), transfers: Number(form.transfers) };
  if ([form.cost, form.duration, form.transfers].some(value => value.trim() === '') ||
      Object.values(preferences).some(value => !Number.isFinite(value) || value < 0 || value > 100) ||
      Object.values(preferences).every(value => value === 0)) errors.preferences = '三项权重须在 0–100 之间，且至少一项大于零';
  replay?.validate(form, errors);
  if (Object.keys(errors).length) return { errors };
  return { errors, query: parsePlanRequest({
    origin: origin!, destination: destination!, departure,
    travelers: bagsByTraveler.length, bagsByTraveler,
    preferences: { cost: preferences.cost / 100, duration: preferences.duration / 100, transfers: preferences.transfers / 100 },
    constraints: { maxTotalCostFen: budget, maxTransfers, latestArrival },
  }) };
}
