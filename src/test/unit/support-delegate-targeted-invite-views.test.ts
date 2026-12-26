/**
 * @jest-environment jsdom
 *
 * Targeted (remote) delegate invite UI — the redundant, no-proximity alternative to the
 * code/QR dialog: the master looks a user up, confirms name + fingerprint, then sends; the
 * candidate sees an Accept/Decline card in their own Settings.
 */
import { renderSupportDelegatesSection, type SupportDelegatesViewDeps } from '../../web/ui/support-delegates-view';
import { renderSupportDelegateOptInSection } from '../../web/ui/support-delegate-optin-view';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const text = (key: string) => key;

function delegatesDeps(overrides: Partial<SupportDelegatesViewDeps> = {}): SupportDelegatesViewDeps {
  return {
    escapeHtml: (s) => s,
    text: text as SupportDelegatesViewDeps['text'],
    tf: (key) => String(key),
    formatDate: () => 'date',
    onCreateInvite: () => null,
    onIssue: jest.fn(),
    onRevoke: jest.fn(),
    ...overrides,
  };
}

describe('the right to invite', () => {
  const grant = (over: Record<string, unknown>) => ({
    delegatePub: 'pub-lead', delegateUserId: 'lead', label: 'Lena', issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 20 * 86_400_000).toISOString(), revokedAt: null, masterPub: 'root', signature: 's', ...over,
  }) as any;
  const request = { requestId: 'r1', candidateUserId: 'bob', candidatePub: 'pub-bob', requestedAt: new Date().toISOString() } as any;
  const box = (id: string) => document.querySelector<HTMLInputElement>(`[data-testid="${id}"]`);
  beforeEach(() => { document.body.innerHTML = '<div id="support-delegates-section"></div>'; });

  it('the key holder gives it with an approval, or changes it later without moving the end', () => {
    const onIssue = jest.fn();
    const lead = grant({});
    const draw = () => renderSupportDelegatesSection(delegatesDeps({ onIssue }), [lead], [], [request]);
    draw();
    box('support-delegate-pending-may-invite')!.checked = true;
    draw();
    expect(box('support-delegate-pending-may-invite')!.checked).toBe(true);
    box('support-delegate-approve-btn')!.click();
    expect(onIssue).toHaveBeenLastCalledWith({ delegateUserId: 'bob', label: 'bob', ttlDays: 30, mayInvite: true });

    box('support-delegate-may-invite')!.click();
    expect(onIssue).toHaveBeenLastCalledWith({ delegateUserId: 'lead', label: 'Lena', ttlDays: 30, mayInvite: true, expiresAt: lead.expiresAt });
  });

  it('the key holder sees who invited whom, and who ended with them', () => {
    const own = grant({ mayInviteSince: new Date(Date.now() - 1000).toISOString() });
    const given = grant({ delegatePub: 'pub-bob', delegateUserId: 'bob', label: 'Bob', masterPub: 'pub-lead', viaJson: JSON.stringify(own), expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
    renderSupportDelegatesSection(delegatesDeps(), [own, given], []);
    const row = () => document.querySelector<HTMLElement>('.support-delegate-item[data-delegate-pub="pub-bob"]')!;
    expect(row().textContent).toContain('supportDelegatesStatusActive');
    expect(row().textContent).toContain('supportDelegatesInvitedBy');
    expect(row().querySelector('.support-delegate-may-invite, .support-delegate-renew-btn')).toBeNull();
    expect(row().querySelector('.support-delegate-revoke-btn')).not.toBeNull();

    renderSupportDelegatesSection(delegatesDeps(), [grant({ revokedAt: new Date().toISOString() }), given], []);
    expect(row().textContent).toContain('supportDelegatesStatusEnded');
  });

  it('a helper cannot pass the right on', () => {
    renderSupportDelegatesSection(delegatesDeps({ manages: 'own-helpers' }), [grant({ viaJson: '{}', masterPub: 'me' })], [], [request]);
    expect(box('support-delegate-pending-may-invite')).toBeNull();
    expect(box('support-delegate-may-invite')).toBeNull();
    expect(document.getElementById('support-delegates-section')!.textContent).toContain('supportDelegatesOwnHelp');
  });
});

describe('master: invite a user remotely', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="support-delegates-section"></div>';
  });

  it('requires a lookup confirmation before sending, and any edit invalidates it', async () => {
    const onPreviewInviteTarget = jest.fn().mockResolvedValue({ stageName: 'Bob', pub: 'pub-bob-xxxxxxxxxxxxxxxx' });
    const onSendTargetedInvite = jest.fn().mockResolvedValue('sent');
    renderSupportDelegatesSection(delegatesDeps({ knownUserIds: () => ['user-bob'], onPreviewInviteTarget, onSendTargetedInvite }), [], []);

    (document.getElementById('support-delegate-invite-user-btn') as HTMLButtonElement).click();
    const input = document.querySelector('[data-testid="support-delegate-targeted-userid"]') as HTMLInputElement;
    const send = document.querySelector('[data-testid="support-delegate-targeted-send"]') as HTMLButtonElement;
    const status = document.querySelector('[data-testid="support-delegate-targeted-status"]') as HTMLElement;
    expect(document.querySelectorAll('#support-delegate-targeted-suggestions option')).toHaveLength(1);
    expect(send.disabled).toBe(true);

    input.value = 'user-bob';
    (document.querySelector('[data-testid="support-delegate-targeted-lookup"]') as HTMLButtonElement).click();
    await flush();
    expect(onPreviewInviteTarget).toHaveBeenCalledWith('user-bob');
    expect(status.textContent).toContain('Bob');
    expect(send.disabled).toBe(false);

    input.value = 'user-eve';
    input.dispatchEvent(new Event('input'));
    expect(send.disabled).toBe(true);

    input.value = 'user-bob';
    (document.querySelector('[data-testid="support-delegate-targeted-lookup"]') as HTMLButtonElement).click();
    await flush();
    send.click();
    await flush();
    expect(onSendTargetedInvite).toHaveBeenCalledWith('user-bob');
    expect(status.textContent).toBe('supportDelegatesInviteSent');
  });

  it('reports an unknown user and keeps Send disabled', async () => {
    renderSupportDelegatesSection(delegatesDeps({
      onPreviewInviteTarget: jest.fn().mockResolvedValue(null),
      onSendTargetedInvite: jest.fn(),
    }), [], []);
    (document.getElementById('support-delegate-invite-user-btn') as HTMLButtonElement).click();
    (document.querySelector('[data-testid="support-delegate-targeted-userid"]') as HTMLInputElement).value = 'ghost';
    (document.querySelector('[data-testid="support-delegate-targeted-lookup"]') as HTMLButtonElement).click();
    await flush();
    expect(document.querySelector('[data-testid="support-delegate-targeted-status"]')?.textContent).toBe('supportDelegatesUnknownUser');
    expect((document.querySelector('[data-testid="support-delegate-targeted-send"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('hides the remote-invite button when no targeted hook is wired (code/QR path unchanged)', () => {
    renderSupportDelegatesSection(delegatesDeps(), [], []);
    expect(document.getElementById('support-delegate-invite-btn')).not.toBeNull();
    expect(document.getElementById('support-delegate-invite-user-btn')).toBeNull();
  });
});

describe('candidate: incoming targeted invite card', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="support-delegate-optin-section"></div>';
  });

  const base = {
    escapeHtml: (s: string) => s,
    text: text as any,
    eligible: false,
    label: '',
    optedIn: false,
    onToggle: jest.fn(),
    onSubmitInviteCode: jest.fn(),
  };

  it('shows Accept/Decline alongside the manual code entry and forwards the response', async () => {
    const onRespondToInvite = jest.fn().mockResolvedValue(null);
    renderSupportDelegateOptInSection({ ...base, incomingInvite: { expiresAt: 1 }, onRespondToInvite });
    expect(document.querySelector('[data-testid="support-delegate-targeted-invite"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="support-delegate-invite-code-input"]')).not.toBeNull();

    (document.querySelector('[data-testid="support-delegate-targeted-accept"]') as HTMLButtonElement).click();
    await flush();
    expect(onRespondToInvite).toHaveBeenCalledWith(true);
    expect(document.querySelector('[data-testid="support-delegate-invite-code-status"]')?.textContent).toBe('supportDelegateInviteEntryPending');
  });

  it('re-enables the buttons and shows the error when accepting fails', async () => {
    renderSupportDelegateOptInSection({ ...base, incomingInvite: { expiresAt: 1 }, onRespondToInvite: jest.fn().mockResolvedValue('expired') });
    const accept = document.querySelector('[data-testid="support-delegate-targeted-accept"]') as HTMLButtonElement;
    accept.click();
    await flush();
    expect(accept.disabled).toBe(false);
    expect(document.querySelector('[data-testid="support-delegate-invite-code-status"]')?.textContent).toBe('supportDelegateInviteErrorExpired');
  });

  it('renders no card without an invite', () => {
    renderSupportDelegateOptInSection(base);
    expect(document.querySelector('[data-testid="support-delegate-targeted-invite"]')).toBeNull();
  });
});

