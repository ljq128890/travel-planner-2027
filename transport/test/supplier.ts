import { createGateway, loadTransport, type SourceRequest } from '../src/provider.js';
import { at, now } from './corridor.js';

export const catalog = {
  stations: [{ placeId: 'home', name: '起点' }, { placeId: 'sz', name: '深圳北' },
    { placeId: 'gz', name: '广州南' }, { placeId: 'szx', name: '深圳宝安机场' },
    { placeId: 'pvg', name: '上海浦东机场' }],
  airports: ['szx', 'pvg'], nearby: { home: ['szx', 'sz'], pvg: ['pvg'], gz: ['gz'] },
};
export const requests: SourceRequest[] = [
  { mode: 'rail', from: '深圳', to: '广州', date: '2027-05-01', ids: { 深圳北: 'sz', 广州南: 'gz' },
    cutoffSec: 300, entrySec: 600, exitSec: 600 },
  { mode: 'flight', from: 'SZX', to: 'SHA', date: '2027-05-01', ids: { SZX: 'szx', PVG: 'pvg' },
    cutoffSec: 1200, entrySec: 2400, exitSec: 1800, flightPrice: 'base',
    bags: { '2027-05-01/TEST1/Y': { includedBags: 1, extraBagFen: 10000 } } },
  { mode: 'transit', originId: 'home', destinationId: 'szx', origin: '113.99,22.60',
    destination: '113.81,22.64', departure: at('08:00'), city: '0755' },
];

export const train = { trainNo: 'TEST2', fromStationName: '深圳北', toStationName: '广州南',
  startTime: '23:45', arriveTime: '00:25', arrDayDiff: 1,
  seats: [{ seatName: '二等座', seatPrice: '74.50', ticketLeft: '3' }] };
export const flight = { flightNo: 'TEST1', depAirportCode: 'SZX', arrAirportCode: 'PVG',
  depTime: '10:00', arrTime: '12:30', tax: '50', oilfee: '30',
  cabins: [{ cabin: 'Y', price: '500', ticketLeft: 3 }] };
export const map = { status: '1', route: { transits: [{ cost: { duration: '3600' },
  segments: [{ cost: { transit_fee: '8' }, bus: { buslines: [{ type: '地铁线路' }] } }] }] } };

function tool(name: string, keys: string[]) {
  return { name, inputSchema: { properties: Object.fromEntries(keys.map(k => [k, {}])), required: keys } };
}
export function fakeSend(log: string[], legacy = false): typeof fetch {
  return async (url, init) => {
    if (!init?.body) {
      log.push(new URL(String(url)).searchParams.get('time') ?? '');
      return Response.json(map);
    }
    const req = JSON.parse(String(init.body));
    log.push(req.method === 'tools/list' ? req.method : JSON.stringify(req.params));
    const result = req.method === 'tools/list' ? { tools: [
      legacy ? tool('searchTrainTickets', ['from_city', 'to_city', 'date'])
        : tool('searchTrainTicketsByCity', ['from', 'to', 'date']),
      tool('getFlightPriceByCities', ['dep_city', 'arr_city', 'dep_date']),
    ] } : { content: [{ type: 'text', text: JSON.stringify({ error_code: 0,
      data: [req.params.name.includes('Flight') ? flight : train] }) }] };
    return Response.json({ jsonrpc: '2.0', id: 1, result });
  };
}
export const config = { tripmatchKey: 'fixture', amapKey: 'fixture', points: 50, mapCalls: 1, now };
export function sample(log: string[], jobs = requests) {
  return loadTransport(createGateway({ ...config, send: fakeSend(log) }), catalog, jobs, { now, travelers: 3 });
}
