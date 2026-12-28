import { exampleQuery, parsePlanRequest } from '@trip/contracts';
import type { RailOffer, RailSnapshot } from '../src/rail.js';

export const now = () => Date.parse('2027-04-30T00:00:00+08:00');
export const at = (time: string, day = '01') => '2027-05-' + day + 'T' + time + ':00+08:00';
const stations = [
  { placeId: 'sz', name: '深圳北' }, { placeId: 'gz', name: '广州南' },
  { placeId: 'cs', name: '长沙南' }, { placeId: 'bj', name: '北京' }, { placeId: 'sh', name: '上海' },
];
export const query = parsePlanRequest({ ...exampleQuery, origin: stations[0], destination: stations[2],
  departure: at('05:00'), bagsByTraveler: [0, 0, 0] });

// 仅用于离线测试，日期、停检、进出站、价格和库存均为模拟条件。
function train(runId: string, originId: string, destinationId: string, departure: string,
  arrival: string, fareFen: number, availableSeats = 3): RailOffer {
  return {
    id: [runId, originId, destinationId].join('-'), source: 'mock-rail', mode: 'rail',
    runId, productId: 'second', originId, destinationId, departure, arrival,
    boardingCutoff: new Date(Date.parse(departure) - 300000).toISOString(),
    entrySec: 600, exitSec: 600, validUntil: at('00:00', '03'),
    fareFen, fareUnit: 'person', availableSeats,
  };
}

export const corridor: RailSnapshot = {
  stations, nearby: { sz: ['sz', 'gz'], cs: ['cs'] },
  offers: [
    train('A', 'sz', 'gz', at('06:06'), at('06:37'), 7450),
    train('A', 'gz', 'cs', at('06:41'), at('09:27'), 30200),
    train('B', 'gz', 'cs', at('07:15'), at('10:00'), 30200),
    train('C', 'sz', 'cs', at('06:30'), at('09:00'), 30000, 2),
    train('N', 'bj', 'sh', at('20:04'), at('11:02', '02'), 17750),
  ],
};
