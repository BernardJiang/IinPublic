/** @jest-environment jsdom */

import { UIManager } from '../../web/ui/ui-manager';
import { setMyConversations } from '../../web/ui/my-conversations-storage';

describe('an app too old to connect with mine', () => {
  afterEach(() => setMyConversations({}));

  it('is mentioned once, and only when I have a chat with that person', () => {
    setMyConversations({ c1: { otherUserId: 'tom', otherUserName: 'Tom' } });
    const ui = new UIManager();
    const said = jest.spyOn(ui, 'showNotification').mockImplementation(() => undefined);

    ui.showPeerAppTooOld('stranger');
    expect(said).not.toHaveBeenCalled();
    ui.showPeerAppTooOld('tom');
    ui.showPeerAppTooOld('tom');
    expect(said).toHaveBeenCalledTimes(1);
    expect(said.mock.calls[0]).toEqual([
      expect.stringContaining('Tom'), 'warning', { peerId: 'tom', peerName: 'Tom' },
    ]);
  });
});
