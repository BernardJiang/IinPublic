import { applyMeAnswerFilter } from './answers-view';
import { ensureGraphAnswerHistory, setGraphAnswerActivityIncluded } from './graph-answer-history';
import {
  persistCreatorReplyFilterState,
  restoreCreatorReplyFilterState,
} from './creator-replies-view';
import type { User } from '../../shared/types';
import type { UiTranslationKey } from './ui-translations';
import { appDataLoaded } from '../services/core-storage';
import { settingsStorage } from '../services/core-storage';
import { openMatchCollectionContacts } from './graph-focus';
import { showIconLegendDialog } from './icon-legend-dialog';
import { escapeHtml } from './ui-formatters';

const chatroomActionDelegationDocuments = new WeakSet<Document>();

export interface AppShellControlsDeps {
  t: (key: UiTranslationKey) => string;
  emit: (event: string, payload?: unknown) => void;
  showDmInboxPicker: () => void;
  allowOutgoingMessage: (message: string) => boolean;
  showTalkEditorDialog: () => void;
  /** ⋯ on Me: the chatbot forgets my answers and asks again. */
  askEverythingAgain: () => void;
  /** Talks AppBar ⋯ → 📊 Statistics. */
  showStatisticsDialog?: () => void;
  showChatroomList: () => void;
  handleCreateCustomChatroomClick: () => Promise<void>;
  showContactsList: () => void;
  resetSettingsSection: () => void;
  restoreTalksTabState: () => void;
  setTalksShowIncoming: (value: boolean) => void;
  setTalksShowOutgoing: (value: boolean) => void;
  setTalkTypeEnabled: (type: string, enabled: boolean) => void;
  setTalksOutSortMode: (value: string) => void;
  setTalksQuery: (value: string) => void;
  setTalksCompletionFilter: (value: string) => void;
  setTalksOutcomeFilter: (value: string) => void;
  setTalksDateFrom: (value: string) => void;
  setTalksDateTo: (value: string) => void;
  persistTalksTabState: () => void;
  displayTalksList: () => void;
  resetCreatorReplyVisibleCount: () => void;
  clearCreatorReplyScope: () => void;
  renderCreatorRepliesIfVisible: () => void;
  getChatroomsDetailRoomId: () => string | null;
  showChatroomDetail: (chatroomId: string) => void;
  dismissMatchNotifications: () => void;
  refreshCreatorReplies: () => Promise<void>;
  getCurrentUser: () => User | undefined;
  showMainInterface: (user: User) => void;
  displayAnswersList: () => void;
  renderSettingsView: (user: User) => void;
  syncHeaderStatusView: (viewName: string) => void;
  syncAppBarActionsForView: (viewName: string) => void;
}

function applyAnswerFilter(deps: AppShellControlsDeps): void {
  applyMeAnswerFilter(deps.t);
}

function bindAnswerFilters(deps: AppShellControlsDeps): void {
  const refreshActivity = (): void => {
    const sort = (document.getElementById('me-answer-sort') as HTMLSelectElement | null)?.value;
    const usesActivity = sort === 'answer-changed' || sort === 'chatbot-count';
    setGraphAnswerActivityIncluded(usesActivity);
    if (usesActivity) void ensureGraphAnswerHistory().then((changed) => { if (changed) deps.displayAnswersList(); }).catch(() => undefined);
  };
  document.querySelectorAll('.me-tag-state-checkbox').forEach((checkbox) => {
    checkbox.addEventListener('change', () => applyAnswerFilter(deps));
  });
  ['me-outcome-filter', 'me-answer-sort', 'me-answer-date-from', 'me-answer-date-to'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => applyAnswerFilter(deps));
  });
  document.getElementById('me-answer-sort')?.addEventListener('change', refreshActivity);
  ['answers-search-input', 'me-answer-filter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => applyAnswerFilter(deps));
  });
  document.getElementById('me-clear-filters')?.addEventListener('click', () => {
    document.querySelectorAll<HTMLInputElement>('.me-tag-state-checkbox')
      .forEach((checkbox) => { checkbox.checked = checkbox.defaultChecked; });
    const defaults: Record<string, string> = {
      'me-outcome-filter': 'all',
      'me-answer-sort': 'answered-desc',
      'me-answer-filter': '',
      'me-answer-date-from': '',
      'me-answer-date-to': '',
      'answers-search-input': '',
    };
    for (const [id, value] of Object.entries(defaults)) {
      const input = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      if (input) input.value = value;
    }
    applyAnswerFilter(deps);
    refreshActivity();
  });
}

