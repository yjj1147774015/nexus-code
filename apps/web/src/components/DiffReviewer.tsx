import React, { useState } from 'react';
import type { LineReviewComment, WorktreeDiffSnapshot } from '@nexuscode/contracts';
import { FileCode2, MessageSquarePlus, Plus, Trash2 } from 'lucide-react';

interface DiffReviewerProps {
  diff: WorktreeDiffSnapshot | null;
  comments: LineReviewComment[];
  onAddComment?: (comment: LineReviewComment) => void;
  onRemoveComment?: (index: number) => void;
  readOnly?: boolean;
}

export const DiffReviewer: React.FC<DiffReviewerProps> = ({
  diff,
  comments,
  onAddComment,
  onRemoveComment,
  readOnly = false
}) => {
  const [draftTarget, setDraftTarget] = useState<{
    filePath: string;
    line: number;
    side: 'old' | 'new';
  } | null>(null);
  const [draftText, setDraftText] = useState('');

  if (!diff || diff.files.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-6 text-center text-sm text-slate-400">
        当前 Worktree 暂无文件变更（Clean Working Tree）
      </div>
    );
  }

  const submitDraft = () => {
    if (!draftTarget || !draftText.trim() || !onAddComment) return;
    onAddComment({
      filePath: draftTarget.filePath,
      line: draftTarget.line,
      side: draftTarget.side,
      comment: draftText.trim()
    });
    setDraftText('');
    setDraftTarget(null);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-slate-300">
        <span>
          分支 <code className="text-cyan-300">{diff.branch}</code> ←{' '}
          <code className="text-slate-400">{diff.baseRef}</code>
        </span>
        <div className="flex items-center gap-3 font-mono">
          <span>{diff.totalFiles} files</span>
          <span className="text-emerald-400">+{diff.totalAdditions}</span>
          <span className="text-rose-400">-{diff.totalDeletions}</span>
        </div>
      </div>

      {comments.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3">
          <div className="mb-1.5 text-xs font-medium text-amber-300">
            待派发行级审查批注 ({comments.length})
          </div>
          <div className="space-y-1">
            {comments.map((c, idx) => (
              <div
                key={`${c.filePath}-${c.line}-${idx}`}
                className="flex items-center justify-between gap-2 rounded bg-slate-900/80 px-2.5 py-1 text-xs"
              >
                <span className="truncate text-slate-200">
                  <code className="text-amber-300">
                    {c.filePath}:{c.line}
                  </code>{' '}
                  — {c.comment}
                </span>
                {onRemoveComment && (
                  <button
                    onClick={() => onRemoveComment(idx)}
                    className="text-slate-400 hover:text-rose-400"
                    title="移除批注"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {diff.files.map((file) => (
        <div
          key={file.path}
          className="overflow-hidden rounded-xl border border-slate-800 bg-[#0b101b]"
        >
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/90 px-3 py-2 text-xs">
            <div className="flex items-center gap-2 font-mono text-slate-200">
              <FileCode2 className="h-3.5 w-3.5 text-cyan-400" />
              <span>{file.path}</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
                {file.status}
              </span>
            </div>
            <div className="font-mono">
              <span className="text-emerald-400">+{file.additions}</span>{' '}
              <span className="text-rose-400">-{file.deletions}</span>
            </div>
          </div>

          {file.isBinary ? (
            <div className="p-3 text-xs text-slate-500">Binary file changed</div>
          ) : (
            <div className="overflow-x-auto font-mono text-[12px] leading-5">
              {file.hunks.map((hunk, hIdx) => (
                <div key={hIdx}>
                  <div className="bg-slate-900/40 px-3 py-1 text-[11px] text-cyan-400/80">
                    {hunk.header}
                  </div>
                  {hunk.lines.map((line, lIdx) => {
                    const lineNumber = line.newLine ?? line.oldLine ?? 1;
                    const side: 'old' | 'new' = line.type === 'delete' ? 'old' : 'new';
                    const isDrafting =
                      draftTarget?.filePath === file.path &&
                      draftTarget?.line === lineNumber &&
                      draftTarget?.side === side;

                    return (
                      <React.Fragment key={`${hIdx}-${lIdx}`}>
                        <div
                          className={`group flex items-stretch px-2 ${
                            line.type === 'add'
                              ? 'bg-emerald-950/30 text-emerald-200'
                              : line.type === 'delete'
                                ? 'bg-rose-950/30 text-rose-200'
                                : 'text-slate-300 hover:bg-slate-800/30'
                          }`}
                        >
                          <span className="w-10 shrink-0 select-none pr-2 text-right text-[11px] text-slate-600">
                            {line.oldLine ?? ''}
                          </span>
                          <span className="w-10 shrink-0 select-none pr-2 text-right text-[11px] text-slate-600">
                            {line.newLine ?? ''}
                          </span>
                          <span className="w-4 shrink-0 select-none text-slate-500">
                            {line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' '}
                          </span>
                          <span className="flex-1 whitespace-pre-wrap break-all">{line.content}</span>
                          {!readOnly && onAddComment && (
                            <button
                              onClick={() =>
                                setDraftTarget({ filePath: file.path, line: lineNumber, side })
                              }
                              className="ml-2 hidden shrink-0 items-center gap-1 rounded bg-cyan-600/20 px-1.5 text-[10px] text-cyan-300 group-hover:inline-flex hover:bg-cyan-600/40"
                              title="添加行级批注"
                            >
                              <MessageSquarePlus className="h-3 w-3" />
                              批注
                            </button>
                          )}
                        </div>
                        {isDrafting && (
                          <div className="flex items-center gap-2 border-y border-cyan-500/30 bg-slate-900/90 px-4 py-2">
                            <input
                              value={draftText}
                              onChange={(e) => setDraftText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') submitDraft();
                                if (e.key === 'Escape') setDraftTarget(null);
                              }}
                              placeholder={`针对 ${file.path}:${lineNumber} 输入修改意见...`}
                              className="flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                              autoFocus
                            />
                            <button
                              onClick={submitDraft}
                              className="inline-flex items-center gap-1 rounded bg-cyan-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-cyan-500"
                            >
                              <Plus className="h-3 w-3" /> 添加
                            </button>
                            <button
                              onClick={() => setDraftTarget(null)}
                              className="rounded px-2 py-1 text-xs text-slate-400 hover:text-slate-200"
                            >
                              取消
                            </button>
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
