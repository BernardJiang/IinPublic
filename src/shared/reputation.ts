import { User, Reputation, Filter } from './types';
import { CONFIG } from './config';

// Keep Unicode property escapes out of regex literals so Android's ICU-less embedded Node
// can fall back to explicit character ranges.
const WORD_CHARACTERS = (() => {
  try {
    new RegExp('[\\p{L}\\p{M}\\p{N}]', 'u');
    return '\\p{L}\\p{M}\\p{N}';
  } catch {
    return '0-9A-Za-z\\u00c0-\\u02ff\\u0300-\\u052f\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af';
  }
})();

export class ReputationManager {
  /**
   * Calculate reputation score based on various factors
   */
  static calculateReputationScore(reputation: Reputation): number {
    let score = 0;
    
    // Positive factors
    score += reputation.questionsAnswered * 0.1;
    score += reputation.matchesFound * 2;
    score += reputation.friendsCount * 1;
    score += reputation.mutualFriendsCount * 3;
    score += reputation.likedCount * 0.5;
    score -= reputation.dislikedCount * 0.75;
    score += (reputation.starRating - 3) * 5; // 3 is neutral
    
    if (reputation.ageVerified) {
      score += 10;
    }
    
    // Negative factors
    score -= reputation.blockCount * CONFIG.BLOCK_IMPACT_MULTIPLIER;
    
    return Math.max(-50, Math.min(100, score)); // Clamp between -50 and 100
  }
  
  /**
   * Determine bulk send capacity based on reputation
   */
  static getBulkSendCapacity(user: User): number {
    const reputationScore = this.calculateReputationScore(user.reputation);
    const baseCapacity = CONFIG.DEFAULT_BULK_LIMIT;
    
    if (reputationScore < CONFIG.MIN_REPUTATION_FOR_BULK) {
      return 0; // No bulk sending allowed
    }
    
    // Scale capacity based on reputation
    const multiplier = Math.max(0.1, Math.min(2.0, 1 + (reputationScore / 100)));
    const capacity = Math.floor(baseCapacity * multiplier);
    
    return Math.min(capacity, CONFIG.MAX_BULK_RECIPIENTS);
  }
  
  /**
   * Update reputation based on user actions
   */
  static updateReputation(
    reputation: Reputation,
    action: ReputationAction,
    value: number = 1
  ): Reputation {
    const updated = { ...reputation };
    
    switch (action) {
      case 'question_answered':
        updated.questionsAnswered += value;
        break;
      case 'talk_sent':
        updated.talksSent += value;
        break;
      case 'match_found':
        updated.matchesFound += value;
        break;
      case 'friend_added':
        updated.friendsCount += value;
        break;
      case 'liked':
        updated.likedCount += value;
        break;
      case 'disliked':
        updated.dislikedCount += value;
        break;
      case 'star_rating': {
        // Update running average
        const totalRating = updated.starRating * updated.reviewCount + value;
        updated.reviewCount += 1;
        updated.starRating = totalRating / updated.reviewCount;
        break;
      }
      case 'age_verified':
        updated.ageVerificationVotes += value;
        if (updated.ageVerificationVotes >= CONFIG.AGE_VERIFICATION_THRESHOLD) {
          updated.ageVerified = true;
        }
        break;
      case 'blocked':
        updated.blockCount += value;
        break;
    }
    
    return updated;
  }
}

export type ReputationAction =
  | 'question_answered'
  | 'talk_sent'
  | 'match_found'
  | 'friend_added'
  | 'liked'
  | 'disliked'
  | 'star_rating'
  | 'age_verified'
  | 'blocked';

/**
 * NFKC + lowercase, plus an explicit fullwidth-ASCII fold. Android's embedded Node is built
 * without ICU, where normalize('NFKC') returns its input unchanged, so "ｆｕｃｋ" slipped past the
 * filter there (found by the portable unit files on four phones, 2026-10-17). The fold is a no-op
 * wherever NFKC already did it.
 */
export function foldForMatching(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .toLowerCase();
}

/**
 * Scripts that put no spaces between words (Han, kana, Thai, Lao, Khmer, Burmese) or hang endings on them (Hangul):
 * a term counts anywhere in the text there, and a Latin word next to them ends where they begin.
 */
