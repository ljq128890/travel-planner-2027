# 2027 软创赛 · 跨城出行开发包 v1.0

这是四人共用的项目起点，含经确认的需求、架构、接口和可运行的本地预览。当前仅使用模拟班次与价格。尚未接入真实交通数据、完整的多目标搜索和投稿审核存储，不能作为正式出行依据。

## 接手项目

**四个模块均以本仓库的 [架构 v1.0](docs/ARCHITECTURE.md) 和 [协作约定](AGENTS.md) 为准。** 独立设计界面和实现各模块，不以 TUYOU（途优）演示为开发基础或视觉参考。旧压缩包只保留了打包时的内容，接手前请核对 `main` 上的最新说明。

保留整个仓库。每位成员在自己的模块目录启动 Codex，让它先读取根目录和当前目录的 `AGENTS.md`。没有 Notion 账号时，仍可通过仓库获取已确认的产品范围、分工与接口。使用压缩包时先完整解压。

| 角色 | 模块说明 | 从根目录启动 | 当前可验证内容 |
| --- | --- | --- | --- |
| A | [出行查询](client/AGENTS.md) | `pnpm dev:client` | 在 http://127.0.0.1:5173/ 看三人同行静态结果 |
| B | [路线规划](planner/AGENTS.md) | `pnpm dev:planner` | 在 4100 端口运行推荐 API，使用固定请求和响应 |
| C | [交通数据与计费](transport/AGENTS.md) | `pnpm dev:transport` | 用本地模拟班次算出整单报价，打印结果后退出 |
| D | [路线投稿](ugc/AGENTS.md) | `pnpm dev:ugc` | 在 http://127.0.0.1:5174/community/ 查看快照，内部服务端口为 4200 |

## 首次运行

使用 Node.js 24 和 pnpm 11.25.0。以下命令在仓库根目录执行。首次安装需要访问 npm 仓库。开发预览不需要地图密钥和外部账号。

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm dev:all
```

联调预览打开 http://127.0.0.1:5173/?live=1 。此时 A 会请求 B 的本地接口，B 会调用 C 的模拟数据源和本地计费函数。页面底部的社区入口转到 D。单独运行和联合运行占用相同端口，切换前停掉旧进程。

当前 B 的开发入口只接受 [exampleQuery](contracts/examples.ts) 这一组模拟请求。其他格式合法但未经实现的查询返回 `unavailable`，不会冒充搜索成功。D 的 `/dev/snapshot` 是开发预览专用代理。生产环境只允许服务内部同步已审核数据。

## 代码和约定

- [新版 Proposal 原文](docs/PROPOSAL.md) 界定产品范围。可投入更多工程工作提高速度、准确性、可靠性与体验，不扩展功能。
- [架构决策](docs/ARCHITECTURE.md) 说明部署目标、排序、收费、风险提示与数据同步。当前开发包只实现了其中的接入骨架。
- [协作约定](AGENTS.md) 和四个模块说明随代码更新。[Notion 项目页](https://app.notion.com/p/43883fa772d281d78969f08cec472ede) 记录讨论和最新决策。每次接手时读取最新版本，未确认的讨论不作为开发需求。
- [接口说明](contracts/README.md) 和 [TypeBox 定义](contracts/index.ts) 供四人共用。接口字段由提供方负责。修改后运行 `pnpm openapi` 更新 [推荐接口](docs/planner.openapi.json) 和 [投稿快照](docs/ugc.openapi.json)，再运行 `pnpm check` 与 `pnpm build`。
- 旧版 `routes.demo.json` 只为查阅早期场景保留，使用元与简写时间。开发与联调使用 `contracts/examples.ts` 的整数分与完整日期时间。

## 同步与分支

本仓库已公开，任何人都能浏览和克隆。登录 GitHub 后可在 [Issues](https://github.com/ljq128890/travel-planner-2027/issues) 讨论问题。没有原仓库写入权限时，先 Fork 到自己的账号，在副本上修改，再向本仓库的 `main` 提交 Pull Request。有写入权限的协作者可直接推送自己的工作分支。

四人各自使用完整副本，从更新后的主分支开工作分支，建议分别用 `codex/client-任务名`、`codex/planner-任务名`、`codex/transport-任务名` 和 `codex/ugc-任务名`。合并时将接口定义、影响范围与对应文档一起更新。其他成员拉取后，新的 Codex 会话能直接读取仓库内约定。压缩包只包含打包当时的版本，不会自动拉取后续改动。
