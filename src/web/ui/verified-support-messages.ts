import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import {
  verifyTechSupportGreeting,
  TECHSUPPORT_GREETING_TEMPLATES,
  verifySupportAck,
  TECHSUPPORT_SUPPORT_ACK_TEMPLATES,
  verifyOnboardingTips,
  TECHSUPPORT_ONBOARDING_TIPS_TEMPLATES,
  type GreetingLocale,
  type SupportAckLocale,
  type OnboardingTipsLocale,
} from '../../shared/techsupport-greeting';
import { verifyFaqEntry } from '../../shared/techsupport-faq-entry';
import { readSeedFaqBundle } from '../services/techsupport-faq-cache';
import { fetchGrantFromCache } from '../services/techsupport-delegate-cache';
import { readCachedRecoveryAnchor } from '../services/techsupport-recovery-cache';

/**
 * K2 (docs/TODO.md): authenticity check for a *stored* TechSupport greeting record —
 * defends against tampering after the write-time verification in
 * `ensureSupportBootstrapForCurrentUser` (a corrupted downstream write, e.g. from a
 * compromised peer or a bug, must never render as if it were genuine). Re-derives the
 * template from the client's own compiled copy (never trusts a stored template string),
 * and additionally confirms the stored `text` is exactly what that verified template
 * renders to for the *current* user — closing the gap where `greetingSignature`/
 * `greetingLocale` are left untouched but `text` itself was altered after signing.
 *
 * K5 (docs/TODO.md): same discipline extended to two more TechSupport-authored,
 * locally-rendered message types — a FAQ auto-answer (`faqSignature`) and the new-question
 * ack (`ackSignature`) — plus legacy K2 "getting started" tips already stored before OPEN-32
 * (`tipSignature`, one signed bundle per locale covering the whole ordered list). New clients no
 * longer manufacture those tips, but old records must remain verifiable. All message types fail
 * closed (K2-3): a verify failure drops the message silently, no error toast, no
 * impersonated message rendered. Everything else passes through unchanged.
 */
export async function filterVerifiedSupportMessages(messages: any[], stageName: string): Promise<any[]> {
  const kept: any[] = [];
  for (const msg of messages) {
    const isGreeting =
      typeof msg?.id === 'string' &&
      msg.id.startsWith('support_welcome_') &&
      msg.senderId === TECHSUPPORT_ROOT_USER_ID &&
      !!msg.greetingSignature;
    const isFaqAnswer = msg.senderId === TECHSUPPORT_ROOT_USER_ID && !!msg.faqSignature;
    const isAck = msg.senderId === TECHSUPPORT_ROOT_USER_ID && !!msg.ackSignature;
    const isTip = msg.senderId === TECHSUPPORT_ROOT_USER_ID && !!msg.tipSignature;

    if (isFaqAnswer && typeof msg.faqEntryJson === 'string' && msg.faqEntryJson) {
      // docs/TODO.md OPEN-31: the message carries its OWN signed per-entry record, so this check
      // needs no cache at all — nothing to evict, nothing to race, and it works for a message
      // rendered long after the asker's device stopped caching that entry.
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(msg.faqEntryJson);
      } catch {
        parsed = null;
      }
      const verifiedEntry = await verifyFaqEntry(parsed, {
        fetchGrant: fetchGrantFromCache,
        recovery: readCachedRecoveryAnchor(),
      });
      if (!verifiedEntry) continue;
      if (verifiedEntry.authorPub !== msg.faqAuthorPub || verifiedEntry.signature !== msg.faqSignature) continue;
      if (verifiedEntry.questionKey !== msg.faqQuestionKey || verifiedEntry.answer !== String(msg.text || '')) continue;
      kept.push(msg);
      continue;
    }

    if (isFaqAnswer) {
      // Answered from the starter answers compiled into the app: exactly the signed list this
      // build carries, so an answer from another list never survives with a mismatched text.
      const seed = await readSeedFaqBundle();
      if (!seed || seed.authorPub !== msg.faqAuthorPub || seed.signature !== msg.faqSignature) continue;
      const entry = seed.entries.find((e) => e.questionKey === msg.faqQuestionKey);
      if (!entry || entry.answer !== String(msg.text || '')) continue;
      kept.push(msg);
      continue;
    }

    if (isAck) {
      const locale = msg.ackLocale as SupportAckLocale;
      const verified = await verifySupportAck({
        locale,
        template: TECHSUPPORT_SUPPORT_ACK_TEMPLATES[locale],
        authorPub: msg.ackAuthorPub,
        signature: msg.ackSignature,
      });
      if (!verified) continue;
      const expectedText = verified.template.replace('{name}', stageName);
      if (String(msg.text || '') !== expectedText) continue;
      kept.push(msg);
      continue;
    }

    if (isTip) {
      const locale = msg.tipLocale as OnboardingTipsLocale;
      const verified = await verifyOnboardingTips({
        locale,
        tips: TECHSUPPORT_ONBOARDING_TIPS_TEMPLATES[locale],
        authorPub: msg.tipAuthorPub,
        signature: msg.tipSignature,
      });
      if (!verified) continue;
      const expectedText = verified.tips[msg.tipIndex as number];
      if (expectedText === undefined || String(msg.text || '') !== expectedText) continue;
      kept.push(msg);
      continue;
    }

    if (!isGreeting) {
      kept.push(msg);
      continue;
    }
    const locale = msg.greetingLocale as GreetingLocale;
    const verified = await verifyTechSupportGreeting({
      locale,
      template: TECHSUPPORT_GREETING_TEMPLATES[locale],
      authorPub: msg.greetingAuthorPub,
      signature: msg.greetingSignature,
    });
    if (!verified) continue;
    const expectedText = verified.template.replace('{name}', stageName);
    if (String(msg.text || '') !== expectedText) continue;
    kept.push(msg);
  }
  return kept;
}
