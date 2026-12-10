# FishAgent

**面向闲鱼卖家的自托管运营平台，集成 AI 客服、AI 协作发布商品、订单管理与自动发货。**

[界面预览](#界面预览) · [快速开始](#快速开始) · [常用命令](#常用命令) · [部署与文档](#部署与文档) · [Star 趋势](#star-趋势)

## 核心能力

### AI 客服与商品知识库

- **结合业务事实回复买家**。Agent 按问题查询买家历史对话、关联商品、店铺商品和订单。运营者可在在线聊天中人工接管，在 Agent 动态追踪意图识别、上下文读取、回复生成、发送结果和异常。 [自动回复设计](docs/agent/auto-reply/design.md)
- **从历史会话补充商品知识库**。按商品将相关会话中的信息追加到知识库，也可在 Workspace 生成或优化商品知识库，让客服回答参考商品实际资料。 [Workspace 商品能力](docs/agent/workspace/WS-VS-05-platform-takeover.md)
- **模型主备切换**。可配置两个模型供应商，支持按故障条件自动切换、熔断及恢复探测，也可手动指定供应商。 [主备切换设计](docs/model-provider-failover-v2.md)

### AI 协作发布与日常运营

- **AI 协作发布商品**。填写商品资料和图片后，可用 AI 优化商品文案。也可在 Workspace 用自然语言准备单件商品的发布预览，确认后由系统提交到闲鱼。 [商品发布确认流程](docs/agent/workspace/WS-VS-02-product-publish-confirmation.md)
- **用 Workspace 管理业务**。查询账号健康、经营指标、商品和订单，准备商品同步、资料编辑、卡券配置和自动化规则调整。写操作受权限及确认策略控制。 [Workspace 能力与权限](docs/agent/workspace/WS-VS-05-platform-takeover.md)
- **集中管理账号与团队权限**。支持扫码、账号密码和 Cookie 登录，可在账号管理查看授权和连接状态。管理员可通过邀请码开放使用，业务数据按用户和授权账号隔离。 [邀请码与用户隔离](docs/invite-registration/PLAN.md)

### 订单与自动发货

- **按商品配置交付规则**。付款后可交付文本、卡密、图片或 API 返回的内容。卡券支持批次管理、启停及商品绑定，交付流程支持库存预留和去重。 [商品自动化约定](docs/automation/product-automation-contract.md)
- **查询订单与交付结果**。同步闲鱼订单，查看交易状态、详情和交付记录。可在 Workspace 预览单笔订单的交付配置。 [订单能力](docs/agent/workspace/WS-VS-05-platform-takeover.md)

## 界面预览

以下是本地开发环境中测试账号的全部侧栏页面。点击页面名称展开截图。

<details>
<summary>仪表盘</summary>

![仪表盘](docs/readme/dashboard.png)

</details>

<details>
<summary>Workspace</summary>

![Workspace](docs/readme/workspace.png)

</details>

<details>
<summary>账号管理</summary>

![账号管理](docs/readme/accounts.png)

</details>

<details>
<summary>在线聊天</summary>

![在线聊天](docs/readme/messages.png)

</details>

<details>
<summary>商品管理</summary>

![商品管理](docs/readme/products.png)

![AI 协作发布商品](docs/readme/product-publish.png)

![商品发布确认](docs/readme/product-confirmation.png)

</details>

<details>
<summary>卡券管理</summary>

![卡券管理](docs/readme/coupons.png)

</details>

<details>
<summary>订单管理</summary>

![订单管理](docs/readme/orders.png)

</details>

<details>
<summary>Agent 动态</summary>

![Agent 动态](docs/readme/agent-dynamics.png)

</details>

<details>
<summary>设置</summary>

![设置](docs/readme/settings.png)

</details>

## 快速开始

需要 Node.js `>=24.12.0 <25`、npm `>=11.6.0 <12` 和 Docker Compose。真实账号登录与验证需要正式版 Google Chrome。

| 步骤 | 命令或操作 |
| --- | --- |
| 1. 初始化环境文件 | 在仓库根目录运行 PowerShell 命令 `if (!(Test-Path .env)) { Copy-Item .env.example .env }`，已有的 `.env` 会保留。 |
| 2. 安装依赖 | `npm run deps:ci` |
| 3. 配置加密密钥 | 在 `.env` 中配置长期保存的 `CREDENTIAL_ENCRYPTION_KEY`。已有加密数据的实例需继续使用原密钥。 |
| 4. 启动开发服务 | 启动 Docker 后运行 `npm run dev`。 |

开发命令会准备 PostgreSQL、Redis 和 MinIO，执行迁移并启动 API、Worker 和 Web。打开终端输出的 Web 地址，首次访问时初始化管理员，再在「账号管理」绑定闲鱼账号，在「设置」配置模型与自动回复。

默认使用真实闲鱼模式，回复发送模式为 `live`。模拟发送可将 `AUTO_REPLY_SEND_MODE` 设为 `simulate`。

## 部署与文档

自托管部署使用 `compose.prod.yml`。环境配置、数据库迁移、备份与回滚见 [生产部署指南](docs/operations/production-deployment.md)。

- [自动回复 Agent](docs/agent/auto-reply/design.md) · [模型主备切换](docs/model-provider-failover-v2.md)
- [Workspace 能力与权限](docs/agent/workspace/WS-VS-05-platform-takeover.md) · [邀请码与用户隔离](docs/invite-registration/PLAN.md)
- [密码登录与授权恢复](docs/operations/password-login-investigation-20261105.md) · [自动化交付运维](docs/automation/delivery-cutover-runbook.md)

## 常用命令

在仓库根目录运行。首次启动的顺序见[快速开始](#快速开始)。

### 特色命令

| 场景 | 命令 | 用途 |
| --- | --- | --- |
| 初始化商品知识库 | `npm run knowledge-base:init` | 从历史买家会话补充已有商品的知识库，输出更新、跳过和失败统计。写入当前 API 配置指向的数据库，默认遍历所有管理员。可通过 `-- --admin-id=<ID>` 限定范围。 |
| 生成卖家风格提示词 | `npm --workspace apps/api run optimize:seller-style-prompt` | 从历史会话提炼卖家回复风格，生成提示词并用抽样会话评估。各版提示词保存到本地。可用 `-- --account-id <UUID>` 限定账号，或用 `-- --skip-model` 生成本地草稿。 |
| 实时排查自动回复 | `npm run monitor:auto-reply` | 打开本地实时面板。开发服务运行时可查看入站消息、模型和工具调用、发送结果及错误。 |
| 预览知识库脱敏 | `npm --workspace apps/api run knowledge-base:redact -- --dry-run` | 预览现有商品知识库的脱敏范围。移除 `--dry-run` 后会写回数据库。 |

### 开发命令

| 命令 | 用途 |
| --- | --- |
| `npm run deps:ci` | 停止本地开发进程并按锁文件安装依赖。 |
| `npm run dev` | 准备依赖服务、执行迁移并启动 Web、API 和 Worker。 |
| `npm run dev:stop` | 停止本地开发进程。 |
| `npm run typecheck` | 检查前后端 TypeScript 类型。 |
| `npm test` | 运行前后端测试。 |
| `npm run build` | 构建前后端。 |

`apps/web/` 是 React + Vite 前端，`apps/api/` 包含 TypeScript API、Worker 和数据库迁移。项目协作流程见 [AGENTS.md](AGENTS.md)。

## 许可证

FishAgent 采用 AGPL-3.0-only 发布。详见 [许可证](LICENSE) 和 [第三方声明](apps/api/THIRD_PARTY_NOTICES.md)。

[友情链接 · Linux Do](https://linux.do/)

## Star 趋势

图表由 Star History 根据 GitHub 的 Star 历史自动生成。显示可能受缓存影响。

[![FishAgent 的 GitHub Star 累计趋势](https://api.star-history.com/svg?repos=chemmhi/FishAgent&type=Date)](https://www.star-history.com/#chemmhi/FishAgent&type=date)