function bindTalkFilters(deps: AppShellControlsDeps): void {
  deps.restoreTalksTabState();
  const bind = (
    id: string,
    eventName: 'change' | 'input',
    update: (target: HTMLInputElement | HTMLSelectElement) => void,
  ) => {
    document.getElementById(id)?.addEventListener(eventName, (event) => {
      update(event.currentTarget as HTMLInputElement | HTMLSelectElement);
      deps.persistTalksTabState();
      deps.displayTalksList();
    });
  };
  bind('talks-filter-incoming', 'change', (target) => {
    deps.setTalksShowIncoming((target as HTMLInputElement).checked);
  });
  bind('talks-filter-outgoing', 'change', (target) => {
    deps.setTalksShowOutgoing((target as HTMLInputElement).checked);
  });
  document.querySelectorAll<HTMLInputElement>('.talks-type-checkbox').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      deps.setTalkTypeEnabled(checkbox.value, checkbox.checked);
      deps.persistTalksTabState();
      deps.displayTalksList();
    });
  });
  bind('talks-out-sort-order', 'change', (target) => deps.setTalksOutSortMode(target.value));
  bind('talks-filter-query', 'input', (target) => deps.setTalksQuery(target.value));
  bind('talks-filter-completion', 'change', (target) => deps.setTalksCompletionFilter(target.value));
  bind('talks-filter-outcome', 'change', (target) => deps.setTalksOutcomeFilter(target.value));
  bind('talks-filter-date-from', 'change', (target) => deps.setTalksDateFrom(target.value));
  bind('talks-filter-date-to', 'change', (target) => deps.setTalksDateTo(target.value));
}

function bindCreatorReplyFilters(deps: AppShellControlsDeps): void {
  // Saved in the device core: restored here once it has loaded, or by the app when it does.
  if (appDataLoaded()) restoreCreatorReplyFilterState();
  const filterIds = [
    'reply-filter-query',
    'reply-filter-outcome',
    'reply-filter-relationship',
    'reply-filter-type',
    'reply-filter-language',
    'reply-filter-from',
    'reply-filter-to',
    'reply-sort-order',
    'reply-group-order',
  ];
  filterIds.forEach((id) => {
    document.getElementById(id)?.addEventListener(
      id === 'reply-filter-query' ? 'input' : 'change',
      () => {
        deps.resetCreatorReplyVisibleCount();
        persistCreatorReplyFilterState();
        deps.renderCreatorRepliesIfVisible();
      },
    );
  });
  document.getElementById('reply-clear-filters')?.addEventListener('click', () => {
    ['reply-filter-query', 'reply-filter-from', 'reply-filter-to'].forEach((id) => {
      const input = document.getElementById(id) as HTMLInputElement | null;
      if (input) input.value = '';
    });
    [
      'reply-filter-outcome',
      'reply-filter-relationship',
      'reply-filter-type',
      'reply-filter-language',
      'reply-sort-order',
      'reply-group-order',
    ].forEach((id) => {
      const select = document.getElementById(id) as HTMLSelectElement | null;
      if (select) {
        select.value = id === 'reply-sort-order'
          ? 'recent'
          : id === 'reply-group-order'
            ? 'none'
            : 'all';
      }
    });
    deps.resetCreatorReplyVisibleCount();
    deps.clearCreatorReplyScope();
    persistCreatorReplyFilterState();
    deps.renderCreatorRepliesIfVisible();
  });
}

