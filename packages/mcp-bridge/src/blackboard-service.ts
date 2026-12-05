import type { BlackboardEntry, FileLock } from '@nexuscode/contracts';

export interface BlackboardStoreBackend {
  listEntries(projectId: string): BlackboardEntry[];
  upsertEntry(entry: Omit<BlackboardEntry, 'id' | 'updatedAt'>): BlackboardEntry;
  listLocks(projectId: string): FileLock[];
  acquireLock(
    projectId: string,
    filePath: string,
    holderTaskId: string,
    holderAgent: string
  ): { ok: boolean; lock: FileLock; conflictWith?: FileLock };
  releaseLocks(projectId: string, holderTaskId: string, filePaths?: string[]): number;
}
