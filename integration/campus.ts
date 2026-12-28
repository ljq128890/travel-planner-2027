import { createGateway, parseTransit, createTransportProvider, type Service } from '@trip/transport';
import { createRulePlanner } from '@trip/planner';
import { parsePlanRequest, parsePlanResponse, type PlanRequest } from '@trip/contracts';

export const day = '2026-12-29';
export function at(hm: string) {
  return (hm.startsWith('+') ? '2026-12-30' : day) + 'T' + hm.replace('+', '') + ':00+08:00';
}
export const places: Record<string, [string, string]> = {
  szu:['深圳大学（粤海校区）','113.936577,22.532641'],
  zzu:['郑州大学（主校区）','113.535910,34.817077'],
  sz:['深圳站','114.117716,22.531951'], north:['深圳北站东进站口','114.030277,22.610406'],
  east:['深圳东站东进站口','114.120400,22.602103'], szx:['深圳宝安机场 T3','113.811840,22.627554'],
  zz:['郑州站','113.658097,34.745795'], zze:['郑州东站','113.779558,34.759081'],
  cgo:['郑州新郑机场 T2','113.855025,34.525264'],
};
const place = (id: string) => ({name:places[id][0],placeId:id});
export const preferences = {
  cheap: {cost:1,duration:0,transfers:0}, fast:{cost:0,duration:1,transfers:0},
  balanced:{cost:0.45,duration:0.45,transfers:0.1},
};
export const initial: PlanRequest = {
  origin:place('szu'),destination:place('zzu'),departure:at('06:00'),travelers:1,bagsByTraveler:[0],
  constraints:{maxTotalCostFen:null,latestArrival:at('+20:00'),maxTransfers:null},preferences:preferences.balanced,
};

// 独立试运行样本。仅录入有明确时刻与站点的班次，不将航线起价当成具体航班价格。
// 车次、两端、开到时刻、席别、单价（分）、校门出发和到站接驳采样时间。
type Row = [string,string,string,string,string,string,number|null,string,string];
export const timetable: Row[] = [
  ['V1348','sz','zz','08:00','+05:30','硬座',20100,'06:10','+06:30'],
  ['V134','east','zz','10:15','+12:56','硬座',21300,'08:10','+13:25'],
  ['D148','east','zz','18:34','+13:29','二等座',32100,'16:30','+14:00'],
  ['G302','north','zze','07:55','13:57','二等座',85750,'06:00','14:25'],
  ['G3786','north','zze','08:04','15:33','二等座',74050,'06:10','16:00'],
  ['G890','north','zze','09:41','16:43','二等座',85750,'07:45','17:10'],
  ['G408','north','zz','10:13','16:15','二等座',86050,'08:15','16:45'],
  ['G98','north','zze','11:41','17:08','二等座',85750,'09:45','17:35'],
  ['CZ6336','szx','cgo','11:00','13:25','舱价未核实',null,'07:40','14:05'],
  ['CZ3976','szx','cgo','12:45','15:15','舱价未核实',null,'09:25','15:55'],
];
export function intercity(validUntil: string): Service[] {
  return timetable.map(([no,originId,destinationId,dep,arr,productId,fareFen])=>{
    const flight=originId==='szx';
    return {
      id:no,runId:day+'/'+no,productId,originId,destinationId,departure:at(dep),arrival:at(arr),
      validUntil,source:'公开时刻 · '+no+' '+productId,mode:flight?'flight':'rail',
      fareFen,fareUnit:'person',availableSeats:null,
      boardingCutoff:new Date(Date.parse(at(dep))-(flight?40:5)*60000).toISOString(),
      entrySec:(flight?80:20)*60,exitSec:(flight?30:15)*60,
    };
  });
}

export async function collect(amapKey: string, validUntil: string) {
  const gateway=createGateway({amapKey,mapCalls:20,timeoutMs:12000});
  const services: Service[]=[];
  const seen=new Set<string>();
  for (const [,from,to,,,,,out,back] of timetable) {
    for (const [originId,destinationId,hm,city] of [['szu',from,out,'0755'],[to,'zzu',back,'0371']]) {
      const departure=at(hm), date=departure.slice(0,10), time=departure.slice(11,16);
      const tag=[originId,destinationId,departure].join('/');
      if (seen.has(tag)) continue;
      seen.add(tag);
      const req={mode:'transit' as const,originId,destinationId,city,departure,
        origin:places[originId][1],destination:places[destinationId][1]};
      try {
        const {value}=await gateway.transit(req.origin,req.destination,city,date,time);
        const candidates=parseTransit(value,req,validUntil).offers;
        let count=0;
        for (const s of candidates) {
          const row=(value as any).transits[JSON.parse(s.runId)[3]];
          if (row.segments.some((leg:any)=>leg.taxi?.price!=null || leg.railway?.id)) continue;
          const lines=row.segments.flatMap((leg:any)=>(leg.bus?.buslines??[]).slice(0,1)
            .map((line:any)=>String(line.name).split('(')[0]));
          if (!lines.length || s.fareFen===null) continue;
          s.source='高德估算 · '+lines.join(' → ')+(Number(row.walking_distance)>0?' · 步行约'+row.walking_distance+'米':'');
          services.push(s);count++;
        }
        console.log(tag,count);
      } catch (e) { console.log(tag, e instanceof Error && /^(timeout|map_business|transport|schema)$/.test(e.message)?e.message:'unavailable'); }
      await new Promise(resolve=>setTimeout(resolve,1200));
    }
  }
  return services;
}

export function assemble(services: Service[], now: number) {
  const provider=createTransportProvider({stations:Object.keys(places).map(place),offers:services,
    airports:['szx','cgo'],nearby:{szu:['sz','north','east','szx'],zzu:['zz','zze','cgo']}},
    {travelers:1,now:()=>now});
  const planner=createRulePlanner(provider.readOutgoing,{now:()=>now});
  return async (query:PlanRequest) => {
    parsePlanRequest(query);
    if(query.origin.placeId!=='szu'||query.destination.placeId!=='zzu'||!query.departure.startsWith(day))
      return parsePlanResponse({status:'unavailable',routes:[],reason:'此实验仅覆盖 12 月 29 日深圳大学至郑州大学'});
    return parsePlanResponse(await planner(query));
  };
}
