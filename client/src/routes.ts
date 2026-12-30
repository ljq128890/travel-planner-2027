import { h } from 'vue';
import type { Mode, PlannedRoute } from '@trip/contracts';
import type { PlanStore } from './store.js';
import { price, duration, localTime, zone, dayLabel } from './format.js';
import { icon } from './illustration.js';

const modes: Record<Mode, string> = { bus: '大巴', rail: '铁路', flight: '飞机', taxi: '打车', metro: '地铁', walk: '步行' };
function clock(iso: string) {
  return h('time', { datetime: iso }, [localTime(iso), h('small', zone(iso))]);
}
function timeBlock(iso: string, start: string) {
  const day = dayLabel(start, iso);
  return h('time', { class: 'big-time', datetime: iso }, [
    h('strong', [iso.slice(11, 16), day && h('sup', day)]),
    h('small', iso.slice(5, 10).replace('-', '/') + ' · ' + zone(iso)),
  ]);
}
function fareBreakdown(route: PlannedRoute) {
  const q = route.quote;
  if (!q?.complete || !q.totalCostFen) return null;
  const items = [
    ['票款',q.ticketCostFen], ['托运行李',q.baggageCostFen], ['接驳费用',q.connectionCostFen],
  ] as const;
  if (items.some(([,v])=>v === null)) return null;
  return h('div', { class:'fee-bar', 'aria-hidden':true },
    items.map(([label,v]) => h('span',{title:label + ' ' + price(v),style:{flexGrow:v!}})));
}
function routeDetails(route: PlannedRoute, open: boolean) {
  const quote = route.quote;
  return h('details', { class: 'route-details', open, key: route.routeId + '-details' }, [
    h('summary', [h('span', '行程与费用明细'), h('span', { class: 'summary-hint', 'aria-hidden': true }, '⌄')]),
    h('ol', { class: 'timeline', 'aria-label': '分段行程' }, route.segments.map((leg, index) => {
      const next = route.segments[index + 1];
      const wait = next ? (Date.parse(next.departure) - Date.parse(leg.arrival)) / 60000 : 0;
      return h('li', { key: index }, [
        h('div', { class: 'leg-heading' }, [h('span', { class: 'mode' }, [icon(leg.mode), modes[leg.mode]]), h('strong', [leg.from, ' → ', leg.to]), h('span', price(leg.costFen))]),
        h('div', { class: 'leg-times' }, [clock(leg.departure), h('span', '至'), clock(leg.arrival)]),
        h('p', { class: 'muted' }, '在途时间 ' + duration((Date.parse(leg.arrival) - Date.parse(leg.departure)) / 60000)),
        h('p', { class: 'source' }, '数据来源：' + leg.source),
        wait > 0 && h('div', { class: 'wait' }, '换乘与等待 ' + duration(wait) + '（已计入全程）'),
      ]);
    })),
    h('section', { class: 'cost-breakdown', 'aria-label': '费用明细' }, [
      h('h3', '全员费用明细'),
      quote ? [
        fareBreakdown(route),
        h('dl', [
          h('div', [h('dt', '票款'), h('dd', price(quote.ticketCostFen))]),
          h('div', [h('dt', '托运行李'), h('dd', price(quote.baggageCostFen))]),
          h('div', [h('dt', '接驳费用'), h('dd', price(quote.connectionCostFen))]),
          h('div', { class: 'total' }, [h('dt', '全程总价'), h('dd', price(quote.totalCostFen))]),
        ]),
        !quote.complete && h('p', { class: 'notice' }, '报价尚不完整，待确认项目不按零元计算。'),
      ] : h('p', { class: 'muted' }, '暂未提供费用拆分，请以路线总价和分段费用为参考。'),
      h('p', { class: 'muted' }, '分段费用为全员金额，包含该段附加费。人均费用由报价服务提供。'),
    ]),
  ]);
}