function bindPrimaryControls(deps: AppShellControlsDeps): void {
  document.getElementById('dm-inbox-btn')?.addEventListener('click', deps.showDmInboxPicker);
  const sendButton = document.getElementById('send-button');
  const messageInput = document.getElementById('message-input') as HTMLTextAreaElement | null;
  if (sendButton && messageInput) {
    sendButton.addEventListener('click', () => {
      const message = messageInput.value.trim();
      // An empty Send takes the user to the composer rather than doing nothing visible.
      if (!message) { messageInput.focus(); return; }
      if (!deps.allowOutgoingMessage(message)) return;
      messageInput.value = '';
      deps.emit('sendMessage', {
        conversationId: 'default', message,
        onError: () => { if (!messageInput.value) messageInput.value = message; },
      });
    });
    messageInput.addEventListener('keypress', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendButton.click();
      }
    });
    messageInput.addEventListener('input', () => {
      messageInput.style.height = 'auto';
      messageInput.style.height = `${Math.min(messageInput.scrollHeight, 120)}px`;
    });
  }
  document.getElementById('create-talk-btn')?.addEventListener('click', deps.showTalkEditorDialog);
  document.getElementById('me-ask-again-btn')?.addEventListener('click', deps.askEverythingAgain);
  document.getElementById('talks-statistics-btn')?.addEventListener('click', () => deps.showStatisticsDialog?.());
  document.getElementById('icon-legend-btn')?.addEventListener('click', () => showIconLegendDialog({ text: deps.t, escapeHtml }));
  document.getElementById('back-to-chatrooms')?.addEventListener('click', deps.showChatroomList);
  if (!chatroomActionDelegationDocuments.has(document)) {
    chatroomActionDelegationDocuments.add(document);
    document.body.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('#create-custom-chatroom-btn')) {
        event.preventDefault();
        void deps.handleCreateCustomChatroomClick();
      }
    });
  }
  document.getElementById('return-home-btn')?.addEventListener('click', () => {
    deps.emit('returnHomeFromTravel', {});
  });
  document.getElementById('settings-refresh-location-btn')?.addEventListener('click', () => {
    deps.emit('requestLocationUpdate', {});
  });
  document.getElementById('back-to-contacts-list')?.addEventListener('click', deps.showContactsList);
  document.getElementById('back-to-settings-menu')?.addEventListener('click', deps.resetSettingsSection);
}

/** Bottom-nav tab remembered across app restarts (restored by UIManager.restoreLastTab). */
export const LAST_TAB_KEY = 'iinpublic_last_tab';

/** Re-opens the bottom-nav tab the user was on when the app last closed (chatrooms is the default). */
export function restoreLastTab(): void {
  try {
    const tab = settingsStorage.getItem(LAST_TAB_KEY);
    if (!tab || tab === 'chatrooms') return;
    document.querySelector<HTMLElement>(`.nav-btn[data-view="${tab}"]`)?.click();
  } catch {
    /* optional */
  }
}

/** Finish a first Settings transition only after there is content to display. */
export function showSettingsPanelIfReady(): void {
  const button = document.querySelector<HTMLElement>('.nav-btn[data-view="settings"]');
  const content = document.getElementById('settings-content');
  const panel = document.getElementById('settings-view');
  if (!button?.classList.contains('active') || !content?.hasChildNodes() || !panel) return;
  document.querySelectorAll('.view-panel.active').forEach((view) => view.classList.remove('active'));
  panel.classList.add('active');
}

