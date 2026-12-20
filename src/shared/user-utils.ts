import type { Tag, TagCategory } from './types';
import { categoryForInterestToken } from './interest-catalog';
import { STAGE_NAME_PATTERN } from './stage-name-characters';

/**
 * Parses a comma / semicolon / newline separated list into {@link Tag} records.
 * Known labels from {@link INTEREST_SUGGESTIONS_BY_CATEGORY} get that category; others use `defaultCategory`.
 */
export function interestsFromCommaInput(raw: string, defaultCategory: TagCategory = 'other'): Tag[] {
  const parts = raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 24);
  const seen = new Set<string>();
  const out: Tag[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const name = parts[i].slice(0, 80);
    if (!name) continue;
    const slugBase = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const slug = slugBase || `n-${i}`;
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push({
      id: `int_${slug}`,
      name,
      category: categoryForInterestToken(name, defaultCategory),
      popularity: 1,
    });
  }
  return out;
}

/**
 * Generates a random stage name in the format: UserXXXXXXXXXXXXXX
 * where X is a random alphanumeric character (0-9, a-z)
 * Total length: 4 (User) + 14 (random) = 18 characters
 */
export function generateRandomStageName(): string {
  const prefix = 'User';
  const length = 14;
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let randomString = '';

  for (let i = 0; i < length; i++) {
    const randomIndex = Math.floor(Math.random() * chars.length);
    randomString += chars[randomIndex];
  }

  return prefix + randomString;
}

/** Stage name length in characters (owner 2026-12-19: two-character Chinese names, long names allowed). */
export const STAGE_NAME_MIN_LENGTH = 2;
export const STAGE_NAME_MAX_LENGTH = 200;

/** A stage name's length in characters (code points), trimmed. */
export function stageNameLength(stageName: string): number {
  return [...String(stageName ?? '').trim()].length;
}

/**
 * Validates if a stage name meets the requirements
 * - Must be at least STAGE_NAME_MIN_LENGTH characters
 * - Must be at most STAGE_NAME_MAX_LENGTH characters
 * - Can contain letters and numbers of any script, spaces, and basic punctuation
 */
/** Normalize question text for preference / answer keying (matches UIManager). */
export function normalizeQuestionKey(questionText: string): string {
  return questionText.trim().toLowerCase();
}

export function isValidStageName(stageName: string): boolean {
  if (!stageName || stageNameLength(stageName) < STAGE_NAME_MIN_LENGTH) {
    return false;
  }

  if (stageNameLength(stageName) > STAGE_NAME_MAX_LENGTH) {
    return false;
  }

  // Allow letters, numbers, single spaces, and basic punctuation.
  // NOTE: Use a literal space rather than \s so that newlines, tabs, and other
  // whitespace control characters are rejected.
  return STAGE_NAME_PATTERN.test(stageName);
}
