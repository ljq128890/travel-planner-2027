# C 模块交通数据服务

可用于离线开发和 B/C 联调。供应商适配尚未经过账户实测。仓库主分支的默认演示保持不变，真实请求仅由显式调用触发。B 测试基线为 codex/planner-core 5379cc5，C 基线为 main 55f6f1f。Notion B/C 页面未能读取，新增入口暂在 C 内维护。

## 启动与配置

Node.js 24、pnpm 11.25.0。在 travel-planner-2027 根目录运行以下命令。离线模式使用注入的模拟响应，输出三条数据，其中航班含税 58000 分，铁路 7450 分，地铁 800 分。

```powershell
pnpm install --frozen-lockfile
pnpm --filter @trip/transport run-source offline
pnpm --filter @trip/transport test
pnpm check
```

### 受控在线验收

1. 由服务端环境注入 TRIPMATCH_API_KEY 和 AMAP_WEB_KEY。使用高德 Web 服务密钥，避免在终端历史、代码或前端保存明文。脚本不自动读取 .env。只检查飞常准工具清单可运行 pnpm --filter @trip/transport run-source check。
2. 在 transport 目录将 query.example.json 复制为 .env.query.json（Git 已忽略）。改为可售日期、实际 GCJ-02 出入口经纬度、站点和机场映射、进出站和停检预留。样例只示范配置格式，坐标及预留时间未经运营方核实。只保留准备验证的请求。
3. 环境变量 TRIPMATCH_POINTS 和 AMAP_CALLS 分别控制单个客户端的积分和地图请求次数，默认均为 0。每次进程启动重新计数。示例含两次票务查询和一次地图查询，全部执行按 50 积分和 1 次地图调用预留。先核对账号计价和授权。清单不扣本地积分，业务失败也扣预算，不自动重试。此限制不替代供应商账单和跨进程限额。
4. 运行 pnpm --filter @trip/transport run-source live .env.query.json。命令只显示每批来源、状态、入选数与剔除数。退出码 2 表示有空数据、部分数据或失败，1 表示启动或工具清单错误。schema、invalid_data、partial 应先核对字段和站名。accepted 是该批次初步接收数量，后续冲突和过期还会剔除。没有密钥、预算或可用结果时不回退到模拟票价。
5. 首次真实验收需以同日同站同席别人工核对票价、可售人数、跨日及接驳总价。没有获得授权的原始响应不要提交。缺失字段和冲突票种不能用于承诺可售。当前只做过匿名连通性检查，飞常准返回 401、高德返回 10001。

