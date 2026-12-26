import type { Reputation } from '../../shared/types';
import { fetchWithTimeout } from './fetch-with-timeout';

export type CreditAnswer = { credit: Partial<Reputation> | null; blockedBy: boolean };

/** A person's credit as the hub counts it now. `credit` is null when it could not be read. */
export async function readCredit(apiBase: string, userId: string, viewerId: string): Promise<CreditAnswer> {
  try {
    const response = await fetchWithTimeout(
      `${apiBase}/api/users/${encodeURIComponent(userId)}/credit?viewerId=${encodeURIComponent(viewerId)}`,
      { cache: 'no-store' }, 12_000,
    );
    return { credit: response.ok ? await response.json() as Partial<Reputation> : null, blockedBy: response.status === 403 };
  } catch {
    return { credit: null, blockedBy: false };
  }
}
