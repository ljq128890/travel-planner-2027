import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';
import {buildPlanner} from '@trip/planner';
import {type Service} from '@trip/transport';
import {build,scopes,query,local} from './live.js';
import {preferences} from './campus.js';
export async function serve(data:Service[],now:number,times:string[]){
 const apps=new Map();
 for(const scope of scopes){
  const plan=build(data,now,scope);
  apps.set(scope,await buildPlanner(plan));
  for(const [label,weights] of Object.entries(preferences)){
   try{
    const res=await plan({...query,preferences:weights}),r=res.routes[0];
    console.log(scope,label,res.status,r?.totalCostFen,r?.durationMin,r?.segments.map(s=>s.source.split(' · ')[1]).join('/'),res.reason);
   }catch(e){console.log(String(e));}
  }
 }
 const server=await createServer({root:fileURLToPath(new URL('../client/',import.meta.url)),
  server:{host:'127.0.0.1',port:Number(process.env.LIVE_PORT??5198),strictPort:true,cors:false},plugins:[{name:"tuyou-local-api",configureServer(server){
 server.middlewares.use(async(req,res,next)=>{
  const url=new URL(req.url??'/','http://localhost');
  if(url.pathname==='/api/sources'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({times,now:local(now)}));return;}
  if(url.pathname!=='/api/v1/plans')return next();
  if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json')){res.statusCode=400;res.end();return;}
  try{
   const app=apps.get(url.searchParams.get('scope')??'all');
   if(!app)throw Error();
   let body='';req.setEncoding('utf8');
   for await(const chunk of req){body+=chunk;if(body.length>16384)throw Error();}
   const reply=await app.inject({url:'/api/v1/plans',method:'POST',headers:{'content-type':'application/json'},payload:body});
   res.statusCode=reply.statusCode;res.setHeader('Content-Type','application/json');res.end(reply.body);
  }catch{res.statusCode=400;res.end();}
 });
 }}]});
 await server.listen();console.log('http://127.0.0.1:'+server.config.server.port+'/live.html');return server;
}
