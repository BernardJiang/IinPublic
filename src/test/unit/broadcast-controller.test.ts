/** @jest-environment jsdom */

import { createBroadcastController, type BroadcastControllerDeps } from '../../web/ui/broadcast-controller';
import {
  getUnsentBroadcastTalkIds,
  getUnsentBroadcastTalkIdsForReceiver,
  getUnsentBroadcastTalkReceiverIds,
} from '../../web/ui/broadcast-delivery-selection';

jest.mock('../../web/ui/broadcast-delivery-selection', () => ({
  getUnsentBroadcastTalkIds: jest.fn(),
  getUnsentBroadcastTalkIdsForReceiver: jest.fn(),
  getUnsentBroadcastTalkReceiverIds: jest.fn(),
}));

const unsent = getUnsentBroadcastTalkIds as jest.MockedFunction<typeof getUnsentBroadcastTalkIds>;
const unsentForReceiver = getUnsentBroadcastTalkIdsForReceiver as jest.MockedFunction<typeof getUnsentBroadcastTalkIdsForReceiver>;
const receiversByTalk = getUnsentBroadcastTalkReceiverIds as jest.MockedFunction<typeof getUnsentBroadcastTalkReceiverIds>;

function makeDeps(overrides: Partial<BroadcastControllerDeps> = {}): BroadcastControllerDeps {
  return {
    getCurrentChatroom: () => 'global',
    setCurrentChatroom: jest.fn(),
    getCurrentUserId: () => 'self',
    getCurrentChatroomMembers: () => [],
    getKnownPeople: () => [],
    getBlockedUserIds: () => [],
    getBroadcastableTalkIds: () => ['talk-1'],
    getGroupSendableTalkIds: () => ['talk-1'],
    getMyTalks: () => ({ 'talk-1': { title: 'First talk' } }),
    getPeerName: (userId) => userId,
    showNotification: jest.fn(),
    showTalkEditorDialog: jest.fn(),
    emit: jest.fn(),
    t: (key) => String(key),
    tf: (key, vars) => `${String(key)}:${vars.count}`,
    ...overrides,
  };
}

