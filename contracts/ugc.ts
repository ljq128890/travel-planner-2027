import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  CountSchema, DateTimeSchema, FareUnitSchema, ModeSchema,
  NullableFenSchema, PositiveCountSchema, TextSchema,
} from './common.js';

// 快照只包含通过审核且在生成时仍有效的班次，不公开投稿人或内部审核记录。
export const UgcRouteSchema = Type.Object({
  id: TextSchema,
  mode: ModeSchema,
  originId: TextSchema,
  destinationId: TextSchema,
  departureTime: Type.String({ pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' }),
  durationMin: PositiveCountSchema,
  fareFen: NullableFenSchema,
  fareUnit: FareUnitSchema,
  serviceDays: Type.Array(Type.Integer({ minimum: 1, maximum: 7 }), {
    minItems: 1, maxItems: 7, uniqueItems: true,
  }),
  validUntil: DateTimeSchema,
}, { additionalProperties: false });
export type UgcRoute = Static<typeof UgcRouteSchema>;

export const UgcSnapshotSchema = Type.Object({
  version: CountSchema,
  generatedAt: DateTimeSchema,
  routes: Type.Array(UgcRouteSchema),
}, { additionalProperties: false });
export type UgcSnapshot = Static<typeof UgcSnapshotSchema>;

export function parseSnapshot(value: unknown): UgcSnapshot {
  if (!Value.Check(UgcSnapshotSchema, value)) throw new TypeError('投稿快照字段不符合 v1 契约');
  const ids = new Set<string>();
  for (const route of value.routes) {
    if (ids.has(route.id)) throw new TypeError('投稿快照内的路线 id 重复');
    ids.add(route.id);
    if (Date.parse(route.validUntil) <= Date.parse(value.generatedAt)) {
      throw new TypeError('快照包含生成时已失效的路线');
    }
  }
  return value;
}
