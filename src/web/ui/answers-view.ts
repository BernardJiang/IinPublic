import { talkPairTagLabel } from './ui-formatters';
import { pairHalvesHtml } from './talk-type-look';
import { answerTalksToDelete } from './talk-deletion';
import {
  LOCAL_EXACT_CHATBOT_USER_ID,
  makeAnswerId,
  makeQuestionId,
  readHistory,
  type ExactChatbotMemoryState,
} from '../../shared/exact-chatbot-memory';
import type { FlatAnswerHistoryRecord } from './answer-history-storage';
import type { UiTranslationKey } from './ui-translations';
import { renderRowsKeyed } from './render-rows-keyed';
import { avatarInnerHtml } from './profile-avatar';
import { getPinnedIds, pinnedFirst, toggleListItemPin } from './list-pins';
import { createRowSelection, type RowSelection } from './list-row-selection';
import { isNearbyRoomId } from '../../shared/nearby-rooms';
import { shortWhen } from './short-when';
import { syncFilterSummary } from './filter-summary';
import { graphOpenAttrs } from './graph-open';
import { bindGraphLinks, clearMeFocus, getMeFocus, openContactsTopic, peopleForTopic, peopleLinkHtml, placeLinkHtml, placesOf, syncFocusChip, tagFaceHtml, tagText, talksLinkHtml } from './graph-focus';
import { STARTER_TAGS_SOURCE_ID } from '../../shared/starter-tags';
import { graphRecentAnswerRecords, refreshGraphAnswerHistory, refreshGraphRecentAnswers, startGraphRecentBackfill } from './graph-answer-history';
import { answerTalkIsPendingRemoval, pendingRecentAnswerRecords } from './answer-history-storage';

/** TODO §R3: first-chunk size for the Me tab's Answers list, same precedent as R1/R2. */
const ANSWERS_FIRST_CHUNK_SIZE = 25;
/** TODO §R3: lets a newer `displayAnswersList()` call's deferred remainder win over a stale one. */
let answersRenderSeq = 0;

type AnswersViewDeps = {
  /** Spec §3.1 FR-UM-9 / §13.7.1: profile is narrowed to StageName + headshot only — this
   *  reads the two, pinned as the "Me" tab's fixed header, never part of the scrolling list. */
  getCurrentIdentity?: () => { stageName: string; headshot?: string } | null | undefined;
  getMyTalks: () => Record<string, any>;
  getFlatAnswerHistory?: () => Record<string, FlatAnswerHistoryRecord>;
  getExactChatbotMemory?: () => ExactChatbotMemoryState;
  escapeHtml: (text: string) => string;
  /** questionId scrolls/highlights that specific question when the talk opens as a
   *  multi-question review, instead of only landing on the talk as a whole. */
  showTalkDetail: (talkId: string, questionId?: string) => void;
  /** Only called for a variant with no senders (a talk I authored myself) — switches to
   *  the Talks tab and opens that talk's scoped responses list instead of the single-talk
   *  detail view, mirroring the ⟨User⟩ layout's peer-history-item title-link behavior. */
  openTalkResponses?: (talkId: string, talkTitle: string) => void;
  /** Answers a tag again from the AppBar (♡ Like / ✕ Pass): `talkId` is its My Talks entry. */
  answerTag?: (talkId: string, liked: boolean) => void;
  /** 🗑 Delete my answers to these Talks (a Me row's Talks I did not create); asks first. */
  deleteAnswers?: (talkIds: string[]) => void;
  /** Reuses ui-manager.ts's shared reparent-into-popup mechanism (showDetailsPopupFor) so
   *  the moved-out metadata/context/variant list keeps working without a second popup
   *  convention — the same mechanism the Talks tab's long-press details popup uses. */
  showItemDetailsPopup: (detailsEl: HTMLElement, originalParent: HTMLElement) => void;
  getTalkContentKey: (talk: any) => string;
  text: (key: UiTranslationKey) => string;
  formatDate: (date: Date) => string;
  formatType: (type: string) => string;
  formatLanguage: (code: string) => string;
  /**
   * TODO §R3: fired after each render pass — first chunk and, separately, the deferred
   * remainder — since `applyMeAnswerFilter` (ui-manager.ts) re-scans whatever
   * `.answer-talk-item` rows currently exist in the DOM; without this hook, a filter set
   * before the remainder lands would never apply to the rows that arrive after it.
   */
  onRowsRendered?: () => void;
};

type AnswerEntry = { questionId: string; answerId: string; answerText?: string; mode?: string };

/** One instance of an answered question — one talk-completion event contributing to a
 *  merged group. Several variants (from different talks, possibly different talk types)
 *  can share a `contextKey`, in which case they represent the exact same context and are
 *  the same underlying fact restated; several variants with *different* `contextKey`s
 *  under the same question represent genuinely different context-dependent answers. */
type AnswerVariant = {
  questionId: string;
  /** Spec §20.3/REQ-LEDGER-14 content-addressed question identity (`Question.cidId`) —
   *  the actual grouping key (see AnswerQuestionGroup's doc comment). Absent for talks
   *  answered before this field existed. */
  questionContentId?: string;
  // '' = universal/context-free; else the readable label. Not `contextHash`: that hashes only
  // positional ids (q_0:a_0_0), so the same step of two unrelated Talks shares one hash.
  contextKey: string;
  contextLabel: string;
  talkId: string;
  talkTitle: string;
  talkType: string;
  /** docs/TODO.md §LL.2 follow-up — see `FlatAnswerHistoryItem.booleanTag` (answer-history-storage.ts). */
  booleanTag?: boolean;
  choice: string;
  answerId: string;
  mode?: string;
  answeredAt: number;
  outcome: 'match' | 'mismatch';
  senderIds: string[];
  language: string;
  locationRadiusMiles?: number;
  answerCounter?: number;
  chatbotGenerated: boolean;
  /** The receiver's chatbot answered this talk with no user action (FlatAnswerHistoryRecord.answeredBy). */
  answeredByChatbot?: boolean;
  autoUseCount: number;
  latestAutoUseAt?: number;
};

