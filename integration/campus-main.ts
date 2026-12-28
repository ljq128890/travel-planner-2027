import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { buildPlanner } from '@trip/planner';
import { assemble, collect, initial, intercity, preferences } from './campus.js';

async function gather() {
  const key = process.env.AMAP_WEB_KEY;
  delete process.env.AMAP_WEB_KEY;
  if (!key) throw Error('需要服务端环境变量 AMAP_WEB_KEY');
  const now = Date.now(), until = new Date(now + 300000).toISOString();
  const services = await collect(key, until);
  if (!services.length) throw Error('未取得市内接驳');
  console.log('本地试验采集时间',new Date(now).toISOString(),'接驳数量',services.length);
  return assemble([...intercity(until), ...services], now);
}
const plan=await gather();
const api=await buildPlanner(plan);
for(const [name,weights] of Object.entries(preferences)) {
  const res=await api.inject({method:'POST',url:'/api/v1/plans',payload:{...initial,preferences:weights}});
  const data=res.json();
  console.log(name,res.statusCode,data.status,data.routes?.map((r:any)=>[r.totalCostFen,r.durationMin,r.segments[1]?.source]));
}
const target=await api.listen({host:'127.0.0.1',port:4196});
const web=await createServer({
  root:fileURLToPath(new URL('../client/', import.meta.url)),
  server:{host:'127.0.0.1',port:5196,strictPort:true,proxy:{'/api/':target}}
});
try { await web.listen(); console.log('http://127.0.0.1:5196/campus.html'); }
catch(e) {await api.close();throw e;}