describe('delegates panel keeps typed approval details across refreshes', () => {
  it('a re-render does not reset a pending request label the operator is typing', () => {
    document.body.innerHTML = '<div id="support-delegates-section"></div>';
    const request = { requestId: 'req-1', candidateUserId: 'user-dana', candidatePub: 'pub-dana-xxxxxxxx', requestedAt: new Date().toISOString() } as any;
    const deps = {
      escapeHtml: (s: string) => s, text: ((k: string) => k) as any, tf: ((k: string) => k) as any,
      formatDate: () => 'd', onCreateInvite: () => null, onIssue: jest.fn(), onRevoke: jest.fn(),
    };
    renderSupportDelegatesSection(deps, [], [], [request]);
    const label = () => document.querySelector('[data-testid="support-delegate-pending-label"]') as HTMLInputElement;
    label().value = "Dana's laptop";
    label().focus();

    renderSupportDelegatesSection(deps, [], [], [request]); // periodic refresh
    expect(label().value).toBe("Dana's laptop");
    expect(document.activeElement).toBe(label());

    (document.querySelector('[data-testid="support-delegate-approve-btn"]') as HTMLButtonElement).click();
    expect(deps.onIssue).toHaveBeenCalledWith(expect.objectContaining({ label: "Dana's laptop" }));
  });
});