/** One merged row: every answer ever given to this question TEXT, across every talk, talk type,
 *  and context that ever asked it, folded into one entry.
 *
 *  docs/TODO.md §LL.2 follow-up: grouped by normalized question text (`pushVariant`'s `key`,
 *  below) — a deliberate departure from the earlier CID-based identity
 *  (`questionId = CIDv1({text, answers})`, FR-QA-14/§20.3), which treated the answer set as part
 *  of a question's identity and would keep e.g. a Simple tag "buy" and a Pair tag "buy" (whose
 *  answers differ) as separate rows. For the Me tab specifically, the question being asked IS
 *  its text; the answer (and everything before it) is a per-context variant, not part of what
 *  makes two askings "the same question" — so "model" asked inside three different route
 *  branches merges into one row with three context-tagged answers, and a bare self-match tag
 *  "buy" merges with a Pair tag also worded "buy". The talk-scoped `questionId` field (e.g.
 *  `q_0`, positional) is carried forward from the most recent contributing variant purely for
 *  deep-linking (data-question-id → that specific talk's response dialog) — it is never the
 *  grouping key. */
type AnswerQuestionGroup = {
  questionId: string;
  prompt: string;
  /** Newest first. */
  variants: AnswerVariant[];
};

function getQuestionMemory(
  exactMemory: ExactChatbotMemoryState | undefined,
  prompt: string,
  languageValue: unknown,
) {
  const userMemory = exactMemory?.users?.[LOCAL_EXACT_CHATBOT_USER_ID];
  const language = String(languageValue || 'en').toLowerCase();
  const scoped = userMemory?.[makeQuestionId(prompt, { language })];
  // Records saved before language scoping are English-only for compatibility.
  return scoped || (language === 'en' ? userMemory?.[makeQuestionId(prompt)] : undefined);
}

function formatContextPathFromTalk(talk: any, contextPath: any[]): string[] {
  const questions = Array.isArray(talk?.questions) ? talk.questions : [];
  return contextPath.map((step: any, index: number) => {
    const questionId = String(step?.questionId || '').trim();
    const parentQuestion = questions.find((item: any) => String(item?.id || '') === questionId);
    const answerId = String(step?.answerId || '').trim();
    const parentAnswer = Array.isArray(parentQuestion?.answers)
      ? parentQuestion.answers.find((item: any) => String(item?.id || '') === answerId)
      : null;
    const questionText = String(parentQuestion?.text || questionId || `Q${index + 1}`).trim();
    const answerText = String(parentAnswer?.text || answerId || '?').trim();
    return `${questionText}→${answerText}`;
  });
}

function normalizeContextLabel(rawValue: unknown): string {
  return String(rawValue || '').trim();
}

/** docs/TODO.md §LL.2 follow-up — the Me-tab-local grouping-identity normalization for tag-kind
 *  entries (see `buildQuestionGroups`'s `pushVariant`). Deliberately not imported from
 *  `talk-engine.ts`'s private `normalizeTagKey` — same trim/lowercase/collapse-whitespace shape,
 *  kept local to avoid a shared/web cross-import for 3 lines. */
