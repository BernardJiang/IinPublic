import { deviceUiLanguage, languageOptionLabel, uiLanguageFromProfile, uiText } from '../../web/ui/ui-translations';

describe('UI translations', () => {
  it('uses Chinese for a Chinese primary profile language', () => {
    expect(uiLanguageFromProfile(['zh', 'en'])).toBe('zh');
    expect(uiText('zh', 'navSettings')).toBe('设置');
    expect(uiText('zh', 'repliesGroupTalk')).toBe('按话题分组');
    expect(uiText('zh', 'meNoAnswers')).toContain('回答');
    expect(uiText('zh', 'editorRouteAddChild')).toBe('+ 后续问题');
    expect(uiText('zh', 'editorRouteKindMatch')).toBe('匹配');
    expect(uiText('zh', 'storageLocalNodeSupervisor')).toBe('本地节点管理器');
    expect(uiText('zh', 'storageTransportFallback')).toBe('传输回退');
    expect(uiText('zh', 'storageSupportBootstrap')).toBe('支持引导');
    expect(uiText('zh', 'storagePurposeChatrooms')).toContain('聊天室');
    expect(uiText('zh', 'storageDisabled')).toBe('已禁用');
    expect(uiText('zh', 'meProfileVisibilityHelp')).toContain('可见范围');
    expect(uiText('zh', 'meCreditHelp')).toContain('信誉摘要');
    expect(uiText('zh', 'meTrendNoData')).toContain('广播定向数据');
    expect(uiText('zh', 'stageDialogNewName')).toBe('新昵称');
    expect(uiText('zh', 'profileDialogAttributes')).toBe('资料项目');
    expect(uiText('zh', 'interestCategoryCommunity')).toBe('社区');
    expect(uiText('zh', 'chatroomCreateTitle')).toBe('新建聊天室');
    expect(uiText('zh', 'chatroomRenameTitle')).toBe('重命名房间');
    expect(uiText('zh', 'broadcastCancelled')).toBe('已取消广播。');
    expect(uiText('zh', 'travelEnabled')).toContain('旅行模式');
    expect(uiText('zh', 'talksCreatedSent')).toContain('聊天室');
    expect(uiText('zh', 'talksCompletedOutcome')).toContain('结果');
    expect(uiText('zh', 'talksMatchNoticePrefix')).toBe('匹配！');
    expect(uiText('zh', 'editorCannotSave')).toContain('无法保存');
    expect(uiText('zh', 'settingsDistanceInvalid')).toContain('最小距离');
    expect(uiText('zh', 'settingsStageNameReserved')).toContain('保留');
    expect(uiText('zh', 'settingsPhotoInvalidType')).toContain('图片');
    expect(uiText('zh', 'contactAgeVoteSubmitted')).toContain('年龄');
    expect(uiText('zh', 'contactBlockedNotice')).toContain('话题投递');
    expect(uiText('zh', 'contactsSupportBuiltIn')).toContain('内置支持');
    expect(uiText('zh', 'supportAutoAnswerPrefix')).toContain('自动');
    expect(uiText('zh', 'supportNewQuestionAck')).toContain('新问题');
    expect(uiText('zh', 'contactMuteSupport')).toContain('静音');
    expect(uiText('zh', 'contactSupportNotificationsMuted')).toContain('本地');
    expect(uiText('zh', 'contactMatchToChat')).toContain('开始对话');
    expect(uiText('zh', 'conversationNotInChatroom')).toContain('聊天室');
    expect(uiText('zh', 'conversationMessageSent')).toContain('已发送');
    expect(uiText('zh', 'conversationLoadFailed')).toContain('加载对话');
    expect(uiText('zh', 'peerChannelStatus')).toContain('频道传输');
    expect(uiText('zh', 'transportStarGun')).toContain('星型');
    expect(uiText('zh', 'conversationTransport')).toContain('传输');
    expect(uiText('zh', 'transportNoFallbackActive')).toContain('未启用');
    expect(uiText('zh', 'transportLastHealthyContact')).toContain('最近确认');
    expect(uiText('zh', 'surveyAnalyticsTitle')).toContain('问卷分析');
    expect(uiText('zh', 'surveyExportSummary')).toContain('导出');
    expect(uiText('zh', 'surveyFollowUpTitle')).toContain('后续问卷');
    expect(languageOptionLabel('zh', 'en', 'English')).toBe('英语');
  });

  it('falls back to English for languages without a completed catalog', () => {
    expect(uiLanguageFromProfile(['es'])).toBe('en');
    expect(uiText(uiLanguageFromProfile(['es']), 'navTalks')).toBe('Talks');
  });
});

describe('deviceUiLanguage (a new user starts in the device language)', () => {
  it('is Chinese for any Chinese variant first in the preferred list', () => {
    for (const tag of ['zh', 'zh-CN', 'zh-TW', 'zh-Hant-HK', 'ZH-sg']) {
      expect(deviceUiLanguage('', [tag, 'en-US'])).toBe('zh');
    }
  });

  it('is English for other languages, an empty list, or Chinese only second', () => {
    expect(deviceUiLanguage('', ['en-US'])).toBe('en');
    expect(deviceUiLanguage('', ['ja-JP'])).toBe('en');
    expect(deviceUiLanguage('', [])).toBe('en');
    expect(deviceUiLanguage('', ['en-GB', 'zh-CN'])).toBe('en');
  });

  it('lets ?ui_lang= override the device language', () => {
    expect(deviceUiLanguage('?ui_lang=en', ['zh-TW'])).toBe('en');
    expect(deviceUiLanguage('?x=1&ui_lang=zh', ['en-US'])).toBe('zh');
    expect(deviceUiLanguage('?ui_lang=fr', ['zh-TW'])).toBe('zh');
  });

  it('decides the UI language only while the profile has none', () => {
    expect(uiLanguageFromProfile(['en'])).toBe('en');
  });
});
