import { z } from 'zod';
import { TokenUsageSchema, WorktreeDiffSnapshotSchema } from './events.js';
import { PermissionModeSchema, ProviderIdSchema } from './providers.js';

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  repoPath: z.string(),
  defaultBranch: z.string(),
  isGitRepo: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type Project = z.infer<typeof ProjectSchema>;

export const WorktreeSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  slug: z.string(),
  branch: z.string(),
  baseRef: z.string(),
  path: z.string(),
  ownerType: z.enum(['thread', 'pipeline_task', 'arena_contender']),
  ownerId: z.string(),
  status: z.enum(['active', 'merged', 'abandoned']),
  createdAt: z.string()
});
export type Worktree = z.infer<typeof WorktreeSchema>;

export const CheckpointSchema = z.object({
  id: z.string(),
  worktreeId: z.string(),
  threadId: z.string().nullable(),
  turnId: z.string().nullable(),
  commitSha: z.string(),
  label: z.string(),
  createdAt: z.string()
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

export const ThreadSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  providerId: ProviderIdSchema,
  slotId: z.string().nullable(),
  model: z.string().nullable(),
  permissionMode: PermissionModeSchema,
  worktreeId: z.string().nullable(),
  nativeSessions: z.record(z.string(), z.string()),
  status: z.enum(['idle', 'running', 'waiting_approval', 'failed']),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type Thread = z.infer<typeof ThreadSchema>;

export const TurnRecordSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  providerId: ProviderIdSchema,
  slotId: z.string(),
  model: z.string(),
  userPrompt: z.string(),
  assistantText: z.string(),
  thoughtText: z.string(),
  status: z.enum(['running', 'completed', 'failed', 'cancelled']),
  usage: TokenUsageSchema,
  durationMs: z.number().int().nonnegative(),
  error: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable()
});
export type TurnRecord = z.infer<typeof TurnRecordSchema>;

export const LineReviewCommentSchema = z.object({
  filePath: z.string(),
  line: z.number().int().positive(),
  side: z.enum(['old', 'new']),
  comment: z.string().min(1)
});
export type LineReviewComment = z.infer<typeof LineReviewCommentSchema>;

export const ContextHandoffPacketSchema = z.object({
  goal: z.string(),
  summary: z.string(),
  architecturalDecisions: z.array(z.string()),
  modifiedFiles: z.array(
    z.object({
      path: z.string(),
      status: z.string(),
      diffExcerpt: z.string()
    })
  ),
  recentTurns: z.array(
    z.object({
      providerId: ProviderIdSchema,
      prompt: z.string(),
      outcome: z.string()
    })
  ),
  reviewComments: z.array(LineReviewCommentSchema).default([]),
  pendingErrors: z.array(z.string()),
  tokenEstimate: z.number().int().nonnegative()
});
export type ContextHandoffPacket = z.infer<typeof ContextHandoffPacketSchema>;

export const PipelineTaskNodeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  providerId: ProviderIdSchema,
  slotId: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  targetFiles: z.array(z.string()).default([]),
  verifyCommand: z.string().nullable().optional(),
  dependsOn: z.array(z.string()).default([]),
  status: z
    .enum([
      'pending',
      'running',
      'verifying',
      'reviewing',
      'changes_requested',
      'approved',
      'merged',
      'failed'
    ])
    .default('pending'),
  worktreeId: z.string().nullable().default(null),
  branch: z.string().nullable().default(null),
  outputSummary: z.string().nullable().default(null),
  verifyExitCode: z.number().int().nullable().default(null),
  verifyOutput: z.string().nullable().default(null),
  reviewStatus: z.enum(['pending', 'approved', 'changes_requested']).default('pending'),
  reviewNotes: z.string().nullable().default(null),
  retryCount: z.number().int().nonnegative().default(0)
});
export type PipelineTaskNode = z.infer<typeof PipelineTaskNodeSchema>;

export const PipelineDefinitionSchema = z.object({
  projectId: z.string(),
  title: z.string().min(1),
  goal: z.string().min(1),
  targetBranch: z.string().optional(),
  plannerProviderId: ProviderIdSchema.default('claude'),
  plannerSlotId: z.string().nullable().optional(),
  plannerModel: z.string().nullable().optional(),
  reviewerProviderId: ProviderIdSchema.default('codex'),
  reviewerSlotId: z.string().nullable().optional(),
  reviewerModel: z.string().nullable().optional(),
  autoMerge: z.boolean().default(true),
  maxRetries: z.number().int().min(0).max(5).default(2),
  tasks: z.array(PipelineTaskNodeSchema).optional()
});
export type PipelineDefinition = z.infer<typeof PipelineDefinitionSchema>;

export const PipelineRunSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  goal: z.string(),
  targetBranch: z.string(),
  plannerProviderId: ProviderIdSchema,
  reviewerProviderId: ProviderIdSchema,
  autoMerge: z.boolean(),
  maxRetries: z.number().int(),
  status: z.enum(['planning', 'running', 'reviewing', 'completed', 'failed', 'cancelled']),
  plannerSummary: z.string().nullable(),
  tasks: z.array(PipelineTaskNodeSchema),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type PipelineRun = z.infer<typeof PipelineRunSchema>;

export const ArenaContenderInputSchema = z.object({
  providerId: ProviderIdSchema,
  slotId: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  label: z.string().optional()
});
export type ArenaContenderInput = z.infer<typeof ArenaContenderInputSchema>;

export const ArenaContenderSchema = z.object({
  id: z.string(),
  providerId: ProviderIdSchema,
  slotId: z.string(),
  model: z.string(),
  label: z.string(),
  worktreeId: z.string().nullable(),
  branch: z.string().nullable(),
  status: z.enum(['pending', 'running', 'verifying', 'completed', 'failed']),
  outputText: z.string(),
  durationMs: z.number().int().nonnegative(),
  usage: TokenUsageSchema,
  verifyExitCode: z.number().int().nullable(),
  verifyOutput: z.string().nullable(),
  diff: WorktreeDiffSnapshotSchema.nullable(),
  score: z.number().nullable(),
  error: z.string().nullable()
});
export type ArenaContender = z.infer<typeof ArenaContenderSchema>;

export const CreateArenaInputSchema = z.object({
  projectId: z.string(),
  title: z.string().optional(),
  prompt: z.string().min(1),
  verifyCommand: z.string().nullable().optional(),
  contenders: z.array(ArenaContenderInputSchema).min(1).max(6)
});
export type CreateArenaInput = z.infer<typeof CreateArenaInputSchema>;

export const ArenaRunSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  prompt: z.string(),
  verifyCommand: z.string().nullable(),
  status: z.enum(['running', 'completed', 'failed', 'merged']),
  contenders: z.array(ArenaContenderSchema),
  winnerContenderId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type ArenaRun = z.infer<typeof ArenaRunSchema>;

export const BlackboardEntrySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  key: z.string(),
  value: z.string(),
  author: z.string(),
  kind: z.enum(['contract', 'decision', 'question', 'answer', 'note']),
  updatedAt: z.string()
});
export type BlackboardEntry = z.infer<typeof BlackboardEntrySchema>;

export const FileLockSchema = z.object({
  projectId: z.string(),
  filePath: z.string(),
  holderTaskId: z.string(),
  holderAgent: z.string(),
  acquiredAt: z.string()
});
export type FileLock = z.infer<typeof FileLockSchema>;
