/// <reference types="vite/client" />
import { createApp, h, ref, onMounted, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { Loading } from 'vant';
import 'vant/es/loading/style/index.mjs';
import type { PlanResponse } from '@trip/contracts';
import { createPlanStore } from './store.js';
import { requestPlans, previewPlans } from './service.js';
import { createReplay, replayTransport, scopes, type Scope } from './replay.js';
import { useQueryForm } from './form.js';
import { RouteCard, Comparison } from './routes.js';
import { panorama, icon } from './illustration.js';
import './style.css';

const standalone = document.documentElement.dataset.preview === 'standalone';
const params = new URLSearchParams(location.search);
const mode = standalone ? null : params.get('live');
const replay = import.meta.env.DEV && mode === 'campus' ? createReplay() : undefined;
const synthetic = replay && params.get('sample') === '1';
const production = !standalone && import.meta.env.PROD;
const live = production || mode === '1' || !!replay;
const scope = ref<Scope>('all');
const usePlans = createPlanStore(replay
  ? (query, signal) => replayTransport(scope.value)(query, signal)
  : live ? requestPlans : previewPlans, 15000, replay);
const home = standalone ? '#query-title' : replay || production ? location.pathname + location.search : live ? '/?live=1' : '/';
const statuses: Record<PlanResponse['status'], string> = {
  ok: '', partial: '部分交通数据尚未取得', no_route: '没有符合条件的路线',
  invalid_input: '查询条件未被服务接受', unavailable: '暂时无法提供这些条件下的路线',
};

createApp({
  setup() {
    const plans = usePlans();
    const form = plans.form;
    const { queryForm, resetFields, revealErrors } = useQueryForm(plans, replay, production, submit, restore);

    function restore() {
      resetFields();
      scope.value = 'all';
      plans.reset();
      if (production) clearDefaults();
      else void submit();
    }
    function scopePicker() {
      return h('div', { class: 'scope', role: 'group', 'aria-label': '交通范围' },
        (Object.keys(scopes) as Scope[]).map(key => h('button', {
          type: 'button', 'aria-pressed': scope.value === key,
          onClick: () => { scope.value = key; void submit(); },
        }, scopes[key])));
    }
    async function submit(event?: Event) {
      event?.preventDefault();
      const pending = plans.search();
      if (Object.keys(plans.errors).length) {
        revealErrors();
        await nextTick();
        document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      }
      await pending;
      if (plans.phase === 'ready' || plans.phase === 'error') {
        await nextTick();
        const heading = document.getElementById('results-title');
        heading?.focus({ preventScroll: true });
        if (heading && (innerWidth <= 780 || heading.getBoundingClientRect().top < 0)) heading.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      }
    }
    function clearDefaults() {
        form.originId = form.destinationId = form.departure = '';
        form.bags = ['0'];
        form.budget = form.maxTransfers = '';
    }
    onMounted(() => { if (production) clearDefaults(); else void plans.search(); });

    function results() {
      const response = plans.result;
      const query = plans.submittedQuery;
      return h('section', { class: 'results', 'aria-labelledby': 'results-title', 'aria-busy': plans.phase === 'loading' }, [
        h('div', { class: 'section-heading' }, [h('h2', { id: 'results-title', tabindex: -1 }, '推荐路线'), h('a', { href: '#query-title', class: 'edit-link' }, '调整条件'),
          response && response.routes.length > 1 && !plans.comparison.length && h('button', {
            class:'quick-compare', type:'button',
            onClick:()=>{plans.comparison=response.routes.slice(0,3).map(r=>r.routeId);},
          }, [icon('compare'),response.routes.length>3 ? '对比前 3 条' : '对比全部路线'])]),
        replay && scopePicker(),
        plans.phase === 'loading' ? h('div', { class: 'empty-state', role: 'status' }, [h(Loading, { color: '#086958' }), h('h3', '正在寻找路线'), h('p', '正在获取班次、换乘和报价…')])
          : !response ? h('div', { class: 'empty-state', role: 'status' }, [
            h('span', { class: 'empty-mark', 'aria-hidden': true }, '↗'),
            h('h3', plans.phase === 'error' ? '暂时无法查询' : plans.errors.originId || plans.errors.destinationId || plans.message || '等待查询'),
            h('p', plans.phase === 'error' ? plans.message : replay && (plans.errors.originId || plans.errors.destinationId) ? replay.hint : '填写出行条件，点击“查询路线”查看方案。'),
            plans.phase === 'error' && h('button', { type: 'button', class: 'primary', onClick: () => void submit() }, '重试查询'),
          ]) : [
            h('p', { class: 'result-meta', role: 'status' }, query!.departure.slice(0,10) + ' · ' + query!.travelers + ' 人同行 · 托运 ' + query!.bagsByTraveler.reduce((a,b) => a+b,0) + ' 件 · ' + response.routes.length + ' 条方案'),
            response.status !== 'ok' && h('div', { class: response.routes.length ? 'status-panel compact' : 'status-panel', role: 'status' }, [h('h3', response.routes.length ? '部分数据缺失' : statuses[response.status]), response.reason && h('p', response.reason),
              response.status === 'no_route' && h('p', '可尝试调整预算、出发时间或换乘上限。'),
              response.status === 'partial' && !response.routes.length && h('p', '当前数据不足，无法给出完整路线。可换一种交通方式或调整条件。'),
              !response.routes.length && live && (response.status === 'no_route' || response.status === 'partial') &&
                h('div',{class:'retry-options'},[
                  query!.constraints.maxTotalCostFen !== null &&
                    h('button',{type:'button',onClick:()=>{form.budget='';void submit();}},'取消预算再查'),
                  h('a',{href:'#query-title'},'返回修改条件'),
                ]),
              !response.routes.length && (!live || (mode === '1' && response.status === 'unavailable')) && h('button', { type: 'button', onClick: restore }, '恢复示例并查看路线'),
            ]),
            Comparison({ plans }), ...response.routes.map((route,index)=>RouteCard({route,index,plans})),
            plans.comparison.length > 0 && h('a', { class: 'compare-jump', href: '#comparison-title' }, '查看对比 · ' + plans.comparison.length + '/3 ↑'),
            response.routes.length > 0 && h('p', { class: 'result-note' }, '方案顺序由规划服务提供。费用均为人民币；日期与时区按各段当地时间显示。'),
          ],
      ]);
    }

    return () => h('div', { class: 'app-shell' }, [
      h('a', { href: '#query-title', class: 'skip-link' }, '跳转至出行查询'),
      h('header', { class: 'app-header' }, [h('a', { href: home, class: 'brand', 'aria-label': '跨城出行首页' }, [h('span', { class: 'brand-mark', 'aria-hidden': true }, icon('brand')), '跨城出行']),
        h('nav', { 'aria-label': '主导航' }, [h('a', { href: '#query-title', 'aria-current': 'page' }, '路线查询'),
          standalone ? h('span', { class: 'muted' }, '离线预览') : h('a', { href: '/community/' }, '路线社区 ↗')]),
      ]),
      h('main', [
        h('section', { class:'hero' }, [
          panorama(),
          h('div',{class:'hero-copy'},[
            h('h1',replay?.title ?? '规划跨城行程'),
            h('p',replay?.description ?? '一起看清全程费用、到达时间和换乘风险。'),
            !production && h('small', synthetic ? '模拟班次 · 仅供体验' : replay ? '历史回放 · 非实时余票' : live ? '联调预览 · 模拟数据' : '固定示例 · 仅支持默认查询条件'),
          ]),
        ]),
        h('div', { class: 'workspace' }, [queryForm(), results()]),
      ]),
      h('footer', { class: 'app-footer' }, [h('p', '票价与班次以承运方信息为准。'),
        !production && !standalone && h('a',{href:live?'/?live=0':'/?live=1'},live?'查看固定示例':'连接本地规划服务'),
        standalone ? h('span', '固定示例，仅供界面演示。') : h('a', { href: '/community/' }, '发现与分享路线 →')]),
    ]);
  },
}).use(createPinia()).mount('#app');
