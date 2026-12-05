# NexusCode — Unified Multi-Agent Orchestration Control Plane & Swarm IDE

[中文文档](./README.md) · [Contributing](./CONTRIBUTING.md)

**NexusCode** is an open-source (MIT), cross-platform (macOS & Windows) control plane and Git-worktree swarm IDE for running and orchestrating both overseas and Chinese AI coding agents with your own subscriptions and API gateways.

It combines the strengths of **`stablyai/orca`** (isolated Git worktrees, Best-of-N Arena racing, line-level diff review, multi-account HOME/proxy isolation, and Chinese agent launch specs) and **`pingdotgg/t3code` / `t2code`** (decoupled HTTP+WebSocket daemon, event-sourced mid-thread Context Handoff, 429 failover, ACP protocol support, and remote mobile approvals).

## Supported Coding Agents

| Category | Provider | Protocol / Transport | Isolation Env Key |
| :--- | :--- | :--- | :--- |
| Overseas | **OpenAI Codex** | `codex exec --json` / `app-server` | `CODEX_HOME` |
| Overseas | **Claude Code** | `stream-json` + ACP + auto-discovers `~/.claude-profiles/*` | `CLAUDE_CONFIG_DIR` |
| Overseas | **Antigravity (AGY)** | `agy acp` + local Language Server Connect HTTP | `GEMINI_HOME` |
| China | **DeepSeek Harness (DSH)** | `dsh --profile acp` + Cordis patch overlays | `DSH_HOME` |
| China | **Kimi Code CLI** | `kimi acp` | `KIMI_CODE_HOME` |
| China | **Alibaba Qwen Code** | `qwen --acp` | `QWEN_HOME` |
| China | **Tencent CodeBuddy** | `codebuddy --acp` | `CODEBUDDY_CONFIG_DIR` |
| China | **Zhipu ZCode / GLM** | `zcode --acp` / BigModel Anthropic gateway | `ZCODE_HOME` |
| China | **MiniMax M2 / Doubao Trae** | Anthropic-compatible gateway / PTY Worktree Diff | `MINIMAX_HOME` / `TRAE_HOME` |

## Development & Verification

```bash
pnpm install
pnpm icons
pnpm typecheck
pnpm build
pnpm test
node apps/server/dist/cli.js doctor
```

## License

[MIT](./LICENSE)
