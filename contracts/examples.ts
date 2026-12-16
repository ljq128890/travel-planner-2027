import type { PlanRequest, PlanResponse } from './planner.js';
import type { UgcSnapshot } from './ugc.js';

export const exampleQuery: PlanRequest = {
  origin: { name: '学校', placeId: 'school' },
  destination: { name: '目的地', placeId: 'destination' },
  departure: '2027-05-01T08:00:00+08:00',
  travelers: 3,
  bagsByTraveler: [1, 0, 0],
  constraints: { maxTotalCostFen: 300000, maxTransfers: 3, latestArrival: null },
  preferences: { cost: 0.6, duration: 0.3, transfers: 0.1 },
};

// 模拟三人同行。大巴 3 × 50 元，机票 3 × 300 元，托运 100 元，整车 90 元。
export const exampleResponse: PlanResponse = {
  status: 'ok',
  routes: [{
    routeId: 'demo-1',
    departure: '2027-05-01T08:00:00+08:00',
    arrival: '2027-05-01T13:30:00+08:00',
    durationMin: 330,
    totalCostFen: 124000,
    perPersonCostFen: 41333,
    quote: {
      ticketCostFen: 90000, baggageCostFen: 10000, connectionCostFen: 24000,
      totalCostFen: 124000, perPersonCostFen: 41333, complete: true,
    },
    transfers: 2,
    segments: [
      {
        mode: 'bus', from: '学校', to: '邻市机场',
        originId: 'school', destinationId: 'near-airport',
        departure: '2027-05-01T08:00:00+08:00', arrival: '2027-05-01T09:30:00+08:00',
        costFen: 15000, source: 'demo',
      },
      {
        mode: 'flight', from: '邻市机场', to: '到达机场',
        originId: 'near-airport', destinationId: 'arrival-airport',
        departure: '2027-05-01T10:30:00+08:00', arrival: '2027-05-01T12:30:00+08:00',
        costFen: 100000, source: 'demo',
      },
      {
        mode: 'taxi', from: '到达机场', to: '目的地',
        originId: 'arrival-airport', destinationId: 'destination',
        departure: '2027-05-01T13:00:00+08:00', arrival: '2027-05-01T13:30:00+08:00',
        costFen: 9000, source: 'demo',
      },
    ],
    warnings: [{
      type: 'tight_transfer', marginMin: 0,
      message: '到达邻市机场后距起飞 60 分钟，刚好满足示例预留时间。',
    }],
  }],
};

export const exampleSnapshot: UgcSnapshot = {
  version: 18,
  generatedAt: '2027-04-30T18:00:00+08:00',
  routes: [{
    id: 'demo-shuttle',
    mode: 'bus',
    originId: 'arrival-airport',
    destinationId: 'destination',
    departureTime: '06:30',
    durationMin: 90,
    fareFen: 4000,
    fareUnit: 'person',
    serviceDays: [1, 2, 3, 4, 5, 6, 7],
    validUntil: '2027-06-01T00:00:00+08:00',
  }],
};
