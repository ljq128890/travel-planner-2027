// LIVE.md 的限定回放，只在开发入口启用，不改变通用 v1 请求体。
import type { QueryForm, FormErrors } from './query.js';
import { postPlans, type PlanTransport } from './service.js';

export const scopes = { all: '全部方式', rail: '铁路', direct: '深圳直飞', via: '经广州转机' } as const;
export type Scope = keyof typeof scopes;
const day = '2026-12-31';
const maxTravelers = 9;
const origin = 'szu', destination = 'zzu';

export function replayTransport(scope: Scope): PlanTransport {
  return (query, signal) => postPlans(query, signal, '?scope=' + scope);
}

export function createReplay() {
  return {
    day, maxTravelers, origin, destination,
    title: '深圳到郑州，怎么走？',
    description: '深圳大学（粤海校区） → 郑州大学（主校区）',
    hint: '演示仅覆盖 12 月 31 日深圳大学 → 郑州大学，限 1–9 人，无托运。',
    balanced: [45,45,10] as const,
    defaults(): QueryForm {
      return {
        originId:origin, destinationId:destination, departure:day+'T06:00',
        timezone:'+08:00', bags:['0'], profile:'balanced', cost:'45', duration:'45',
        transfers:'10', budget:'', maxTransfers:'', latestArrival:'2027-01-01T20:00',
      };
    },
    validate(form: QueryForm, errors: FormErrors) {
      if (!errors.originId && form.originId !== origin) errors.originId = '这条线路暂未开放，演示仅从深圳大学出发';
      if (!errors.destinationId && form.destinationId !== destination) errors.destinationId = '这条线路暂未开放，演示仅到达郑州大学';
      if (!form.departure.startsWith(day+'T')) errors.departure = '演示仅覆盖 '+day;
      if (form.timezone !== '+08:00') errors.timezone = '请使用北京时间 +08:00';
      if (form.bags.length > maxTravelers || form.bags.some(n => Number(n) > 0))
        errors.bags = '演示仅支持 1–9 人且无托运行李';
    },
  };
}
export type Replay = ReturnType<typeof createReplay>;
