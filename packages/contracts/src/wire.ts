import { z } from 'zod';
import { UnifiedAgentEventSchema } from './events.js';
import {
  ArenaRunSchema,
  BlackboardEntrySchema,
  FileLockSchema,
  LineReviewCommentSchema,
  PipelineRunSchema,
  ProjectSchema,
  ThreadSchema,
  TurnRecordSchema
} from './orchestration.js';
import {
  PermissionModeSchema,
  ProviderDiscoveryResultSchema,
  ProviderIdSchema
} from './providers.js';
import { AccountSlotSchema, FailoverPolicySchema } from './slots.js';

export const ClientToServerMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('subscribe'),
    threadId: z.string().optional(),
    sinceSeq: z.number().int().nonnegative().optional()
  }),
  z.object({
    type: z.literal('turn.send'),
    threadId: z.string(),
    prompt: z.string().min(1),
    providerId: ProviderIdSchema.optional(),
    slotId: z.string().nullable().optional(),
    model: z.string().nullable().optional(),
    permissionMode: PermissionModeSchema.optional(),
    reviewComments: z.array(LineReviewCommentSchema).optional()
  }),
  z.object({
    type: z.literal('turn.cancel'),
    threadId: z.string()
  }),
  z.object({
    type: z.literal('approval.respond'),
    requestId: z.string(),
    decision: z.enum(['allow_once', 'allow_always', 'reject']),
    note: z.string().optional()
  })
]);
export type ClientToServerMessage = z.infer<typeof ClientToServerMessageSchema>;

export const ServerToClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    version: z.string(),
    serverTime: z.string()
  }),
  z.object({
    type: z.literal('event'),
    event: UnifiedAgentEventSchema
  }),
  z.object({
    type: z.literal('thread.updated'),
    thread: ThreadSchema
  }),
  z.object({
    type: z.literal('pipeline.updated'),
    pipeline: PipelineRunSchema
  }),
  z.object({
    type: z.literal('arena.updated'),
    arena: ArenaRunSchema
  }),
  z.object({
    type: z.literal('blackboard.snapshot'),
    projectId: z.string(),
    entries: z.array(BlackboardEntrySchema),
    locks: z.array(FileLockSchema)
  }),
  z.object({
    type: z.literal('error'),
    message: z.string()
  })
]);
export type ServerToClientMessage = z.infer<typeof ServerToClientMessageSchema>;

export const SystemOverviewSchema = z.object({
  version: z.string(),
  nexusHome: z.string(),
  platform: z.string(),
  arch: z.string(),
  agentMemoryOnline: z.boolean(),
  providers: z.array(ProviderDiscoveryResultSchema),
  slots: z.array(AccountSlotSchema),
  projects: z.array(ProjectSchema),
  failoverPolicy: FailoverPolicySchema
});
export type SystemOverview = z.infer<typeof SystemOverviewSchema>;

export const ThreadDetailSchema = z.object({
  thread: ThreadSchema,
  turns: z.array(TurnRecordSchema),
  events: z.array(UnifiedAgentEventSchema)
});
export type ThreadDetail = z.infer<typeof ThreadDetailSchema>;
