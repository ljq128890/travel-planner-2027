import { exampleResponse, parsePlanResponse, type PlannedRoute, type PlanResponse } from '@trip/contracts';

// 仅供客户端展示验收，禁止导入生产入口或当作真实班次、计费与排序实现。
const overnight: PlannedRoute = {
  routeId: 'ui-test-overnight', departure: '2027-05-01T23:00:00+08:00', arrival: '2027-05-02T04:30:00+08:00',
  durationMin: 330, totalCostFen: 0, perPersonCostFen: 0, transfers: 1,
  quote: { totalCostFen: 0, perPersonCostFen: 0, ticketCostFen: 0, baggageCostFen: 0, connectionCostFen: 0, complete: true },
  segments: [
    { mode: 'rail', from: '学校', to: '测试中转站', originId: 'school', destinationId: 'test-hub',
      departure: '2027-05-01T23:00:00+08:00', arrival: '2027-05-02T02:00:00+08:00', costFen: 0, source: 'client-ui-test' },
    { mode: 'bus', from: '测试中转站', to: '目的地', originId: 'test-hub', destinationId: 'destination',
      departure: '2027-05-02T03:00:00+08:00', arrival: '2027-05-02T04:30:00+08:00', costFen: 0, source: 'client-ui-test' },
  ],
  warnings: [{ type: 'last_service', message: '测试场景：末班车，无后续班次。' }],
};
const unknown: PlannedRoute = {
  routeId: 'ui-test-unknown', departure: '2027-05-02T08:00:00+08:00', arrival: '2027-05-02T11:00:00+09:00',
  durationMin: 120, totalCostFen: null, perPersonCostFen: null, transfers: 0,
  quote: { totalCostFen: null, perPersonCostFen: null, ticketCostFen: null, baggageCostFen: 0, connectionCostFen: 0, complete: false },
  segments: [{ mode: 'flight', from: '学校', to: '目的地', originId: 'school', destinationId: 'destination',
    departure: '2027-05-02T08:00:00+08:00', arrival: '2027-05-02T11:00:00+09:00', costFen: null, source: 'client-ui-test' }],
  warnings: [{ type: 'taxi_availability', message: '测试场景：到达后叫车条件需确认。' }],
};

export const scenarios: Record<string, PlanResponse> = {
  comparison: { status: 'partial', reason: '客户端人工测试数据：包含跨日、免费与未知报价，不代表真实路线。', routes: [structuredClone(exampleResponse.routes[0]), overnight, unknown] },
  no_route: { status: 'no_route', routes: [], reason: '测试场景：没有满足条件的路线。' },
  unavailable: { status: 'unavailable', routes: [], reason: '测试场景：数据源暂不可用。' },
  invalid_input: { status: 'invalid_input', routes: [], reason: '测试场景：查询条件无法处理。' },
  partial: { status: 'partial', routes: [], reason: '测试场景：部分交通数据尚未取得。' },
};
Object.values(scenarios).forEach(parsePlanResponse);
