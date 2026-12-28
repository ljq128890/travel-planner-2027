import {collectTickets,inspect} from './live-store.js';
export async function readKey(name:string){
 if(process.env[name])return process.env[name]!;
 const s=process.stdin;
 if(!s.isTTY)throw Error('需要服务端环境变量 '+name);
 s.setRawMode(true);s.setEncoding('utf8');s.resume();
 console.log('Ready for hidden input',name);
 return new Promise<string>((ok)=>{
 let data='';
 function read(chunk:string){
 if(chunk.includes('\u0003'))process.exit(1);
 data+=chunk;
 if(/[\r\n]/.test(data)){s.off('data',read);s.setRawMode(false);s.pause();ok(data.trim());}
 }
 s.on('data',read);
 });
}
if(process.argv[2]==='tickets'){await collectTickets(await readKey('TRIPMATCH_KEY'));inspect();}
if(process.argv[2]==='inspect')inspect();
