# 跨城出行路线推荐 · 四人协作方案 v1.0

初赛交付整套可运行的软件。全栈使用 TypeScript，以 pnpm Workspace 管理。先读本文件、当前模块的 AGENTS.md 和 [架构与协作说明](docs/ARCHITECTURE.md)，再看本次任务涉及的契约与代码。在仓库根目录接手时，按任务选模块，涉及多人的改动先说明边界。

| 负责人 | 目录与说明 | 独立负责 | 根目录启动命令 |
| --- | --- | --- | --- |
| A | [client](client/AGENTS.md) | 出行查询、结果展示、应用入口和打包 | `pnpm dev:client` |
| B | [planner](planner/AGENTS.md) | 路线组合、换乘校验、筛选排序和推荐接口 | `pnpm dev:planner` |
| C | [transport](transport/AGENTS.md) | 交通数据接入、班次标准化和整条路线计费 | `pnpm dev:transport` |
| D | [ugc](ugc/AGENTS.md) | 投稿、评价、纠错、审核、下架和有效路线清单 | `pnpm dev:ugc` |

## 开发范围

- 以新版 Proposal 已确认的五项功能为限。计算全程耗时与费用、规划跨城路线、按画像与偏好推荐、提示换乘风险、支持用户路线投稿。可深入优化现有功能的性能、数据准确性、交互和异常处理。新产品功能先交由团队决定。
- 各自在独立分支维护本模块的实现、测试与说明。先看已有改动，保留队友的工作。需要其他模块配合时，写清输入、预期输出和复现样例，交给对应负责人。

## 接口与联调

- A 通过 `POST /api/v1/plans` 向 B 查询，通过 `/community/` 跳转到 D 的页面。B 与 C 同进程，B 注入 C 的 `TransportProvider`。C 在后台定期从 D 的 `GET /internal/v1/ugc/routes` 同步有效路线全量快照。查询无需在线访问 D。
- 以 `contracts/` 的 TypeBox 契约为准，正式样例见 `contracts/examples.ts`。时间带日期和时区，金额用整数分。根目录 `routes.demo.json` 是以元和简写时间表示的旧原型，仅供理解场景。模拟数据只用于开发和测试。
- 接口提供方维护相应契约和样例。优先增补可选字段，改名时兼容旧字段，待调用方迁移后再清理。尚未确认的改动沿用现行契约，用本地样例继续开发。

## 接手与交付

1. 可直接交给 Codex 的任务示例为“按当前模块的 AGENTS.md 完成这项任务，先用共享样例独立验证，再列出改动、测试结果和待联调项。”
2. 用自己的账号读取 [Notion 协作主页](https://app.notion.com/p/43883fa772d281d78969f08cec472ede) 和对应任务。离线时使用 `docs/ARCHITECTURE.md`，无需等待其他服务。
3. 运行相关测试和根目录 `pnpm check`。交接时说明改了什么、如何复现、实测结果、未验证项和接口影响。由本人核对后，仅在获得授权时将结果及已有提交链接写回原任务。不要自动发送消息。
