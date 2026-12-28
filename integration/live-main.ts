import {readKey} from './live-input.js';
import {collectTickets,legs,dir} from './live-store.js';
import {existsSync} from 'node:fs';
import {readTickets} from './live.js';
import {maps} from './live-map.js';
if(process.argv.includes('--collect')&&legs.slice(1).some(l=>!existsSync(dir(l[3])+'/sent.once')&&!existsSync(dir(l[3])+'/reply.dpapi')))
 await collectTickets(await readKey('TRIPMATCH_KEY'));
const now=Date.now(),{offers,times}=readTickets(now);
console.log(times);
if(!offers.length)throw Error('没有可比较的已采集班次');
const amap=await readKey('AMAP_WEB_KEY');delete process.env.AMAP_WEB_KEY;delete process.env.TRIPMATCH_KEY;
const ground=await maps(amap,offers,now);
console.log('接驳',ground.length);
const server='./live-server.js';
await (await import(server)).serve([...offers,...ground],now,times);
