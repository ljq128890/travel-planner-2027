import {createGateway,parseTransit,type Service} from '@trip/transport';
import {nodes,local,start} from './live.js';
const pause=()=>new Promise(r=>setTimeout(r,1100));
export function jobs(offers:Service[]){
 const groups=new Map<string,Set<number>>();
 const begin=Date.parse(start),minute=60000;
 function add(a:string,b:string,time:number,step:number,ceil=false){
  const t=(ceil?Math.ceil:Math.floor)(time/minute/step)*step*minute;
  if(t<begin||t>begin+36*3600000||+local(t).slice(11,13)<6||+local(t).slice(11,13)>=23)return;
  const key=a+'/'+b;
  if(!groups.has(key))groups.set(key,new Set());
  groups.get(key)!.add(t);
 }
 for(const s of offers){
   const a=s.originId,b=s.destinationId,dep=Date.parse(s.departure),arr=Date.parse(s.arrival);
   if(a.startsWith('can')){
     for(const diff of [260])add('gzs',a,dep-diff*minute,30);
   }else if(b==='gzs'){
     if(dep<begin+8*3600000)add('szu',a,dep-115*minute,60);
   }else{
     const before=a==='szx'?200:115;
     add('szu',a,Math.max(begin,dep-before*minute),30);
     if(a==='sz')add('szu',a,dep-110*minute,5);
   }
   if(b!=='gzs')add(b,'zzu',Math.max(arr+(b==='cgo'?40:25)*minute,Date.parse(local(arr).slice(0,10)+'T06:30:00+08:00')),30,true);
 }
 return [...groups].flatMap(([k,v])=>[...v].sort().map(t=>({a:k.split('/')[0],b:k.split('/')[1],departure:local(t)})));
}
export async function maps(key:string,offers:Service[],now:number){
 const coords=Object.fromEntries(Object.entries(nodes).map(([id,v])=>[id,v[1]]));
 for(const [id,city,keywords,pattern] of [
   ['gzs','广州','广州南站',/^广州南站$/],['ft','深圳','福田站',/^福田站$/],
   ['can2','广州','广州白云国际机场T2航站楼',/白云.*T2航站楼$/i],
   ['can3','广州','广州白云国际机场T3航站楼',/白云.*T3航站楼$/i]
 ] as const){
  try{
   const params=new URLSearchParams({key,keywords,city,citylimit:'true',offset:'10'});
   const res=await fetch('https://restapi.amap.com/v3/place/text?'+params,{redirect:'error',signal:AbortSignal.timeout(10000)});
   const rows=(await res.json()).pois;
   const match=rows.find((p:any)=>pattern.test(p.name.replace(/[-（）() ]/g,''))&&p.cityname===city+'市');
   console.log(id,rows.slice(0,4).map((x:any)=>x.name).join(' / '),match?.location);
   if(match)coords[id]=match.location;
  }catch{console.log(id,'定位失败');}
  await pause();
 }
 const queue=jobs(offers);console.log('jobs',queue.length);
 const g=createGateway({amapKey:key,mapCalls:80,timeoutMs:12000});
 const result:Service[]=[];
 for(const {a,b,departure} of queue.slice(0,80)){
  if(!coords[a]||!coords[b])continue;
  const city=a==='szu'?'0755':a==='gzs'?'020':'0371';
  const q={mode:'transit' as const,originId:a,destinationId:b,origin:coords[a],destination:coords[b],city,departure};
  try{
   const {value}=await g.transit(q.origin,q.destination,city,departure.slice(0,10),departure.slice(11,16));
   const options=parseTransit(value,q,new Date(now+300000).toISOString()).offers;
   for(const s of options){
     const row=(value as any).transits[JSON.parse(s.runId)[3]];
     if(row.segments.some((leg:any)=>leg.taxi?.price!=null||leg.railway?.id)||s.fareFen===null)continue;
     const lines=row.segments.flatMap((leg:any)=>(leg.bus?.buslines??[]).slice(0,1).map((x:any)=>String(x.name).split('(')[0]));
     if(!lines.length)continue;
     s.source='高德估算 · '+lines.join(' → ')+' · 步行约'+row.walking_distance+'米';
     result.push(s);
   }
  }catch{console.log(a,b,departure,'无接驳');}
  await pause();
 }
 return result;
}
