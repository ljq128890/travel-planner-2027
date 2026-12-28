import assert from 'node:assert/strict';
import {parsePlanResponse} from '@trip/contracts';
import {preferences} from './campus.js';
import {query,local,type Scope} from './live.js';
const root='http://127.0.0.1:5198';
async function run(pref:keyof typeof preferences,scope:Scope='all',travelers=1,budget:number|null=null){
 const res=await fetch(root+'/api/v1/plans?scope='+scope,{method:'POST',headers:{'Content-Type':'application/json'},
 body:JSON.stringify({...query,travelers,bagsByTraveler:Array(travelers).fill(0),preferences:preferences[pref],
 constraints:{...query.constraints,maxTotalCostFen:budget}})});
 assert.equal(res.status,200);
 const result=parsePlanResponse(await res.json());
 for(const route of result.routes){
   assert.equal(route.totalCostFen,route.segments.reduce((n,s)=>n+s.costFen!,0));
   assert.ok(route.totalCostFen!==null&&(budget===null||route.totalCostFen<=budget));
   for(const [i,s] of route.segments.entries()){
    const prev=route.segments[i-1];
    if(prev){
     assert.equal(s.originId,prev.destinationId);
     const buffer=(s.mode==='rail'?25:s.mode==='flight'?120:prev.mode==='rail'?15:30);
     assert.ok(Date.parse(s.departure)-Date.parse(prev.arrival)>=60000*buffer);
    }
    if(s.mode==='rail'||s.mode==='flight')assert.ok(Number(s.source.match(/采集余量 (\d+)/)?.[1])>=travelers);
   }
   if(scope==='via')assert.deepEqual(route.segments.map(s=>s.originId),['szu','north','gzs',route.segments[3].originId,'cgo']);
 }
 const r=result.routes[0];
 console.log(pref,scope,travelers,budget,r?.totalCostFen,r?.durationMin);
 if(r&&travelers===1)for(const s of r.segments)console.log(local(Date.parse(s.departure)).slice(5,16),local(Date.parse(s.arrival)).slice(5,16),s.costFen,s.source);
 return r;
}
const cheap=await run('cheap');
assert.ok(cheap);
await run('fast');await run('balanced');
const direct=await run('cheap','direct'),via=await run('cheap','via');
assert.ok(direct&&via);
console.log('差额（分）',direct.totalCostFen!-via.totalCostFen!);
assert.ok(await run('cheap','all',6,6*cheap.totalCostFen!));
assert.equal(await run('cheap','all',6,6*cheap.totalCostFen!-1),undefined);
assert.equal(await run('cheap','all',7,7*cheap.totalCostFen!),undefined);
await run('cheap','via',3);
console.log('HTTP PASS');