function bindBottomNavigation(deps: AppShellControlsDeps): void {
  const navButtons = document.querySelectorAll('.nav-btn');
  const viewPanels = document.querySelectorAll('.view-panel');
  const headerTitle = document.getElementById('header-title');
  const headerActions = document.getElementById('header-actions');
  let navigationToken = 0;

  navButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const renderToken = ++navigationToken;
      const targetView = (button as HTMLElement).dataset.view;
      const focusOpening = !!(button as HTMLElement).dataset.focusOpening;
      if (!targetView) return;
      document.getElementById('broadcast-preamble-modal')?.remove();
      try { settingsStorage.setItem(LAST_TAB_KEY, targetView); } catch { /* optional */ }
      navButtons.forEach((candidate) => {
        candidate.classList.toggle('active', candidate === button);
        if (candidate === button) candidate.setAttribute('aria-current', 'page');
        else candidate.removeAttribute('aria-current');
      });
      const settingsContent = document.getElementById('settings-content');
      // Still starting (no identity yet): open Settings anyway with an honest placeholder — leaving
      // the previous tab (e.g. the map) on screen made the tap look ignored. The real Settings
      // replaces it as soon as the identity is known (UIManager adopts the user and re-renders).
      if (targetView === 'settings' && settingsContent && !settingsContent.hasChildNodes() && !deps.getCurrentUser()) {
        const pending = document.createElement('div');
        pending.className = 'settings-pending';
        pending.setAttribute('data-testid', 'settings-pending');
        pending.setAttribute('role', 'status');
        pending.style.cssText = 'padding:24px 16px;color:var(--text-secondary);text-align:center;';
        pending.textContent = deps.t('settingsStarting');
        settingsContent.appendChild(pending);
      }
      // Identity known: the first render happens on the next task; keep the previous panel until
      // then instead of flashing an empty white page.
      const keepPreviousPanel = targetView === 'settings' && !settingsContent?.hasChildNodes();
      if (!keepPreviousPanel) {
        viewPanels.forEach((panel) => panel.classList.remove('active'));
        document.getElementById(`${targetView}-view`)?.classList.add('active');
      }
      if (headerTitle) headerTitle.textContent = '';
      deps.syncHeaderStatusView(targetView);
      if (headerActions) headerActions.style.display = 'flex';
      deps.syncAppBarActionsForView(targetView);

      const render = () => {
        if (renderToken !== navigationToken || !button.classList.contains('active')) return;
        if (targetView === 'chatrooms' && !focusOpening) {
          const detailRoomId = deps.getChatroomsDetailRoomId();
          if (detailRoomId) deps.showChatroomDetail(detailRoomId);
          else deps.showChatroomList();
        }
        if (targetView === 'contacts') {
          deps.dismissMatchNotifications();
          deps.showContactsList();
        }
        if (targetView === 'talks') {
          deps.emit('needIncomingTalkClusters');
          deps.displayTalksList();
          void deps.refreshCreatorReplies();
        }
        if (targetView === 'me') {
          const user = deps.getCurrentUser();
          if (user) deps.showMainInterface(user);
          deps.emit('needConversationSync');
          deps.displayAnswersList();
        }
        if (targetView === 'settings') {
          const user = deps.getCurrentUser();
          if (user) {
            deps.renderSettingsView(user);
            showSettingsPanelIfReady();
          }
        }
      };
      // Commit tab chrome before any view-specific rendering, storage reads or sync work.
      // rAF alone runs before paint; the next task gives the browser a chance to display the tab.
      // Graph links set focusOpening only for this click and then immediately inspect the
      // destination. Keep that contextual transition atomic; ordinary bottom-nav taps defer.
      if (focusOpening) {
        render();
      } else if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => window.setTimeout(render, 0));
      } else {
        window.setTimeout(render, 0);
      }
    });
  });
}

/**
 * "Near 3" opens those people: Chatrooms' list. Where that list already shows, it opens the people
 * the current match collection reached, in Contacts (graph-focus.ts).
 */
function bindNearbyStatusLink(deps: AppShellControlsDeps): void {
  const status = document.getElementById('status-bar-text');
  if (!status || status.dataset.collectionLink) return;
  status.dataset.collectionLink = '1';
  status.setAttribute('role', 'link');
  status.tabIndex = 0;
  const open = (): void => {
    const chatrooms = document.querySelector<HTMLElement>('.nav-btn[data-view="chatrooms"]');
    if (chatrooms && !chatrooms.classList.contains('active')) chatrooms.click();
    else openMatchCollectionContacts();
  };
  status.setAttribute('aria-describedby', 'status-near-hint');
  const hint = document.createElement('span');
  hint.id = 'status-near-hint';
  hint.hidden = true;
  hint.textContent = deps.t('statusNearOpen');
  status.after(hint);
  status.addEventListener('click', open);
  status.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  });
}

export function bindAppShellControls(deps: AppShellControlsDeps): void {
  bindPrimaryControls(deps);
  bindNearbyStatusLink(deps);
  bindAnswerFilters(deps);
  bindTalkFilters(deps);
  bindCreatorReplyFilters(deps);
  bindBottomNavigation(deps);
}