function normalizeTagText(rawValue: unknown): string {
  return String(rawValue ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function deriveContextLabelFromFlatRecord(
  record: FlatAnswerHistoryRecord,
  item: FlatAnswerHistoryRecord['items'][number],
  itemIndex: number,
  myTalks: Record<string, any>,
): string {
  const existingLabel = normalizeContextLabel(item.contextLabel);
  if (existingLabel) return existingLabel;

  if (Array.isArray(item.contextPath) && item.contextPath.length > 0) {
    return item.contextPath
      .map((step) => String(step || '').trim())
      .filter(Boolean)
      .map((step) => step.replace(/\s*(?:->|→)\s*/g, '→'))
      .join(' · ');
  }

  const recordType = String(record.type || '').toLowerCase();
  if (recordType === 'flow') {
    return (record.items || [])
      .slice(0, itemIndex)
      .map((previousItem) => `${String(previousItem.prompt || '').trim()}→${String(previousItem.choice || '').trim()}`)
      .filter((step) => step !== '→')
      .join(' · ');
  }

  if (recordType === 'route') {
    const sourceTalk = myTalks?.[record.talkId]?.fullTalk;
    const questions = Array.isArray(sourceTalk?.questions) ? sourceTalk.questions : [];
    const question = questions.find((candidate: any) => String(candidate?.id || '') === item.questionId);
    if (Array.isArray(question?.contextPath) && question.contextPath.length > 0) {
      return formatContextPathFromTalk(sourceTalk, question.contextPath).join(' · ');
    }
  }

  return '';
}

export function getAnswerDisplayText(
  talk: any,
  entry: { questionId: string; answerId: string; answerText?: string },
): string {
  const rawText = String(entry.answerText || '').trim();
  if (rawText && rawText.toLowerCase() !== 'ignore') return rawText;
  const questions = Array.isArray(talk?.questions) ? talk.questions : [];
  const question = questions.find((item: any) => String(item?.id || '') === entry.questionId);
  const answer = Array.isArray(question?.answers)
    ? question.answers.find((item: any) => String(item?.id || '') === entry.answerId)
    : null;
  return String(answer?.text || '').trim() || 'Ignored';
}

function formatQuestionContext(talk: any, question: any): string[] {
  const questions = Array.isArray(talk?.questions) ? talk.questions : [];
  const contextPath = Array.isArray(question?.contextPath) ? question.contextPath : [];
  return formatContextPathFromTalk({ questions }, contextPath);
}

/** Builds variants for the legacy myTalks-derived fallback path (used only when no flat
 *  answer-history records exist at all — see `buildQuestionGroups`). */
export function buildAnswerItemModels(
  talk: any,
  completedAnswers: AnswerEntry[],
  talkId: string,
  talkTitle: string,
  outcome: 'match' | 'mismatch',
  answeredAt: number,
  senderIds: string[],
  locationRadiusMiles: number | undefined,
  exactMemory?: ExactChatbotMemoryState,
): AnswerVariant[] {
  if (!Array.isArray(completedAnswers) || completedAnswers.length === 0) return [];
  const questions = Array.isArray(talk?.questions) ? talk.questions : [];
  const talkType = String(talk?.type || 'flow').toLowerCase();
  const language = String(talk?.language || 'en').toLowerCase();
  return completedAnswers.map((entry, index) => {
    const question = questions.find((item: any) => String(item?.id || '') === entry.questionId) || {};
    const answer = Array.isArray(question?.answers)
      ? question.answers.find((item: any) => String(item?.id || '') === entry.answerId)
      : null;
    // docs/TODO.md §LL.2 follow-up: see the identical computation's doc comment in
    // ui-manager.ts's saveFlatAnswerHistoryRecord (the primary write path this legacy fallback
    // mirrors for talks answered before flat history existed).
    const isTag = talkType === 'tag' || question?.tagKind === 'simple' || !!question?.pairTag;
    const booleanTag = isTag && !question?.pairTag;
    const choice = isTag
      ? booleanTag
        ? answer?.isMatch
          ? 'Checked'
          : 'Unchecked'
        : String(answer?.text || '').trim() || 'Ignored'
      : getAnswerDisplayText(talk, entry);
    const answerId = makeAnswerId(choice);
    const prompt = String(question?.text || talk?.title || `Question ${index + 1}`).trim();
    const questionMemory = getQuestionMemory(exactMemory, prompt, language);
    const matchingHistory = readHistory(questionMemory || null).filter((event) => event.answerId === answerId);
    const autoUseCount = matchingHistory.reduce((total, event) => total + (event.autoUseCount || 0), 0);
    const latestAutoUseAt = matchingHistory.reduce<number | undefined>((latest, event) => {
      if (event.lastAutoUsedAt == null) return latest;
      return latest == null ? event.lastAutoUsedAt : Math.max(latest, event.lastAutoUsedAt);
    }, undefined);
    const contextPath = formatQuestionContext(talk, question);
    const contextLabel = contextPath.join(' · ');
    const contextKey = talkType === 'tag' || talkType === 'survey' ? '' : contextLabel;
    const questionContentId = String(question?.cidId || '').trim();
    return {
      questionId: entry.questionId,
      ...(questionContentId ? { questionContentId } : {}),
      contextKey,
      contextLabel: talkType === 'tag' || talkType === 'survey' ? '' : contextLabel,
      talkId,
      talkTitle,
      talkType,
      ...(isTag ? { booleanTag } : {}),
      choice,
      answerId: entry.answerId,
      ...(entry.mode ? { mode: entry.mode } : {}),
      answeredAt,
      outcome,
      senderIds,
      language,
      ...(locationRadiusMiles != null ? { locationRadiusMiles } : {}),
      ...(typeof answer?.counter === 'number' ? { answerCounter: answer.counter } : {}),
      chatbotGenerated: entry.mode === 'auto' || entry.mode === 'permanent',
      autoUseCount,
      ...(latestAutoUseAt != null ? { latestAutoUseAt } : {}),
    };
  });
}

export function answerTalkMatchesQuery(model: { searchText: string }, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;
  return model.searchText.includes(query);
}

/** Builds one merged group per distinct question — keyed by the spec-defined content id
 *  (see AnswerQuestionGroup's doc comment) — folding every talk-completion event that
 *  ever answered it (any talk type, any sender) into that group's `variants`. */
function buildQuestionGroups(deps: AnswersViewDeps): AnswerQuestionGroup[] {
  const myTalks = deps.getMyTalks();
  // OPEN-106: the history already takes each Talk the device graph has from the graph, without
  // the Talks whose answers I deleted (answer-history-storage.ts `getFlatAnswerHistory`).
  const flatHistory = deps.getFlatAnswerHistory?.() || {};
  const exactMemory = deps.getExactChatbotMemory?.();
  const groups = new Map<string, AnswerQuestionGroup>();

  const pushVariant = (prompt: string, variant: AnswerVariant): void => {
    const key = normalizeTagText(prompt);
    let group = groups.get(key);
    if (!group) {
      group = { questionId: variant.questionId, prompt, variants: [] };
      groups.set(key, group);
    }
    group.variants.push(variant);
  };

  const flatRecords = Object.entries(flatHistory)
    .filter(([, record]) => record.supportMessage !== true && record.supportChannel !== true)
    .map(([, record]) => record);

  if (flatRecords.length > 0) {
    for (const record of flatRecords) {
      const language = String(record.language || 'en').toLowerCase();
      const parsedTime = record.answeredAt ? new Date(record.answeredAt).getTime() : NaN;
      const answeredAt = Number.isFinite(parsedTime) ? parsedTime : 0;
      (record.items || []).forEach((item, itemIndex) => {
        const questionMemory = getQuestionMemory(exactMemory, item.prompt, language);
        const matchingHistory = readHistory(questionMemory || null).filter(
          (event) => event.answerId === makeAnswerId(item.choice),
        );
        const autoUseCount = matchingHistory.reduce((total, event) => total + (event.autoUseCount || 0), 0);
        const latestAutoUseAt = matchingHistory.reduce<number | undefined>((latest, event) => {
          if (event.lastAutoUsedAt == null) return latest;
          return latest == null ? event.lastAutoUsedAt : Math.max(latest, event.lastAutoUsedAt);
        }, undefined);
        const contextLabel = deriveContextLabelFromFlatRecord(record, item, itemIndex, myTalks);
        const contextKey = contextLabel || '';
        pushVariant(item.prompt, {
          questionId: item.questionId,
          ...(item.questionContentId ? { questionContentId: item.questionContentId } : {}),
          contextKey,
          contextLabel,
          talkId: record.talkId,
          talkTitle: record.title,
          talkType: String(record.type || 'flow').toLowerCase(),
          ...(item.booleanTag !== undefined ? { booleanTag: item.booleanTag } : {}),
          choice: item.choice,
          answerId: item.answerId,
          ...(item.mode ? { mode: item.mode } : {}),
          answeredAt,
          outcome: record.outcome === 'match' ? 'match' : 'mismatch',
          // Answers saved before starter tags lost their sender still name the starter source.
          senderIds: (record.senderIds || []).filter((id) => id !== STARTER_TAGS_SOURCE_ID),
          language,
          ...(record.locationRadiusMiles != null ? { locationRadiusMiles: record.locationRadiusMiles } : {}),
          chatbotGenerated: item.mode === 'auto' || item.mode === 'permanent',
          ...(record.answeredBy === 'chatbot' ? { answeredByChatbot: true } : {}),
          autoUseCount,
          ...(latestAutoUseAt != null ? { latestAutoUseAt } : {}),
        });
      });
    }
  } else {
    // Legacy fallback: no flat history at all yet — derive groups from myTalks entries.
    Object.entries(myTalks)
      .filter(([, talk]) => talk?.role === 'answered' || talk?.role === 'copied')
      .forEach(([talkId, talk]) => {
        const completedAnswers = Array.isArray(talk.completedAnswers) ? talk.completedAnswers : [];
        // Legacy row timestamps describe the Talk, not necessarily when this answer was given.
        const answeredAt = 0;
        const variants = buildAnswerItemModels(
          talk.fullTalk,
          completedAnswers,
          talkId,
          talk.title,
          talk.outcome === 'match' ? 'match' : 'mismatch',
          answeredAt,
          talk.senders || [],
          talk.locationRadiusMiles,
          exactMemory,
        );
        variants.forEach((variant, index) => {
          const question = (talk.fullTalk?.questions || [])[index];
          pushVariant(String(question?.text || talk.title), variant);
        });
      });
  }

  const result = Array.from(groups.values());
  result.forEach((group) => {
    group.variants.sort((a, b) => b.answeredAt - a.answeredAt);
    // The group's questionId/prompt should reflect its most recently answered variant, not
    // whichever variant happened to create the group first during insertion.
    group.questionId = group.variants[0].questionId;
  });
  result.sort((a, b) => b.variants[0].answeredAt - a.variants[0].answeredAt);
  return result;
}

function distinctContextKeys(group: AnswerQuestionGroup): string[] {
  const keys = new Set<string>();
  group.variants.forEach((variant) => {
    if (variant.contextKey) keys.add(variant.contextKey);
  });
  return Array.from(keys);
}

/** One variant per distinct context key (most recent instance of each), for the row's
 *  per-context lines. A context-free answer keeps its own line beside the others. */
function contextVariantsFor(group: AnswerQuestionGroup): AnswerVariant[] {
  const seen = new Map<string, AnswerVariant>();
  group.variants.forEach((variant) => {
    if (!seen.has(variant.contextKey)) seen.set(variant.contextKey, variant);
  });
  return Array.from(seen.values());
}

function buildSearchText(group: AnswerQuestionGroup, deps: Pick<AnswersViewDeps, 'formatLanguage'>): string {
  return [
    group.prompt,
    ...group.variants.flatMap((variant) => [
      variant.talkTitle,
      variant.talkType,
      variant.choice,
      variant.contextLabel,
      deps.formatLanguage(variant.language),
      variant.outcome,
    ]),
  ].join(' ').toLowerCase();
}

/** docs/TODO.md §LL.2 follow-up: groups no longer partition by `kind` (question identity is
 *  text-only now — see `AnswerQuestionGroup`'s doc comment), so a group can mix an ordinary
 *  question variant with a boolean tag variant. `variant.booleanTag === true` is therefore the
 *  sole, per-variant signal for the Checked/Unchecked translation — an ordinary question's
 *  `choice` might coincidentally BE the literal string "Checked" and must never be translated,
 *  and `booleanTag` is only ever set `true`/`false` for an actual tag-kind answer (see
 *  `saveFlatAnswerHistoryRecord`, ui-manager.ts). Absent (an ordinary question, or history
 *  predating this field) always means "show the raw text," never "assume boolean." */
function formatChoiceForDisplay(variant: AnswerVariant, deps: Pick<AnswersViewDeps, 'text'>): string {
  return variant.booleanTag === true
    ? deps.text(variant.choice === 'Checked' ? 'meChecked' : 'meUnchecked')
    : variant.choice;
}


/**
 * The source Talk at that question. "No senders" (a Talk I authored myself) opens that Talk's
 * Talks-tab responses list instead.
 */
function openAnswerTalk(row: HTMLElement, deps: AnswersViewDeps | null): void {
  const talkId = row.dataset.talkId || '';
  if (!deps || !talkId) return;
  // A Talk I hold (one I answered, my own self-answered one included) opens as my answer. Only a
  // row with neither senders nor the Talk opens its replies. Deciding by the Talk, not only by the
  // row's senders, keeps 💬 the same across the row's two draws: from myTalks (an own Talk lists no
  // senders) and from the answer history, which names them (05-talks-edit, 2026-11-18).
  const holdsTalk = !!deps.getMyTalks()[talkId]?.fullTalk;
  if (!holdsTalk && row.dataset.hasSenders !== '1' && deps.openTalkResponses) deps.openTalkResponses(talkId, row.dataset.talkTitle || '');
  else deps.showTalkDetail(talkId, row.dataset.answerQuestionId || undefined);
}

/**
 * Me rows carry no buttons: a long-press selects a row, and the AppBar's 📌 Pin, ✕ Pass · ♡ Like
 * (tags) and 💬 Talk act on it (`list-row-selection.ts`). Created once; actions read the latest
 * render's deps.
 */
let answersRowSelection: RowSelection | null = null;
let selectionDeps: AnswersViewDeps | null = null;
let recentAnswersOpen = false;
const rowTalkIds = (row: HTMLElement): string[] => (row.dataset.talkIds || row.dataset.talkId || '').split(' ').filter(Boolean);

function answersSelection(deps: AnswersViewDeps): RowSelection {
  selectionDeps = deps;
  answersRowSelection ??= createRowSelection({
    list: '#answers-list',
    row: '.answer-talk-item',
    key: (row) => row.dataset.pinId || row.dataset.questionId || '',
    actions: [
      {
        buttonId: 'me-pin-btn',
        applies: (row) => !!row.dataset.pinId,
        run: (row) => {
          toggleListItemPin('answers', row.dataset.pinId!);
          if (selectionDeps) displayAnswersList(selectionDeps);
        },
      },
      // A tag can be answered again: ♡ Like a passed one, ✕ Pass a liked one (not one I created).
      {
        buttonId: 'me-like-btn',
        applies: (row) => row.dataset.tagState === 'unchecked' && !!selectionDeps?.answerTag,
        run: (row) => selectionDeps?.answerTag?.(row.dataset.talkId || '', true),
      },
      {
        buttonId: 'me-pass-btn',
        applies: (row) => row.dataset.tagState === 'checked' && !!selectionDeps?.answerTag
          && selectionDeps.getMyTalks()[row.dataset.talkId || '']?.role !== 'created',
        run: (row) => selectionDeps?.answerTag?.(row.dataset.talkId || '', false),
      },
      {
        buttonId: 'me-delete-answer-btn',
        applies: (row) => !!selectionDeps?.deleteAnswers
          && answerTalksToDelete(rowTalkIds(row), selectionDeps.getMyTalks()).length > 0,
        run: (row) => selectionDeps?.deleteAnswers?.(answerTalksToDelete(rowTalkIds(row), selectionDeps.getMyTalks())),
      },
      {
        buttonId: 'me-talk-btn',
        applies: (row) => !!row.dataset.talkId,
        run: (row) => openAnswerTalk(row, selectionDeps),
      },
    ],
  });
  return answersRowSelection;
}

const drawnParts = new WeakMap<Element, string>();

/** Fills a part of the page if its HTML differs from what it was last filled with. */
function setPart(container: HTMLElement, selector: string, html: string): boolean {
  const part = container.querySelector(selector);
  if (!part || drawnParts.get(part) === html) return false;
  part.innerHTML = html;
  drawnParts.set(part, html);
  return true;
}

export function displayAnswersList(deps: AnswersViewDeps): void {
  bindGraphLinks();
  const container = document.getElementById('answers-content');
  if (!container) return;
  const renderSeq = ++answersRenderSeq;
  // The graph's answers are read after drawing; a change draws the list again.
  void refreshGraphAnswerHistory().then((changed) => {
    if (changed && renderSeq === answersRenderSeq && document.getElementById('answers-content')) displayAnswersList(deps);
  }, () => undefined);
  const redrawRecent = () => {
    if (renderSeq === answersRenderSeq && document.getElementById('answers-content')) displayAnswersList(deps);
  };
  startGraphRecentBackfill(redrawRecent);
  void refreshGraphRecentAnswers().then((changed) => { if (changed) redrawRecent(); }, () => undefined);

  // docs/TODO.md §LL.2 follow-up: delegated on document.body (not #answers-content) so `deps`
  // stashed on the container and read at click time (not closed over at bind time) always
  // reflects whichever render pass most recently ran.
  (container as unknown as { __answersDeps?: AnswersViewDeps }).__answersDeps = deps;
  if (document.body.dataset.answersClickBound !== '1') {
    document.body.dataset.answersClickBound = '1';
    document.body.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (!target.closest('#answers-content')) return;
      const liveContainer = document.getElementById('answers-content');
      const currentDeps = (liveContainer as unknown as { __answersDeps?: AnswersViewDeps } | null)?.__answersDeps;
      if (!currentDeps) return;

      // A row is a link through the graph (owner design 2026-10-25): it opens Contacts narrowed to
      // the people who exchanged this question with me (for a tag, who like it), the most recent
      // first. A question nobody asked me about stays alone. Its Talk opens from the AppBar's 💬.
      const row = target.closest('.answer-talk-item') as HTMLElement | null;
      if (row && Number(row.dataset.peopleCount || 0) > 0) {
        const topic = row.dataset.topic || '';
        openContactsTopic(topic, { label: topic, talkIds: (row.dataset.talkIds || '').split(' ').filter(Boolean), isTag: !!row.dataset.tagState });
      }
    });
  }

  // Spec §3.1 FR-UM-9 / §13.7.1: pinned identity header — StageName + headshot, not part of
  // the scrolling/sectioned answer list below it, same component data the profile editor shows.
  const identity = deps.getCurrentIdentity?.();
  const identityHeaderHtml = identity
    ? `
      <div class="me-identity-header" data-testid="me-identity-header" style="display:flex;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid var(--border);">
        <div class="user-avatar" style="width:48px;height:48px;font-size:1.2em;flex-shrink:0;">
          ${avatarInnerHtml(identity.headshot, identity.stageName.charAt(0).toUpperCase(), deps.escapeHtml)}
        </div>
        <div style="font-weight:600;font-size:1.05em;" data-testid="me-identity-stage-name">${deps.escapeHtml(identity.stageName)}</div>
      </div>
    `
    : '';

  const groupsByCurrentSort = buildQuestionGroups(deps);
  const groups = pinnedFirst(groupsByCurrentSort, 'answers', (group) => normalizeTagText(group.prompt));
  const pinnedAnswerIds = getPinnedIds('answers');
  const recentByTalk = new Map<string, { record: ReturnType<NonNullable<AnswersViewDeps['getFlatAnswerHistory']>>[string]; when: number }>();
  const indexedRecent = graphRecentAnswerRecords();
  const recentCandidates = indexedRecent === null
    ? Object.values(deps.getFlatAnswerHistory?.() ?? {})
    : [...indexedRecent.filter((record) => !answerTalkIsPendingRemoval(record.talkId)), ...pendingRecentAnswerRecords()];
  for (const record of recentCandidates) {
    if (!record.talkId || record.supportMessage || record.supportChannel || !record.items?.length) continue;
    const parsed = record.answeredAt ? Date.parse(record.answeredAt) : NaN;
    const when = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    const prior = recentByTalk.get(record.talkId);
    if (!prior || when > prior.when) recentByTalk.set(record.talkId, { record, when });
  }
  const recentAnswers = [...recentByTalk.values()].sort((a, b) => b.when - a.when || a.record.talkId.localeCompare(b.record.talkId)).slice(0, 50);

  // Nothing answered yet reads the same before and after the recent-answer index loads (an empty
  // loaded index used to show the filter panel with "no choices match", a race on a new user).
  if (groups.length === 0 && recentAnswers.length === 0 && !indexedRecent?.length) {
    container.innerHTML = `
      ${identityHeaderHtml}
      <div style="padding: 20px; text-align: center; color: #999;">
        <p>${deps.text('meNoAnswers')}</p>
      </div>
    `;
    deps.onRowsRendered?.();
    return;
  }

  // docs/TODO.md §LL.2 follow-up: one flat list, no per-talk sections — every distinct question
  // (by text) is listed exactly once, newest-first (groups is already sorted that way).
  // The page stays and each part changes only when its content did, so a redraw while I read or tap
  // moves nothing (UI-6): rows that did not change keep their elements.
  if (!container.querySelector('#answers-list')) {
    container.innerHTML = `
      <div id="answers-identity"></div>
      <div class="answers-view-inner" style="padding: 16px; max-width: min(980px, 96%); margin: 0 auto;">
        <div id="answers-list" class="answers-list" style="display: flex; flex-direction: column; gap: 10px;"></div>
        <div id="answers-recent"></div>
      </div>`;
  }
  setPart(container, '#answers-identity', identityHeaderHtml);
  if (setPart(container, '#answers-recent', `${recentAnswers.length || indexedRecent !== null ? `<details id="recent-answers-by-talk" data-testid="recent-answers-by-talk" data-source="${indexedRecent === null ? 'history' : 'graph'}"${recentAnswersOpen ? ' open' : ''} style="margin-top:14px;">
        <summary>${deps.escapeHtml(deps.text('meRecentAnswersByTalk'))}</summary>
        <p>${deps.escapeHtml(deps.text('meRecentAnswersScope'))}</p>
        <ol>${recentAnswers.map(({ record, when }) => `<li data-testid="recent-answer-talk"><strong class="graph-link recent-answer-link" ${graphOpenAttrs({ to: 'talks', label: `💬 ${record.title || deps.text('talksIncomingFallback')}`, talkIds: [record.talkId] })}>${deps.escapeHtml(record.title || deps.text('talksIncomingFallback'))}</strong> · ${deps.escapeHtml(when ? new Date(when).toLocaleString() : deps.text('meAnswerTimeUnknown'))}<ul>${record.items.map((item) => `<li>${deps.escapeHtml(item.prompt)}: ${deps.escapeHtml(item.choice)}</li>`).join('')}</ul></li>`).join('')}</ol>
      </details>` : ''}`)) {
    container.querySelector<HTMLDetailsElement>('#recent-answers-by-talk')?.addEventListener('toggle', (event) => {
      recentAnswersOpen = (event.currentTarget as HTMLDetailsElement).open;
    });
  }

  {
    // docs/TODO.md §LL.2 follow-up: one uniform row per question — no more checkbox-pill vs
    // Q&A-line split, no expand-in-place metadata card. A context-free question shows its one
    // most-recent answer inline; a question with 2+ distinct contexts shows the prompt once with
    // an indented, independently-clickable line per context. Clicking any answer jumps straight
    // to its source talk at that question (the click handler above) — no talk metadata (date,
    // outcome, senders, language, chatbot use) is shown on this page at all.
    // Answered automatically by the chatbot: a 🤖 mark next to the answer is the user's record of
    // it. The row is not tinted: the answer is still the user's own (owner feedback 2026-10-25).
    const chatbotMark = (variant: AnswerVariant): string => variant.answeredByChatbot
      ? ` <span class="answer-chatbot-mark" data-testid="answer-answered-by-chatbot" title="${deps.escapeHtml(deps.text('talksAnsweredByChatbot'))}">🤖</span>`
      : '';
    const renderAnswerLine = (variant: AnswerVariant, indent: boolean): string => {
      const hasSenders = variant.senderIds.length > 0;
      const contextSuffix = variant.contextLabel
        ? ` <span style="color:var(--text-tertiary);font-size:0.85em;">(${deps.escapeHtml(variant.contextLabel.replace(/→/g, ' -> '))})</span>`
        : '';
      // No pointer of its own: the line has no action (its old jump is gone); the row is the link,
      // and shows a pointer only when it opens someone (phone-path/10 tapped a dead line).
      return `
        <span style="${indent ? 'display:block;padding:2px 0;' : 'display:inline;'}">
          <span class="answer-context-jump" data-talk-id="${deps.escapeHtml(variant.talkId)}" data-talk-title="${deps.escapeHtml(variant.talkTitle)}" data-question-id="${deps.escapeHtml(variant.questionId)}" data-has-senders="${hasSenders ? '1' : '0'}">
            → ${deps.escapeHtml(formatChoiceForDisplay(variant, deps))}${chatbotMark(variant)}${contextSuffix}
          </span>
        </span>`;
    };

    const rowTalks = deps.getMyTalks();
    const renderQuestionRow = (group: AnswerQuestionGroup): string => {
      const pinKey = normalizeTagText(group.prompt);
      const pinned = pinnedAnswerIds.has(pinKey);
      const pinLabel = deps.text(pinned ? 'unpinItem' : 'pinItem');
      const primary = group.variants[0];
      const rowVariants = distinctContextKeys(group).length > 0 ? contextVariantsFor(group) : [primary];
      const talkTypes = Array.from(new Set(group.variants.map((v) => v.talkType)));
      const talkIds = Array.from(new Set(group.variants.map((v) => v.talkId)));
      const searchText = buildSearchText(group, deps);
      // Preserved for the top filter bar (ui-manager.ts's applyMeAnswerFilter) — computed from
      // the most-recent variant, same rule renderTagRow used to apply.
      const tagState = primary.booleanTag === true ? (primary.choice === 'Checked' ? 'checked' : 'unchecked') : '';
      // A tag is a short question answered publicly: no mark when liked, ✕ when passed (UI-10).
      // Who exchanged this question with me (for a tag, who like it), the most recent first, and the
      // Talks that asked it: the two ways a row leads through the graph (graph-focus.ts).
      const people = peopleForTopic({ talkIds, isTag: tagState !== '' });
      // One line for the answer (UI-14): at its end 👥 people, 💬 its Talks, a Place
      // that is not Nearby, and a short time. The full time is the hover text.
      const linksHtml = peopleLinkHtml(group.prompt, people.length, deps, talkIds, tagState !== '')
        + talksLinkHtml(group.prompt, talkIds, deps)
        + placeLinkHtml(placesOf({ talkIds }).filter((place) => !isNearbyRoomId(place.roomId)), deps);
      const fullTime = primary.answeredAt > 0 ? new Date(primary.answeredAt).toLocaleString() : deps.text('meAnswerTimeUnknown');
      const talkTitle = primary.talkTitle || deps.text('talksIncomingFallback');
      const endHtml = `<span class="answer-end">${linksHtml}<span class="answer-recent-context" title="${deps.escapeHtml(`${talkTitle} · ${fullTime}`)}">${deps.escapeHtml(shortWhen(primary.answeredAt))}</span></span>`;
      // The Talk is named only where its title says more than the question does.
      const sameTitle = tagState !== '' || normalizeTagText(talkTitle) === normalizeTagText(group.prompt);
      const titleHtml = sameTitle ? '' : `<span class="answer-talk-title" data-drop="1"> · ${deps.escapeHtml(talkTitle)}</span>`;
      const line = (mainHtml: string, attrs = '', className = ''): string =>
        `<div class="qa-line answer-line${className}"${attrs}><span class="answer-main${className === ' is-answer' ? '' : ' one-line'}">${mainHtml}</span>${endHtml}</div>`;
      // A Pair tag keeps its two halves here too: the question on the left, my answer on the right.
      const isPair = talkTypes.includes('tag') && rowVariants.length === 1 && primary.booleanTag === false && primary.outcome === 'match';
      const bodyHtml = isPair
        ? line(`${pairHalvesHtml({ counterpartTag: group.prompt, authorTag: formatChoiceForDisplay(primary, deps) })}${chatbotMark(primary)}`,
          ` data-talk-id="${deps.escapeHtml(primary.talkId)}" data-question-id="${deps.escapeHtml(primary.questionId)}"`, ' qa-question answer-context-jump')
        : tagState
        ? line(tagFaceHtml({ state: tagState === 'checked' ? 'liked' : 'passed', text: tagText(primary.talkTitle, group.prompt), topic: group.prompt, people: 0 }, deps), '', ' qa-question')
        : rowVariants.length === 1
        ? `<div class="qa-question">${deps.escapeHtml(group.prompt)}</div>${line(`${renderAnswerLine(rowVariants[0], false)}${titleHtml}`, '', ' is-answer')}`
        : `<div class="qa-question">${deps.escapeHtml(group.prompt)}</div>
          <div class="qa-context-list" style="margin-left:14px;">
            ${rowVariants.map((v) => renderAnswerLine(v, true)).join('')}
          </div>
          ${line(sameTitle ? '' : `<span class="answer-talk-title">${deps.escapeHtml(talkTitle)}</span>`)}`;
      return `
        <div class="answer-question-item answer-talk-item${primary.answeredByChatbot ? ' answer-answered-by-chatbot' : ''}${talkTypes.includes('tag') && talkIds.some((id) => talkPairTagLabel(rowTalks[id])) ? ' talk-type-pair' : ''} ${talkTypes.map((t) => `talk-type-${deps.escapeHtml(t)}`).join(' ')}" data-question-id="${deps.escapeHtml(group.questionId)}" data-pin-id="${deps.escapeHtml(pinKey)}" data-talk-type="${deps.escapeHtml(talkTypes.join(' '))}" data-talk-ids="${deps.escapeHtml(talkIds.join(' '))}" data-tag-state="${tagState}" data-outcome="${deps.escapeHtml(primary.outcome)}" data-answered-at="${primary.answeredAt}" data-chatbot-use-count="${group.variants.reduce((t, v) => t + v.autoUseCount, 0)}" data-chatbot-last-used-at="${Math.max(0, ...group.variants.map((v) => v.latestAutoUseAt || 0))}" data-answer-text="${deps.escapeHtml(primary.choice.toLowerCase())}" data-search-text="${deps.escapeHtml(searchText)}" data-context-count="${rowVariants.length}" data-talk-id="${deps.escapeHtml(primary.talkId)}" data-talk-title="${deps.escapeHtml(primary.talkTitle)}" data-answer-question-id="${deps.escapeHtml(primary.questionId)}" data-has-senders="${primary.senderIds.length > 0 ? '1' : '0'}" data-people-count="${people.length}" data-topic="${deps.escapeHtml(group.prompt)}" style="display: flex;flex-direction:column;gap:2px;padding:10px 14px;border:1px solid var(--border);border-radius:10px;background:var(--surface);${people.length > 0 ? 'cursor:pointer;' : ''}">
          ${pinned ? `<span class="list-pin-badge" data-testid="answer-pin-badge" role="img" title="${deps.escapeHtml(pinLabel)}" aria-label="${deps.escapeHtml(pinLabel)}">📌</span>` : ''}
          ${bodyHtml}
        </div>
      `;
    };

    const listEl = document.getElementById('answers-list');
    const selection = answersSelection(deps);
    const onRowsRendered = (): void => {
      selection.reapply();
      deps.onRowsRendered?.();
    };
    if (listEl) {
      renderRowsKeyed(listEl, groups, {
        firstChunkSize: ANSWERS_FIRST_CHUNK_SIZE,
        renderRow: renderQuestionRow,
        isStale: () => renderSeq !== answersRenderSeq,
        onFirstChunkRendered: onRowsRendered,
        onRemainderRendered: onRowsRendered,
      });
    }
    selection.reapply();
  }
}

