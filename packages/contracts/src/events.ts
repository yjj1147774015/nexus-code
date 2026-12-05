import { z } from 'zod';
import { PermissionModeSchema, ProviderIdSchema, TransportKindSchema } from './providers.js';

export const DiffLineSchema = z.object({
  type: z.enum(['context', 'add', 'delete']),
  oldLine: z.number().int().nullable(),
  newLine: z.number().int().nullable(),
  content: z.string()
});
export type DiffLine = z.infer<typeof DiffLineSchema>;

export const DiffHunkSchema = z.object({
  header: z.string(),
  oldStart: z.number().int(),
  oldLines: z.number().int(),
  newStart: z.number().int(),
  newLines: z.number().int(),
  lines: z.array(DiffLineSchema)
});
export type DiffHunk = z.infer<typeof DiffHunkSchema>;

export const FileDiffSchema = z.object({
  path: z.string(),
  oldPath: z.string().nullable(),
  status: z.enum(['added', 'modified', 'deleted', 'renamed', 'untracked']),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  isBinary: z.boolean(),
  hunks: z.array(DiffHunkSchema)
});
export type FileDiff = z.infer<typeof FileDiffSchema>;

export const WorktreeDiffSnapshotSchema = z.object({
  worktreeId: z.string(),
  branch: z.string(),
  baseRef: z.string(),
  totalFiles: z.number().int().nonnegative(),
  totalAdditions: z.number().int().nonnegative(),
  totalDeletions: z.number().int().nonnegative(),
  files: z.array(FileDiffSchema),
  capturedAt: z.string()
});
export type WorktreeDiffSnapshot = z.infer<typeof WorktreeDiffSnapshotSchema>;

export const ApprovalDecisionSchema = z.enum(['allow_once', 'allow_always', 'reject']);
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;

export const PendingApprovalSchema = z.object({
  requestId: z.string(),
  threadId: z.string(),
  turnId: z.string(),
  providerId: ProviderIdSchema,
  toolName: z.string(),
  title: z.string(),
  description: z.string(),
  command: z.string().nullable(),
  options: z.array(
    z.object({
      optionId: z.string(),
      name: z.string(),
      kind: z.string()
    })
  ),
  createdAt: z.string()
});
export type PendingApproval = z.infer<typeof PendingApprovalSchema>;

export const TokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  cachedTokens: z.number().int().nonnegative().default(0),
  costUsd: z.number().nonnegative().optional()
});
export type TokenUsage = z.infer<typeof TokenUsageSchema>;

const BaseEventFields = {
  id: z.string(),
  seq: z.number().int().nonnegative(),
  threadId: z.string(),
  turnId: z.string(),
  providerId: ProviderIdSchema,
  slotId: z.string(),
  timestamp: z.string()
};

export const UnifiedAgentEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...BaseEventFields,
    type: z.literal('turn.started'),
    model: z.string(),
    transport: TransportKindSchema,
    permissionMode: PermissionModeSchema,
    worktreeId: z.string().nullable()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('agent.thought'),
    text: z.string()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('agent.delta'),
    text: z.string()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('agent.tool_call'),
    toolCallId: z.string(),
    toolName: z.string(),
    title: z.string(),
    status: z.enum(['pending', 'running', 'completed', 'failed']),
    input: z.unknown().optional()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('agent.tool_result'),
    toolCallId: z.string(),
    toolName: z.string(),
    isError: z.boolean(),
    output: z.string()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('agent.permission_request'),
    request: PendingApprovalSchema
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('agent.permission_resolved'),
    requestId: z.string(),
    decision: ApprovalDecisionSchema,
    note: z.string().nullable()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('agent.handoff'),
    fromProvider: ProviderIdSchema,
    fromSlotId: z.string(),
    toProvider: ProviderIdSchema,
    toSlotId: z.string(),
    reason: z.string(),
    summaryPreview: z.string()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('agent.failover'),
    failedProvider: ProviderIdSchema,
    failedSlotId: z.string(),
    failureCategory: z.enum(['rate_limit_429', 'quota_exhausted', 'auth_error', 'process_crash']),
    nextProvider: ProviderIdSchema,
    nextSlotId: z.string(),
    message: z.string()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('worktree.checkpoint'),
    checkpointId: z.string(),
    commitSha: z.string(),
    label: z.string()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('worktree.diff'),
    diff: WorktreeDiffSnapshotSchema
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('blackboard.updated'),
    projectId: z.string(),
    key: z.string(),
    author: z.string()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('turn.usage'),
    usage: TokenUsageSchema
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('turn.completed'),
    finalText: z.string(),
    durationMs: z.number().int().nonnegative(),
    nativeSessionId: z.string().nullable()
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal('turn.failed'),
    error: z.string(),
    category: z.string(),
    recoverable: z.boolean()
  })
]);
export type UnifiedAgentEvent = z.infer<typeof UnifiedAgentEventSchema>;
