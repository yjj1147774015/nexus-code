import type {
  ContextHandoffPacket,
  LineReviewComment,
  TurnRecord,
  WorktreeDiffSnapshot
} from '@nexuscode/contracts';

export function buildContextHandoffPacket(input: {
  goal: string;
  turns: TurnRecord[];
  diff: WorktreeDiffSnapshot | null;
  reviewComments?: LineReviewComment[];
  pendingErrors?: string[];
  maxDiffChars?: number;
}): ContextHandoffPacket {
  const maxDiffChars = input.maxDiffChars ?? 3600;
  const recentTurns = input.turns.slice(-4).map((t) => ({
    providerId: t.providerId,
    prompt: t.userPrompt.slice(0, 280),
    outcome: (t.assistantText || t.error || '(no output)').slice(0, 420)
  }));

  const modifiedFiles: ContextHandoffPacket['modifiedFiles'] = [];
  let usedDiffChars = 0;

  for (const file of input.diff?.files ?? []) {
    if (usedDiffChars >= maxDiffChars) break;
    const rawLines: string[] = [];
    for (const h of file.hunks.slice(0, 3)) {
      rawLines.push(h.header);
      for (const l of h.lines.slice(0, 25)) {
        const prefix = l.type === 'add' ? '+' : l.type === 'delete' ? '-' : ' ';
        rawLines.push(`${prefix}${l.content}`);
      }
    }
    const excerpt = rawLines.join('\n').slice(0, Math.max(200, maxDiffChars - usedDiffChars));
    usedDiffChars += excerpt.length;
    modifiedFiles.push({
      path: file.path,
      status: file.status,
      diffExcerpt: excerpt
    });
  }

  const summary =
    recentTurns.length > 0
      ? `Continuing thread after ${input.turns.length} turn(s). Last active provider: ${recentTurns[recentTurns.length - 1]!.providerId}.`
      : 'Starting handoff with current workspace state.';

  const payload: ContextHandoffPacket = {
    goal: input.goal,
    summary,
    architecturalDecisions: [],
    modifiedFiles,
    recentTurns,
    reviewComments: input.reviewComments ?? [],
    pendingErrors: input.pendingErrors ?? [],
    tokenEstimate: 0
  };
  payload.tokenEstimate = Math.ceil(JSON.stringify(payload).length / 4);
  return payload;
}

export function formatHandoffPrompt(packet: ContextHandoffPacket, nextUserPrompt: string): string {
  const sections: string[] = [
    '=== NEXUSCODE CONTEXT HANDOFF ===',
    `Goal: ${packet.goal}`,
    `Summary: ${packet.summary}`
  ];

  if (packet.recentTurns.length > 0) {
    sections.push('Recent Turns:');
    for (const t of packet.recentTurns) {
      sections.push(`- [${t.providerId}] Prompt: ${t.prompt}\n  Outcome: ${t.outcome}`);
    }
  }

  if (packet.modifiedFiles.length > 0) {
    sections.push('Current Worktree Diffs:');
    for (const f of packet.modifiedFiles) {
      sections.push(`File: ${f.path} (${f.status})\n${f.diffExcerpt}`);
    }
  }

  if (packet.reviewComments.length > 0) {
    sections.push('Line-Level Code Review Comments to Address:');
    for (const c of packet.reviewComments) {
      sections.push(`- ${c.filePath}:${c.line} (${c.side}): ${c.comment}`);
    }
  }

  if (packet.pendingErrors.length > 0) {
    sections.push(`Previous Errors / Failover Reason:\n${packet.pendingErrors.join('\n')}`);
  }

  sections.push('=== NEW INSTRUCTION ===');
  sections.push(nextUserPrompt);
  return sections.join('\n\n');
}
