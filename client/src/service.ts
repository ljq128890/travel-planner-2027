import { exampleQuery, exampleResponse, parsePlanResponse, type PlanRequest, type PlanResponse } from '@trip/contracts';

export type PlanTransport = (query: PlanRequest, signal: AbortSignal) => Promise<unknown>;

export const requestPlans: PlanTransport = (query, signal) => postPlans(query, signal);

export async function postPlans(query: PlanRequest, signal: AbortSignal, suffix = '') {
  const response = await fetch('/api/v1/plans' + suffix, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query), signal,
  });
  const result = parsePlanResponse(await response.json());
  // 400 / 503 的契约响应仍应展示其业务状态，未知 HTTP 错误才作为请求失败。
  if (!response.ok && !((response.status === 400 && result.status === 'invalid_input') ||
      (response.status === 503 && result.status === 'unavailable'))) throw new Error('Unexpected HTTP status');
  return result;
}

export const previewPlans: PlanTransport = async query => {
  const key = (value: PlanRequest) => JSON.stringify([
    value.origin.placeId, value.destination.placeId, value.departure, value.travelers,
    value.bagsByTraveler, value.constraints.maxTotalCostFen, value.constraints.maxTransfers,
    value.constraints.latestArrival, value.preferences.cost, value.preferences.duration, value.preferences.transfers,
  ]);
  if (key(query) !== key(exampleQuery)) {
    return { status: 'unavailable', routes: [], reason: '当前示例只提供“学校 → 目的地、2027-05-01 08:00、3 人同行”的固定结果。请恢复示例，或连接规划服务查询其他条件。' } satisfies PlanResponse;
  }
  return structuredClone(exampleResponse);
};