export function RouteCard({route,index,plans}: {route: PlannedRoute; index: number; plans: PlanStore}) {
  return h('article', { class: ['route-card', { chosen: plans.comparison.includes(route.routeId) }], key: route.routeId, 'aria-labelledby': 'route-title-' + index }, [
    h('div', { class: 'route-heading' }, [
      h('h3', { id:'route-title-' + index }, [
        h('span', {class:'route-number'}, '方案 ' + (index+1)),
        ...route.segments.map((leg,i)=>h('span',{ class:'transport' }, [
          i ? h('small','›') : null, icon(leg.mode), modes[leg.mode],
        ])),
      ]),
      plans.result!.routes.length > 1 && h('label', { class: 'compare-control' }, [h('input', { type: 'checkbox', checked: plans.comparison.includes(route.routeId),
        disabled: plans.comparison.length >= 3 && !plans.comparison.includes(route.routeId),
        onChange: () => plans.toggleComparison(route.routeId) }), '加入对比']),
    ]),
    h('div', { class: 'route-overview' }, [
      h('div', { class:'schedule' }, [
        timeBlock(route.departure,route.departure),
        h('div', {class:'journey-line'}, [
          h('strong',duration(route.durationMin)), h('div',{class:'rail-line'}),
          h('span',route.transfers ? '换乘 ' + route.transfers + ' 次' : '无需换乘'),
        ]),
        timeBlock(route.arrival,route.departure),
      ]),
      h('div',{class:'fare'},[
        h('strong',price(route.totalCostFen)), h('span',' 全员总价'),
        h('small','人均 ' + price(route.perPersonCostFen)),
      ]),
    ]),
    h('p',{class:'via'}, [route.segments[0].from,...route.segments.map(leg=>leg.to)].join(' → ')),
    route.totalCostFen === null && h('p', { class: 'notice' }, '总价待确认，暂不能判断是否符合预算。'),
    route.warnings.length > 0 && h('ul', { class: 'warnings', 'aria-label': '行程风险' }, route.warnings.map((warning, i) => h('li', { key: i }, [
      h('strong', warning.type === 'tight_transfer' ? '换乘余量 ' + warning.marginMin + ' 分钟' : warning.type === 'last_service' ? '末班车提醒' : '叫车风险'),
      h('p', warning.message),
    ]))),
    routeDetails(route, plans.result!.routes.length === 1),
  ]);
}

export function Comparison({plans}: {plans: PlanStore}) {
  const routes = plans.result?.routes.filter(route => plans.comparison.includes(route.routeId)) ?? [];
  if (!routes.length) return null;
  return h('section', { class: 'comparison', 'aria-labelledby': 'comparison-title' }, [
    h('div', { class: 'section-heading' }, [h('h3', { id: 'comparison-title', tabindex:-1 }, '路线对比'), h('button', { class: 'text-button', type: 'button', onClick: () => { plans.comparison = []; } }, '清空对比')]),
    routes.length > 1 && h('p', {class:'mobile-hint'},'左右滑动表格，查看各方案费用与行程。'),
    routes.length === 1 && h('p', { class: 'muted' }, '已选择 1 条，可再选择其他路线，最多对比 3 条。'),
    h('div', { class: 'table-scroll', tabindex: 0, role: 'region', 'aria-label': '路线对比表，可横向滚动' }, [h('table', [
      h('caption', { class: 'sr-only' }, '按推荐顺序对比已选路线'),
      h('thead', h('tr', [h('th', { scope: 'col' }, '对比项目'), ...routes.map(route => h('th', { scope: 'col' }, '方案 ' + ((plans.result?.routes.indexOf(route) ?? 0) + 1)))])),
      h('tbody', ([
        ['交通方式', (route: PlannedRoute) => route.segments.map(s => modes[s.mode]).join(' → ')],
        ['途经地点', (route: PlannedRoute) => route.segments.slice(0, -1).map(s => s.to).join(' → ') || '直达'],
        ['全员总价', (route: PlannedRoute) => price(route.totalCostFen)],
        ['人均费用', (route: PlannedRoute) => price(route.perPersonCostFen)],
        ['全程耗时', (route: PlannedRoute) => duration(route.durationMin)],
        ['出发', (route: PlannedRoute) => localTime(route.departure) + ' ' + zone(route.departure)],
        ['到达', (route: PlannedRoute) => localTime(route.arrival) + ' ' + zone(route.arrival)],
        ['换乘', (route: PlannedRoute) => route.transfers + ' 次'],
        ['票款', (route: PlannedRoute) => price(route.quote?.ticketCostFen ?? null)],
        ['托运行李', (route: PlannedRoute) => price(route.quote?.baggageCostFen ?? null)],
        ['接驳费用', (route: PlannedRoute) => price(route.quote?.connectionCostFen ?? null)],
        ['风险提醒', (route: PlannedRoute) => route.warnings.map(w => w.type === 'tight_transfer' ? '换乘余量 ' + w.marginMin + ' 分钟' : w.type === 'last_service' ? '末班车' : '叫车风险').join('；') || '无额外提醒'],
      ] as const).map(([label, value]) => h('tr', [h('th', { scope: 'row' }, label), ...routes.map(route => h('td', value(route)))]))),
    ])]),
  ]);
}
