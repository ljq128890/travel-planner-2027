import { createApp, h, onMounted, shallowRef } from 'vue';
import { Loading, Tag } from 'vant';
import 'vant/lib/index.css';
import {
  exampleQuery, exampleResponse, parsePlanResponse,
  type Mode, type PlannedRoute, type PlanResponse,
} from '@trip/contracts';
import './style.css';

const live = new URLSearchParams(location.search).get('live') === '1';
const query = exampleQuery;
const bags = query.bagsByTraveler.reduce((sum, count) => sum + count, 0);
const offset = (iso: string) => iso.endsWith('Z') ? '+00:00' : iso.slice(-6);
const modes: Record<Mode, string> = {
  bus: '大巴', rail: '铁路', flight: '飞机', taxi: '打车', metro: '地铁', walk: '步行',
};
const statusText = {
  ok: '', partial: '数据不完整，仅展示已取得的结果。',
  no_route: '没有符合条件的路线。', invalid_input: '查询条件有误。', unavailable: '规划服务暂不可用。',
};

function price(fen: number | null) {
  if (fen === null) return '待确认';
  return fen === 0 ? '免费' : '¥' + (fen / 100).toFixed(fen % 100 ? 2 : 0);
}

function duration(minutes: number) {
  minutes = Math.round(minutes);
  const hours = Math.floor(minutes / 60);
  return [hours && hours + ' 小时', minutes % 60 && minutes % 60 + ' 分钟'].filter(Boolean).join(' ') || '不足 1 分钟';
}

// 沿用班次标注的当地时刻，避免浏览器时区改变行程日期。
function time(iso: string) {
  const day = iso.slice(0, 10);
  const zone = offset(iso);
  return h('time', { datetime: iso, title: iso }, [
    day !== query.departure.slice(0, 10) && h('small', day.slice(5)),
    iso.slice(11, 16),
    zone !== offset(query.departure) && h('small', 'UTC' + zone),
  ]);
}

function routeDetail(route: PlannedRoute) {
  return h('article', { key: route.routeId }, [
    h('div', { class: 'fare' }, [
      h('div', [h('span', '全程总价'), h('strong', price(route.totalCostFen))]),
      h('div', [h('span', '人均费用'), h('strong', price(route.perPersonCostFen))]),
    ]),
    h('div', { class: 'details' }, [
      h('div', { class: 'summary' }, [
        h('h2', '行程明细'),
        h('span', duration(route.durationMin) + ' · 换乘 ' + route.transfers + ' 次'),
      ]),
      h('ol', route.segments.map((leg, i) => {
        const next = route.segments[i + 1];
        const wait = next && (Date.parse(next.departure) - Date.parse(leg.arrival)) / 60000;
        return h('li', [
          h('div', { class: 'times' }, [time(leg.departure), time(leg.arrival)]),
          h('div', { class: 'leg' }, [
            h('div', { class: 'stops' }, [leg.from, h('i', '→'), leg.to]),
            h('strong', price(leg.costFen)),
            h('span', modes[leg.mode] + ' · ' + duration((Date.parse(leg.arrival) - Date.parse(leg.departure)) / 60000)),
          ]),
          wait > 0 && h('div', { class: 'wait' }, '换乘与等待 ' + Math.round(wait) + ' 分钟'),
        ]);
      })),
      ...route.warnings.map(warning => h('aside', [
        h('b', { 'aria-hidden': true }, '!'),
        h('div', [
          h('strong', warning.type === 'tight_transfer' ? '换乘余量 ' + warning.marginMin + ' 分钟'
            : warning.type === 'last_service' ? '注意末班车时间' : '注意叫车条件'),
          h('p', warning.message),
        ]),
      ])),
    ]),
  ]);
}

createApp({
  setup() {
    const result = shallowRef<PlanResponse | null>(live ? null : parsePlanResponse(exampleResponse));
    const error = shallowRef('');
    onMounted(async () => {
      if (!live) return;
      try {
        const response = await fetch('/api/v1/plans', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(query), signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        result.value = parsePlanResponse(await response.json());
      } catch (e) {
        error.value = '路线接口请求或校验失败。' + (e instanceof Error ? e.message : '');
      }
    });

    return () => h('main', [
      h('header', [
        h('span', { class: 'mark', 'aria-hidden': true }),
        h('strong', '跨城出行'),
        h(Tag, { color: '#dfede7', textColor: '#215c52' }, () => live ? '联调预览 · 模拟数据' : '开发预览 · 模拟数据'),
      ]),
      h('section', { class: 'journey' }, [
        h('p', query.departure.slice(0, 10) + '  ·  ' + query.travelers + ' 人同行  ·  托运 ' + bags + ' 件'),
        h('h1', [query.origin.name, h('span', '→'), query.destination.name]),
        h('p', [time(query.departure), ' 出发  ·  UTC' + offset(query.departure)]),
      ]),
      error.value ? h('p', { role: 'alert' }, error.value)
        : !result.value ? h(Loading, { color: '#0a685a' }, () => '正在请求路线…')
        : [
          result.value.status !== 'ok' && h('p', { role: 'status' }, statusText[result.value.status]),
          ...result.value.routes.map(routeDetail),
        ],
      live && h('a', { href: '/community/' }, '路线社区 →'),
    ]);
  },
}).mount('#app');
