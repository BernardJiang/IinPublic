import type { Page } from '@playwright/test';

type HiddenAddressEvidence = { maskedHostCandidates: number; links: string[] };
type ProbeWindow = Window & { __hiddenBrowserAddress?: HiddenAddressEvidence };

/** Inject before app startup to exercise a browser offer with unresolvable mDNS host candidates. */
export function hideBrowserHostAddress(): void {
  const evidence: HiddenAddressEvidence = { maskedHostCandidates: 0, links: [] };
  (window as ProbeWindow).__hiddenBrowserAddress = evidence;
  const uuid = crypto.randomUUID.bind(crypto);
  // The lower user id initiates the offer. Give that role to the browser for this case.
  crypto.randomUUID = () => `00000000${uuid().slice(8)}` as ReturnType<typeof uuid>;
  const toJSON = RTCIceCandidate.prototype.toJSON;
  RTCIceCandidate.prototype.toJSON = function hidden(this: RTCIceCandidate) {
    const init = toJSON.call(this);
    const candidate = init.candidate?.replace(/^((?:\S+ ){4})\S+(.* typ host)/, (_match, prefix: string, rest: string) => {
      evidence.maskedHostCandidates += 1;
      return `${prefix}${uuid()}.local${rest}`;
    });
    return candidate === undefined ? init : { ...init, candidate };
  };
  const info = console.info.bind(console);
  console.info = (...args: unknown[]) => {
    if (String(args[0]).startsWith('[p2p]')) evidence.links.push(String(args[0]));
    info(...args);
  };
}

export async function hiddenBrowserAddressEvidence(page: Page): Promise<HiddenAddressEvidence> {
  return page.evaluate(() => (window as ProbeWindow).__hiddenBrowserAddress ?? { maskedHostCandidates: 0, links: [] });
}
