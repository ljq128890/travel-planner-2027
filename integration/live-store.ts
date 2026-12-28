import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync,readFileSync,writeFileSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createGateway,decodeTripmatch,object,items,business} from '@trip/transport';
export const date='2026-12-31';
export const legs=[
 ['rail','深圳','广州','rail-20261231'],
 ['rail','深圳','郑州','sz-zz'],
 ['flight','SZX','CGO','szx-cgo'],
 ['flight','CAN','CGO','can-cgo']
] as const;
export type Leg=typeof legs[number];
export const dir=(id:string)=>resolve(fileURLToPath(new URL('../../.tmp/',import.meta.url)),id===legs[0][3]?id:'tuyou-'+date+'-'+id);
function protect(input:Buffer,decode=false){
 const proc=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
   "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd());[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::"+(decode?'Unprotect':'Protect')+"($b,$null,'CurrentUser')))"],{input:input.toString('base64'),maxBuffer:32000000,windowsHide:true});
 if(proc.status!==0||!proc.stdout.length) throw Error('Windows 加密存储不可用');
 return Buffer.from(proc.stdout.toString(),'base64');
}
export function load(id:string){
 const file=resolve(dir(id),'reply.dpapi');
 if(!existsSync(file)) return;
 const raw=JSON.parse(protect(readFileSync(file),true).toString());
 return {value:decodeTripmatch(raw.result),fetched:statSync(file).mtimeMs};
}
export function reserve(folder:string){
 mkdirSync(folder,{recursive:true});
 writeFileSync(resolve(folder,'sent.once'),new Date().toISOString(),{flag:'wx'});
}
export async function collectTickets(key:string){
 if(!key) throw Error('缺少 TRIPMATCH_KEY');
 if(protect(protect(Buffer.from('check')),true).toString()!=='check')throw Error('storage');
 let current='';
 const g=createGateway({tripmatchKey:key,points:75,timeoutMs:25000,send:async(url,init)=>{
   const msg=JSON.parse(String(init?.body));
   if(msg.method==='tools/call') reserve(dir(current));
   const response=await fetch(url,init);
   if(msg.method==='tools/call'){
      const bytes=Buffer.from(await response.clone().arrayBuffer());
      writeFileSync(resolve(dir(current),'reply.dpapi'),protect(bytes),{flag:'wx'});
      console.log(current,'HTTP',response.status);
   }else{
      const tools=items(object(object(await response.clone().json()).result).tools).map(object);
      for(const t of tools.filter(x=>x.name==='getFlightPriceByCities'||x.name==='searchTrainTickets'))
        console.log(t.name,Object.keys(object(object(t.inputSchema).properties)));
   }
   return response;
 }});
 for(const [mode,from,to,id] of legs.slice(1)){
   current=id;
   if(['reply.dpapi','sent.once'].some(f=>existsSync(resolve(dir(id),f)))){console.log(id,'locked');continue;}
   try{await g.tickets(mode,from,to,date);}
   catch(e){console.log(id,(e as Error).message);break;}
 }
}
export function inspect(){
 for(const [,,,id] of legs){
  try{
   const cached=load(id);if(!cached){console.log(id,'missing');continue;}
   const payload=business(cached.value);
   const rows=Array.isArray(payload)?payload:items(Object.values(object(payload)).find(Array.isArray));
   console.log(id,new Date(cached.fetched).toISOString(),rows.length,Object.keys(object(payload)).slice(0,5),Object.keys(object(rows[0])).join(','));

  }catch(e){console.log(id,(e as Error).name);}
 }
}
