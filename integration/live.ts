import {business,createTransportProvider,parseTickets,type Service} from '@trip/transport';
import {createRulePlanner} from '@trip/planner';
import {parsePlanRequest,parsePlanResponse,type PlanRequest} from '@trip/contracts';
import {date,legs,load,type Leg} from './live-store.js';
import {places,initial} from './campus.js';

export const nodes:Record<string,[string,string]>={...places,
  gzs:['广州南站',''],can2:['广州白云机场 T2',''],can3:['广州白云机场 T3',''],ft:['福田站','']};
export const start=date+'T06:00:00+08:00';
export const query:PlanRequest={...initial,departure:start,constraints:{...initial.constraints,latestArrival:'2027-01-01T20:00:00+08:00'}};
export function local(t:number){return new Date(t+28800000).toISOString().slice(0,19)+'+08:00';}
export function tickets(leg:Leg,value:unknown,until:string){
 const [mode,from,to,id]=leg,rail=mode==='rail';
 const rows=business(value);
 if(!Array.isArray(rows))throw Error('schema');
 const out=new Map<string,Service>();
 const conflicts=new Set<string>();
 for(const row of rows){
   const ids:Record<string,string>={};
   if(rail){
     if(to==='广州') Object.assign(ids,{'深圳北':'north','广州南':'gzs'});
     else Object.assign(ids,{'深圳':'sz','深圳北':'north','深圳东':'east','福田':'ft','郑州':'zz','郑州东':'zze'});
     if(!['sz','north','east','ft'].includes(ids[row.fromStation])||!['gzs','zz','zze'].includes(ids[row.toStation]))continue;
   }else{
     if(row.flightdepcode!==from||row.flightarrcode!==to||row.flightterminal!=='T2'||row.stopflag!==0||row.shareflag!==0)continue;
     if(from==='CAN'?!['T2','T3'].includes(row.flighthterminal):row.flighthterminal!=='T3') continue;
     ids[from]=from==='CAN'?'can'+row.flighthterminal[1]:'szx';ids.CGO='cgo';
   }
   const parsed=parseTickets([row],{mode,from,to,ids,date,cutoffSec:rail?300:2400,entrySec:rail?1200:4800,exitSec:rail?900:1800,flightPrice:'base'},until);
   for(const s of parsed.offers){
     const prior=out.get(s.id);
     if(prior && (prior.fareFen!==s.fareFen||prior.availableSeats!==s.availableSeats||prior.departure!==s.departure||prior.arrival!==s.arrival))conflicts.add(s.id);
     s.source='飞常准 · '+s.runId.split('/')[1]+' '+s.productId+(rail?'':' 舱（含税费）')+' · 采集余量 '+(s.availableSeats??'待核');
     out.set(s.id,s);
   }
 }
 for(const key of conflicts)out.delete(key);
 return [...out.values()].filter(s=>s.fareFen!==null&&s.fareFen>0&&s.availableSeats!==null&&s.availableSeats>0);
}
export function readTickets(now:number){
 const times:string[]=[],offers:Service[]=[];
 for(const leg of legs){
  const name=leg[1]+'→'+leg[2];
  try{
   const cached=load(leg[3]);if(!cached)throw Error('missing');
   const list=tickets(leg,cached.value,new Date(now+300000).toISOString());
   times.push(name+' '+local(cached.fetched).slice(5,16).replace('T',' ')+' · '+list.length+' 个可比较报价');
   offers.push(...list);
  }catch{times.push(name+' 数据不可用');}
 }
 return {times,offers};
}
export const scopes=['all','rail','direct','via'] as const;
export type Scope=typeof scopes[number];
export function build(services:Service[],now:number,scope:Scope){
 const offers=services.filter(s=>{
  if(s.mode==='rail')return s.destinationId==='gzs'?scope==='via'||scope==='all':scope==='rail'||scope==='all';
  if(s.mode==='flight')return scope==='all'||(scope==='via'&&s.originId.startsWith('can'))||(scope==='direct'&&s.originId==='szx');
  return true;
 });
 const provider=createTransportProvider({stations:Object.entries(nodes).map(([placeId,[name]])=>({placeId,name})),
    airports:['szx','cgo','can2','can3'],nearby:{},offers},{travelers:1,now:()=>now});
 const plan=createRulePlanner(provider.readOutgoing,{now:()=>now});
 return async(q:PlanRequest)=>{
   parsePlanRequest(q);
   if(q.origin.placeId!=='szu'||q.destination.placeId!=='zzu'||!q.departure.startsWith(date))
     return parsePlanResponse({status:'unavailable',routes:[],reason:'仅覆盖 12 月 31 日深圳大学至郑州大学'});
   return parsePlanResponse(await plan(q));
 };
}
