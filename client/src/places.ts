import { h, ref, nextTick } from 'vue';
import { places } from './query.js';
import type { PlanStore } from './store.js';

type Field = 'originId' | 'destinationId';
type Stop = (typeof places)[number];
const normalize = (s: string) => s.normalize('NFKC').replace(/[\s()]/g,'').toLowerCase();
const aliases: Record<string,string[]> = {
  szu: ['深大','深圳大学粤海校区','粤海'], zzu:['郑大','郑州大学主校区'],
};

// 只筛已有候选，不能把用户的自由文本或模糊匹配直接当作站点 ID。
export function findStops(value: string, candidates: readonly Stop[] = places) {
  const term = normalize(value);
  return candidates.filter(stop => [stop.name, ...(aliases[stop.placeId] ?? [])].some(name => {
    const text = normalize(name);
    let pos = 0;
    for (const ch of term) {
      const i = text.indexOf(ch,pos);
      if (i < 0) return false;
      pos = i + 1;
    }
    return true;
  }));
}

export function usePlaces(plans: PlanStore, candidates: readonly Stop[] = places) {
  const form = plans.form;
  const drafts = ref({originId:'', destinationId:''});
  const active = ref<Field>();
  const cursor = ref(-1);
  const typing = ref(false);
  const close = () => { active.value = undefined; cursor.value = -1; typing.value = false; };
  function resetPlaces() {
    close();
    drafts.value = { originId:'', destinationId:'' };
  }
  function swap() {
    close();
    [drafts.value.originId, drafts.value.destinationId] = [drafts.value.destinationId, drafts.value.originId];
    [form.originId, form.destinationId] = [form.destinationId, form.originId];
  }
  function field(key: Field, label: string) {
    const value = candidates.find(p => p.placeId === form[key])?.name ?? drafts.value[key];
    const open = active.value === key;
    const list = findStops(typing.value ? value : '', candidates);
    const select = (stop: Stop) => {
      drafts.value[key] = stop.name;
      form[key] = stop.placeId;
      close();
    };
    function move(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === 'Escape' && open) { event.preventDefault(); close(); return; }
      if (event.key === 'Enter' && open && list.length && (cursor.value >= 0 || list.length === 1)) {
        event.preventDefault();
        select(list[Math.max(cursor.value,0)]);
        return;
      }
      if (!['ArrowDown','ArrowUp'].includes(event.key) || !list.length) return;
      event.preventDefault();
      active.value = key;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      cursor.value = cursor.value < 0 ? (step === 1 ? 0 : list.length - 1)
        : (cursor.value + step + list.length) % list.length;
      void nextTick(() => document.getElementById(key+'-opt-'+cursor.value)?.scrollIntoView({block:'nearest'}));
    }
    return h('div', {class:'field stop-field'}, [
      h('label', {for:key},label),
      h('input', {
        id:key, type:'search', role:'combobox', autocomplete:'off', placeholder:'输入城市或站点', value,
        'aria-autocomplete':'list', 'aria-expanded':open, 'aria-controls':open ? key+'-list' : undefined,
        'aria-activedescendant': open && cursor.value >= 0 ? key+'-opt-'+cursor.value : undefined,
        'aria-invalid':!!plans.errors[key], 'aria-describedby':plans.errors[key] ? 'error-'+key : undefined,
        onFocus:(e:FocusEvent) => {
          (e.target as HTMLInputElement).select();
        },
        onClick:()=>{ active.value = key; },
        onBlur:close, onKeydown:move,
        onInput:(e:Event) => {
          const text = (e.target as HTMLInputElement).value;
          drafts.value[key] = text;
          form[key] = candidates.find(p=>p.name === text.trim())?.placeId ?? '';
          active.value = key; typing.value = true; cursor.value = -1;
        },
      }),
      open && h('div',{id:key+'-list', role:'listbox', class:'stops', 'aria-label':label+'候选'},
        list.length ? list.map((p,i)=>h('div',{
          role:'option', key:p.placeId, id:key+'-opt-'+i, 'aria-selected':cursor.value === i,
          onMousedown:(e:MouseEvent)=>e.preventDefault(), onClick:()=>select(p),
        }, p.name)) : h('p',{role:'status'},'暂未收录该地点，请更换关键词')),
      plans.errors[key] && h('p',{class:'field-error',id:'error-'+key},plans.errors[key]),
    ]);
  }
  return { field, swap, resetPlaces };
}
