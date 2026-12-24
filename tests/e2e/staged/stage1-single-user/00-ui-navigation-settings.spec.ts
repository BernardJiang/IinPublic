/**
 * UI shell contract: five bottom tabs, merged Me answers, contextual stats, and Settings controls.
 */
import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { gotoWebApp, injectIdbClear } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { afterNav, afterSync, reloadAppReady } from '../../helpers/timing';
import { webBaseURL } from '../../helpers/ports';
import { version as APP_VERSION } from '../../../../package.json';
import { openSettingsSection, backToSettingsMenu, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { clickAppBarActionAt } from '../../helpers/list-row-actions';

test.describe('UI navigation and settings shell', () => {
  test.describe.configure({ retries: 0 });
  let context: BrowserContext | undefined;
  let page: Page | undefined;

  test.beforeEach(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext();
    page = await context.newPage();
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
    await afterSync();
  });

  test.afterEach(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  test('bottom navigation exposes Chatrooms, Contacts, Talks, Me, Settings only', async () => {
    const p = page!;
    await expect(p.locator('.bottom-nav .nav-btn .nav-label')).toHaveText([
      'Chatrooms',
      'Contacts',
      'Talks',
      'Me',
      'Settings',
    ]);
    await expect(p.locator('.nav-btn[data-view="answers"]')).toHaveCount(0);
    await expect(p.locator('.nav-btn[data-view="statistics"]')).toHaveCount(0);

    await p.locator('.nav-btn[data-view="chatrooms"]').click();
    await afterNav();
    await expect(p.locator('#header-title')).toBeEmpty();
    await expect(p.locator('#header-status')).toBeVisible();
    await expect(p.locator('#status-bar-text')).not.toContainText('Nearby');
    await expect(p.locator('#status-bar-text')).not.toContainText('📍');
    await expect(p.locator('#status-bar-text')).not.toContainText(/User.* in /);
    await expect(p.locator('#chatrooms-view > #status-bar')).toHaveCount(0);
    // AppBar icon buttons (redesign §2): the old #chatroom-action-bar row is gone.
    await expect(p.locator('#chatroom-action-bar')).toHaveCount(0);
    await expect(p.locator('#top-header #create-custom-chatroom-btn')).toBeVisible();
    await expect(p.locator('#create-custom-chatroom-btn')).toHaveAttribute('title', 'New Room');
    await expect(p.locator('#top-header #return-home-btn')).toBeHidden();
    // Talk exchange is automatic (OPEN-112): there is no Broadcast button.
    await expect(p.locator('#broadcast-talk-btn')).toHaveCount(0);
    await expect(p.locator('body')).not.toContainText('Uses talks from Talks OUT');
    // A fresh user boots straight into Nearby, so there is no Return Home action to show.
    await expect(p.locator('#chatrooms-stats-strip')).toHaveCount(0);
    const duplicateVisitCheck = await p.evaluate(async () => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      const roomId = app.currentChatroomId;
      const read = () => app.uiManager.chatroomVisitCounts.get(roomId)?.visitCount || 0;
      const before = read();
      await app.chatroomService.switchChatroom(app.currentUser.id, roomId, app.currentUser.stageName);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const mid = read();
      await app.chatroomService.switchChatroom(app.currentUser.id, roomId, app.currentUser.stageName);
      await new Promise((resolve) => setTimeout(resolve, 400));
      return { before, mid, after: read() };
    });
    // Nearby is my own list, not a room, so it has no visit counter; a same-room switch adds none.
    expect(duplicateVisitCheck.before).toBe(0);
    expect(duplicateVisitCheck.mid).toBe(duplicateVisitCheck.before);
    expect(duplicateVisitCheck.after).toBe(duplicateVisitCheck.before);
    await p.locator('.nav-btn[data-view="contacts"]').click();
    await afterNav();
    await expect(p.locator('#header-title')).toBeEmpty();
    // No stats line inside the view (owner, 2026-11-16): the AppBar's links line carries the
    // scope's numbers, and a fresh account has none to link to.
    await expect(p.locator('#contacts-stats-strip')).toHaveCount(0);
    await expect(p.locator('[data-testid="contacts-product-promise"]')).toHaveCount(0);
    await expect(p.locator('#status-bar-links')).toBeHidden();
    await expect(p.locator('#contacts-view .status-bar')).toHaveCount(0);
    await expect(p.locator('.contacts-action-bar')).toBeVisible();

    await p.locator('.nav-btn[data-view="talks"]').click();
    await afterNav();
    await expect(p.locator('#header-title')).toBeEmpty();
    await expect(p.locator('#talks-stats-strip')).toHaveCount(0);
    await expect(p.locator('#talks-count-in')).toHaveText(/^\d+$/);
    await expect(p.locator('#talks-count-out')).toHaveText(/^\d+$/);
    await expect(p.locator('#talks-view .status-bar')).toHaveCount(0);
    await expect(p.locator('.talks-action-bar')).toBeVisible();
    await expect(p.locator('#create-talk-btn-talks')).toHaveCount(0);
    await expect(p.locator('#talks-view')).not.toContainText('Create New Talk');
    await expect(p.locator('#talks-out-sort-order option[value="latest-reply"]')).toHaveText('Latest reply');
    await expect(p.locator('#talks-out-sort-order option[value="weighted"]')).toHaveText('Weighted performance');
    // TODO §M1: "Replies To My Talks" panel is hidden for now.
    await expect(p.locator('#creator-replies-panel')).toBeHidden();

    await p.locator('.nav-btn[data-view="me"]').click();
    await afterNav();
    await expect(p.locator('#header-title')).toBeEmpty();
    await expect(p.locator('#me-status-text')).toBeVisible();
    await expect(p.locator('#me-status-text')).toContainText('My answers');
    await expect(p.locator('#me-view .status-bar')).toHaveCount(0);
    await expect(p.locator('#me-view')).toBeVisible();
    await expect(p.locator('#answers-content')).toBeVisible();
    await expect(p.locator('.me-talk-type-filter')).toHaveText(['Tag', 'Flow', 'Survey', 'Route']);
    await expect(p.locator('.me-tag-state-checkbox')).toHaveCount(3);
    await expect(p.locator('#me-view')).not.toContainText('My Talks');
    await expect(p.locator('#me-view')).not.toContainText('My Answers');
    await expect(p.locator('#me-view')).not.toContainText('Conversations');
    await expect(p.locator('#me-view')).not.toContainText('Credit');
    await expect(p.locator('#me-view')).not.toContainText('Profile');
    await expect(p.locator('#copy-talk-autosave-checkbox')).toHaveCount(0);
    await expect(p.locator('#chatbot-enabled-checkbox')).toHaveCount(0);
    await expect(p.locator('#talk-filter-min-distance')).toHaveCount(0);

    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await expect(p.locator('#header-title')).toBeEmpty();
    await expect(p.locator('#settings-status-text')).toBeVisible();
    await expect(p.locator('#settings-status-text')).toHaveText('Settings');
    await expect(p.locator('.header-status-line')).toHaveClass(/is-settings/);
    await expect(p.locator('#settings-view .status-bar')).toHaveCount(0);
    // Settings actions live in the AppBar now (redesign §1): 📍 refresh-location icon.
    await expect(p.locator('#top-header #settings-refresh-location-btn')).toBeVisible();
    await expect(p.locator('#settings-view')).toBeVisible();
    await expect(p.locator('#settings-content')).toContainText('Languages');

    await openSettingsSection(p, SETTINGS_SECTION.profile);
    await expect(p.locator('#settings-stage-name-input')).toBeVisible();
    await expect(p.locator('#settings-headshot-select')).toBeVisible();
    await expect(p.locator('#settings-edit-stagename-btn')).toHaveCount(0);
    await expect(p.locator('#settings-edit-profile-btn')).toBeVisible();
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.credit);
    await expect(p.locator('#settings-content')).toContainText('Credit');
    await expect(p.locator('#settings-credit-visible')).toBeVisible();
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.talkBehavior);
    await expect(p.locator('#settings-copy-talk-autosave')).toBeVisible();
    await expect(p.locator('#settings-chatbot-enabled')).toBeVisible();
    await expect(p.locator('#settings-sent-after')).toBeVisible();
    await backToSettingsMenu(p);

    // Location replaced the home-room picker (Nearby and Places model).
    await openSettingsSection(p, SETTINGS_SECTION.distanceHome);
    await expect(p.locator('[data-testid="settings-location-source"]')).toBeVisible();
    await expect(p.locator('#settings-nearby-privacy-mode')).toBeVisible();
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.contentFilters);
    await expect(p.locator('#settings-grammar-filter')).toBeVisible();
    await expect(p.locator('#settings-dirty-words-filter')).toBeVisible();
    await expect(p.locator('#settings-content')).toContainText('readable sentence length');
    await expect(p.locator('#settings-content')).toContainText('English and Chinese moderation list');
    await expect(p.locator('.settings-talk-filter-type')).toHaveCount(4);
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.languages);
    await expect(p.locator('#settings-ui-language')).toHaveValue('en');
    await expect(p.locator('#settings-default-talk-language')).toHaveValue('en');
    await p.locator('#settings-ui-language').selectOption('zh');
    await expect(p.locator('.nav-btn[data-view="settings"] .nav-label')).toHaveText('设置');
    await expect(p.locator('.nav-btn[data-view="talks"] .nav-label')).toHaveText('话题');
    await expect(p.locator('#settings-content')).toContainText('界面语言');
    await expect(p.locator('#settings-content')).toContainText('个人资料语言');
    await expect
      .poll(async () => p.evaluate(() => localStorage.getItem('iinpublic_ui_language')))
      .toBe('zh');
    await expect(p.locator('#settings-profile-languages')).toHaveValue('en');
    await backToSettingsMenu(p);
    await expect(p.locator('#settings-content')).toContainText('内容过滤');

    await reloadAppReady(p);
    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.languages);
    await expect(p.locator('#settings-ui-language')).toHaveValue('zh');
    await expect(p.locator('#settings-profile-languages')).toHaveValue('en');
    await expect(p.locator('#settings-default-talk-language')).toHaveValue('zh');
    await p.locator('#settings-default-talk-language').selectOption('en');
    await expect
      .poll(async () => p.evaluate(() => localStorage.getItem('iinpublic_default_talk_language')))
      .toBe('en');
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.storageInspector);
    await expect(p.locator('#storage-inspector-flags')).toContainText('模式');
    await expect(p.locator('#storage-inspector-flags')).toContainText('本地节点');
    await expect(p.locator('#storage-inspector-flags')).toContainText('已禁用');
    await expect(p.locator('#storage-inspector-runtime-features')).toContainText('传输回退');
    // P2P-messaging Phase 1: ordinary DMs are direct-p2p only, so the conversation
    // transport advertises no fallback (`fallback: null`) → inspector shows 无 (none).
    await expect(p.locator('#storage-inspector-runtime-features')).toContainText('无');
    await expect(p.locator('#storage-inspector-runtime-features')).toContainText('支持引导');
    await expect(p.locator('#storage-inspector-runtime-features')).toContainText('活动');
    await expect(p.locator('#storage-inspector-app-state')).toContainText('TechSupport 根身份');
    await expect(p.locator('#storage-inspector-app-state')).toContainText('支持频道');
    await expect(p.locator('#storage-inspector-app-state')).toContainText('接收话题语言');
    await expect(p.locator('#storage-inspector-app-state')).toContainText('新话题默认语言');
    await expect(p.locator('#storage-inspector-app-state')).toContainText('英语');
    await expect(p.locator('#storage-inspector-room-visits')).toContainText('房间访问 / 独立访客');
    await expect(p.locator('#storage-inspector-local-node')).toContainText('本地节点管理器');
    await expect(p.locator('#storage-inspector-sea-identity')).toContainText('SEA 身份保管');
    await expect(p.locator('#settings-storage-inspector')).toContainText('浏览器本地存储');
    await expect(p.locator('#settings-storage-inspector')).toContainText('服务器持久化路径');
    await expect(p.locator('#storage-inspector-server')).toContainText('当前成员映射');
    await backToSettingsMenu(p);

    // Settings → Help browsable FAQ (docs/TODO.md K5): same curated Q&A that seeds
    // TechSupport's DM auto-answer bundle, rendered directly so a user can look something up
    // without needing to DM TechSupport and match its exact wording. Still in zh from the
    // language switch above.
    await openSettingsSection(p, SETTINGS_SECTION.help);
    await expect(p.locator('#settings-content')).toContainText('常见问题');
    const faqList = p.locator('[data-testid="settings-faq-list"]');
    await expect(faqList).toBeVisible();
    await expect(p.locator('[data-testid^="settings-faq-item-"]')).not.toHaveCount(0);
    const firstFaqQuestion = p.locator('[data-testid="settings-faq-question-0"]');
    await expect(firstFaqQuestion).toContainText('IinPublic');
    const firstFaqAnswer = p.locator('[data-testid="settings-faq-answer-0"]');
    await expect(firstFaqAnswer).toBeHidden(); // <details> starts closed
    await firstFaqQuestion.click();
    await expect(firstFaqAnswer).toBeVisible();
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.profile);
    await p.locator('#settings-stage-name-input').fill('a');
    await p.locator('#settings-stage-name-input').press('Tab');
    await expect(p.locator('#settings-stage-name-error')).toHaveText('昵称需要 2 至 200 个字符。');
    await expect(p.locator('.notification').filter({ hasText: '昵称需要 2 至 200 个字符。' })).toBeVisible();
    await p.locator('.notification').filter({ hasText: '昵称需要 2 至 200 个字符。' }).click();
    await p.locator('#settings-photo-input').setInputFiles({
      name: 'not-an-image.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not an image'),
    });
    await expect(p.locator('.notification').filter({ hasText: '该文件不是本设备可读取的图片。' })).toBeVisible();
    await p.locator('.notification').filter({ hasText: '该文件不是本设备可读取的图片。' }).click();
    await p.locator('.nav-btn[data-view="chatrooms"]').click();
    await afterNav();
    // Nearby has no room row (design §3.7); its people are listed directly.
    await expect(p.locator('[data-testid="nearby-people-section"]')).toBeVisible();
    await openCurrentChatroom(p);
    await afterNav();
    // Nearby is my own list (§3.7): "附近 N 人 · M 人在线", not a room's member count.
    await expect(p.locator('#current-chatroom-status')).toContainText('人在线');
    // Back is an icon now; the translation lives on its tooltip.
    await expect(p.locator('#back-to-chatrooms')).toHaveAttribute('title', '返回');
    await p.locator('#back-to-chatrooms').click();
    await afterNav();
    await clickAppBarActionAt(p, '#create-custom-chatroom-btn');
    const createRoomModal = p.locator('#create-custom-chatroom-form').locator('xpath=..');
    await expect(createRoomModal).toContainText('新建聊天室');
    await expect(createRoomModal).toContainText('创建社区或商业房间');
    await expect(p.locator('#custom-room-type option[value="custom"]')).toHaveText('社区 / 自定义');
    await expect(p.locator('#custom-room-type option[value="business"]')).toHaveText('商业');
    // Capacity is unified for all rooms (77d25137) — no per-room capacity input anymore.
    await expect(p.locator('#custom-room-capacity')).toHaveCount(0);
    await expect(p.locator('[data-testid="custom-room-submit-btn"]')).toHaveText('创建');
    await p.locator('#cancel-custom-room-btn').click();
    // The custom-room rename dialog was retired with the owner/role model (74f437d8), so there
    // is no rename modal left to check for Chinese copy.
    // The broadcast-audience dialog was unreachable once every broadcast became automatic
    // (OPEN-112) and is removed (OPEN-112 b); no Chinese copy to check there.
    await p.locator('.nav-btn[data-view="contacts"]').click();
    await afterNav();
    await expect(p.locator('#contacts-filter-relation option[value="all"]')).toHaveText('全部关系');
    await expect(p.locator('#contacts-sort-order option[value="weighted"]')).toHaveText('相关性得分');
    const supportContact = p.locator('#contacts-list .contact-support-item');
    await expect(supportContact).toContainText('TechSupport');
    // TODO §M5: the row is compact now — "内置" comes from the pinned badge (the old dedicated
    // "内置支持联系人" line was dropped as redundant with it), and mute state is a small inline
    // icon, not a full-sentence line.
    await expect(supportContact).toContainText('内置');
    await expect(supportContact.locator('.techsupport-mute-indicator')).toHaveAttribute('data-support-muted', 'false');
    await p.evaluate(async () => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      await app.gunService.put('user-public-profile/localized-peer', {
        languagesJson: JSON.stringify(['zh']),
        interestsJson: JSON.stringify([{ name: '咖啡' }]),
        profileJson: '[]',
      });
      localStorage.setItem('localTalkExchanges', JSON.stringify({
        'localized-peer::localized-peer-talk': {
          peerId: 'localized-peer',
          peerName: 'Ming',
          responseId: 'localized-peer-response',
        talkId: 'localized-peer-talk',
        title: 'Localized History',
        direction: 'sent',
        outcome: 'match',
        type: 'flow',
          language: 'zh',
        date: new Date().toISOString(),
        },
      }));
    });
    await p.route('**/api/users/*/block-status/localized-peer', async (route) => route.fulfill({ json: {} }));
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.openPeerDetailForUser('localized-peer', 'Ming'));
    await expect(p.locator('#peer-detail-overlay')).toBeVisible();
    await expect(p.locator('#peer-detail-overlay')).toContainText('话题历史');
    await expect(p.locator('#peer-detail-overlay')).toContainText('公开资料');
    await expect(p.locator('#peer-detail-overlay')).toContainText('语言: 中文');
    await expect(p.locator('#peer-detail-overlay')).toContainText('交换的话题');
    await expect(p.locator('#peer-detail-overlay')).toContainText('流程');
    await expect(p.locator('.peer-transport-status')).toContainText('频道传输');
    await expect(p.locator('.peer-transport-status')).toContainText('直接 P2P');
    await expect(p.locator('.peer-transport-fallback')).toContainText('尚未报告回退原因');
    await expect(p.locator('.peer-transport-health')).toContainText('尚未记录已送达的消息');
    await expect(p.locator('#peer-send-talks-btn')).toContainText('发送我的话题');
    await expect(p.locator('#peer-dm-input')).toHaveAttribute('placeholder', '输入消息...');
    await p.locator('#back-from-peer-detail').click();
    // At most two toasts are visible at once (notification-toast.ts drops the oldest), so
    // check these localized messages two at a time.
    await p.evaluate(() => {
      const ui = (window as any).__iinpublic_app?.getApp?.()?.uiManager;
      ui?.showNotification(ui.formatAgeVoteSubmitted(), 'success');
      ui?.showNotification(ui.formatUserBlockChanged(true), 'success');
    });
    await expect(p.locator('.notification').filter({ hasText: '已提交年龄验证担保。' })).toBeVisible();
    await expect(p.locator('.notification').filter({ hasText: '已屏蔽该用户，话题投递现已停用。' })).toBeVisible();
    await p.evaluate(() => {
      document.querySelectorAll('.notification').forEach((notification) => notification.remove());
      const ui = (window as any).__iinpublic_app?.getApp?.()?.uiManager;
      ui?.showNotification(ui.formatUserBlockChanged(false), 'success');
      ui?.showNotification(ui.formatMatchToStartConversation(), 'info');
    });
    await expect(p.locator('.notification').filter({ hasText: '已取消屏蔽该用户。' })).toBeVisible();
    await expect(p.locator('.notification').filter({ hasText: '请先通过话题与该用户匹配，再开始对话！' })).toBeVisible();
    await p.evaluate(() => {
      document.querySelectorAll('.notification').forEach((notification) => notification.remove());
    });
    const renderedGreeting = await p.evaluate(async () => {
      const ui = (window as any).__iinpublic_app?.getApp?.()?.uiManager;
      const conversationId = 'localized_support_conversation';
      (window as any).__localizedPreviousConversations = (window as any).__iinpublic_collection?.('myConversations') ?? {};
      ui?.addNewConversation?.({
        conversationId,
        otherUserId: 'iinpublic-root-techsupport',
        otherUserName: 'TechSupport',
        supportChannel: true,
        transportMode: 'star-gun',
      });
      // K2 (docs/TODO.md): the stored greeting text is already rendered in its write-time
      // locale — there is no runtime re-localization, so this fixture supplies the Chinese
      // text directly rather than relying on a regex re-localizer that no longer exists.
      const greetingText = '欢迎来到 IinPublic，Ming。如需帮助，TechSupport 随时为你服务。';
      ui?.updateConversationMessage?.(
        conversationId,
        greetingText,
        new Date().toISOString(),
      );
      ui?.showConversationDetail?.(conversationId);
      await ui?.displayConversationMessages?.(conversationId, [{
        text: greetingText,
        timestamp: new Date().toISOString(),
        isOwnMessage: false,
      }]);
      return document.querySelector('#conversation-messages')?.textContent ?? '';
    });
    await expect(p.locator('.notification').filter({ hasText: 'TechSupport 支持频道已就绪。' })).toBeVisible();
    await expect(p.locator('#conversation-detail-overlay')).toBeVisible();
    await expect(p.locator('#back-from-conversation')).toHaveAttribute('title', '返回');
    await expect(p.locator('#conversation-status')).toHaveText('在线');
    await expect(p.locator('#conversation-transport-status')).toContainText('传输方式: 兼容星型同步');
    await expect(p.locator('#conversation-fallback-status')).toContainText('当前未启用传输回退');
    await expect(p.locator('#conversation-health-status')).toContainText('最近确认通信');
    await expect(p.locator('#conversation-message-input')).toHaveAttribute('placeholder', '输入消息...');
    await expect(p.locator('#send-conversation-message')).toHaveText('发送');
    // The fixture render and the asynchronously loaded conversation can race. Verify
    // the fixture's render before the real subscription replaces its message list.
    expect(renderedGreeting).toContain('欢迎来到 IinPublic，Ming');
    // Two-toast visible cap (see above): show and check each localized message on its own.
    const conversationToasts: Array<[string, string | null, 'error' | 'success', string]> = [
      ['formatAnswerProcessFailed', '测试失败', 'error', '无法处理回答：测试失败'],
      ['formatNotInChatroom', null, 'error', '当前不在聊天室中。'],
      ['formatMessageSent', null, 'success', '消息已发送！'],
      ['formatMessageSendFailed', '网络故障', 'error', '无法发送消息：网络故障'],
      ['formatConversationLoadFailed', '网络故障', 'error', '无法加载对话：网络故障'],
    ];
    for (const [formatter, arg, type, expected] of conversationToasts) {
      await p.evaluate(({ formatter, arg, type }) => {
        const ui = (window as any).__iinpublic_app?.getApp?.()?.uiManager;
        ui?.showNotification(arg === null ? ui[formatter]() : ui[formatter](arg), type);
      }, { formatter, arg, type });
      await expect(p.locator('.notification').filter({ hasText: expected })).toBeVisible();
    }
    await p.evaluate(() => {
      document.querySelectorAll('.notification').forEach((notification) => notification.remove());
    });
    await p.locator('#back-from-conversation').click();
    await p.evaluate(() => {
      const previous = (window as any).__localizedPreviousConversations;
      (window as any).__iinpublic_collection_edit?.('myConversations', { clear: true, set: previous });
      delete (window as any).__localizedPreviousConversations;
    });
    await p.unroute('**/api/users/*/peers/localized-peer/relationship');
    await p.unroute('**/api/users/localized-peer?**');
    await p.unroute('**/api/users/*/peers/localized-peer/talk-history');
    await p.unroute('**/api/users/*/block-status/localized-peer');
    await p.locator('.nav-btn[data-view="talks"]').click();
    await afterNav();
    await expect(p.locator('#creator-replies-panel')).toContainText('我的话题回复');
    await expect(p.locator('#reply-filter-query')).toHaveAttribute('placeholder', '昵称或话题');
    await expect(p.locator('#talks-out-sort-order option[value="weighted"]')).toHaveText('加权表现');
    await expect(p.locator('#reply-filter-language option[value="zh"]')).toHaveText('中文');
    // Actionable starter Talk onboarding (dev.codex, 2026-09-27): a genuinely fresh account with
    // no talk history at all now shows the starter template shelf here instead of the old plain
    // "no talks yet" message (talksNoTalks) — that older text only shows once the account has SOME
    // talk history but the current filter happens to hide all of it. This account is still fresh
    // at this point in the test, so the starter shelf is the correct thing to assert on.
    // The shelf's copy changed (d7b07d45); its localized action buttons are the stable check.
    await expect(p.locator('[data-testid="talks-starter-more"]')).toHaveText('从模板构建');
    await expect(p.locator('[data-testid="talks-starter-scratch"]')).toHaveText('从空白构建');
    await p.evaluate(() => {
      localStorage.setItem('myTalks', JSON.stringify({
        localized_created: {
          talkId: 'localized_created',
          title: 'Localized Row',
          type: 'flow',
          language: 'en',
          role: 'created',
          timestamp: new Date().toISOString(),
          lastInteraction: new Date().toISOString(),
        },
      }));
      (window as any).__iinpublic_app?.getApp?.()?.uiManager?.displayTalksList();
    });
    const localizedRow = p.locator('.talk-list-item[data-talk-id="localized_created"]');
    await expect(localizedRow).toContainText('已创建');
    await expect(localizedRow.locator('.talk-badge-language')).toHaveText('英语');
    await expect(localizedRow.locator('.talk-badge-type')).toContainText('流程');
    await expect(localizedRow).toContainText('有效期：永久');
    await expect(localizedRow).toContainText('位置：不限位置');
    // The broadcast toggle is a real checkbox now — its localized label lives in the
    // wrapping badge's title attribute, not visible text.
    await expect(localizedRow.locator('.talk-icon-badge')).toHaveAttribute('title', '广播开启');
    await expect(p.locator('#talks-count-out')).toHaveText('1');
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showTalkEditorDialog());
    await expect(p.locator('#talk-editor-modal')).toContainText('创建话题');
    // A Tag's title field is its keyword (d5aa9c97 relabels it); Flow and Route call it the title.
    await expect(p.locator('label[for="talk-title"]')).toHaveText('标签关键词');
    await expect(p.locator('#talk-editor-modal')).toContainText('我喜欢这个标签');
    await expect(p.locator('#talk-title')).toHaveAttribute('placeholder', '例如：咖啡、网球、工作');
    // No manual per-talk language picker — language is auto-detected from the title (see
    // detectTalkLanguage in talk-form-processor.ts); the editor's own dropdown was removed.
    await expect(p.locator('#talk-language')).toHaveCount(0);
    await p.evaluate(() => {
      document.getElementById('talk-editor-form')?.dispatchEvent(new Event('submit', {
        bubbles: true,
        cancelable: true,
      }));
    });
    await expect(p.locator('#talk-validation-errors')).toContainText('无法保存，请修正：');
    await expect(p.locator('#talk-validation-errors')).toContainText('必须输入标签关键词');
    await p.locator('input[name="talk-type-radio"][value="flow"]').check();
    await expect(p.locator('#talk-editor-modal')).toContainText('流程：问题一个接一个');
    await expect(p.locator('label[for="talk-title"]')).toHaveText('话题标题');
    await expect(p.locator('.question-text').first()).toHaveAttribute('placeholder', '输入问题（例如：你喜欢咖啡吗？）');
    await expect(p.locator('.answer-next').first().locator('option[value="noticed"]')).toHaveText('匹配');
    await p.locator('input[name="talk-type-radio"][value="route"]').check();
    await expect(p.locator('#talk-editor-modal')).toContainText('问题与分支');
    // A fresh route question seeds exactly 1 default answer (Match — no auto "Ignore", a
    // responder always has their own universal decline regardless of the talk's own answers)
    // rendered as an editable kind `<select>`, not a fixed badge; both localized option labels
    // are still verified via the same select.
    await expect(p.locator('.route-answer-kind-select').first()).toHaveValue('match');
    await expect(p.locator('.route-answer-kind-select').first().locator('option[value="match"]')).toHaveText('匹配');
    await expect(p.locator('.route-answer-kind-select').first().locator('option[value="ignore"]')).toHaveText('忽略');
    await expect(p.locator('.route-question-text').first()).toHaveAttribute('placeholder', '问题（以 ? 结尾）');
    await expect(p.locator('.route-answer-text').first()).toHaveAttribute('placeholder', '答案内容（例如：是。）');
    // The match answer starts blank and mirrors the question text as the author types it
    // (matchAnswerDirty convenience) — no typed question here yet, so it stays empty.
    await expect(p.locator('.route-answer-text').first()).toHaveValue('');
    await expect(p.locator('.route-add-child-btn').first()).toHaveText('+ 后续问题');
    await p.locator('.route-add-child-btn').first().click();
    await expect(p.locator('.route-remove-question-btn')).toHaveText('移除');
    await expect(p.locator('.route-node[data-qid="q_1"] .route-answer-text').first()).toHaveValue('');
    await p.locator('#cancel-talk-btn').click();
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showTalkCompletion('localized', 'match'));
    await expect(p.locator('.notification').filter({ hasText: '话题完成结果：匹配' })).toBeVisible();
    await p.locator('.notification').filter({ hasText: '话题完成结果：匹配' }).click();
    await p.evaluate(() => {
      const ui = (window as any).__iinpublic_app?.getApp?.()?.uiManager;
      ui?.showNotification(ui.formatTalkMatched('Ming', '测试话题'), 'success');
    });
    const localizedMatchToast = p.locator('.notification').filter({ hasText: '匹配！Ming 在“测试话题”中注意到了你' });
    await expect(localizedMatchToast).toHaveAttribute('data-match-notification', 'true');
    await localizedMatchToast.click();
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showTalkResponseDialog({
      id: 'localization-response',
      title: 'Localized Prompt',
      type: 'flow',
      questions: [{
        id: 'q1',
        text: 'Choose one',
        answers: [{ id: 'a1', text: 'One', isMatch: true, isTerminal: true }],
      }],
    }, { skipAutoAnswer: true }));
    await expect(p.locator('#talk-response-modal')).toContainText('问题 1 共 1');
    // Answer modes were simplified to per-answer Auto / Manual columns (03b1afe6).
    const modeGroup = p.locator('#talk-response-modal [role="radiogroup"]');
    await expect(modeGroup).toContainText('回答');
    await expect(modeGroup).toContainText('自动');
    await expect(modeGroup).toContainText('手动');
    await p.evaluate(() => document.getElementById('talk-response-modal')?.remove());
    await p.evaluate(() => (window as any).__iinpublic_collection_edit?.('myTalks', { clear: true }));
    await p.locator('.nav-btn[data-view="me"]').click();
    await afterNav();
    await expect(p.locator('.me-talk-type-filter')).toHaveText(['标签', '流程', '问卷', '路线']);
    await expect(p.locator('#me-tag-state-filter-label')).toHaveText('标签状态');
    await expect(p.locator('#me-view')).not.toContainText('信用');
    await expect(p.locator('#me-view')).not.toContainText('资料');

    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.profile);
    await expect(p.locator('#settings-content')).toContainText('昵称');
    await expect(p.locator('#settings-stage-name-input')).toBeVisible();
    await expect(p.locator('#settings-content')).toContainText('每项问答的可见范围');
    await expect(p.locator('#settings-content')).toContainText('语言: 英语');
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.credit);
    await expect(p.locator('#settings-content')).toContainText('信用');
    await expect(p.locator('#settings-content')).toContainText('只读信誉摘要来自其他用户的互动');
    await expect(p.locator('#settings-content')).toContainText('评价');
    await expect(p.locator('#settings-content')).toContainText('星级');
    await expect(p.locator('#settings-content')).toContainText('匹配数');
    await expect(p.locator('#settings-content')).toContainText('年龄已验证');
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.profile);
    await p.locator('#settings-edit-profile-btn').click();
    await expect(p.locator('#edit-profile-form')).toContainText('头像');
    await expect(p.locator('#edit-profile-form')).toContainText('输入兴趣的默认分类');
    await expect(p.locator('#edit-profile-form')).toContainText('资料项目');
    await expect(p.locator('#profile-languages-input')).toHaveCount(0);
    await expect(p.locator('.profile-language-option[value="en"]')).toBeChecked();
    await expect(p.locator('.profile-language-option[value="zh"]').locator('xpath=..')).toContainText('中文');
    await p.locator('.profile-language-option[value="zh"]').check();
    await expect(p.locator('#profile-interest-category-default option[value="community"]')).toHaveText('社区');
    await expect(p.locator('.profile-visibility-select').first().locator('option[value="public"]')).toHaveText('所有人');
    await p.locator('#add-profile-qa-btn').click();
    await expect(p.locator('.profile-question-input').last()).toHaveAttribute('placeholder', '问题');
    await expect(p.locator('.remove-profile-qa-btn').last()).toHaveText('移除');
    await expect(p.locator('#save-profile-btn')).toHaveText('保存资料');
    await p.locator('#save-profile-btn').click();
    await expect(p.locator('#settings-content')).toContainText('语言: 英语, 中文');
    await p.locator('.nav-btn[data-view="me"]').click();
    await afterNav();
    await expect(p.locator('#answers-content')).toContainText('你收到并回答的话题会显示在这里');
    await p.evaluate(() => {
      ((w: any, records: Record<string, unknown>) => { if (w.__iinpublic_answer_history_seed) w.__iinpublic_answer_history_seed(records); else w.__iinpublic_pending_answer_history = { ...(w.__iinpublic_pending_answer_history || {}), ...records }; })(window, {
        support_message_leak: {
          id: 'support_message_leak',
          talkId: 'support_message_leak',
          title: 'Welcome to IinPublic, Ming. TechSupport is here if you need help.',
          type: 'flow',
          language: 'en',
          supportMessage: true,
          supportChannel: true,
          outcome: 'mismatch',
          answeredAt: new Date().toISOString(),
          senderIds: ['iinpublic-root-techsupport'],
          items: [{
            questionId: 'support',
            answerId: 'welcome',
            prompt: 'Welcome',
            choice: 'Support',
            kind: 'question',
            contextPath: [],
            mode: 'manual',
          }],
        },
        localized_answer: {
          id: 'localized_answer',
          talkId: 'localized_answer_talk',
          title: 'Localized Answer',
          type: 'tag',
          language: 'en',
          outcome: 'match',
          answeredAt: new Date().toISOString(),
          senderIds: ['sender-1'],
          locationRadiusMiles: 5,
          items: [{
            questionId: 'q1',
            answerId: 'a1',
            prompt: 'Coffee',
            choice: 'Checked',
            kind: 'tag',
            booleanTag: true,
            contextPath: [],
            mode: 'manual',
          }],
        },
      });
      localStorage.setItem('myTalks', JSON.stringify({
        localized_history: {
          talkId: 'localized_history',
          title: 'History Row',
          type: 'flow',
          role: 'created',
          disabled: false,
          lastInteraction: new Date().toISOString(),
        },
      }));
      const ui = (window as any).__iinpublic_app?.getApp?.()?.uiManager;
      ui?.displayAnswersList();
    });
    // docs/TODO.md §LL.2 follow-up: no talk metadata (senders/location/mode/type/language
    // badges) is shown on the Me tab anymore — a tag row shows ♡ (liked) or ✕ (passed) and its
    // keyword only (owner design 2026-10-25).
    await expect(p.locator('#answers-content')).toContainText('Coffee');
    await expect(p.locator('#answers-content [data-testid="answer-tag-mark"]').first()).toHaveText('♡');
    await expect(p.locator('#answers-content [data-testid="answer-tag-mark"]').first()).toHaveAttribute('aria-label', '喜欢');
    await expect(p.locator('#answers-content')).not.toContainText('Welcome to IinPublic');
    // A Just once (manual) answer the chatbot remembers in the device graph (OPEN-106).
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showTalkResponseDialog?.({
      id: 'localized_preference_talk', talkId: 'localized_preference_talk', title: 'Coffee', authorId: 'e2e-pref-author',
      type: 'flow', language: 'en', isAdult: false, tags: [], createdAt: new Date().toISOString(), isTemplate: false, usageCount: 0,
      questions: [{ id: 'q1', text: 'Coffee?', answers: [
        { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true },
        { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
      ] }],
    }));
    await p.locator('#talk-response-modal input.choice-radio[data-answer-id="a_yes"][data-mode="manual"]').click({ noWaitAfter: true });
    await expect(p.locator('#talk-response-modal')).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => p.evaluate(async () => ((await (window as any).__iinpublic_graph_remembered?.()) ?? []).length)).toBe(1);
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showPreferencesDialog());
    await expect(p.locator('#preferences-modal')).toContainText('我的回答');
    await expect(p.locator('#preferences-modal')).toContainText('最近回答：');
    // Answer modes are Auto / Manual (03b1afe6); a Just once answer is Manual.
    await expect(p.locator('#preferences-modal .mode-select')).toHaveValue('manual');
    await expect(p.locator('#preferences-modal .preference-item')).toHaveCount(1);
    await expect(p.locator('#preferences-modal .mode-select option')).toHaveText(['自动', '手动']);
    // Auto's scope defaults to "whenever offered"; pin the same-context scope so this keeps
    // covering the temporary (same context and choices) contract.
    await p.evaluate(() => localStorage.setItem('iinpublic_auto_answer_scope', 'same-context'));
    await p.locator('#preferences-modal .mode-select').selectOption('auto');
    await expect(p.locator('.notification').filter({ hasText: '仅在上下文和选项相同时重复此选择' })).toBeVisible();
    await expect
      .poll(() => p.evaluate(async () => ((await (window as any).__iinpublic_graph_remembered?.()) ?? [])[0]?.reuse || ''))
      .toBe('auto');
    await p.locator('#close-preferences-modal').click();
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showMyTalksDialog());
    await expect(p.locator('#my-talks-modal')).toContainText('我的话题');
    await expect(p.locator('#my-talks-modal')).toContainText('由我创建');
    await expect(p.locator('#my-talks-modal')).toContainText('流程');
    await expect(p.locator('#my-talks-modal')).toContainText('最近互动：');
    await expect(p.locator('#my-talks-modal')).toContainText('广播开启');
    await p.locator('#close-my-talks-modal').click();
    await p.evaluate(() => {
      (window as any).__iinpublic_answer_history_clear?.();
      (window as any).__iinpublic_collection_edit?.('myTalks', { clear: true });
    });
    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.languages);
    await p.locator('#settings-ui-language').selectOption('en');
    await expect(p.locator('.nav-btn[data-view="settings"] .nav-label')).toHaveText('Settings');
    await p.locator('#settings-profile-languages').selectOption('zh');
    await expect(p.locator('.nav-btn[data-view="settings"] .nav-label')).toHaveText('Settings');
    await expect(p.locator('#settings-ui-language')).toHaveValue('en');
    await p.locator('#settings-profile-languages').selectOption('en');
    await p.locator('.settings-filter-language-option[value="zh"]').check();
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.talkBehavior);
    await p.locator('#settings-copy-talk-autosave').uncheck();
    await p.locator('#settings-chatbot-enabled').uncheck();
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.contentFilters);
    await p.locator('#settings-grammar-filter').uncheck();
    await p.locator('#settings-dirty-words-filter').uncheck();
    await p.locator('#settings-custom-blocked').fill('alpha, beta');
    await backToSettingsMenu(p);

    await expect
      .poll(async () => p.evaluate(() => {
        const filters = JSON.parse((((window as any).__iinpublic_collection?.('appData') ?? {})['iinpublic_talk_intake_filters'] ?? null) || '{}');
        return {
          allowedLanguages: filters.allowedLanguages,
          requireGoodGrammar: filters.requireGoodGrammar,
          blockDirtyWords: filters.blockDirtyWords,
          customBlockedTerms: filters.customBlockedTerms,
          copyTalkAutoSave: localStorage.getItem('copyTalkAutoSave'),
          chatbotEnabled: localStorage.getItem('chatbotEnabled'),
        };
      }))
      .toEqual({
        allowedLanguages: ['en', 'zh'],
        requireGoodGrammar: false,
        blockDirtyWords: false,
        customBlockedTerms: ['alpha', 'beta'],
        copyTalkAutoSave: 'false',
        chatbotEnabled: 'false',
      });
    await p.locator('.nav-btn[data-view="me"]').click();
    await afterNav();
    await expect(p.locator('#settings-copy-talk-autosave')).toBeHidden();
    await expect(p.locator('#settings-chatbot-enabled')).toBeHidden();
    await expect(p.locator('.settings-filter-language-option').first()).toBeHidden();
    await expect(p.locator('#settings-custom-blocked')).toBeHidden();
    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();

    await openSettingsSection(p, SETTINGS_SECTION.talkBehavior);
    await expect(p.locator('#settings-copy-talk-autosave')).not.toBeChecked();
    await expect(p.locator('#settings-chatbot-enabled')).not.toBeChecked();
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.languages);
    await expect(p.locator('.settings-filter-language-option[value="en"]')).toBeChecked();
    await expect(p.locator('.settings-filter-language-option[value="zh"]')).toBeChecked();
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.contentFilters);
    await expect(p.locator('#settings-grammar-filter')).not.toBeChecked();
    await expect(p.locator('#settings-dirty-words-filter')).not.toBeChecked();
    await expect(p.locator('#settings-custom-blocked')).toHaveValue('alpha, beta');
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.talkBehavior);
    await p.locator('#settings-sent-after').fill('2026-05-01T09:30');
    await expect
      .poll(async () => p.evaluate(() => JSON.parse((((window as any).__iinpublic_collection?.('appData') ?? {})['iinpublic_talk_intake_filters'] ?? null) || '{}').sentAfter))
      .toContain('2026-05-01T');

  });

  test('Settings menu shows the running app version', async () => {
    const p = page!;
    await p.click('.nav-btn[data-view="settings"]');
    await expect(p.getByTestId('settings-app-version')).toHaveText(`IinPublic version ${APP_VERSION} · web`);
  });

  test('foreground network recovery does not delay Settings Back or a tab tap', async () => {
    const p = page!;
    await p.locator('.nav-btn[data-view="settings"]').click();
    await openSettingsSection(p, SETTINGS_SECTION.profile);
    const result = await p.evaluate(async () => {
      const win = window as any;
      win.IinPublicBackground = {
        configure: () => true,
        requestEvents: (id: string) => {
          window.setTimeout(() => window.dispatchEvent(new CustomEvent('iinpublic-background-agent-events', {
            detail: { id, payload: '{"events":[]}' },
          })), 2000);
          return true;
        },
        // This is the old synchronous bridge call. A regression to it stalls the page for 2s.
        events: () => {
          const until = performance.now() + 2000;
          while (performance.now() < until) { /* emulate a slow native loopback request */ }
          return '{"events":[]}';
        },
      };
      const start = performance.now();
      window.dispatchEvent(new Event('iinpublic-native-resume'));
      await new Promise((resolve) => window.setTimeout(resolve, 150));
      document.getElementById('back-to-settings-menu')?.click();
      const settingsMenuVisible = getComputedStyle(document.getElementById('settings-menu-container')!).display !== 'none';
      (document.querySelector('.nav-btn[data-view="chatrooms"]') as HTMLElement).click();
      return {
        elapsedMs: performance.now() - start,
        settingsMenuVisible,
        chatroomsActive: document.getElementById('chatrooms-view')?.classList.contains('active'),
      };
    });
    expect(result.settingsMenuVisible).toBe(true);
    expect(result.chatroomsActive).toBe(true);
    expect(result.elapsedMs).toBeLessThan(1000);
  });

  test('the native background policy names its key and an increasing revision', async () => {
    const p = page!;
    const result = await p.evaluate(() => {
      const win = window as any;
      const sent: any[] = [];
      win.IinPublicBackground = { configure: (json: string) => { sent.push(JSON.parse(json)); return true; } };
      const app = win.__iinpublic_app.getApp();
      app.syncNativeBackgroundAgent();
      app.syncNativeBackgroundAgent();
      return { sent, pub: app.currentUser?.pub, userId: app.currentUser?.id };
    });
    expect(result.sent.length).toBeGreaterThanOrEqual(2);
    const [first, second] = result.sent.slice(-2);
    expect(result.pub).toBeTruthy();
    expect(first).toMatchObject({ userId: result.userId, publicKey: result.pub });
    expect(Number.isSafeInteger(first.revision)).toBe(true);
    expect(second.revision).toBeGreaterThan(first.revision);
  });

  test('custom room creation opens the newly created room', async () => {
    const p = page!;
    const roomName = `Mesa College ${Date.now()}`;
    const description = 'Coffee, study, and campus events';
    const headline = 'Open late for students';

    await p.locator('.nav-btn[data-view="chatrooms"]').click();
    await afterNav();
    await clickAppBarActionAt(p, '#create-custom-chatroom-btn');
    await p.locator('#custom-room-type').selectOption('business');
    await p.locator('#custom-room-business-headline').fill(headline);
    await p.locator('#custom-room-name').fill(roomName);
    await p.locator('#custom-room-description').fill(description);
    // Capacity is unified for all rooms (77d25137) — no per-room capacity input anymore.
    await p.locator('[data-testid="custom-room-submit-btn"]').click();

    await expect
      .poll(
        async () =>
          p.evaluate((name) => {
            const ui = (window as any).__iinpublic_app.getApp().uiManager as any;
            return ui.getCustomChatroomIds()
              .map((id: string) => ui.getCustomChatroomMeta(id))
              .find((room: any) => room?.name === name)?.id || '';
          }, roomName),
        { timeout: 20_000, message: 'custom room metadata should be available after submit' },
      )
      .not.toBe('');
    const createdRoomId = await p.evaluate((name) => {
      const ui = (window as any).__iinpublic_app.getApp().uiManager as any;
      return ui.getCustomChatroomIds()
        .map((id: string) => ui.getCustomChatroomMeta(id))
        .find((room: any) => room?.name === name)?.id || '';
    }, roomName);

    await p.evaluate((chatroomId) => {
      const ui = (window as any).__iinpublic_app.getApp().uiManager as any;
      ui.showChatroomDetail(chatroomId);
    }, createdRoomId);
    await expect(p.locator('#current-chatroom-title')).toContainText(roomName, { timeout: 10_000 });
    await expect
      .poll(
        async () =>
          p.evaluate((chatroomId) => {
            const ui = (window as any).__iinpublic_app.getApp().uiManager as any;
            const meta = ui.getCustomChatroomMeta(chatroomId);
            return {
              description: meta?.description || '',
              headline: meta?.businessInfo?.headline || '',
            };
          }, createdRoomId),
        { timeout: 10_000 },
      )
      .toEqual({ description, headline });
  });

  test('answering stores flat history; auto-save copies only accepted tags into OUT', async () => {
    const p = page!;

    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.talkBehavior);
    await p.locator('#settings-copy-talk-autosave').check();

    const result = await p.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const ui = app.uiManager as any;
      const talk = {
        id: 'incoming_flat_history_1',
        title: 'Flat History Incoming Talk',
        type: 'flow',
        authorId: 'sender-flat-history',
        createdAt: '2026-05-14T12:00:00.000Z',
        locationRadiusMiles: 5,
        questions: [
          {
            id: 'q1',
            text: 'Preferred campus food?',
            answers: [
              { id: 'a1', text: 'Tacos', isMatch: true, counter: 2 },
              { id: 'a2', text: 'Pizza', isMatch: false },
            ],
          },
        ],
      };
      ui.completeTalk(talk, [{ questionId: 'q1', answerId: 'a1', answerText: 'Tacos', mode: 'manual' }], 'match');
      const myTalks = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
      const history = ((window as any).__iinpublic_answer_history?.() ?? {});
      const record = Object.values(history)[0] as any;
      return {
        role: myTalks.incoming_flat_history_1?.role,
        outTitle: myTalks.incoming_flat_history_1?.title,
        historyCount: Object.keys(history).length,
        record,
        serializedRecord: JSON.stringify(record),
      };
    });

    // Auto-save is on, but a Flow talk is copied only by the user's choice (row 📋, OPEN-55).
    expect(result.role).toBe('answered');
    expect(result.outTitle).toBe('Flat History Incoming Talk');
    expect(result.historyCount).toBe(1);
    expect(result.record.title).toBe('Flat History Incoming Talk');
    expect(result.record.items).toEqual([
      expect.objectContaining({
        questionId: 'q1',
        answerId: 'a1',
        prompt: 'Preferred campus food?',
        choice: 'Tacos',
        kind: 'question',
      }),
    ]);
    expect(result.serializedRecord).not.toContain('"questions"');

    await p.locator('.nav-btn[data-view="talks"]').click();
    await afterNav();
    await expect(p.locator('.talk-list-item[data-role="copied"]').filter({ hasText: 'Flat History Incoming Talk' })).toHaveCount(0);

    await p.locator('.nav-btn[data-view="me"]').click();
    await afterNav();
    await expect(p.locator('#answers-content')).toContainText('Preferred campus food?');
    await expect(p.locator('#answers-content')).toContainText('Tacos');

    const answerTag = (id: string, title: string) => p.evaluate(({ talkId, talkTitle }) => {
      const ui = (window as any).__iinpublic_app.getApp().uiManager as any;
      const talk = {
        id: talkId,
        title: talkTitle,
        type: 'tag',
        authorId: 'sender-tag',
        questions: [{ id: 'q2', text: talkTitle, answers: [{ id: 'a2', text: talkTitle, isMatch: true }] }],
      };
      ui.completeTalk(talk, [{ questionId: 'q2', answerId: 'a2', answerText: talkTitle, mode: 'manual' }], 'match');
      const myTalks = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
      const history = ((window as any).__iinpublic_answer_history?.() ?? {});
      return {
        copiedRole: myTalks[talkId]?.role,
        historyTitles: Object.values(history).map((record: any) => record.title),
      };
    }, { talkId: id, talkTitle: title });
    expect((await answerTag('incoming_tag_copy_1', 'hiking')).copiedRole).toBe('copied');

    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.talkBehavior);
    await p.locator('#settings-copy-talk-autosave').uncheck();
    const disabledCopyResult = await answerTag('incoming_no_copy_2', 'History Only Incoming Talk');
    expect(disabledCopyResult.copiedRole).toBe('answered');
    expect(disabledCopyResult.historyTitles).toContain('History Only Incoming Talk');
    await p.locator('.nav-btn[data-view="talks"]').click();
    await afterNav();
    await expect(p.locator('.talk-list-item[data-role="copied"]').filter({ hasText: 'History Only Incoming Talk' })).toHaveCount(0);
  });

  test('Me filters outcome and sorts answer history; Talks keeps unanswered IN above answered history', async () => {
    const p = page!;
    await p.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const ui = app.uiManager as any;
      ((w: any, records: Record<string, unknown>) => { if (w.__iinpublic_answer_history_seed) w.__iinpublic_answer_history_seed(records); else w.__iinpublic_pending_answer_history = { ...(w.__iinpublic_pending_answer_history || {}), ...records }; })(window, {
        oldMismatch: {
          id: 'oldMismatch', talkId: 'answered-old', title: 'Older mismatch', type: 'flow', language: 'en',
          outcome: 'mismatch', answeredAt: '2026-01-02T12:00:00.000Z', senderIds: ['sender-a'],
          items: [{ questionId: 'q1', answerId: 'a1', prompt: 'Old question?', choice: 'No', kind: 'question', contextPath: [] }],
        },
        newMatch: {
          id: 'newMatch', talkId: 'answered-new', title: 'Newest match', type: 'tag', language: 'en',
          outcome: 'match', answeredAt: '2026-02-02T12:00:00.000Z', senderIds: ['sender-b'],
          items: [{ questionId: 'q2', answerId: 'a2', prompt: 'New question?', choice: 'Yes', kind: 'question', contextPath: [] }],
        },
      });
      localStorage.setItem('myTalks', JSON.stringify({
        'answered-old': {
          talkId: 'answered-old', title: 'Older mismatch', type: 'flow', role: 'answered',
          outcome: 'mismatch',
          lastInteraction: '2026-02-02T00:00:00.000Z',
          fullTalk: { id: 'answered-old', title: 'Older mismatch', type: 'flow', questions: [] },
        },
      }));
    });

    await p.locator('.nav-btn[data-view="me"]').click();
    await afterNav();
    // docs/TODO.md §LL.2 follow-up: the row's visible content is the question prompt, not the
    // talk title (data-outcome/data-answer-text/data-search-text/data-answered-at, which the
    // filter bar reads, are unaffected by the redesign).
    await expect(p.locator('#answers-list .answer-talk-item')).toHaveCount(2);
    await p.locator('#me-outcome-filter').selectOption('match');
    await expect(p.locator('#answers-list .answer-talk-item:visible')).toHaveCount(1);
    await expect(p.locator('#answers-list .answer-talk-item:visible')).toContainText('New question?');
    await p.locator('#me-outcome-filter').selectOption('all');
    await p.locator('#me-answer-sort').selectOption('answered-asc');
    await expect(p.locator('#answers-list .answer-talk-item').first()).toContainText('Old question?');
    await p.locator('#me-answer-filter').fill('yes');
    await expect(p.locator('#answers-list .answer-talk-item:visible')).toHaveCount(1);
    await expect(p.locator('#answers-list .answer-talk-item:visible')).toContainText('New question?');
    await p.locator('#me-answer-filter').fill('');
    await p.locator('#me-answer-date-from').fill('2026-01-01');
    await p.locator('#me-answer-date-to').fill('2026-01-31');
    await expect(p.locator('#answers-list .answer-talk-item:visible')).toHaveCount(1);
    await expect(p.locator('#answers-list .answer-talk-item:visible')).toContainText('Old question?');
    await p.locator('#me-clear-filters').click();
    await expect(p.locator('#answers-list .answer-talk-item:visible')).toHaveCount(2);
    await expect(p.locator('#me-answer-sort')).toHaveValue('answered-desc');

    await p.locator('.nav-btn[data-view="talks"]').click();
    await afterNav();
    // The Talks tab click emits `needIncomingTalkClusters`, whose async local-Gun refresh
    // REPLACES the UI cluster snapshot (applyIncomingTalkClusters). Inject the UI-only
    // cluster only after that refresh settles so it cannot be clobbered (flaky under load).
    await p.evaluate(async () => {
      const app = (window as any).__iinpublic_app.getApp();
      await app.syncIncomingClustersFromServer();
      const ui = app.uiManager as any;
      ui.setIncomingTalkClusters([{
        identityKey: 'fresh-incoming', title: 'Fresh incoming', type: 'flow', isAnswered: false,
        latestTalkId: 'fresh-incoming', updatedAt: '2026-01-15T00:00:00.000Z', senders: { sender: { senderName: 'Sender' } },
        latestTalk: { id: 'fresh-incoming', title: 'Fresh incoming', type: 'flow', authorId: 'sender', questions: [] },
      }]);
      ui.displayTalksList();
    });
    const incoming = p.locator('.talk-list-item[data-role="incoming"]');
    // Answered talks are read: hidden from the default Unanswered inbox, recoverable via All.
    await expect(incoming).toHaveCount(1);
    await expect(incoming.first()).toContainText('Fresh incoming');
    await p.locator('#talks-filter-completion').selectOption('all');
    await expect(incoming).toHaveCount(2);
    await expect(incoming.first()).toContainText('Fresh incoming');
    await expect(incoming.nth(1)).toContainText('Older mismatch');
    await expect(incoming.nth(1)).toHaveClass(/talk-incoming-answered/);
    await p.locator('#talks-filter-outcome').selectOption('mismatch');
    await expect(p.locator('.talk-list-item[data-role="incoming"]:visible')).toHaveCount(1);
    await expect(p.locator('.talk-list-item[data-role="incoming"]:visible')).toContainText('Older mismatch');
    await p.locator('#talks-filter-outcome').selectOption('all');
    await p.locator('#talks-filter-date-from').fill('2026-02-01');
    await expect(p.locator('.talk-list-item[data-role="incoming"]:visible')).toHaveCount(1);
    await expect(p.locator('.talk-list-item[data-role="incoming"]:visible')).toContainText('Older mismatch');
  });

  test('chatbot room-entry auto-send emits only pending talks and does not replay recorded delivery', async () => {
    const p = page!;
    const result = await p.evaluate(async () => {
      const app = (window as any).__iinpublic_app.getApp();
      const ui = app.uiManager as any;
      const userId = app.getCurrentUser().id;
      const fullTalk = { id: 'autoOut', title: 'Automatic room entry talk', type: 'flow', questions: [{ id: 'q', text: 'Ready?', answers: [] }] };
      localStorage.setItem('myTalks', JSON.stringify({
        autoOut: {
          talkId: 'autoOut', title: 'Automatic room entry talk', type: 'flow', role: 'created',
          lastInteraction: '2026-06-20T00:00:00.000Z',
          fullTalk,
        },
      }));
      ui.setCurrentChatroomId('global');
      ui.updateChatroomMembers([{ userId: 'peer-auto', stageName: 'Auto Peer' }], userId);
      const emitted: any[] = [];
      ui.on('broadcastTalk', (event: any) => emitted.push(event));
      ui.broadcastPendingTalksOnRoomEntry();
      const first = emitted.map((event) => ({ automatic: event.automatic, talkIds: event.talkIds, memberIds: event.members.map((m: any) => m.userId) }));
      // docs/TODO.md §W Gap 2: simulate "already sent" via the unified ledger mechanism —
      // the same write deliverTalkToReceiversOverMesh itself does on a real send.
      await app.markTalkSentToPeerForE2e({ peerId: 'peer-auto', talkId: 'autoOut', talkData: fullTalk });
      ui.broadcastPendingTalksOnRoomEntry();
      const emittedCountAfterNoReplay = emitted.length;
      // A metadata-only touch (no content change) must NOT un-suppress — ledger suppression
      // is content-hash keyed, unlike the old revision-key scheme it replaced.
      const talksMetaTouch = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
      talksMetaTouch.autoOut.lastInteraction = '2026-06-21T00:00:00.000Z';
      localStorage.setItem('myTalks', JSON.stringify(talksMetaTouch));
      ui.broadcastPendingTalksOnRoomEntry();
      const emittedCountAfterMetaTouch = emitted.length;
      // A genuine content change (different question text → different identityKey) must
      // un-suppress.
      const talksContentChange = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
      talksContentChange.autoOut.fullTalk.questions[0].text = 'Ready now?';
      localStorage.setItem('myTalks', JSON.stringify(talksContentChange));
      ui.broadcastPendingTalksOnRoomEntry();
      return {
        first,
        emittedCountAfterNoReplay,
        emittedCountAfterMetaTouch,
        emittedCountAfterContentChange: emitted.length,
        revised: emitted[1]?.talkIds || [],
      };
    });

    expect(result.first).toEqual([{
      automatic: true,
      talkIds: ['autoOut'],
      memberIds: ['peer-auto'],
    }]);
    expect(result.emittedCountAfterNoReplay).toBe(1);
    expect(result.emittedCountAfterMetaTouch).toBe(1);
    expect(result.emittedCountAfterContentChange).toBe(2);
    expect(result.revised).toEqual(['autoOut']);
  });

  test('settings tolerates legacy string-valued profile and filter fields', async () => {
    const p = page!;
    await p.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const ui = app.uiManager;
      ui.showMainInterface({
        id: 'legacy-user',
        stageName: 'Legacy User',
        profile: [],
        reputation: {
          questionsAnswered: 0,
          talksSent: 0,
          matchesFound: 0,
          friendsCount: 0,
          mutualFriendsCount: 0,
          likedCount: 0,
          dislikedCount: 0,
          starRating: 3,
          reviewCount: 0,
          ageVerified: false,
          ageVerificationVotes: 0,
          blockCount: 0,
          isHidden: false,
        },
        location: { region: 'region_37.77_-122.42', chatrooms: ['global'] },
        languages: 'en, zh',
        interests: [],
        createdAt: new Date(),
        lastActive: new Date(),
        talkFilters: {
          allowedLanguages: 'en, zh',
          requireGoodGrammar: true,
          blockDirtyWords: false,
          allowedTalkTypes: 'flow',
          customBlockedTerms: 'spam, scam',
        },
      });
    });

    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await expect(p.locator('body')).not.toContainText('Oops! Something went wrong');

    await openSettingsSection(p, SETTINGS_SECTION.languages);
    await expect(p.locator('#settings-profile-languages')).toHaveValue('en');
    await expect
      .poll(() =>
        p.locator('#settings-filter-languages').evaluate((container) =>
          Array.from(container.querySelectorAll<HTMLInputElement>('.settings-filter-language-option:checked'))
            .map((option) => option.value)
            .sort()
            .join(','),
        ),
      )
      .toBe('en,zh');
    await backToSettingsMenu(p);

    await openSettingsSection(p, SETTINGS_SECTION.contentFilters);
    await expect(p.locator('#settings-custom-blocked')).toHaveValue('spam, scam');
  });

  test('broadcast history (ledger-based, §W Gap 2) suppresses unchanged repeat room sends', async () => {
    const p = page!;
    const result = await p.evaluate(async () => {
      const app = (window as any).__iinpublic_app.getApp();
      const ui = app.uiManager as any;
      const fullTalk = {
        id: 'repeat_talk_1',
        title: 'Repeat Guard',
        type: 'flow',
        questions: [{ id: 'q1', text: 'Repeat?', answers: [{ id: 'a1', text: 'Yes', isMatch: true }] }],
      };
      const talk = {
        id: 'repeat_talk_1',
        title: 'Repeat Guard',
        type: 'flow',
        role: 'created',
        lastInteraction: '2026-05-14T00:00:00.000Z',
        fullTalk,
      };
      localStorage.setItem('myTalks', JSON.stringify({ repeat_talk_1: talk }));
      const before = ui.getUnsentBroadcastTalkIds('global', ['peer-1']);
      await app.markTalkSentToPeerForE2e({ peerId: 'peer-1', talkId: 'repeat_talk_1', talkData: fullTalk });
      const afterSame = ui.getUnsentBroadcastTalkIds('global', ['peer-1']);
      // Metadata-only touch (lastInteraction) — same content, must stay suppressed.
      localStorage.setItem('myTalks', JSON.stringify({
        repeat_talk_1: { ...talk, lastInteraction: '2026-05-14T00:01:00.000Z' },
      }));
      const afterMetaTouch = ui.getUnsentBroadcastTalkIds('global', ['peer-1']);
      // Genuine content change — different identityKey, must un-suppress.
      const revisedFullTalk = { ...fullTalk, questions: [{ id: 'q1', text: 'Repeat again?', answers: [{ id: 'a1', text: 'Yes', isMatch: true }] }] };
      localStorage.setItem('myTalks', JSON.stringify({
        repeat_talk_1: { ...talk, fullTalk: revisedFullTalk },
      }));
      const afterContentChange = ui.getUnsentBroadcastTalkIds('global', ['peer-1']);
      return { before, afterSame, afterMetaTouch, afterContentChange };
    });

    expect(result.before).toEqual(['repeat_talk_1']);
    expect(result.afterSame).toEqual([]);
    expect(result.afterMetaTouch).toEqual([]);
    expect(result.afterContentChange).toEqual(['repeat_talk_1']);
  });

  test('route responses preview the selected branch and resume saved progress', async () => {
    const p = page!;
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showTalkResponseDialog({
      id: 'route-response-draft',
      title: 'Route draft',
      type: 'route',
      questions: [
        {
          id: 'q1',
          text: 'Start here?',
          answers: [{ id: 'go', text: 'Continue', nextQuestionId: 'q2' }],
        },
        {
          id: 'q2',
          text: 'Resumed question?',
          answers: [{ id: 'finish', text: 'Finish', isTerminal: true }],
        },
      ],
    }, { skipAutoAnswer: true }));

    await p.locator('.choice-radio[data-answer-id="go"][data-mode="manual"]').check();
    await expect(p.locator('[data-testid="route-branch-preview"]')).toContainText('This leads to: Resumed question?');
    await p.locator('[data-testid="route-branch-continue"]').click();
    await expect(p.locator('#talk-response-modal')).toContainText('Question 2 of 2');
    await p.locator('[data-testid="close-response-btn"]').click();

    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showTalkResponseDialog({
      id: 'route-response-draft',
      title: 'Route draft',
      type: 'route',
      questions: [
        {
          id: 'q1',
          text: 'Start here?',
          answers: [{ id: 'go', text: 'Continue', nextQuestionId: 'q2' }],
        },
        {
          id: 'q2',
          text: 'Resumed question?',
          answers: [{ id: 'finish', text: 'Finish', isTerminal: true }],
        },
      ],
    }, { skipAutoAnswer: true }));
    await expect(p.locator('#talk-response-modal')).toContainText('Question 2 of 2');
    await p.locator('[data-testid="close-response-btn"]').click();
  });
});
