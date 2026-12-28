import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlanner } from '@trip/planner';
import {parsePlanResponse} from '@trip/contracts';
import type { Service } from '@trip/transport';
import { intercity, at, assemble, initial, preferences } from './campus.js';

const now = Date.parse('2026-12-28T16:00:00+08:00');
const until = new Date(now+300000).toISOString();
function connection(originId:string,destinationId:string,dep:string,arr:string,cost:number):Service{
  const id=originId+destinationId+dep;
  return {source:'synthetic-test',id,runId:id,productId:'bus',originId,destinationId,
    mode:'bus',departure:at(dep),arrival:at(arr),boardingCutoff:at(dep),
    entrySec:0,exitSec:0,availableSeats:null,validUntil:until,fareUnit:'person',fareFen:cost};
}
test('校际查询经 B 的 HTTP 路由读取 C 的索引，缺价航班不参与最低价或有限预算',async()=>{
  const services=[...intercity(until),
    connection('szu','sz','06:10','07:33',450),connection('zz','zzu','+06:30','+08:00',100),
    connection('szu','szx','07:40','08:30',500),connection('cgo','zzu','14:05','16:00',4000)];
  const api=await buildPlanner(assemble(services,now));
  async function run(pref:keyof typeof preferences,n=1,budget:number|null=null){
    const res=await api.inject({method:'POST',url:'/api/v1/plans',payload:{...initial,
      travelers:n,bagsByTraveler:Array(n).fill(0),preferences:preferences[pref],
      constraints:{...initial.constraints,maxTotalCostFen:budget}}});
    assert.equal(res.statusCode,200);
    const result=parsePlanResponse(res.json());
    assert.equal(result.status,'partial');
    return result.routes[0];
  }
  try {
    const cheap=await run('cheap');
    assert.equal(cheap.totalCostFen,20650);
    assert.ok(cheap.warnings[0].type==='tight_transfer');
    assert.equal(cheap.warnings[0].marginMin,2);
    assert.equal((await run('fast')).totalCostFen,null);
    assert.equal((await run('balanced')).totalCostFen,20650);
    assert.equal((await run('fast',3,61950)).totalCostFen,61950);
    assert.equal(await run('cheap',3,61949),undefined);
  } finally { await api.close(); }
});
test('迟到一秒不能登车，不跨日套用试运行班次',async()=>{
  const plan=assemble([...intercity(until),
    {...connection('szu','sz','06:10','07:35',450),arrival:'2026-12-29T07:35:01+08:00'},
    connection('zz','zzu','+06:30','+08:00',100)],now);
  assert.equal((await plan(initial)).routes.length,0);
  assert.equal((await plan({...initial,departure:at('+06:00')})).status,'unavailable');
});
