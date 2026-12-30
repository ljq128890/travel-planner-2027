# 出行查询客户端

从仓库根目录运行，使用项目已有的 pnpm 依赖。

- `pnpm dev:client` 使用共享固定样例。更换条件后需连接规划服务才能获取新报价。
- `pnpm --filter @trip/client preview:team` 启动本地联调，打开 `/?live=1`。社区入口为 `/community/`。
- `pnpm --filter @trip/client dev:states` 检查独立的异常和空结果场景。
- `pnpm check` 和 `pnpm --filter @trip/client test` 分别验证项目集成与客户端逻辑。
- `pnpm --filter @trip/client export:preview` 构建客户端，并额外输出使用固定样例的 `client/dist/offline-preview.html`。

开发环境的 `?live=campus` 需要配套回放服务，支持范围以回放数据为准。常规部署使用同源 `POST /api/v1/plans`。地点候选来自已有地点 ID，输入关键词后需选择候选。改动条件后清空旧结果，切换人数或快捷偏好后使用有效条件重新查询。保留服务返回的顺序、费用与风险提示。
