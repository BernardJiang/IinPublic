import { canonicalDomainJson } from '../../core/domain-command-kernel';
import { portableSha256Hex } from '../../shared/portable-sha256';

/** Hash the JSON-persisted form, including Date serialization and array order. */
export function domainCommandId(kind: 'mailbox' | 'talk-delivery', value: unknown): string {
  return `${kind}-v2:${portableSha256Hex(canonicalDomainJson(JSON.parse(JSON.stringify(value))))}`;
}
