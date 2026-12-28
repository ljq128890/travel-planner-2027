# 途优 · 深圳大学至郑州大学本地联调

本目录独立于原工作区，基于 B 分支 5379cc5 和本地 C 模块。仅适合内部试运行。已启动时直接访问 [三种路线对比](http://127.0.0.1:5196/campus.html)，改人数、总预算、最早出发或出行方式，再点击重新计算。

## 启动及复验

使用 Node 24 和 pnpm 11，在本目录运行。首次缺依赖时执行 `pnpm install --frozen-lockfile`。通过本机安全环境向服务端进程提供高德 Web 服务密钥 AMAP_WEB_KEY，禁止写入源文件或前端。确认端口 4196 和 5196 空闲后执行 `pnpm dev:campus`。每次启动会请求 20 组高德接驳，已运行时请直接复用。停止前台服务用 Ctrl+C。数据保存在进程内，采集时钟固定用于回放，重启可能改变结果。未请求飞常准。

另开终端运行 `pnpm verify:campus` 核验正在运行的服务。离线用 `pnpm check:campus` 做合成数据测试。完整回归命令如下。

```
node node_modules/typescript/bin/tsc --noEmit
node --import tsx --test integration/*.test.ts transport/test/*.test.ts planner/test/*.test.ts
```

## 接口与范围

页面代理 POST /api/v1/plans 至 127.0.0.1:4196。请求遵循 PlanRequest，默认参数见 integration/campus.ts 的 initial，完整请求示例见 integration/campus-verify.ts。预算单位为分，按全员总额过滤。C 通过 readOutgoing 给 B 提供交通段。页面分三次请求，分别按费用、在途总时长、费用 45% 加耗时 45% 加换乘 10% 的权重推荐。换乘统计按三大行程段之间的衔接计算。无完整价格的航班仅供无预算上限时比较耗时。响应 partial 表示覆盖有限。

固定 2026-12-29 深圳大学粤海校区到郑州大学主校区，最早 06:00，次日 20:00 前抵达，默认一人无托运行李。8 趟列车和 2 班飞机来自手工整理的[铁路时刻与价格](https://trains.ctrip.com/trainbooking/shenzhen-zhengzhou/)、[CZ6336](https://www.flight.info/CZ6336)、[CZ3976](https://www.flight.info/CZ3976)。高德本次返回 78 项接驳候选。铁路预留进站 25 分钟、出站 15 分钟，航空分别 120 和 30 分钟。具体校门、首末班、航站楼、余票、机票含税价及当日运营均需复核。

## 本次验收记录

- 最低已知总价 V1348，206.50 元，06:10 至次日 08:24。进站余量不足 3 分钟，须提前出发并核对首班车。
- 最短耗时 CZ6336，07:40 至 16:12，8 小时 33 分，接驳 45 元另加机票。只看铁路改为 G98，865 元，9 小时 18 分。
- 综合 D148，331 元，16:30 至次日 15:09。
- 三人预算 619.50 元可选，619.49 元无完整报价满足条件。最早 23:50 无可用方案。
- 类型检查通过，62 项自动化测试通过。已在浏览器验证铁路筛选和恢复，并通过本地 HTTP 验收。
