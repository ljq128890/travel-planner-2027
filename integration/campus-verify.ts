import { initial,preferences } from './campus.js';
import { parsePlanResponse } from '@trip/contracts';
import assert from 'node:assert/strict';
const base='http://127.0.0.1:5196';
for(const p of ['/campus.html','/src/campus.ts']){
  const r=await fetch(base+p);assert.equal(r.status,200);assert.ok((await r.text()).length>500);
}
async function run(pref:keyof typeof preferences,n=1,budget:number|null=null,departure=initial.departure){
  const r=await fetch(base+'/api/v1/plans',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({...initial,preferences:preferences[pref],travelers:n,bagsByTraveler:Array(n).fill(0),
      departure,constraints:{...initial.constraints,maxTotalCostFen:budget}})});
  assert.equal(r.status,200);
  const result=parsePlanResponse(await r.json());
  assert.equal(result.status,'partial');
  for (const t of result.routes){
    assert.equal(t.segments.length,3);
    const [a,b,c]=t.segments;
    assert.ok(Date.parse(a.departure)>=Date.parse(departure));
    assert.equal(a.destinationId,b.originId);
    assert.equal(b.destinationId,c.originId);
    assert.ok(Date.parse(b.departure)-Date.parse(a.arrival)>=(b.mode==='rail'?25:120)*60000);
    assert.ok(Date.parse(c.departure)-Date.parse(b.arrival)>=(b.mode==='rail'?15:30)*60000);
    if(t.totalCostFen!==null){
      assert.equal(t.totalCostFen,t.segments.reduce((s,v)=>s+v.costFen!,0));
      assert.equal(t.totalCostFen,t.perPersonCostFen!*n);
    }
    if(budget!==null)assert.ok(t.totalCostFen!==null && t.totalCostFen<=budget);
  }
  const top=result.routes[0];
  console.log(pref,n,budget,top?.segments[1].source,top?.totalCostFen,top?.durationMin);
  return result.routes;
}
const [min]=(await run('cheap'));
const fast=await run('fast');
const balanced=await run('balanced');
assert.ok(min && balanced[0] && fast[0]);
assert.ok(min.totalCostFen!==null && min.totalCostFen<=balanced[0].totalCostFen!);
assert.ok(fast[0].durationMin<=balanced[0].durationMin);
const price=min.totalCostFen*3;
assert.equal((await run('cheap',3,price))[0].totalCostFen,price);
assert.equal((await run('fast',3,price-1)).length,0);
assert.equal((await run('cheap',1,null,'2026-12-29T23:50:00+08:00')).length,0);
console.log('本地校际联调检查通过');