依据 [Tripmatch](https://ai.variflight.com/zh/docs/tripmatch)、官方 npm 包 @variflight-ai/tripmatch-mcp 1.1.0 和[高德路径规划 2.0](https://lbs.amap.com/api/webservice/guide/api/newroute)。服务工具名与参数以 tools/list 为准。具体响应别名见 src/sources.ts 与 test/supplier.ts。模拟响应仅验证代码行为。

## 接口

从 @trip/transport 导入以下函数。通过集成入口注入 B，避免直接导入其他模块的内部代码。

```ts
const gateway = createGateway({
  tripmatchKey: process.env.TRIPMATCH_API_KEY, amapKey: process.env.AMAP_WEB_KEY,
  points: Number(process.env.TRIPMATCH_POINTS ?? 0),
  mapCalls: Number(process.env.AMAP_CALLS ?? 0)
});
// 在请求之间复用 gateway。catalog、requests 来自经过审核的走廊配置。
const { provider, reports } = await loadTransport(gateway, catalog, requests, {
  travelers: query.travelers
});
const plan = createRulePlanner(provider.readOutgoing);
const response = await plan(query);
```

- gateway 合并相同的在途请求，默认超时 7000 毫秒。缓存默认关闭。允许留存时才能设置 cacheMs，最多 64 条，不能超过 ttlMs。快照默认有效 60000 毫秒，最长 300000 毫秒。缓存命中不延长有效期。注入 send 的数据标记 fixture- 前缀。
- createTransportProvider 接受标准化 stations、airports、nearby、offers。createRailProvider 保留铁路专用入口。runId 区分日期和运行实例，productId 区分席别。只查询配置中明确提供的有向区间。城市查询的站名映射、机场代码和接驳时刻需显式提供，目前不会自动发现全国站点或反向搜索高德。
- provider.listLinks({ placeId, direction, from, to, asOf }) 按 outgoing 发车或 incoming 抵达，窗口左闭右开，to 可为 null。查跨日抵达时需预载前一日的出发数据。接驳 arriveBy、departAfter 均含边界。高德线路按请求出发时刻和预计总耗时聚合为一段，不能保证赶车或实时运营。
- B 开发分支优先使用 createRulePlanner(provider.readOutgoing)。v1 使用 createPlanner(provider, { timing: provider.timing })，按当前人数新建，进出站向上取整到分钟。v1 不描述同车票权或未知库存，只交付已满足人数的机票和火车票。规则入口保留未知库存供核验。局部覆盖返回 partial，所有来源失败返回 unavailable。
- 金额以分表示。机票 flightPrice 缺省为未知。仅确认后选 base 加税费或 inclusive 已含税。bags 按 日期/航班号/舱位 配置 includedBags 和 extraBagFen，见 test/supplier.ts。只支持独立核实的按件计费，未对接实时行李查询。每人分别计算，未知费用保留 null。v1 quoteRoute 按整单计算，B 规则入口独立计费。未验证联票折扣。
- createUgcStore().start(base, intervalMs) 在后台读取 D 快照，等待返回对象的 ready 后检查 status()，关闭时调用 stop()。使用同一 store 的 day('2027-05-01', policy) 按北京时间展开，向 loadTransport 传入 options.ugc，需先将站点纳入 catalog。铁路和航班需按 mode 给出 cutoffSec、entrySec、exitSec。失败保留有效旧快照，新版本空清单清空。新查询应使用最新快照重新创建 provider。

## 验收

在仓库根目录运行 pnpm check、pnpm dev:transport 和 pnpm --filter @trip/transport test。后者独立于根检查。

双入口测试需 B 开发分支。以下 PowerShell 命令在仓库根运行，使用临时副本，保留当前工作区。离线安装需要已有依赖缓存。

```powershell
$dir = New-Item -ItemType Directory -Path (Join-Path (Split-Path -Parent $PWD.Path) ("bc-check-" + [guid]::NewGuid().ToString()))
git archive --format=zip -o "$dir/b.zip" 5379cc5
Expand-Archive -LiteralPath "$dir/b.zip" -DestinationPath $dir
Copy-Item transport/src/*.ts "$dir/transport/src"
Copy-Item transport/test "$dir/transport" -Recurse
Copy-Item transport/package.json "$dir/transport"
Copy-Item transport/test/bc.mjs "$dir/integration"
Push-Location $dir
try {
  pnpm install --offline --no-frozen-lockfile
  pnpm exec tsx integration/bc.mjs
  pnpm --filter @trip/planner test
} finally { Pop-Location }
```

模拟案例中，三人不能乘仅余两席的直达车。深圳北 06:06 到广州南 06:37，不能接 06:41 的车。换乘 07:15 的车，10:00 到长沙南。三人共 112950 分，预算少一分即淘汰。两人可直达，共 60000 分，v1 还返回 75300 分的中转路线。未知库存时规则入口提示余票待核实。跨日逆查单独在 C 测试中验证，B 目前只按出发站向前发现。

## 2026-12-28 飞常准实测补记

2026-12-31 出行。深圳至广州、广州至长沙、深圳至长沙铁路和 SZX 至 CSX 机价各发出一次，按 25 积分每次预留，100 积分预算全部用尽，未重试。实际扣费未能按笔核实。所有响应在旧网关的 MCP 内容解码阶段报 schema，旧脚本未保留失败响应，不能据此断定上游具体格式、票价或库存。免费 tools/list 验证参数名，getTodayDate 返回纯文本。未调用高德业务。

后续修复覆盖结构化结果、标题、JSON 围栏和多文本块。首次票务调用解码失败、结构不符或整批记录无法映射会暂停该客户端后续付费票务请求，已发出的并发请求不能撤回。诊断时必须串行。网关对解码失败的最后一条 MCP 结果保留最多 60 秒，仅在当前进程内使用 replayFailure(decoder) 排查，forgetFailure() 主动释放。禁止输出原文。新开进程会重置预算，未获新授权不要再次请求收费工具。真实票务联调仍未通过。下一次先单独核验一条铁路请求。

## 2026-12-28 单次铁路实测更新（取代上文的铁路未验证状态）

经授权仅调用一次 searchTrainTickets，深圳至广州，出行日 2026-12-31，预算 25 积分。HTTP 200。已验证带前缀的单引号字典、两层 data、fromTimeStamp / toTimeStamp（秒）和 seatLists。网关按数据字面量转写，不执行响应中的代码。离线回放经 C 转换和 B 两套规划入口均通过，按采集时刻校验有效期。停检与进出站为测试预留值。余票 99 继续标为未知，覆盖为 partial。真实航空、高德和售票端独立核价仍待验证。已用完本轮授权，不得自动重查。

原始响应仅按用户要求保存在仓库外的本机 Windows 用户加密文件中。回归测试使用合成数据。不要将本机快照或密钥推入仓库。
