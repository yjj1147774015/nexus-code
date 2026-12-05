import {
  BUILT_IN_PROVIDERS,
  type AccountSlot,
  type ProviderId
} from '@nexuscode/contracts';
import { buildAutoDiscoveredSlots } from '@nexuscode/platform';
import { NexusDatabase } from '../storage/database.js';

export type FailureCategory =
  | 'rate_limit_429'
  | 'quota_exhausted'
  | 'auth_error'
  | 'process_crash';

export function classifyAgentFailure(errorText: string, exitCode?: number | null): FailureCategory {
  const lower = errorText.toLowerCase();
  if (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests') ||
    lower.includes('overloaded_error')
  ) {
    return 'rate_limit_429';
  }
  if (
    lower.includes('quota') ||
    lower.includes('usage limit') ||
    lower.includes('credit balance') ||
    lower.includes('insufficient_quota') ||
    lower.includes('exceeded your current quota')
  ) {
    return 'quota_exhausted';
  }
  if (
    lower.includes('401') ||
    lower.includes('unauthorized') ||
    lower.includes('invalid_api_key') ||
    lower.includes('account_deactivated') ||
    lower.includes('account has been deleted') ||
    lower.includes('authentication failed')
  ) {
    return 'auth_error';
  }
  if (exitCode && exitCode !== 0) {
    return 'process_crash';
  }
  return 'process_crash';
}

export class AccountPoolManager {
  constructor(private readonly db: NexusDatabase) {}

  syncHostSlots(): AccountSlot[] {
    const discovered = buildAutoDiscoveredSlots();
    const existing = this.db.listSlots();
    const added: AccountSlot[] = [];

    for (const item of discovered) {
      const alreadyExists = existing.some(
        (s) =>
          s.providerId === item.providerId &&
          ((item.homeDir && s.homeDir === item.homeDir) || s.label === item.label)
      );
      if (!alreadyExists) {
        added.push(this.db.createSlot(item, 'host-auto-discovery'));
      }
    }

    // Ensure every built-in provider has at least one fallback virtual slot if none exist yet
    for (const entry of BUILT_IN_PROVIDERS) {
      if (entry.id === 'custom-acp') continue;
      const hasAny = this.db.listSlots(entry.id).length > 0;
      if (!hasAny) {
        added.push(
          this.db.createSlot(
            {
              providerId: entry.id,
              label: `${entry.displayName} Default`,
              homeDir: null,
              configDirEnvKey: entry.configDirEnvKey ?? null,
              priority: 100,
              enabled: true
            },
            'builtin-default'
          )
        );
      }
    }

    return added;
  }

  refreshCooldowns(): void {
    const now = Date.now();
    for (const slot of this.db.listSlots()) {
      if (slot.health === 'cooldown' && slot.cooldownUntil) {
        const untilMs = Date.parse(slot.cooldownUntil);
        if (!Number.isNaN(untilMs) && untilMs <= now) {
          this.db.updateSlot(slot.id, {
            health: 'healthy',
            cooldownUntil: null,
            lastError: null
          });
        }
      }
    }
  }

  acquireSlot(
    providerId: ProviderId,
    preferredSlotId?: string | null,
    excludedSlotIds: Set<string> = new Set()
  ): AccountSlot | null {
    this.refreshCooldowns();

    if (preferredSlotId && !excludedSlotIds.has(preferredSlotId)) {
      const preferred = this.db.getSlot(preferredSlotId);
      if (
        preferred &&
        preferred.providerId === providerId &&
        preferred.enabled &&
        preferred.health === 'healthy'
      ) {
        return preferred;
      }
    }

    const candidates = this.db
      .listSlots(providerId)
      .filter((s) => s.enabled && s.health === 'healthy' && !excludedSlotIds.has(s.id))
      .sort((a, b) => a.priority - b.priority || a.totalTurns - b.totalTurns);

    return candidates[0] ?? null;
  }

  markSlotFailure(slotId: string, category: FailureCategory, errorText: string): AccountSlot | null {
    const policy = this.db.getFailoverPolicy();
    if (category === 'rate_limit_429' || category === 'quota_exhausted') {
      const cooldownUntil = new Date(
        Date.now() + policy.defaultCooldownSeconds * 1000
      ).toISOString();
      return this.db.updateSlot(slotId, {
        health: category === 'quota_exhausted' ? 'exhausted' : 'cooldown',
        cooldownUntil,
        lastError: errorText.slice(0, 500)
      });
    }
    if (category === 'auth_error') {
      return this.db.updateSlot(slotId, {
        health: 'auth_error',
        lastError: errorText.slice(0, 500)
      });
    }
    return this.db.updateSlot(slotId, {
      lastError: errorText.slice(0, 500)
    });
  }

  resetSlotHealth(slotId: string): AccountSlot | null {
    return this.db.updateSlot(slotId, {
      health: 'healthy',
      cooldownUntil: null,
      lastError: null
    });
  }

  incrementSlotUsage(slotId: string, tokensDelta: number): void {
    this.db.incrementSlotUsage(slotId, tokensDelta);
  }

  findFailoverTarget(
    failedProviderId: ProviderId,
    excludedSlotIds: Set<string>
  ): { providerId: ProviderId; slot: AccountSlot } | null {
    const policy = this.db.getFailoverPolicy();
    if (!policy.autoFailoverOn429) return null;

    // 1. Try another healthy slot of the SAME provider
    const sameProviderSlot = this.acquireSlot(failedProviderId, null, excludedSlotIds);
    if (sameProviderSlot) {
      return { providerId: failedProviderId, slot: sameProviderSlot };
    }

    // 2. Try configured fallback provider chain
    const chain = policy.fallbackChains[failedProviderId] ?? [];
    for (const nextProvider of chain) {
      const fallbackSlot = this.acquireSlot(nextProvider, null, excludedSlotIds);
      if (fallbackSlot) {
        return { providerId: nextProvider, slot: fallbackSlot };
      }
    }

    return null;
  }
}