const UNSPACED_CHARACTERS = '\\u0e00-\\u0eff\\u1000-\\u109f\\u1100-\\u11ff\\u1780-\\u17ff\\u3040-\\u30ff\\u3130-\\u318f\\u3400-\\u9fff\\uac00-\\ud7af';
const SPACED_LETTER = new RegExp('(?![' + UNSPACED_CHARACTERS + '])[' + WORD_CHARACTERS + ']', 'u');
const SPELLING_SEPARATOR = '[.·•_\\- \\t]';
const LEET_LETTERS: Record<string, string> = { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7' };

function literalPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function englishWordForms(word: string): string[] {
  if (/[^aeiou]y$/.test(word)) {
    const stem = word.slice(0, -1);
    return [word, `${stem}ies`, `${stem}ied`, `${word}ing`];
  }
  const plural = /(?:s|x|z|ch|sh)$/.test(word) ? `${word}es` : `${word}s`;
  const stem = /^[^aeiou][aeiou][bdfgklmnprst]$/.test(word) ? word + word.at(-1) : word.replace(/e$/, '');
  return [word, plural, `${stem}ed`, `${stem}ing`];
}

function letterPattern(letter: string): string {
  const digit = LEET_LETTERS[letter];
  return digit ? '[' + letter + digit + ']' : letter;
}

function repeatedLetterPattern(word: string): string {
  // Group runs of identical letters so each one consumes at least its original count.
  return (word.match(/(.)\1*/g) ?? []).map((run) => letterPattern(run[0]) + '{' + run.length + ',}').join('');
}

type BlockedTerm = { term: string; pattern: RegExp };

/** The filters run over every Talk each time a list is drawn, always with the same terms: build each pattern once. */
const builtPatterns = new Map<string, BlockedTerm>();
function blockedTerm(term: string): BlockedTerm {
  let built = builtPatterns.get(term);
  if (!built) {
    if (builtPatterns.size >= 500) builtPatterns.clear();
    built = blockedTermPattern(term);
    builtPatterns.set(term, built);
  }
  return built;
}

function blockedTermPattern(term: string): BlockedTerm {
  const latin = /^[a-z]+$/.test(term);
  if (/^[\u3400-\u9fff]+$/.test(term)) {
    // Chinese does not put spaces around words. Keep matching within sentences.
    return { term, pattern: new RegExp([...term].join(SPELLING_SEPARATOR + '*'), 'u') };
  }
  let spelling = literalPattern(term);
  if (latin && term.length >= 3) {
    // Stretch longer words only. Stretching short ones would match "boot" as "bot".
    const forms = englishWordForms(term).map((form) => term.length >= 4
      ? repeatedLetterPattern(form) : [...form].map(letterPattern).join(''));
    const spelledOut = [...term].map(letterPattern).join(SPELLING_SEPARATOR + '+');
    spelling = '(?:(?=[0-9]*[a-z])(?:' + forms.join('|') + ')|' + spelledOut + ')';
  }
  // "class" does not hold "ass": the term's own first and last letter must not go on into more letters.
  const letters = [...term];
  const start = SPACED_LETTER.test(letters[0]!) ? '(?:^|[^' + WORD_CHARACTERS + ']|[' + UNSPACED_CHARACTERS + '])' : '';
  const end = SPACED_LETTER.test(letters[letters.length - 1]!) ? '(?!' + SPACED_LETTER.source + ')' : '';
  return { term, pattern: new RegExp(start + spelling + end, 'u') };
}

export class ContentFilter {
  private static blockedTerms = [
    'spam', 'scam', 'fake', 'bot', 'phishing', 'fraud', 'fuck', 'shit', 'bitch',
    '垃圾广告', '诈骗', '钓鱼链接',
  ].map(blockedTerm);

  /**
   * Apply content filters to a message
   */
  static applyFilters(
    content: string,
    filters: Filter,
    userLanguages: string[] = ['en'],
    customDirtyWords: readonly string[] = []
  ): FilterResult {
    const result: FilterResult = {
      passed: true,
      rejectedBy: [],
      content: content.trim()
    };
    
    // Language filter
    if (filters.language) {
      const detectedLanguage = this.detectLanguage(content);
      if (!userLanguages.includes(detectedLanguage)) {
        result.passed = false;
        result.rejectedBy.push('language');
      }
    }
    
    // Grammar filter
    if (filters.grammar) {
      const grammarScore = this.assessGrammar(content);
      if (grammarScore < CONFIG.GRAMMAR_THRESHOLD) {
        result.passed = false;
        result.rejectedBy.push('grammar');
      }
    }
    
    // Dirty words filter
    if (filters.dirtyWords) {
      if (this.containsDirtyWords(content, customDirtyWords)) {
        result.passed = false;
        result.rejectedBy.push('dirty_words');
      }
    }

    return result;
  }

  /**
   * Grammar score in [0,1] for a message (public accessor over the internal
   * heuristic). Used by the shared message-content filter.
   */
  static grammarScore(content: string): number {
    return this.assessGrammar(content);
  }

  static findDirtyWord(content: string, customWords: readonly string[] = []): string | null {
    return this.findBlockedTerm(content, [...this.blockedTerms, ...this.customTermPatterns(customWords)]);
  }

  static matchesBlockedTerms(content: string, terms: readonly string[]): boolean {
    return this.findBlockedTerm(content, this.customTermPatterns(terms)) !== null;
  }

  private static customTermPatterns(terms: readonly string[]): BlockedTerm[] {
    return terms.map((term) => foldForMatching(String(term ?? '')).trim()).filter(Boolean).map(blockedTerm);
  }

  private static findBlockedTerm(content: string, terms: readonly BlockedTerm[]): string | null {
    const normalized = foldForMatching(content);
    let first: { term: string; index: number } | undefined;
    for (const { term, pattern } of terms) {
      const match = pattern.exec(normalized);
      if (match && (!first || match.index < first.index)) first = { term, index: match.index };
    }
    return first?.term ?? null;
  }

  private static detectLanguage(content: string): string {
    // Simplified language detection - in real implementation would use a proper library
    const text = content.toLowerCase();
    
    // Simple heuristics for common languages
    if (/\b(the|and|or|but|is|are|was|were)\b/.test(text)) return 'en';
    if (/\b(el|la|y|o|pero|es|son|fue|fueron)\b/.test(text)) return 'es';
    if (/\b(le|la|et|ou|mais|est|sont|était|étaient)\b/.test(text)) return 'fr';
    
    return 'en'; // Default to English
  }
  
  /**
   * Return true when content is predominantly CJK (Chinese/Japanese/Korean).
   * CJK text does not use Latin word boundaries or sentence-ending punctuation,
   * so Latin grammar heuristics must be bypassed to avoid false rejections.
   */
  static isCjkContent(content: string): boolean {
    if (!content) return false;
    // Count CJK Unified Ideographs, CJK Extension A/B, Hiragana, Katakana, Hangul
    const cjkMatches = content.match(/[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/g);
    if (!cjkMatches) return false;
    // Treat as CJK when at least 20% of non-whitespace chars are CJK ideographs
    const nonWhitespace = content.replace(/\s/g, '');
    return nonWhitespace.length > 0 && cjkMatches.length / nonWhitespace.length >= 0.2;
  }

  private static assessGrammar(content: string): number {
    // CJK text does not use Latin sentence structure — skip Latin grammar heuristics
    // to avoid incorrectly filtering Chinese/Japanese/Korean talks.
    if (this.isCjkContent(content)) return 1.0;

    // Latin grammar assessment: penalise very short/long sentences, missing
    // punctuation on longer sentences, and heavy word repetition.
    const sentences = content.match(/[^.!?]+[.!?]?/g)?.filter(s => s.trim()) ?? [];
    if (sentences.length === 0) return 0;

    let score = 1.0;

    for (const sentence of sentences) {
      const words = sentence.trim().split(/\s+/);

      // Penalty for very short or very long sentences
      if (words.length < 2 && sentences.length > 1) score -= 0.1;
      if (words.length > 30) score -= 0.1;

      // Check for basic punctuation
      if (words.length > 5 && !/[.!?]$/.test(sentence.trim())) score -= 0.1;

      // Check for repeated words
      const wordSet = new Set(words.map(w => w.toLowerCase()));
      if (wordSet.size < words.length * 0.7) score -= 0.1;
    }

    return Math.max(0, Math.min(1, score));
  }
  
  static containsDirtyWords(content: string, customWords: readonly string[] = []): boolean {
    return this.findDirtyWord(content, customWords) !== null;
  }
}

export interface FilterResult {
  passed: boolean;
  rejectedBy: string[];
  content: string;
}
