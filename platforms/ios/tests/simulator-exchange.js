// Run by the Debug simulator's WKWebView or by Mobile Safari's WebDriver.
// Use the real UI and graph transport. Return public fingerprints only.
async (scenario) => {
  let step = 'start';
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const eventually = async (label, read, timeout = 75_000) => {
    const deadline = Date.now() + timeout;
    let transientError = '';
    do {
      const startupError = document.querySelector('#app > .error-container p')?.textContent;
      if (startupError) throw new Error(startupError);
      try {
        const result = await read();
        if (result) return result;
      } catch (error) {
        if (scenario.runtime === 'safari' || !String(error.message).includes('storage did not answer')) throw error;
        transientError = error.message;
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
    } while (Date.now() < deadline);
    throw new Error(`Timed out waiting for ${label}${transientError ? ` (${transientError})` : ''}`);
  };
  const select = (selector) => document.querySelector(selector);
  const change = (element, value) => {
    element.value = value;
    for (const event of ['input', 'change']) element.dispatchEvent(new Event(event, { bubbles: true }));
  };
  const tab = (view) => select(`.nav-btn[data-view="${view}"]`).click();
  const fingerprint = async (value) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  };

  try {
    const app = await eventually('app initialization', () => {
      const current = window.__iinpublic_app?.getApp();
      return current?.currentUser?.id && current.coreRequest && current.gunService.getStoredPair() && current;
    });
    const core = (request) => app.coreRequest(request);
    step = 'device core and identity';
    const capabilities = await core({ name: 'core.capabilities' });
    const safari = scenario.runtime === 'safari';
    const native = capabilities.features.includes('peerHost');
    check(native === !safari, 'The page selected the wrong device core');
    const { pub, epub } = app.gunService.getStoredPair();
    if (safari) {
      check(navigator.userAgent.includes('iPhone') && /Version\/[\d.]+.*Safari\//.test(navigator.userAgent), 'This is not Mobile Safari');
    } else {
      await eventually('the active identity in Apple Keychain', async () => {
        const custody = await window.webkit.messageHandlers.iinpublicCustody.postMessage({ op: 'read' });
        return pub && epub && custody?.pair?.pub === pub && custody.pair.epub === epub;
      });
    }
    const userId = app.currentUser.id;
    const identity = await fingerprint([userId, pub, epub]);
    let worker;
    if (safari && scenario.journey) {
      const bridge = app.gunService.getBridge();
      const workerId = await eventually('Safari Gun worker', () => bridge.workerSession?.split(':')[0], 3_000);
      worker = await fingerprint(workerId);
    }
    const talkBody = (talkId) => core({ name: 'graph.talkBody', talkId });
    const describeTalk = async (body, author = body.authorId) => ({
      title: body.title,
      author: await fingerprint(author),
      content: await fingerprint([body.title, body.type, body.questions]),
    });
    const matchingBody = (id, title) => eventually(title, async () => {
      const body = await talkBody(id);
      return body?.title === title && body.questions?.length > 0 && body;
    });
    // Read the same Safari projection as the Talks list. Read each exchanged
    // body from the core separately, without rescanning the whole collection.
    const authored = () => safari
      ? (window.__iinpublic_collection?.('myTalks') ?? {})
      : core({ name: 'collection.snapshot', collection: 'myTalks' });

    if (scenario.phase === 'slow-hub') {
      step = 'respond to local controls while Places is held';
      tab('contacts');
      await eventually('Contacts', () => select('#contacts-list'), 3_000);
      const toggle = await eventually('collapsed contact filters', () => select('[data-testid="contacts-filter-toggle"]'), 3_000);
      if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
      const filter = await eventually('contact name filter', () => select('#contacts-filter-name'), 3_000);
      change(filter, 'example');
      check(filter.value === 'example', 'The contact filter did not accept text');
      tab('me');
      await eventually('Me identity header', () => select('[data-testid="me-identity-header"]'), 3_000);
      const { held } = await fetch('/__ios-test/release-places', { method: 'POST' }).then((response) => response.json());
      check(held > 0, 'The relay did not hold a Places request');
      check((await fetch('/api/chatrooms')).ok, 'Places did not recover after the gate was released');
      return { identity, held, filter: filter.value, me: true };
    }

    if (scenario.phase === 'relaunch') {
      step = 'offline read after relaunch';
      const expected = scenario.expected;
      check(identity === expected.identity, 'The identity changed after relaunch');
      if (safari) check(worker !== expected.worker, 'Safari reused the previous Gun worker');
      const own = await talkBody(expected.ownId);
      const incoming = await talkBody(expected.incomingId);
      check(own && incoming, 'The local device graph did not restore both Talk bodies');
      const saved = (await core({ name: 'collection.snapshot', collection: 'myTalks' }))[expected.ownId];
      check(saved?.role === 'created' && saved.fullTalk?.authorId === userId, 'The authored Talk did not restore under this identity');
      const result = { identity, worker, own: await describeTalk(own, userId), incoming: await describeTalk(incoming) };
      for (const kind of ['own', 'incoming']) {
        check(result[kind].content === expected[kind].content && result[kind].author === expected[kind].author,
          `The ${kind} Talk changed after relaunch`);
      }
      return result;
    }

    const title = (role) => `Coffee meetup ${scenario.run} ${role}`;
    const remoteTitle = title(scenario.role === 'A' ? 'B' : 'A');
    step = 'join the discovery room';
    app.locationPinned = true;
    await app.userService.syncPublicUserForRelay(app.currentUser);
    app.uiManager.emit('chatroomChanged', 'global');
    await eventually('active Global exchange room', () => app.activeExchangeRoomController?.getActiveRoom()?.roomId === 'global');
    const peer = await eventually('the independent peer in Global', async () => {
      const response = await fetch('/api/chatrooms/global/members');
      if (!response.ok) return null;
      const members = await response.json();
      return members.find((member) => member.userId !== userId && member.userId !== 'techsupport');
    });

    step = 'author a Talk';
    tab('talks');
    (await eventually('Talk editor button', () => select('#create-talk-btn'))).click();
    const titleInput = await eventually('Talk title field', () => select('#talk-title'));
    change(titleInput, title(scenario.role));
    select(`input[name="talk-type-radio"][value="${scenario.journey ? 'flow' : 'tag'}"]`).click();
    if (scenario.journey) {
      const question = await eventually('flow question', () => select('.question-item'));
      change(question.querySelector('.question-text'), `Would you like to meet for coffee with group ${scenario.run} ${scenario.role}?`);
      const [positive, negative] = question.querySelectorAll('.answer-item');
      change(positive.querySelector('.answer-text'), 'Yes match');
      change(positive.querySelector('.answer-next'), 'noticed');
      change(negative.querySelector('.answer-text'), 'No mismatch');
      change(negative.querySelector('.answer-next'), 'ignore');
    }
    const locationToggle = select('#talk-send-to-chatroom');
    if (locationToggle) locationToggle.checked = false;
    select('#talk-submit-btn').click();
    const ownId = await eventually('saved authored Talk', async () => {
      const talks = await authored();
      return Object.keys(talks).find((id) => talks[id].role === 'created' && talks[id].title === title(scenario.role) &&
        talks[id].fullTalk?.authorId === userId);
    });
    const own = await matchingBody(ownId, title(scenario.role));
    if (safari) {
      const stored = await core({ name: 'collection.snapshot', collection: 'myTalks' });
      check(stored[ownId]?.title === title(scenario.role), 'The authored Talk is missing from the stored collection');
    }
    step = 'enable Talk broadcast';
    // The normal row toggle calls this handler. Grouped tag rows may omit the switch.
    app.uiManager.setTalkDisabled(ownId, false);
    await eventually('the saved broadcast setting', async () => (await authored())[ownId]?.disabled === false);

    step = 'send and receive over the direct graph';
    await app.deliverPendingBroadcastTalksForE2e(1, { receiverUsers: [peer], talkIds: [ownId] });
    const received = await eventually('the independent peer’s incoming Talk', async () => {
      const rows = await app.getLocalIncomingClustersForE2e();
      for (const row of rows) {
        const id = row.senders?.[peer.userId]?.lastTalkId;
        if (id) {
          const body = await talkBody(id);
          if (body?.title === remoteTitle && body.authorId === peer.userId && body.questions?.length > 0) return { id, body };
        }
      }
      return null;
    });
    await eventually('the direct graph’s sent record', async () => {
      const state = await core({ name: 'graph.exchangeState' });
      const sent = state.talks[ownId];
      return sent?.versionId && sent.sent[peer.userId] === sent.versionId;
    });
    const evidence = {
      identity, worker, author: await fingerprint(userId), peer: await fingerprint(peer.userId),
      ownId, own: await describeTalk(own, userId), incomingId: received.id, incoming: await describeTalk(received.body),
    };
    if (!scenario.journey) return evidence;

    step = 'answer and match';
    app.uiManager.showTalkResponseDialog(received.body, { skipAutoAnswer: true });
    const answer = await eventually('matching answer', () =>
      select('#talk-response-modal input.choice-radio[data-answer-text="Yes match"][data-mode="manual"]'));
    answer.click();
    const conversationId = await eventually('the matched conversation', () =>
      Object.entries(app.uiManager.getMyConversations()).find(([, row]) => row.otherUserId === peer.userId)?.[0]);
    app.uiManager.showConversationDetail(conversationId);
    await eventually('the open conversation', () => select('#conversation-message-input'));
    await eventually('the connected direct DM channel', () =>
      app.conversationService.getDirectP2PConnectionState(conversationId, userId) === 'connected');

    step = 'send and receive direct messages';
    const inThread = () => [...document.querySelectorAll('#conversation-detail-overlay .message-text')].map((node) => node.textContent);
    const message = (role, index) => `Simulator ${scenario.run} ${role} message ${index}`;
    const otherRole = scenario.role === 'A' ? 'B' : 'A';
    const receivedAt = {};
    const observe = () => {
      const messages = inThread();
      for (const index of [1, 2, 3, 4]) {
        if (receivedAt[index] === undefined && messages.includes(message(otherRole, index))) receivedAt[index] = Date.now();
      }
    };
    const observer = new MutationObserver(observe);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    observe();
    const sent = {};
    const gun = app.gunService;
    const putPrivate = gun.putPrivate;
    try {
      for (const index of [1, 2, 3, 4]) {
        if (index === 2) gun.putPrivate = async function (...args) {
          await new Promise((resolve) => setTimeout(resolve, 4_000));
          return putPrivate.apply(this, args);
        };
        if (index === 3) gun.putPrivate = putPrivate;
        const text = message(scenario.role, index);
        const composer = select('#conversation-message-input');
        const send = select('#send-conversation-message');
        const label = send.textContent;
        change(composer, text);
        const startedAt = Date.now();
        send.click();
        check(composer.value === '' && !send.disabled && send.textContent === label, 'Send did not clear the composer and stay available');
        sent[index] = { startedAt };
        if (index < 3) {
          const started = performance.now();
          while (!inThread().includes(text) && performance.now() - started < 500) {
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          const ownMs = Math.round(performance.now() - started);
          check(inThread().includes(text) && ownMs <= 500, 'The sent message did not render within 500 ms');
          sent[index].ownMs = ownMs;
        }
      }
      await eventually('all four messages from the other peer', () => Object.keys(receivedAt).length === 4, 30_000);
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      const messages = inThread();
      for (const index of [1, 2, 3, 4]) {
        check(messages.filter((text) => text === message(otherRole, index)).length === 1, 'A received message was missing or duplicated');
      }
      check(messages.indexOf(message(otherRole, 3)) < messages.indexOf(message(otherRole, 4)), 'The quick messages arrived out of order');
    } finally {
      gun.putPrivate = putPrivate;
      observer.disconnect();
    }
    let attachment;
    if (scenario.nativeMedia) {
      step = 'share a file in the native chat';
      const name = `Simulator ${scenario.run}.txt`;
      const reportError = console.error;
      let shareError = '';
      try {
        if (scenario.role === 'A') {
          const input = select('#conversation-attach-input');
          console.error = (label, error, ...rest) => {
            if (label === 'Failed to share media link:') shareError = String(error?.message || error);
            reportError.call(console, label, error, ...rest);
          };
          const files = new DataTransfer();
          files.items.add(new File([`IinPublic native attachment ${scenario.run}`], name, { type: 'text/plain' }));
          input.files = files.files;
          check(input.files?.[0]?.name === name, 'WebKit did not assign the sample file to the composer');
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const tile = await eventually('the attachment ready to open in the chat', () => {
          check(!shareError, shareError);
          return [...document.querySelectorAll('#conversation-messages [data-local-ready="1"]')]
            .find((node) => node.dataset.ipfsName === name);
        }, 45_000);
        attachment = tile.dataset.ipfsCid;
        check(attachment, 'Chat did not expose the delivered file reference');
      } finally {
        console.error = reportError;
      }
    }
    return { ...evidence, conversationId, sent, receivedAt, ...(attachment ? { attachment } : {}) };
  } catch (error) {
    return { error: `${step}: ${error.message}` };
  }
};
