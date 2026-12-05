import { z } from 'zod';
import { ChineseGatewayIdSchema, ProviderIdSchema } from './providers.js';

export const SlotHealthSchema = z.enum([
  'healthy',
  'cooldown',
  'exhausted',
  'auth_error',
  'disabled'
]);
export type SlotHealth = z.infer<typeof SlotHealthSchema>;

export const AccountSlotSchema = z.object({
  id: z.string().min(1),
  providerId: ProviderIdSchema,
  label: z.string().min(1),
  homeDir: z.string().nullable(),
  configDirEnvKey: z.string().nullable(),
  proxyUrl: z.string().nullable(),
  apiBaseUrl: z.string().nullable(),
  apiKey: z.string().nullable(),
  gatewayPreset: ChineseGatewayIdSchema.nullable(),
  envOverrides: z.record(z.string(), z.string()),
  modelOverride: z.string().nullable(),
  customCommand: z.string().nullable(),
  customArgs: z.array(z.string()),
  priority: z.number().int().min(1).max(1000).default(100),
  enabled: z.boolean().default(true),
  health: SlotHealthSchema.default('healthy'),
  cooldownUntil: z.string().nullable().default(null),
  lastError: z.string().nullable().default(null),
  totalTurns: z.number().int().nonnegative().default(0),
  totalTokens: z.number().int().nonnegative().default(0),
  discoveredFrom: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type AccountSlot = z.infer<typeof AccountSlotSchema>;

export const CreateSlotInputSchema = z.object({
  providerId: ProviderIdSchema,
  label: z.string().min(1).max(120),
  homeDir: z.string().nullable().optional(),
  configDirEnvKey: z.string().nullable().optional(),
  proxyUrl: z.string().nullable().optional(),
  apiBaseUrl: z.string().nullable().optional(),
  apiKey: z.string().nullable().optional(),
  gatewayPreset: ChineseGatewayIdSchema.nullable().optional(),
  envOverrides: z.record(z.string(), z.string()).optional(),
  modelOverride: z.string().nullable().optional(),
  customCommand: z.string().nullable().optional(),
  customArgs: z.array(z.string()).optional(),
  priority: z.number().int().min(1).max(1000).optional(),
  enabled: z.boolean().optional()
});
export type CreateSlotInput = z.infer<typeof CreateSlotInputSchema>;

export const UpdateSlotInputSchema = CreateSlotInputSchema.partial().extend({
  health: SlotHealthSchema.optional(),
  cooldownUntil: z.string().nullable().optional(),
  lastError: z.string().nullable().optional()
});
export type UpdateSlotInput = z.infer<typeof UpdateSlotInputSchema>;

export const FailoverPolicySchema = z.object({
  autoFailoverOn429: z.boolean().default(true),
  defaultCooldownSeconds: z.number().int().positive().default(180),
  fallbackChains: z.record(z.string(), z.array(ProviderIdSchema)).default({
    claude: ['codex', 'dsh', 'qwen-code'],
    codex: ['claude', 'dsh', 'kimi'],
    antigravity: ['claude', 'codex', 'dsh'],
    dsh: ['qwen-code', 'kimi', 'claude']
  })
});
export type FailoverPolicy = z.infer<typeof FailoverPolicySchema>;
