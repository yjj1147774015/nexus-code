import { z } from 'zod';

export const ProviderIdSchema = z.enum([
  'codex',
  'claude',
  'antigravity',
  'dsh',
  'kimi',
  'qwen-code',
  'codebuddy',
  'zcode',
  'minimax',
  'doubao-trae',
  'custom-acp'
]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const TransportKindSchema = z.enum([
  'acp-stdio',
  'codex-json',
  'codex-rpc',
  'claude-stream-json',
  'agy-connect-http',
  'pty-cli'
]);
export type TransportKind = z.infer<typeof TransportKindSchema>;

export const PermissionModeSchema = z.enum([
  'supervised',
  'accept-edits',
  'auto',
  'full-access'
]);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

export const ProviderRegionSchema = z.enum(['overseas', 'china', 'universal']);
export type ProviderRegion = z.infer<typeof ProviderRegionSchema>;

export const ChineseGatewayIdSchema = z.enum([
  'deepseek-official',
  'aliyun-dashscope',
  'zhipu-bigmodel',
  'moonshot-kimi',
  'tencent-codebuddy',
  'minimax-coding',
  'volcengine-doubao',
  'siliconflow'
]);
export type ChineseGatewayId = z.infer<typeof ChineseGatewayIdSchema>;

export const ChineseGatewayPresetSchema = z.object({
  id: ChineseGatewayIdSchema,
  name: z.string(),
  nameZh: z.string(),
  vendor: z.string(),
  openaiBaseUrl: z.string().optional(),
  anthropicBaseUrl: z.string().optional(),
  apiKeyEnvVars: z.array(z.string()),
  recommendedModels: z.array(z.string()),
  compatibleProviders: z.array(ProviderIdSchema),
  docsUrl: z.string()
});
export type ChineseGatewayPreset = z.infer<typeof ChineseGatewayPresetSchema>;

export const CHINESE_GATEWAY_PRESETS: readonly ChineseGatewayPreset[] = [
  {
    id: 'deepseek-official',
    name: 'DeepSeek Official API',
    nameZh: 'DeepSeek 官方接口',
    vendor: '深度求索 DeepSeek',
    openaiBaseUrl: 'https://api.deepseek.com/v1',
    anthropicBaseUrl: 'https://api.deepseek.com/anthropic',
    apiKeyEnvVars: ['DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
    recommendedModels: ['deepseek-chat', 'deepseek-reasoner'],
    compatibleProviders: ['dsh', 'claude', 'codex'],
    docsUrl: 'https://api-docs.deepseek.com/'
  },
  {
    id: 'aliyun-dashscope',
    name: 'Alibaba Bailian / DashScope',
    nameZh: '阿里云百炼 DashScope',
    vendor: '阿里云 Alibaba Cloud',
    openaiBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    anthropicBaseUrl: 'https://dashscope.aliyuncs.com/apps/anthropic',
    apiKeyEnvVars: ['DASHSCOPE_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
    recommendedModels: ['qwen3-coder-plus', 'qwen3-coder-flash', 'qwen-max'],
    compatibleProviders: ['qwen-code', 'dsh', 'claude'],
    docsUrl: 'https://bailian.console.aliyun.com/'
  },
  {
    id: 'zhipu-bigmodel',
    name: 'Zhipu AI BigModel (GLM)',
    nameZh: '智谱 BigModel (GLM Coding)',
    vendor: '智谱 AI Zhipu',
    openaiBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    anthropicBaseUrl: 'https://open.bigmodel.cn/api/anthropic',
    apiKeyEnvVars: ['ZHIPU_API_KEY', 'GLM_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
    recommendedModels: ['glm-4.6', 'glm-4.5-air', 'codegeex-4'],
    compatibleProviders: ['zcode', 'claude', 'dsh'],
    docsUrl: 'https://open.bigmodel.cn/'
  },
  {
    id: 'moonshot-kimi',
    name: 'Moonshot Kimi Open Platform',
    nameZh: '月之暗面 Kimi 开放平台',
    vendor: 'Moonshot AI',
    openaiBaseUrl: 'https://api.moonshot.cn/v1',
    anthropicBaseUrl: 'https://api.moonshot.cn/anthropic',
    apiKeyEnvVars: ['MOONSHOT_API_KEY', 'KIMI_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
    recommendedModels: ['kimi-k2-thinking', 'kimi-for-coding', 'moonshot-v1-128k'],
    compatibleProviders: ['kimi', 'claude', 'dsh'],
    docsUrl: 'https://platform.moonshot.cn/'
  },
  {
    id: 'tencent-codebuddy',
    name: 'Tencent CodeBuddy / Hunyuan',
    nameZh: '腾讯 CodeBuddy / 混元',
    vendor: '腾讯 Tencent',
    openaiBaseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    apiKeyEnvVars: ['CODEBUDDY_API_KEY', 'HUNYUAN_API_KEY', 'OPENAI_API_KEY'],
    recommendedModels: ['hunyuan-turbos-latest', 'codebuddy-default'],
    compatibleProviders: ['codebuddy', 'dsh'],
    docsUrl: 'https://copilot.tencent.com/'
  },
  {
    id: 'minimax-coding',
    name: 'MiniMax Open Platform',
    nameZh: 'MiniMax 开放平台',
    vendor: 'MiniMax 稀宇科技',
    openaiBaseUrl: 'https://api.minimaxi.com/v1',
    anthropicBaseUrl: 'https://api.minimaxi.com/anthropic',
    apiKeyEnvVars: ['MINIMAX_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
    recommendedModels: ['MiniMax-M2', 'MiniMax-Text-01'],
    compatibleProviders: ['minimax', 'claude', 'dsh'],
    docsUrl: 'https://platform.minimaxi.com/'
  },
  {
    id: 'volcengine-doubao',
    name: 'Volcengine Ark / Doubao',
    nameZh: '火山引擎方舟 / 豆包 Seed',
    vendor: '字节跳动 ByteDance',
    openaiBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    anthropicBaseUrl: 'https://ark.cn-beijing.volces.com/api/coding',
    apiKeyEnvVars: ['ARK_API_KEY', 'VOLCENGINE_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
    recommendedModels: ['doubao-seed-code', 'doubao-1-5-thinking-pro'],
    compatibleProviders: ['doubao-trae', 'dsh', 'claude'],
    docsUrl: 'https://console.volcengine.com/ark'
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow (硅基流动)',
    nameZh: '硅基流动 SiliconFlow',
    vendor: 'SiliconFlow',
    openaiBaseUrl: 'https://api.siliconflow.cn/v1',
    apiKeyEnvVars: ['SILICONFLOW_API_KEY', 'OPENAI_API_KEY'],
    recommendedModels: ['deepseek-ai/DeepSeek-V3.2', 'Qwen/Qwen3-Coder-480B-A35B-Instruct'],
    compatibleProviders: ['dsh', 'qwen-code', 'codex'],
    docsUrl: 'https://cloud.siliconflow.cn/'
  }
] as const;

export const ProviderCatalogEntrySchema = z.object({
  id: ProviderIdSchema,
  displayName: z.string(),
  displayNameZh: z.string(),
  region: ProviderRegionSchema,
  defaultCommand: z.string(),
  supportedTransports: z.array(TransportKindSchema),
  preferredTransport: TransportKindSchema,
  configDirEnvKey: z.string().optional(),
  defaultHomeSubdir: z.string().optional(),
  supportsAcp: z.boolean(),
  supportsMcp: z.boolean(),
  supportsResume: z.boolean(),
  defaultModels: z.array(z.string()),
  accentColor: z.string(),
  description: z.string(),
  descriptionZh: z.string()
});
export type ProviderCatalogEntry = z.infer<typeof ProviderCatalogEntrySchema>;

export const BUILT_IN_PROVIDERS: readonly ProviderCatalogEntry[] = [
  {
    id: 'codex',
    displayName: 'OpenAI Codex',
    displayNameZh: 'OpenAI Codex',
    region: 'overseas',
    defaultCommand: 'codex',
    supportedTransports: ['codex-json', 'codex-rpc', 'pty-cli'],
    preferredTransport: 'codex-json',
    configDirEnvKey: 'CODEX_HOME',
    defaultHomeSubdir: '.codex',
    supportsAcp: false,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['gpt-5.3-codex', 'gpt-5.2-codex', 'o3', 'o4-mini'],
    accentColor: '#10b981',
    description: 'OpenAI Codex CLI via structured JSONL execution and app-server RPC.',
    descriptionZh: 'OpenAI Codex CLI（结构化 JSONL 与 app-server RPC，适合复杂架构与单测）。'
  },
  {
    id: 'claude',
    displayName: 'Claude Code',
    displayNameZh: 'Claude Code',
    region: 'overseas',
    defaultCommand: 'claude',
    supportedTransports: ['claude-stream-json', 'acp-stdio', 'pty-cli'],
    preferredTransport: 'claude-stream-json',
    configDirEnvKey: 'CLAUDE_CONFIG_DIR',
    defaultHomeSubdir: '.claude',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5'],
    accentColor: '#f59e0b',
    description: 'Anthropic Claude Code with stream-json, MCP injection, and multi-profile isolation.',
    descriptionZh: 'Anthropic Claude Code（stream-json、MCP 注入与多 Profile 账号隔离）。'
  },
  {
    id: 'antigravity',
    displayName: 'Antigravity (AGY)',
    displayNameZh: 'Antigravity (AGY)',
    region: 'overseas',
    defaultCommand: 'agy',
    supportedTransports: ['acp-stdio', 'agy-connect-http', 'pty-cli'],
    preferredTransport: 'acp-stdio',
    configDirEnvKey: 'GEMINI_HOME',
    defaultHomeSubdir: '.gemini',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['gemini-3-pro', 'gemini-3-flash', 'claude-sonnet-4-6'],
    accentColor: '#3b82f6',
    description: 'Google Antigravity agent via agy ACP or local Language Server ConversationService.',
    descriptionZh: 'Google Antigravity（支持 agy ACP 与本地 Language Server Connect API 双通道）。'
  },
  {
    id: 'dsh',
    displayName: 'DeepSeek Harness (DSH)',
    displayNameZh: 'DeepSeek Harness (DSH)',
    region: 'china',
    defaultCommand: 'dsh',
    supportedTransports: ['acp-stdio', 'pty-cli'],
    preferredTransport: 'acp-stdio',
    configDirEnvKey: 'DSH_HOME',
    defaultHomeSubdir: '.dsh',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['deepseek-chat', 'deepseek-reasoner', 'qwen3-coder-plus'],
    accentColor: '#06b6d4',
    description: 'DeepSeek Harness pluginized agent runtime via dsh --profile acp.',
    descriptionZh: '深度求索 DeepSeek Harness（通过 dsh --profile acp 驱动，支持 Cordis 插件与国产模型网关）。'
  },
  {
    id: 'kimi',
    displayName: 'Kimi Code CLI',
    displayNameZh: 'Kimi Code CLI',
    region: 'china',
    defaultCommand: 'kimi',
    supportedTransports: ['acp-stdio', 'pty-cli'],
    preferredTransport: 'acp-stdio',
    configDirEnvKey: 'KIMI_CODE_HOME',
    defaultHomeSubdir: '.kimi-code',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['kimi-for-coding', 'kimi-k2-thinking'],
    accentColor: '#8b5cf6',
    description: 'Moonshot Kimi Code CLI via native kimi acp transport.',
    descriptionZh: '月之暗面 Kimi Code CLI（原生 kimi acp 协议接入，擅长超长上下文与中文工程）。'
  },
  {
    id: 'qwen-code',
    displayName: 'Qwen Code',
    displayNameZh: '通义千问 Qwen Code',
    region: 'china',
    defaultCommand: 'qwen',
    supportedTransports: ['acp-stdio', 'pty-cli'],
    preferredTransport: 'acp-stdio',
    configDirEnvKey: 'QWEN_HOME',
    defaultHomeSubdir: '.qwen',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['qwen3-coder-plus', 'qwen3-coder-flash'],
    accentColor: '#6366f1',
    description: 'Alibaba Qwen Code CLI via qwen --acp with QWEN_HOME isolation.',
    descriptionZh: '阿里通义 Qwen Code（qwen --acp 原生接入，配合百炼 DashScope 性价比极高）。'
  },
  {
    id: 'codebuddy',
    displayName: 'Tencent CodeBuddy',
    displayNameZh: '腾讯 CodeBuddy',
    region: 'china',
    defaultCommand: 'codebuddy',
    supportedTransports: ['acp-stdio', 'pty-cli'],
    preferredTransport: 'acp-stdio',
    configDirEnvKey: 'CODEBUDDY_CONFIG_DIR',
    defaultHomeSubdir: '.codebuddy',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['codebuddy-default', 'hunyuan-turbos-latest'],
    accentColor: '#14b8a6',
    description: 'Tencent CodeBuddy CLI via codebuddy --acp.',
    descriptionZh: '腾讯 CodeBuddy（codebuddy --acp 接入，兼容 Claude 会话与配置风格）。'
  },
  {
    id: 'zcode',
    displayName: 'Zhipu ZCode / GLM Coding',
    displayNameZh: '智谱 ZCode / GLM',
    region: 'china',
    defaultCommand: 'zcode',
    supportedTransports: ['acp-stdio', 'claude-stream-json', 'pty-cli'],
    preferredTransport: 'acp-stdio',
    configDirEnvKey: 'ZCODE_HOME',
    defaultHomeSubdir: '.zcode',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['glm-4.6', 'glm-4.5-air'],
    accentColor: '#ec4899',
    description: 'Zhipu GLM Coding runtime via zcode ACP or Anthropic-compatible gateway.',
    descriptionZh: '智谱 GLM Coding / ZCode（原生 ACP 或直连 BigModel Anthropic 兼容网关）。'
  },
  {
    id: 'minimax',
    displayName: 'MiniMax Coding Agent',
    displayNameZh: 'MiniMax 编程智能体',
    region: 'china',
    defaultCommand: 'claude',
    supportedTransports: ['claude-stream-json', 'acp-stdio', 'pty-cli'],
    preferredTransport: 'claude-stream-json',
    configDirEnvKey: 'MINIMAX_HOME',
    defaultHomeSubdir: '.minimax-agent',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['MiniMax-M2', 'MiniMax-Text-01'],
    accentColor: '#f43f5e',
    description: 'MiniMax M2 coding runtime driven via Anthropic-compatible gateway or DSH.',
    descriptionZh: 'MiniMax M2 编程引擎（通过 Anthropic 兼容接口或 DSH Cordis 网关托管运行）。'
  },
  {
    id: 'doubao-trae',
    displayName: 'Doubao / Trae CLI',
    displayNameZh: '字节豆包 / Trae',
    region: 'china',
    defaultCommand: 'trae',
    supportedTransports: ['pty-cli', 'claude-stream-json'],
    preferredTransport: 'pty-cli',
    configDirEnvKey: 'TRAE_HOME',
    defaultHomeSubdir: '.trae',
    supportsAcp: false,
    supportsMcp: true,
    supportsResume: false,
    defaultModels: ['doubao-seed-code', 'doubao-1-5-thinking-pro'],
    accentColor: '#0ea5e9',
    description: 'ByteDance Trae CLI / Volcengine Doubao Seed Code via PTY + Worktree Diff or Ark gateway.',
    descriptionZh: '字节跳动 Trae CLI / 火山方舟豆包 Seed Code（支持 PTY 工作树监控与方舟编码网关）。'
  },
  {
    id: 'custom-acp',
    displayName: 'Custom ACP Agent',
    displayNameZh: '自定义 ACP 智能体',
    region: 'universal',
    defaultCommand: '',
    supportedTransports: ['acp-stdio', 'pty-cli'],
    preferredTransport: 'acp-stdio',
    supportsAcp: true,
    supportsMcp: true,
    supportsResume: true,
    defaultModels: ['default'],
    accentColor: '#64748b',
    description: 'Any local binary speaking JSON-RPC 2.0 Agent Client Protocol over stdio.',
    descriptionZh: '任意支持标准 ACP（Agent Client Protocol）的本地或自定义 CLI 智能体。'
  }
] as const;

export const ProviderDiscoveryResultSchema = z.object({
  providerId: ProviderIdSchema,
  displayName: z.string(),
  displayNameZh: z.string(),
  region: ProviderRegionSchema,
  installed: z.boolean(),
  executablePath: z.string().nullable(),
  resolvedScriptPath: z.string().nullable(),
  requiresNodeWrapper: z.boolean(),
  version: z.string().nullable(),
  transport: TransportKindSchema,
  discoveredProfiles: z.array(z.string()),
  notes: z.string().nullable()
});
export type ProviderDiscoveryResult = z.infer<typeof ProviderDiscoveryResultSchema>;
