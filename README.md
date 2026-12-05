# NexusCode — 统一多智能体协同编排工作台 & Control Plane

[English Docs](./README.en.md) · [Contributing](./CONTRIBUTING.md)

**NexusCode** 是一个开源（MIT）的跨平台（macOS & Windows）多智能体编程编排控制面与 Worktree 协同 IDE。
它融合了 **`stablyai/orca`**（原生 Git Worktree 隔离、多智能体同题赛马 Arena、行级 Diff 审查、多账号 HOME/Proxy 隔离与国产 Agent 启动协议）与 **`pingdotgg/t3code` / `t2code`**（前后端解耦的 HTTP+WebSocket 守护进程、同线程无损 Context Handoff 移交、429 限流无感接棒、跨端手机遥控审批）的设计精华，并针对**海外 + 中国国产编程智能体**做了生产级工程化落地。

---

## 核心特性

* **中外出海全生态统一接入（不倒卖 Token，复用已有订阅与网关）**
  * **海外主力**：`OpenAI Codex`（`exec --json` / `app-server`）、`Claude Code`（`stream-json` + 自动发现 `~/.claude-profiles/*`）、`Antigravity (AGY)`（`agy acp` + 本地 `ConversationService` Connect HTTP 双通道）
  * **中国国产 Agent 一等公民**：`DeepSeek Harness (DSH)`（`dsh --profile acp` + Cordis 补丁注入 + 自动 Node 包装无执行权限的符号链接 JS 入口）、`Kimi Code CLI`（`kimi acp`）、`通义千问 Qwen Code`（`qwen --acp`）、`腾讯 CodeBuddy`（`codebuddy --acp`）、`智谱 ZCode / GLM`、`MiniMax M2`、`字节 Trae / 火山豆包`
  * **8 大国产网关一键预设**：DeepSeek 官方、阿里云百炼 DashScope、智谱 BigModel、月之暗面 Kimi、腾讯混元、MiniMax、火山引擎方舟、硅基流动 SiliconFlow
* **三种生产级多智能体协同模式**
  1. **协同对话台（Mid-Thread Context Handoff）**：同一条线程内随时把任务从 Claude 移交给 Codex、DSH 或 Kimi，自动生成紧凑的结构化 `ContextHandoffPacket`（目标、最近轮次、Worktree Diff 摘要、行级审查批注）。
  2. **主从流水线（Planner → Parallel Worktree Workers → Cross-Reviewer）**：主控智能体自动拆解 DAG 子任务，为每个子任务分配独立 Git Worktree + Blackboard 文件锁并发编码、执行验收命令，再由异构审查智能体交叉 Review，通过后自动 Squash Merge，不通过带意见打回原 Worktree 自动修复。
  3. **Worktree 赛马场（Best-of-N Arena）**：同一需求同时派发给多个 Agent 在隔离 Worktree 并发实现，自动跑测试门禁与评分，支持行级 Diff 批注并一键 Squash Merge 胜出分支。
* **多号池隔离 & 429 自动无感接棒**
  * 每个槽位独立绑定 `HOME` 配置目录、`HTTP_PROXY / HTTPS_PROXY` 代理出口、`API Base URL`、模型覆盖与优先级。
  * 遇 `429 Rate Limit` / `Quota Exhausted` 自动标记原槽位冷却并保留现场 Diff，无缝切换到同厂商备用号或降级链中的下一个 Agent 接着干完。
* **跨智能体共享记忆与黑板总线（MCP Bridge）**
  * 内置 HTTP + stdio 双模 MCP Server（自动注入到 Codex / Claude / DSH / Kimi / Qwen / CodeBuddy），提供共享黑板契约、并发文件锁，并支持对接本地 `AgentMemory`（离线时自动降级到内置 `node:sqlite` 持久化存储）。
* **跨端遥控审批 & 桌面端（macOS + Windows）**
  * 内嵌 Electron 桌面端（支持系统托盘、原生目录选择器），同时提供局域网 / Tailscale 手机端配对 URL，支持在手机浏览器实时查看 Diff 并审批高危命令。

---

## 快速安装与运行

### 1. 桌面端安装包（macOS & Windows）
前往 [GitHub Releases](https://github.com/yjj1147774015/nexus-code/releases) 下载对应平台安装包：
* **macOS**（Apple Silicon `arm64` / Intel `x64`）：`.dmg` 或 `.zip`
* **Windows**（`x64`）：`NexusCode-*-win-x64-exe.exe`（NSIS 安装向导 / Portable 绿色版）

### 2. CLI 一键安装 / 源码运行（要求 Node.js >= 22.12）
```bash
git clone https://github.com/yjj1147774015/nexus-code.git
cd nexus-code
pnpm install
pnpm icons && pnpm build

# 体检本机已安装的 Codex / Claude / DSH / AGY / Kimi / Qwen 等 CLI
node apps/server/dist/cli.js doctor

# 启动本地控制台与守护进程（默认 http://127.0.0.1:4399）
node apps/server/dist/cli.js start

# 开启局域网 / 手机远程配对模式（自动开启 Token 鉴权）
node apps/server/dist/cli.js pair
```

---

## 本地测试与质量门禁

```bash
pnpm typecheck   # 全仓库 6 个 Workspace 严格 TypeScript 检查
pnpm test        # 运行平台层、Git Worktree、ACP 协议、429 故障切换、Pipeline/Arena、HTTP+WS E2E 与安全审计测试
pnpm build       # 构建前端、服务端与 Electron 桌面端 Bundle
```

## License

[MIT](./LICENSE)
