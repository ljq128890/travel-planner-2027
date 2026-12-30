import { campusStops } from './query.js';
import { h, ref } from 'vue';
import { icon } from './illustration.js';
import type { QueryForm } from './query.js';
import type { Replay } from './replay.js';
import type { PlanStore } from './store.js';
import { usePlaces } from './places.js';

export function useQueryForm(plans: PlanStore, replay: Replay | undefined, production: boolean,
  submit: (event?: Event) => Promise<void>, restore: () => void) {
  const form = plans.form;
  const advanced = ref(false);
  const places = usePlaces(plans, replay || production ? campusStops : undefined);
  function changeParty(delta: 1 | -1) {
    void plans.changeTravelers(delta);
    revealErrors();
  }
  function resetFields() {
    places.resetPlaces();
    advanced.value = false;
  }
  const preferences = [
    ['balanced', '均衡'], ['student', '省钱优先'], ['efficient', '省时优先'], ['simple', '少换乘'],
  ] as const;

  function revealErrors() {
    if (plans.errors.bags || plans.errors.preferences || plans.errors.budget || plans.errors.maxTransfers || plans.errors.latestArrival || plans.errors.timezone) advanced.value = true;
  }
  const help = (field: keyof QueryForm | 'preferences') => plans.errors[field]
    ? h('p', { id: 'error-' + field, class: 'field-error' }, plans.errors[field]) : null;

  function field(key: 'departure' | 'timezone' | 'budget' | 'maxTransfers' | 'latestArrival', label: string, attrs: Record<string, unknown> = {}, hint?: string) {
    return h('div', { class: 'field' }, [
      h('label', { for: key }, label),
      h('input', {
        id: key, value: form[key], type: 'text', ...attrs,
        'aria-invalid': !!plans.errors[key],
        'aria-describedby': plans.errors[key] ? 'error-' + key : hint ? 'hint-' + key : undefined,
        onInput: (event: Event) => { form[key] = (event.target as HTMLInputElement).value; },
      }),
      hint && h('p', { id: 'hint-' + key, class: 'field-hint' }, hint), help(key),
    ]);
  }
  function queryForm() {
    return h('form', { class: 'query-panel', onSubmit: submit, novalidate: true, 'aria-labelledby': 'query-title' }, [
      h('div', { class: 'section-heading' }, [h('h2', { id: 'query-title', tabindex:-1 }, '出行条件'), h('button', { type:'button', class:'text-button', onClick:restore }, [icon('reset'), production || replay ? '重置' : '恢复示例'])]),
      h('div',{class:'places-grid'},[
        places.field('originId','出发地'),
        h('button',{type:'button',class:'swap','aria-label':'交换出发地和目的地',onClick:places.swap},'⇄'),
        places.field('destinationId','目的地'),
      ]),
      h('p',{class:'field-hint'}, replay?.hint ?? '可按关键词查找本地站点，请从候选列表选择。'),
      replay && (form.originId !== replay.origin || form.destinationId !== replay.destination) &&
        h('button',{type:'button',class:'text-button',onClick:()=>{
          places.resetPlaces();
          form.originId = replay.origin;
          form.destinationId = replay.destination;
          void submit();
        }},'恢复演示起终点并查询'),
      h('div', { class: 'two-columns' }, [
        field('departure', '最早出发 · UTC' + form.timezone, { type: 'datetime-local', step: 60,
          ...(replay && { min: replay.day+'T00:00', max: replay.day+'T23:59' }) }),
      ]),
      h('div', { class: 'party-control' }, [
        h('span', '出行人数'),
        h('div', { class: 'stepper' }, [
          h('button', { type:'button', disabled:form.bags.length <= 1, 'aria-label':'减少一位旅客', onClick:()=>changeParty(-1) }, '−'),
          h('strong', form.bags.length + ' 人'),
          h('button', { type:'button', disabled:!!replay && form.bags.length >= replay.maxTravelers, 'aria-label':'增加一位旅客', onClick:()=>changeParty(1) }, '+'),
        ]),
      ]),
      h('fieldset', { class: 'presets' }, [
        h('legend', '出行偏好'),
        h('div', preferences.map(([key,label]) => h('button', {
          type:'button', 'aria-pressed': form.profile === key, onClick:()=>{ void plans.choosePreference(key); revealErrors(); },
        }, label))),
      ]),
      h('button', { type:'button', class:'disclosure', 'aria-expanded':advanced.value,
        'aria-controls':'options', onClick:()=>{ advanced.value = !advanced.value; } },
        [icon('settings'), '更多条件', h('span', advanced.value ? '收起 ︿' : '展开 ﹀')]),
      h('p', { class:'field-hint constraint-summary' }, [
        form.profile === 'custom' && '自定义偏好',
        replay ? '无托运' : '托运 ' + form.bags.reduce((n,v)=>n+Number(v || 0),0) + ' 件',
        form.budget.trim() && '总预算 ' + form.budget + ' 元',
        form.maxTransfers.trim() && '换乘 ≤ ' + form.maxTransfers + ' 次',
        form.latestArrival && form.latestArrival.slice(5).replace('T',' ') + ' 前到达',
      ].filter(Boolean).join(' · ')),
      h('div', { id:'options', hidden:!advanced.value }, [
        replay ? null :
          h('fieldset', [h('legend','每人托运行李（件）'), h('div', { class: 'bags-grid' }, form.bags.map((count, index) => h('div', { class: 'field', key: index }, [
          h('label', { for: 'bag-' + index }, '旅客 ' + (index + 1)),
          h('input', { id: 'bag-' + index, type: 'number', min: 0, step: 1, inputmode: 'numeric', value: count,
            'aria-invalid': !!plans.errors.bags, 'aria-describedby': plans.errors.bags ? 'error-bags' : undefined,
            onInput: (event: Event) => { form.bags[index] = (event.target as HTMLInputElement).value; } }),
        ]))), help('bags')]),
        !replay && field('timezone', '出发及最晚到达时区', { placeholder:'+08:00', spellcheck:false }),
        h('div', { class:'two-columns' }, [
          field('budget', '全员总预算（元）', {inputmode:'decimal',placeholder:'不限'}),
          field('maxTransfers', '换乘次数上限', {type:'number',min:0,step:1,placeholder:'不限'}),
        ]),
        field('latestArrival','最晚到达',{type:'datetime-local',step:60}),
      h('fieldset', { class: 'preferences', 'aria-describedby': plans.errors.preferences ? 'error-preferences' : undefined }, [
        h('legend', '自定义偏好'),
        h('div', { class: 'weights-grid' }, ([['cost', '价格'], ['duration', '耗时'], ['transfers', '换乘次数']] as const).map(([key, label]) => h('div', { class: 'field' }, [
          h('label', { for: key }, label + '权重'),
          h('input', { type: 'number', id: key, min: 0, max: 100, step: 1, value: form[key],
            'aria-invalid': !!plans.errors.preferences,
            'aria-describedby': plans.errors.preferences ? 'error-preferences' : undefined,
            onInput: (event: Event) => { form.profile = 'custom'; form[key] = (event.target as HTMLInputElement).value; } }),
        ]))),
        h('p', { class: 'field-hint' }, '数值越大越优先，至少一项大于零。画像仅用于预设权重。'), help('preferences'),
      ]),
      ]),
      plans.message && h('p', { role: 'alert', class: 'form-message' }, plans.message),
      h('div', { class: 'form-actions' }, [
        h('button', { class:'primary', type:'submit', disabled:plans.phase === 'loading' },
          [icon('search'), plans.phase === 'loading' ? '查询中…' : '查询路线']),
      ]),
    ]);
  }

  return { queryForm, resetFields, revealErrors };
}
