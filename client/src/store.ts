import type { Replay } from './replay.js';
import { reactive, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import { parsePlanResponse, type PlanRequest, type PlanResponse } from '@trip/contracts';
import { initialForm, profiles, readQuery, type FormErrors, type Profile } from './query.js';
import type { PlanTransport } from './service.js';

export function createPlanStore(transport: PlanTransport, timeoutMs = 15000, replay?: Replay) {
  return defineStore('client-plans', () => {
    const form = reactive(initialForm(replay));
    const phase = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
    const errors = shallowRef<FormErrors>({});
    const message = ref('');
    const result = shallowRef<PlanResponse | null>(null);
    const submittedQuery = shallowRef<PlanRequest | null>(null);
    const comparison = ref<string[]>([]);
    let revision = 0;
    let controller: AbortController | undefined;

    function invalidate() {
      revision++;
      controller?.abort();
      result.value = null;
      submittedQuery.value = null;
      comparison.value = [];
      errors.value = {};
      message.value = '';
      phase.value = 'idle';
    }
    watch(form, invalidate, { deep: true, flush: 'sync' });

    function setProfile(profile: Profile) {
      form.profile = profile;
      if (profile === 'custom') return;
      const [cost, duration, transfers] = replay && profile === 'balanced'
        ? replay.balanced : profiles[profile].weights;
      Object.assign(form, { cost: String(cost), duration: String(duration), transfers: String(transfers) });
    }
    async function choosePreference(profile: Exclude<Profile,'custom'>) {
      setProfile(profile);
      // 未选定地点或日期时允许先选偏好，不发空请求。
      if (form.originId && form.destinationId && form.departure) await search();
    }
    function reset() { Object.assign(form, initialForm(replay)); invalidate(); }
    async function changeTravelers(delta: 1 | -1) {
      if (delta === -1) {
        if (form.bags.length <= 1) return;
        form.bags.pop();
      } else {
        if (replay && form.bags.length >= replay.maxTravelers) return;
        form.bags.push('0');
      }
      await search();
    }
    function toggleComparison(id: string) {
      if (!result.value?.routes.some(route => route.routeId === id)) return;
      comparison.value = comparison.value.includes(id)
        ? comparison.value.filter(value => value !== id)
        : comparison.value.length < 3 ? [...comparison.value, id] : comparison.value;
    }
    async function search() {
      invalidate();
      const parsed = readQuery(form, replay);
      errors.value = parsed.errors;
      if (!parsed.query) {
        message.value = '请检查标出的查询条件。';
        return;
      }
      const query = structuredClone(parsed.query);
      const current = revision;
      controller = new AbortController();
      const signal = controller.signal;
      const controllerForRequest = controller;
      const timer = setTimeout(() => controllerForRequest.abort(), timeoutMs);
      let abortListener: () => void = () => {};
      const aborted = new Promise<never>((_, reject) => {
        abortListener = () => reject(new Error('aborted'));
        signal.addEventListener('abort', abortListener, { once: true });
      });
      phase.value = 'loading';
      try {
        // 即使替换的服务未响应 abort，也不能让旧请求覆盖新查询。
        const response = parsePlanResponse(await Promise.race([transport(query, signal), aborted]));
        if (current !== revision) return;
        if (signal.aborted) throw new Error('timeout');
        result.value = response;
        submittedQuery.value = query;
        phase.value = 'ready';
      } catch {
        if (current !== revision) return;
        message.value = signal.aborted ? '查询超时，请稍后重试。' : '暂时无法取得路线，请检查连接后重试。';
        phase.value = 'error';
      } finally { clearTimeout(timer); signal.removeEventListener('abort', abortListener); }
    }
    return { form, phase, errors, message, result, submittedQuery, comparison, setProfile, choosePreference, reset, search, changeTravelers, toggleComparison };
  });
}

export type PlanStore = ReturnType<ReturnType<typeof createPlanStore>>;
