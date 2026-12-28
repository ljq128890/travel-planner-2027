import { parsePlanResponse, type PlannedRoute } from '@trip/contracts';

const get = (id:string) => document.getElementById(id)!;
const value = (id:string) => (get(id) as HTMLInputElement).value;
const live=!!get('sources');
const money = (v:number|null) => v===null?'费用待核':'¥'+(v/100).toFixed(2).replace(/\.00$/,'');
const clock = (t:string) => {
  const time=new Date(Date.parse(t)+8*3600000).toISOString();
  return (time.slice(8,10)===(live?'01':'30')?'次日 ':'')+time.slice(11,16);
};
const labels = [
  ['最省钱',{cost:1,duration:0,transfers:0}],
  ['最快',{cost:0,duration:1,transfers:0}],
  ['综合推荐',{cost:.45,duration:.45,transfers:.1}],
] as const;
function add(parent:HTMLElement,tag:string,label='',css=''){
  const el=document.createElement(tag);
  el.textContent=label; el.className=css; parent.append(el);return el;
}
function card(label:string,route?:PlannedRoute){
  const panel=add(get('results'),'article');
  add(panel,'h2',label);
  if(!route){add(panel,'p','没有符合条件的方案。请调整出发时间或预算。');return;}
  const line=add(panel,'div','','line');
  add(line,'strong',money(route.totalCostFen));
  add(line,'b',Math.floor(route.durationMin/60)+'时'+route.durationMin%60+'分');
  add(panel,'small',route.totalCostFen===null?'接驳合计 '+money(route.quote?.connectionCostFen??null)+'，另加机票':'全员合计 · 每人 '+money(route.perPersonCostFen));
  if(live&&route.segments.some(s=>s.originId==='gzs'))add(panel,'div','经广州南站转白云机场 · 分开购票，请预留误车和误机余量','note');
  const list=add(panel,'ol');
  for(const [i,s] of route.segments.entries()){
    const item=add(list,'li');
    const top=add(item,'div','','line');
    add(top,'time',clock(s.departure)+' — '+clock(s.arrival));
    add(top,'span',money(s.costFen));
    add(item,'b',s.from+' → '+s.to);
    add(item,'small',s.source);
    const next=route.segments[i+1];
    if(live&&next&&Date.parse(next.departure)-Date.parse(s.arrival)>=3*3600000)add(item,'small','长时间等候，餐宿费用未计入','note');
    if(next) add(item,'small','衔接 '+Math.floor((Date.parse(next.departure)-Date.parse(s.arrival))/60000)+' 分钟');
  }
  for (const w of route.warnings) add(panel,'div',w.message,'note');
}
let seq=0;
async function run(){
  const token=++seq;
  const n=Number(value('people')), time=value('earliest'), budget=value('budget'), rail=value('scope')==='rail';
  if(live)get('compare').textContent='';
  get('results').replaceChildren();get('status').textContent='正在计算全程方案…';
  try{
    const search=async ([label,preferences]:typeof labels[number],scope:string)=>{
      const query={origin:{placeId:'szu',name:'深圳大学（粤海校区）'},destination:{placeId:'zzu',name:'郑州大学（主校区）'},
        departure:(live?'2026-12-31T':'2026-12-29T')+time+':00+08:00',travelers:n,bagsByTraveler:Array(n).fill(0),
        constraints:{maxTotalCostFen:budget===''?null:Math.round(Number(budget)*100),maxTransfers:null,latestArrival:(live?'2027-01-01':'2026-12-30')+'T20:00:00+08:00'},preferences};
      const response=await fetch('/api/v1/plans'+(live?'?scope='+encodeURIComponent(scope):''),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(query)});
      if(!response.ok)throw Error('规划服务暂不可用，请检查本地 B/C 服务。');
      const data=parsePlanResponse(await response.json());
      const route=data.routes.find(r=>(live||!rail||r.segments.some(s=>s.mode==='rail'))&&
        (label==='最快'||r.totalCostFen!==null));
      return {label,route};
    };
    const scope=value('scope');
    const results=await Promise.all(labels.map(l=>search(l,scope)));
    if(live){
      const [direct,via,meta]=await Promise.all([search(labels[0],'direct'),search(labels[0],'via'),fetch('/api/sources').then(r=>r.json())]);
      if(token!==seq)return;
      get('sources').textContent='飞常准采集时间（北京时间）　'+meta.times.join('　|　');
      const a=direct.route?.totalCostFen,b=via.route?.totalCostFen;
      get('compare').textContent='同条件航空最低全程价　深圳直飞 '+(a==null?'暂无可行组合':money(a))+'　经广州 '+(b==null?'暂无可行组合':money(b))+
       (a!=null&&b!=null?(a===b?'　两者同价':'　'+(a>b?'经广州':'深圳直飞')+'省 '+money(Math.abs(a-b))):'');
    }
    if(token!==seq)return;
    get('status').textContent=live?'飞常准实查快照 · '+n+' 人 · 按采集时余量筛选，刷新不会重新扣分，购票前请复核。':'本地实验 · '+n+' 人 · 仅比较样本内可衔接的方案，非实时余票。同一路线可能在多个目标胜出。';
    for(const {label,route} of results)card(label,route);
  }catch(error){if(token===seq)get('status').textContent=error instanceof Error?error.message:'查询未完成';}
}
get('search').addEventListener('submit',e=>{e.preventDefault();void run()});
void run();
