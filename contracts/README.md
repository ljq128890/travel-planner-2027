# 跨城出行共享契约 v1.0

从 `@trip/contracts` 的 [index.ts](index.ts) 导入类型和校验函数。外部 JSON 先按 `unknown` 接收，调用对应的解析函数。校验失败会抛出 `TypeError`。用 [examples.ts](examples.ts) 的 `exampleQuery`、`exampleResponse`、`exampleSnapshot` 联调，根目录旧样例中的元和简写时间不能直接传入。

| 交接 | 契约 | 入口 |
| --- | --- | --- |
| A 查询 B | [planner.ts](planner.ts) | `POST /api/v1/plans`，请求用 `parsePlanRequest`，响应用 `parsePlanResponse` |
| B 调用 C | [transport.ts](transport.ts) | 同进程注入 `TransportProvider` |
| C 同步 D | [ugc.ts](ugc.ts) | `GET /internal/v1/ugc/routes`，全量快照用 `parseSnapshot` |

## 查询和结果

- 地点按 `placeId` 识别，`name` 用于展示。日期时间包含秒、日期和时区，如 `2027-05-01T08:00:00+08:00`。耗时用分钟。
- `travelers` 等于 `bagsByTraveler` 长度。每项是一位乘客的托运行李件数。`constraints` 中整单预算、换乘上限和最晚到达时间均可填 `null` 表示不限。
- `preferences` 的费用、耗时和换乘次数权重非负，至少一项为正。换乘余量 `marginMin` 只用于提示，不作为排序权重。全程时间用实际到达减出发，等待时间已包含。
- `ok` 有可行路线，`partial` 表示数据不完整。`no_route`、`invalid_input`、`unavailable` 分别表示没有可行路线、输入错误、服务不可用，这三种情况下 `routes` 为空。
- `reason` 可说明没有可用路线或数据不全的原因。`quote` 可携带 C 的整单明细。全程分钟数按起止时刻之差向上取整。风险提示类型为 `tight_transfer`、`last_service` 和 `taxi_availability`，换乘紧张才需要传入余量。

## 班次与计费

1. 用 `searchPlaces`、`findHubs`、`getSchedules` 查地点、枢纽和班次。`getConnections` 按 `queryId` 配对批量结果，去程给最迟抵达时间 `arriveBy`，落地后给最早出发时间 `departAfter`，二选一。
2. `quoteRoute` 对完整候选路线同步报价。每人的 `checkedBags` 对应查询中同一位置的行李件数。`fareFen` 是单人或单车价格，`costFen` 为该段全员费用，含该段附加费。
3. 金额按人民币整数分。零代表免费，未知填 `null`，报价不完整时 `complete` 为 `false`。完整总价等于票价、行李费和接驳费之和。人均费四舍五入到分，预算按整单总价判断。

## 投稿快照

`version` 是快照修订号。D 仅发布已审核且在 `generatedAt` 仍有效的路线。C 接收新快照后全量替换，空列表也生效。使用时再次检查 `validUntil`。`serviceDays` 从周一的 1 到周日的 7，`departureTime` 是出发地当地时间，格式为 `HH:mm`。

接口提供方同步维护字段、样例和测试。新增可选字段先更新读取方，再由提供方发送。更名时保留旧字段到调用方完成迁移。
