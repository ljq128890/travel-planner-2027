import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {tickets,build,query} from './live.js';
import {legs,reserve} from './live-store.js';
import {preferences} from './campus.js';
import type {Service} from '@trip/transport';
const now=Date.parse('2026-12-28T16:00:00+08:00'),until=new Date(now+300000).toISOString();
const at=(time:string)=>'2026-12-31T'+time+':00+08:00';
function air(can:boolean,seatnum=2,oilfee:string|null='150'){
 return tickets(legs[can?3:2],[{flightno:'TEST',flightdepcode:can?'CAN':'SZX',flightarrcode:'CGO',
   flightterminal:'T2',flighthterminal:'T3',stopflag:0,shareflag:0,flightdeptimeplandate:Date.parse(at('15:00'))/1000,
   flightarrtimeplandate:Date.parse(at('17:00'))/1000,oilfee,tax:'50',cabins:[{cabincode:'K',price:can?400:800,seatnum}]}],until);
}
function ground(a:string,b:string,d:string,t:string):Service{
 const id=a+'-'+b;
 return {id,runId:id,source:'test',originId:a,destinationId:b,mode:'bus',fareFen:500,fareUnit:'person',
   entrySec:0,exitSec:0,availableSeats:null,departure:at(d),boardingCutoff:at(d),arrival:at(t),validUntil:until,productId:'test'};
}
test('航空小写字段、独立税费、未知余量及售罄',()=>{
 assert.equal(air(true)[0].fareFen,60000);
 assert.equal(air(true)[0].availableSeats,2);
 assert.deepEqual(air(true,0),[]);assert.deepEqual(air(true,99),[]);assert.deepEqual(air(true,1,null),[]);
});
test('广州低价航班可胜出，人数、机场、总预算与登机时间须满足',async()=>{
 const rail=tickets(legs[0],[{trainNumber:'TEST1',fromStation:'深圳北',toStation:'广州南',fromTime:'09:00',toTime:'09:40',
   seatLists:[{seatName:'二等座',seatPrice:74.5,ticketLeft:3}]}],until);
 const services=[...air(true),...air(false,5),...rail,ground('szu','north','06:00','08:00'),
   ground('szu','szx','11:00','12:00'),ground('cgo','zzu','18:00','19:00')];
 async function run(dest='can3',arrival='13:00',n=1,budget:number|null=null){
   const plan=build([...services,ground('gzs',dest,'10:00',arrival)],now,'all');
   return (await plan({...query,preferences:preferences.cheap,travelers:n,bagsByTraveler:Array(n).fill(0),
    constraints:{...query.constraints,maxTotalCostFen:budget}})).routes[0];
 }
 assert.equal((await run()).totalCostFen,68950);
 assert.equal((await run('can2')).totalCostFen,101000);
 assert.equal((await run('can3','13:01')).segments.length,3);
 assert.equal((await run('can3','13:00',3)).totalCostFen,303000);
 assert.equal(await run('can3','13:00',1,68949),undefined);
});
test('跨进程同一查询只能占用一次发送资格',()=>{
 const folder=mkdtempSync(join(tmpdir(),'tuyou-once-'));
 reserve(folder);assert.throws(()=>reserve(folder),{code:'EEXIST'});
 unlinkSync(join(folder,'sent.once'));rmdirSync(folder);
});
