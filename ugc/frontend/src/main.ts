import { createApp, h, onMounted, shallowRef } from 'vue';
import { exampleResponse, parseSnapshot, type UgcRoute, type UgcSnapshot } from '@trip/contracts';
import './style.css';

// 快照只传站点 ID。开发预览从同一组行程样例取中文名，未知站点原样展示。
const places = new Map<string, string>();
for (const { segments } of exampleResponse.routes) {
  for (const leg of segments) {
    places.set(leg.originId, leg.from);
    places.set(leg.destinationId, leg.to);
  }
}
const modes = {
  bus: '大巴', rail: '铁路', flight: '飞机', taxi: '打车', metro: '地铁', walk: '步行',
} satisfies Record<UgcRoute['mode'], string>;
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
});

function routePreview(route: UgcRoute) {
  const days = route.serviceDays.length === 7
    ? '每日'
    : route.serviceDays.toSorted((a, b) => a - b).map(day => '周' + '一二三四五六日'[day - 1]).join('、');
  const fare = route.fareFen === null ? '费用未知'
    : '¥' + (route.fareFen / 100).toFixed(2) + (route.fareUnit === 'person' ? ' / 人' : ' / 车');
  return h('article', { key: route.id }, [
    h('header', [h('span', modes[route.mode]), h('strong', fare)]),
    h('h2', [
      places.get(route.originId) ?? route.originId,
      h('span', { class: 'arrow', 'aria-label': '到' }, '→'),
      places.get(route.destinationId) ?? route.destinationId,
    ]),
    h('p', days + ' ' + route.departureTime + ' 出发 · 全程 ' + route.durationMin + ' 分钟'),
    h('footer', '有效期至 ' + clock.format(new Date(route.validUntil)) + '（北京时间）'),
  ]);
}

createApp({
  setup() {
    const snapshot = shallowRef<UgcSnapshot>();
    const error = shallowRef('');

    async function load() {
      error.value = '';
      try {
        const response = await fetch('/dev/snapshot', {
          cache: 'no-store', signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) {
          error.value = '读取投稿快照失败（HTTP ' + response.status + '），请检查开发服务。';
          return;
        }
        const data = await response.text();
        try {
          snapshot.value = parseSnapshot(JSON.parse(data));
        } catch {
          error.value = '快照格式或内容不符合共享契约，请检查 /dev/snapshot 返回的数据。';
        }
      } catch {
        error.value = '无法连接投稿开发服务或请求超时，请检查服务后重试。';
      }
    }

    onMounted(load);
    return () => {
      const data = snapshot.value;
      return h('main', [
        h('div', { class: 'eyebrow' }, '跨城出行 · 开发样例'),
        h('h1', '路线投稿预览'),
        h('p', { class: 'note' }, '仅展示模拟快照中已核实的路线，班次及票价不供实际出行参考。'),
        error.value
          ? h('section', { role: 'alert' }, [
              h('p', error.value), h('button', { type: 'button', onClick: load }, '重新读取'),
            ])
          : !data
            ? h('p', { role: 'status' }, '正在读取投稿快照…')
            : h('section', { 'aria-label': '已核实的路线' }, [
                h('p', { class: 'meta' }, '快照 v' + data.version + ' · ' +
                  clock.format(new Date(data.generatedAt)) + '（北京时间）'),
                ...(data.routes.length ? data.routes.map(routePreview) : [h('p', '本次快照没有有效路线。')]),
              ]),
      ]);
    };
  },
}).mount('#app');
