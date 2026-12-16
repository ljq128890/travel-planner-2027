import { FormatRegistry, Type, type Static } from '@sinclair/typebox';

export const TextSchema = Type.String({ pattern: '\\S' });
export const CountSchema = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const PositiveCountSchema = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
export const FenSchema = CountSchema;
export const NullableFenSchema = Type.Union([FenSchema, Type.Null()]);

// TypeBox 的 Value.Check 不内置日期格式。检查日历日期，避免 2 月 30 日被自动进位。
const timestampPattern = String.raw`^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$`;
if (!FormatRegistry.Has('date-time')) {
  FormatRegistry.Set('date-time', (text) => {
    const date = new Date(text.slice(0, 10) + 'T00:00:00Z');
    return Number.isFinite(Date.parse(text)) && date.getUTCDate() === Number(text.slice(8, 10));
  });
}
export const DateTimeSchema = Type.String({ format: 'date-time', pattern: timestampPattern });
export const PlaceSchema = Type.Object(
  { name: TextSchema, placeId: TextSchema },
  { additionalProperties: false },
);
export type Place = Static<typeof PlaceSchema>;

export const ModeSchema = Type.Union([
  Type.Literal('bus'), Type.Literal('rail'), Type.Literal('flight'),
  Type.Literal('taxi'), Type.Literal('metro'), Type.Literal('walk'),
]);
export type Mode = Static<typeof ModeSchema>;
export const FareUnitSchema = Type.Union([Type.Literal('person'), Type.Literal('vehicle')]);
export type FareUnit = Static<typeof FareUnitSchema>;
