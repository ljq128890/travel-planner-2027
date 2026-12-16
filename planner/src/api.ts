import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import { isDeepStrictEqual } from 'node:util';
import {
  exampleQuery, exampleResponse, parsePlanRequest, parsePlanResponse,
  PlanRequestSchema, PlanResponseSchema, type PlanRequest, type PlanResponse,
  type TransportProvider
} from '@trip/contracts';

export type PlanHandler = (query: PlanRequest) => Promise<PlanResponse>;

export async function buildPlanner(plan: PlanHandler) {
  const api = Fastify({ ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  await api.register(swagger, { openapi: { info: { title: '跨城路线推荐', version: '1.0.0' } } });
  api.setErrorHandler((error, _request, reply) => {
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 400) {
      return reply.code(400).send({ status: 'invalid_input', routes: [] });
    }
    return reply.code(503).send({ status: 'unavailable', routes: [] });
  });
  api.post('/api/v1/plans', {
    schema: {
      body: PlanRequestSchema,
      response: { 200: PlanResponseSchema, 400: PlanResponseSchema, 503: PlanResponseSchema },
    },
  }, async (request, reply) => {
    let query: PlanRequest;
    try { query = parsePlanRequest(request.body); }
    catch { return reply.code(400).send({ status: 'invalid_input', routes: [] }); }
    const result = parsePlanResponse(await plan(query));
    if (result.status === 'unavailable') reply.code(503);
    if (result.status === 'invalid_input') reply.code(400);
    return result;
  });
  await api.ready();
  return api;
}

// 开发预览限定为一组已知行程，其他查询不伪造结果。正式算法通过 buildPlanner 注入。
export function previewPlanner(provider?: TransportProvider): PlanHandler {
  return async (query) => {
    if (!isDeepStrictEqual(query, exampleQuery)) return { status: 'unavailable', routes: [] };
    if (!provider) return structuredClone(exampleResponse);
    const [from] = await provider.findHubs(query.origin);
    const [to] = await provider.findHubs(query.destination);
    if (!from || !to) return { status: 'no_route', routes: [] };
    const [flight] = await provider.getSchedules({
      originId: from.placeId, destinationId: to.placeId, departureFrom: query.departure,
      departureTo: new Date(Date.parse(query.departure) + 86400000).toISOString(),
    });
    if (!flight) return { status: 'no_route', routes: [] };
    const connections = await provider.getConnections([
      { queryId: 'access', originId: query.origin.placeId, destinationId: from.placeId,
        arriveBy: new Date(Date.parse(flight.departure) - 60 * 60000).toISOString() },
      { queryId: 'egress', originId: to.placeId, destinationId: query.destination.placeId,
        departAfter: new Date(Date.parse(flight.arrival) + 30 * 60000).toISOString() },
    ]);
    if (connections.some(r => r.status === 'unavailable' || r.status === 'partial')) {
      return { status: 'partial', routes: [] };
    }
    const access = connections.find(r => r.queryId === 'access')?.routes[0];
    const egress = connections.find(r => r.queryId === 'egress')?.routes[0];
    if (!access || !egress) return { status: 'no_route', routes: [] };
    const segments = [...access.segments, flight, ...egress.segments];
    const travelers = query.bagsByTraveler.map(checkedBags => ({ checkedBags }));
    const price = provider.quoteRoute({ segments }, travelers);
    const result = structuredClone(exampleResponse);
    const route = result.routes[0];
    if (segments.length !== route.segments.length || segments.some((s,i) =>
      s.originId !== route.segments[i].originId || s.destinationId !== route.segments[i].destinationId ||
      s.departure !== route.segments[i].departure || s.arrival !== route.segments[i].arrival)) {
      return { status: 'unavailable', routes: [] };
    }
    for (const [i, segment] of segments.entries()) {
      route.segments[i].costFen = provider.quoteRoute({ segments: [segment] }, travelers).totalCostFen;
    }
    route.totalCostFen = price.totalCostFen;
    route.perPersonCostFen = price.perPersonCostFen;
    route.quote = price;
    if (!price.complete) return { status: 'partial', routes: [] };
    return result;
  };
}
