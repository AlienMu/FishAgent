# FishAgent

**面向闲鱼卖家的自托管运营平台，集成 AI 客服、AI 协作发布商品、订单管理与自动发货。**

[界面预览](#界面预览) · [快速开始](#快速开始) · [常用命令](#常用命令) · [部署与文档](#部署与文档) · [Star 趋势](#star-趋势)

## 核心能力

- **AI 协作发布商品**。在发布表单中填写标题、价格、类目和图片，用 AI 优化商品文案。Workspace 也可按自然语言请求准备单件商品的发布预览，卖家确认后由系统提交到闲鱼。
- **闲鱼 AI 客服与人工接管**。Agent 按需查询买家对话、商品知识库和订单事实，再生成自动回复。运营者可在在线聊天中接管，并在 Agent 动态查看运行记录。支持配置主备模型。
- **Workspace 运营工作台**。用自然语言查询商品与订单，准备卡密导入或调整自动化规则。写操作由权限和确认策略控制。
- **商品与订单管理**。同步闲鱼商品和订单，维护商品资料与知识库，集中查看订单状态和交付结果。
- **付款后自动发货**。按商品配置交付文本、卡密、图片或 API 返回的内容，支持库存预留和交付去重。
- **多账号与团队协作**。支持扫码、账号密码和 Cookie 登录。管理员可通过邀请码开放使用，业务数据按用户和授权账号隔离。

## 界面预览

以下截图来自本地开发环境的测试账号与示例商品。

### AI 协作发布商品

在发布抽屉中编辑商品信息并优化文案，提交前核对发布内容。

![商品发布表单与 AI 优化文案入口](docs/readme/product-publish.png)

![商品发布确认](docs/readme/product-confirmation.png)

### Workspace 运营工作台

![Workspace 对话入口](docs/readme/workspace.png)

### 自动回复 Agent

![自动回复 Agent 的处理链路、运行记录与异常入口](docs/readme/agent-dynamics.png)

## 快速开始

需要 Node.js `>=24.12.0 <25`、npm `>=11.6.0 <12` 和 Docker Compose。真实账号登录与验证需要正式版 Google Chrome。

在仓库根目录执行以下命令，已有的 `.env` 会保留。

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm run deps:ci
```

在 `.env` 中配置长期保存的 `CREDENTIAL_ENCRYPTION_KEY`。已有加密数据的实例需继续使用原密钥。启动 Docker 后运行以下命令。

```powershell
npm run dev
```

开发命令会准备 PostgreSQL、Redis 和 MinIO，执行迁移并启动 API、Worker 和 Web。打开终端输出的 Web 地址，首次访问时初始化管理员，再在「账号管理」绑定闲鱼账号，在「设置」配置模型与自动回复。

默认使用真实闲鱼模式，回复发送模式为 `live`。模拟发送可将 `AUTO_REPLY_SEND_MODE` 设为 `simulate`。停止开发服务可运行 `npm run dev:stop`。

## 部署与文档

自托管部署使用 `compose.prod.yml`。环境配置、数据库迁移、备份与回滚见 [生产部署指南](docs/operations/production-deployment.md)。

- [自动回复 Agent](docs/agent/auto-reply/design.md) · [模型主备切换](docs/model-provider-failover-v2.md)
- [Workspace 能力与权限](docs/agent/workspace/WS-VS-05-platform-takeover.md) · [邀请码与用户隔离](docs/invite-registration/PLAN.md)
- [密码登录与授权恢复](docs/operations/password-login-investigation-20261105.md) · [自动化交付运维](docs/automation/delivery-cutover-runbook.md)

## 常用命令

在仓库根目录运行。Compose 和数据库命令需要先启动 Docker。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` / `npm run dev:stop` | 启动或停止本地 Web、API 和 Worker。启动时会准备依赖服务并运行数据库迁移。 |
| `npm run deps:ci` | 停止本地开发进程并按锁文件重装依赖。 |
| `npm run infra:up` / `npm run infra:down` | 单独启动或停止 PostgreSQL、Redis 和 MinIO。 |
| `npm run db:migrate` | 对开发数据库执行迁移，需要 PostgreSQL 已启动。 |
| `npm run compose:config` | 校验开发 Compose 配置。 |
| `npm run compose:up:d` / `npm run compose:ps` / `npm run compose:logs` | 在 Docker 后台构建并启动服务、查看容器状态、跟踪 API 和 Worker 日志。 |
| `npm run typecheck` / `npm test` / `npm run build` | 分别执行类型检查、前后端测试和构建。 |
| `npm run verify` | 顺序执行类型检查、测试、构建、Chrome 端到端测试、Compose 配置和 Git 差异检查。需要 Chrome 和 Docker。 |
| `npm run test:e2e:chrome:products` / `npm run test:e2e:chrome:workspace` | 使用 Chrome 验证商品管理或 Workspace 的端到端流程。 |
| `npm run test:visual:product-publish` | 运行商品发布页面的 Chrome 视觉回归。先执行 `npm run build:api`。 |

## 开发

`apps/web/` 是 React + Vite 前端，`apps/api/` 包含 TypeScript API、Worker 和数据库迁移。项目协作流程见 [AGENTS.md](AGENTS.md)。

```powershell
npm run typecheck
npm test
npm run build
```

## 许可证

FishAgent 采用 AGPL-3.0-only 发布。详见 [许可证](LICENSE) 和 [第三方声明](apps/api/THIRD_PARTY_NOTICES.md)。

[友情链接 · Linux Do](https://linux.do/)

## Star 趋势

图表由 Star History 根据 GitHub 的 Star 历史自动生成。显示可能受缓存影响。

[![FishAgent 的 GitHub Star 累计趋势](https://api.star-history.com/svg?repos=chemmhi/FishAgent&type=Date)](https://www.star-history.com/#chemmhi/FishAgent&type=date)