describe('broadcast controller', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    jest.clearAllMocks();
    unsent.mockReturnValue(['talk-1']);
    unsentForReceiver.mockReturnValue(['talk-1']);
    receiversByTalk.mockReturnValue({ 'talk-1': ['peer-1'] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('deduplicates current and rendered roster peers and excludes the current user', () => {
    document.body.innerHTML = `<div id="chatroom-members-list">
      <div class="chatroom-member-item" data-user-id="peer-1" data-stage-name="Peer"></div>
      <div class="chatroom-member-item" data-user-id="self"></div>
    </div>`;
    const controller = createBroadcastController(makeDeps({
      getCurrentChatroomMembers: () => [
        { userId: 'peer-1', stageName: 'Peer' },
        { userId: 'peer-2', stageName: 'Second' },
      ],
    }));

    expect(controller.getPendingBroadcastTalkIds()).toEqual(['talk-1']);
    expect(unsent).toHaveBeenCalledWith(['peer-1', 'peer-2']);
  });

  it('catches up each late member with only that peer pending batch', () => {
    unsentForReceiver.mockImplementation((userId) => userId === 'peer-1' ? ['talk-1'] : []);
    const emit = jest.fn();
    const controller = createBroadcastController(makeDeps({ emit }));

    controller.broadcastPendingTalksToMembers([
      { userId: 'peer-1', stageName: 'One' },
      { userId: 'peer-2', stageName: 'Two' },
    ]);

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('broadcastTalk', expect.objectContaining({
      chatroomId: 'global',
      talkIds: ['talk-1'],
      members: [{ userId: 'peer-1', stageName: 'One' }],
      automatic: true,
    }));
  });

  it('renders group membership excluding blocked peers and emits the selected target', () => {
    const emit = jest.fn();
    const controller = createBroadcastController(makeDeps({
      getKnownPeople: () => [
        { userId: 'friend', stageName: 'Friend', labels: ['friend'], addedAt: new Date(0) },
        { userId: 'blocked', stageName: 'Blocked', labels: ['friend'], addedAt: new Date(0) },
      ],
      getBlockedUserIds: () => ['blocked'],
      getPeerName: (id) => id === 'friend' ? 'Friendly' : id,
      emit,
    }));

    controller.showBroadcastToGroupDialog();
    const select = document.querySelector('[data-testid="broadcast-group-select"]') as HTMLSelectElement;
    select.value = 'friend';
    select.dispatchEvent(new Event('change'));
    expect(document.querySelector('[data-testid="broadcast-group-preview"]')?.textContent).toBe('broadcastGroupPreview:1');
    expect(document.querySelector('[data-testid="broadcast-group-recipients"]')?.textContent?.trim()).toBe('Friendly');
    (document.querySelector('[data-testid="broadcast-group-confirm"]') as HTMLButtonElement).click();

    expect(emit).toHaveBeenCalledWith('broadcastToContactGroup', {
      talkId: 'talk-1',
      members: [{ userId: 'friend', stageName: 'Friendly' }],
    });
    expect(document.getElementById('broadcast-group-modal')).toBeNull();
  });

  it('prefers Broadcast Off Talks and labels both options without changing them', () => {
    const talks = { on: { title: 'Public', disabled: false }, off: { title: 'Private', disabled: true } };
    const controller = createBroadcastController(makeDeps({
      getGroupSendableTalkIds: () => ['on', 'off'],
      getMyTalks: () => talks,
    }));
    controller.showBroadcastToGroupDialog();
    const select = document.querySelector('[data-testid="broadcast-group-talk-select"]') as HTMLSelectElement;
    expect(select.value).toBe('off');
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      'Private — broadcastGroupOff', 'Public — broadcastGroupOn',
    ]);
    expect(talks.off.disabled).toBe(true);
  });

  it('requires review again if membership or blocks change before confirmation', () => {
    let blocked: string[] = [];
    const emit = jest.fn();
    const showNotification = jest.fn();
    const controller = createBroadcastController(makeDeps({
      getKnownPeople: () => [
        { userId: 'one', labels: ['friend'], addedAt: new Date(0) },
        { userId: 'two', labels: ['friend'], addedAt: new Date(0) },
      ],
      getBlockedUserIds: () => blocked,
      emit,
      showNotification,
    }));
    controller.showBroadcastToGroupDialog();
    blocked = ['two'];
    const confirm = document.querySelector('[data-testid="broadcast-group-confirm"]') as HTMLButtonElement;
    confirm.click();
    expect(emit).not.toHaveBeenCalled();
    expect(showNotification).toHaveBeenCalledWith('broadcastGroupChanged', 'info');
    expect(document.querySelector('[data-testid="broadcast-group-recipients"]')?.textContent?.trim()).toBe('one');
    confirm.click();
    expect(emit).toHaveBeenCalledWith('broadcastToContactGroup', {
      talkId: 'talk-1', members: [{ userId: 'one', stageName: 'one' }],
    });
  });

  it('sends only to checked recipients and refuses an empty selection', () => {
    const emit = jest.fn();
    const showNotification = jest.fn();
    const controller = createBroadcastController(makeDeps({
      getKnownPeople: () => [
        { userId: 'one', labels: ['friend'], addedAt: new Date(0) },
        { userId: 'two', labels: ['friend'], addedAt: new Date(0) },
      ],
      emit,
      showNotification,
    }));
    controller.showBroadcastToGroupDialog();
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('[data-testid="broadcast-group-recipient"]'));
    expect(boxes).toHaveLength(2);
    boxes[1]!.click();
    expect(document.querySelector('[data-testid="broadcast-group-preview"]')?.textContent).toBe('broadcastGroupPreview:1');
    boxes[0]!.click();
    const confirm = document.querySelector<HTMLButtonElement>('[data-testid="broadcast-group-confirm"]')!;
    confirm.click();
    expect(emit).not.toHaveBeenCalled();
    expect(showNotification).toHaveBeenCalledWith('broadcastGroupNoneSelected', 'info');
    boxes[0]!.click();
    confirm.click();
    expect(emit).toHaveBeenCalledWith('broadcastToContactGroup', {
      talkId: 'talk-1', members: [{ userId: 'one', stageName: 'one' }],
    });
  });

  it('restarts recipient selection when switching groups', () => {
    const controller = createBroadcastController(makeDeps({
      getKnownPeople: () => [
        { userId: 'one', labels: ['friend', 'coworker'], addedAt: new Date(0) },
        { userId: 'two', labels: ['friend'], addedAt: new Date(0) },
      ],
    }));
    controller.showBroadcastToGroupDialog();
    const group = document.querySelector<HTMLSelectElement>('[data-testid="broadcast-group-select"]')!;
    const first = document.querySelector<HTMLInputElement>('[data-testid="broadcast-group-recipient"]')!;
    first.click();
    group.value = 'coworker';
    group.dispatchEvent(new Event('change'));
    expect(document.querySelector<HTMLInputElement>('[data-testid="broadcast-group-recipient"]')?.checked).toBe(true);
    expect(document.querySelector('[data-testid="broadcast-group-preview"]')?.textContent).toBe('broadcastGroupPreview:1');
  });

  it('combines groups once per person, honors blocks and keeps exclusions', () => {
    const emit = jest.fn();
    const controller = createBroadcastController(makeDeps({
      getKnownPeople: () => [
        { userId: 'both', labels: ['friend', 'coworker'], addedAt: new Date(0) },
        { userId: 'friend', labels: ['friend'], addedAt: new Date(0) },
        { userId: 'coworker', labels: ['coworker'], addedAt: new Date(0) },
        { userId: 'blocked', labels: ['coworker'], addedAt: new Date(0) },
      ],
      getBlockedUserIds: () => ['blocked'],
      emit,
    }));
    controller.showBroadcastToGroupDialog();
    const group = document.querySelector<HTMLSelectElement>('[data-testid="broadcast-group-select"]')!;
    group.value = 'friend';
    group.dispatchEvent(new Event('change'));
    const first = document.querySelector<HTMLInputElement>('[data-testid="broadcast-group-recipient"]')!;
    first.click();
    const extra = Array.from(document.querySelectorAll<HTMLInputElement>('[data-testid="broadcast-group-additional-option"]'))
      .find((input) => input.value === 'coworker')!;
    extra.click();
    const rows = Array.from(document.querySelectorAll<HTMLInputElement>('[data-testid="broadcast-group-recipient"]'));
    expect(rows).toHaveLength(3);
    expect(rows[0]!.checked).toBe(false);
    expect(document.querySelector('[data-testid="broadcast-group-preview"]')?.textContent).toBe('broadcastGroupPreview:2');
    (document.querySelector('[data-testid="broadcast-group-confirm"]') as HTMLButtonElement).click();
    expect(emit).toHaveBeenCalledWith('broadcastToContactGroup', {
      talkId: 'talk-1', members: [
        { userId: 'friend', stageName: 'friend' },
        { userId: 'coworker', stageName: 'coworker' },
      ],
    });
  });

  it('refuses a Talk that expires while the dialog is open and supports Escape', () => {
    let available = true;
    const emit = jest.fn();
    const showNotification = jest.fn();
    const controller = createBroadcastController(makeDeps({
      getKnownPeople: () => [{ userId: 'one', labels: ['friend'], addedAt: new Date(0) }],
      getGroupSendableTalkIds: () => available ? ['talk-1'] : [],
      emit,
      showNotification,
    }));
    controller.showBroadcastToGroupDialog();
    available = false;
    (document.querySelector('[data-testid="broadcast-group-confirm"]') as HTMLButtonElement).click();
    expect(emit).not.toHaveBeenCalled();
    expect(showNotification).toHaveBeenCalledWith('broadcastGroupTalkUnavailable', 'warning');
    available = true;
    controller.showBroadcastToGroupDialog();
    document.querySelector('#broadcast-group-modal')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('broadcast-group-modal')).toBeNull();
  });
});