/**
 * Applies every Me-tab Answers filter/sort control (talk-type checkboxes, §LL.2 tag-state
 * checkboxes, free-text search, answer-text search, outcome, date range) and re-sorts the
 * already-rendered `.answer-talk-item` rows in place, toggling an empty-state placeholder
 * when nothing matches. Reads its own filter-control values directly from the DOM.
 */
export function applyMeAnswerFilter(t: (key: UiTranslationKey) => string): void {
  // A person page or a Talks tag (graph-focus.ts) shows only its answers, whatever the filters say.
  const focus = getMeFocus();
  syncFocusChip('me-focus-chip', focus?.label ?? null, t, () => { clearMeFocus(); applyMeAnswerFilter(t); });
  const activeTypes = Array.from(document.querySelectorAll<HTMLInputElement>('.me-talk-type-checkbox:checked'))
    .map((checkbox) => checkbox.value.toLowerCase())
    .filter(Boolean);
  const allowedTagStates = Array.from(document.querySelectorAll<HTMLInputElement>('.me-tag-state-checkbox:checked'))
    .map((checkbox) => checkbox.value);
  const query = ((document.getElementById('answers-search-input') as HTMLInputElement | null)?.value || '').trim().toLowerCase();
  const outcome = (document.getElementById('me-outcome-filter') as HTMLSelectElement | null)?.value || 'all';
  const sort = (document.getElementById('me-answer-sort') as HTMLSelectElement | null)?.value || 'answered-desc';
  const answerQuery = ((document.getElementById('me-answer-filter') as HTMLInputElement | null)?.value || '').trim().toLowerCase();
  const fromDate = (document.getElementById('me-answer-date-from') as HTMLInputElement | null)?.value || '';
  const toDate = (document.getElementById('me-answer-date-to') as HTMLInputElement | null)?.value || '';
  const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : Number.NEGATIVE_INFINITY;
  const toMs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY;
  let visibleCount = 0;

  document.querySelectorAll<HTMLElement>('#answers-content .answer-talk-item').forEach((item) => {
    // A merged row can carry more than one contributing talk type (data-talk-type is a
    // space-separated set) since the same question may have been asked via several talk
    // types — matches if ANY contributing type is active, rather than requiring one exact type.
    const talkTypes = String(item.dataset.talkType || 'flow').toLowerCase().split(' ').filter(Boolean);
    const tagState = String(item.dataset.tagState || '');
    // docs/TODO.md §LL.2 follow-up: rows no longer have a distinct checkbox-pill CSS class —
    // whether this row's most-recent variant is a boolean (Checked/Unchecked) tag is now
    // carried directly in data-tag-state itself (non-empty only for that case; see
    // renderQuestionRow, answers-view.ts).
    const isTagRow = tagState !== '';
    const matchesType = activeTypes.length === 0 ? false : talkTypes.some((type) => activeTypes.includes(type));
    const matchesTagState = !isTagRow || allowedTagStates.includes(tagState);
    const matchesQuery = !query || String(item.dataset.searchText || '').toLowerCase().includes(query);
    const answeredAt = Number(item.dataset.answeredAt || 0);
    const matchesAnswer = !answerQuery || String(item.dataset.answerText || '').includes(answerQuery);
    const matchesDate = answeredAt >= fromMs && answeredAt <= toMs;
    const visible = focus
      ? String(item.dataset.talkIds || '').split(' ').some((talkId) => focus.talkIds.includes(talkId))
      : matchesType && matchesTagState && matchesQuery && matchesAnswer && matchesDate
        && (outcome === 'all' || item.dataset.outcome === outcome);
    item.style.display = visible ? 'flex' : 'none';
    if (visible) visibleCount += 1;
  });

  const list = document.getElementById('answers-list');
  let empty = document.getElementById('answers-filter-empty');
  if (list && !empty) {
    empty = document.createElement('div');
    empty.id = 'answers-filter-empty';
    empty.style.cssText = 'display:none;padding:20px;text-align:center;color:var(--text-tertiary);border:1px dashed var(--border-strong);border-radius:8px;background:var(--bg-subtle);';
    empty.textContent = t('meNoMatchingAnswers');
    list.appendChild(empty);
  }
  if (list) {
    const pinnedAnswerIds = getPinnedIds('answers');
    const rank = (item: HTMLElement): number => {
      if (sort === 'answered-asc') return Number(item.dataset.answeredAt || 0);
      if (sort === 'chatbot-recent') return -Number(item.dataset.chatbotLastUsedAt || 0);
      if (sort === 'chatbot-count') return -Number(item.dataset.chatbotUseCount || 0);
      return -Number(item.dataset.answeredAt || 0);
    };
    // docs/TODO.md §LL.2 follow-up: rows live directly under the single flat `#answers-list`
    // now (no more per-talk section containers) — sort them all together.
    const rows = Array.from(list.querySelectorAll<HTMLElement>('.answer-talk-item'));
    const sorted = [...rows].sort((a, b) => {
      const aPinned = pinnedAnswerIds.has(String(a.dataset.pinId || ''));
      const bPinned = pinnedAnswerIds.has(String(b.dataset.pinId || ''));
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      return rank(a) - rank(b);
    });
    if (sorted.some((row, index) => row !== rows[index])) sorted.forEach((row) => list.appendChild(row));
  }
  syncFilterSummary('me', t(visibleCount === 1 ? 'meAnswerCountOne' : 'meAnswerCount').replace('{count}', String(visibleCount)), t);
  if (empty) empty.style.display = visibleCount === 0 && document.querySelector('#answers-content .answer-talk-item') ? 'block' : 'none';
}
