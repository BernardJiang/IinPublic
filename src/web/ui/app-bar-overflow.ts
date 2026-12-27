import { focusContactsTopicFilter } from './graph-focus';

/**
 * Reflows the legacy ID-based app bar (`#top-header`/`#app-bar-actions`/
 * `#app-bar-overflow-menu`/`#app-bar-overflow-panel`) — sorts actions by priority, then moves
 * whichever don't fit the available width into the overflow panel. Pure DOM layout, no
 * `UIManager` instance state.
 *
 * Note: `app-bar.ts` in this same directory defines a differently-shaped, class-selector-based
 * `updateOverflow`/`renderAppBar`/`AppBarConfig` component system, but is not imported anywhere
 * in the app (confirmed via a repo-wide search) — this function operates on the actual DOM
 * structure `setupAppBarChrome` (`ui-manager.ts`) builds and ships today; the two are unrelated
 * despite the similar name.
 */
/** Room for "4 new answers since yesterday" in the smallest letters. */
const SECOND_LINE_W = 150;

function fitOpenPanel(panel: HTMLElement): void {
  // Download and update banners can sit above the toolbar and take part of the viewport.
  panel.style.setProperty('--app-bar-overflow-top', `${Math.ceil(panel.getBoundingClientRect().top)}px`);
}

export function setAppBarOverflowOpen(panel: HTMLElement, open: boolean, restoreFocus = false): void {
  panel.classList.toggle('open', open);
  const toggle = panel.previousElementSibling as HTMLElement | null;
  if (toggle?.getAttribute('aria-controls') !== panel.id) return;
  toggle.setAttribute('aria-expanded', String(open));
  if (open) fitOpenPanel(panel);
  if (restoreFocus) toggle.focus({ preventScroll: true });
}

/** Leave actions in place during routine status updates so an open panel retains focus. */
function putActionsInOrder(zone: HTMLElement, buttons: readonly HTMLElement[]): void {
  let next: HTMLElement | null = null;
  for (const button of buttons.slice().reverse()) {
    if (button.parentElement !== zone || button.nextElementSibling !== next) zone.insertBefore(button, next);
    next = button;
  }
}

/**
 * The width an element's text needs, not what it has now: an ellipsized child (the headcount's
 * `.status-bar-meta`) keeps its full width in its own scrollWidth while its flex parent reports
 * the shrunk one (11 px for "0 nearby · 1 online" at 390 px, OPEN-118).
 */
function naturalWidth(el: HTMLElement): number {
  // The second line changes by itself: a fixed room, so no button moves when it does (UI-15).
  if (el.id === 'status-bar-links') return SECOND_LINE_W;
  const style = getComputedStyle(el);
  const children = (Array.from(el.children) as HTMLElement[]).filter((child) => getComputedStyle(child).display !== 'none');
  if (!children.length) return el.scrollWidth;
  const widths = children.map(naturalWidth);
  // A flex row lays its children side by side (count, then the Me title); anything else stacks them.
  const row = (style.display === 'flex' || style.display === 'inline-flex') && !style.flexDirection.startsWith('column');
  // Its own scrollWidth would count the empty room it is stretched over.
  return row
    ? widths.reduce((sum, width) => sum + width, 0) + (parseFloat(style.columnGap) || 0) * (widths.length - 1)
    : Math.max(...widths);
}

export function syncAppBarOverflow(): void {
  const bar = document.getElementById('top-header');
  const inlineZone = document.getElementById('app-bar-actions');
  const menu = document.getElementById('app-bar-overflow-menu');
  const panel = document.getElementById('app-bar-overflow-panel');
  if (!bar || !inlineZone || !menu || !panel) return;
  const all = [
    ...Array.from(inlineZone.querySelectorAll<HTMLElement>('.app-bar-action-btn')),
    ...Array.from(panel.querySelectorAll<HTMLElement>('.app-bar-action-btn')),
  ].sort((a, b) => Number(a.dataset.appbarPriority || 0) - Number(b.dataset.appbarPriority || 0));
  const focusedAction = all.find((button) => button === document.activeElement);
  const shown = all.filter((btn) => !btn.classList.contains('appbar-view-hidden') && btn.style.display !== 'none');
  // Rarely used actions (ℹ️ the icon legend) always sit under ⋯, never inline (owner, 2026-11-24).
  const menuOnly = shown.filter((btn) => btn.dataset.appbarMenuOnly === '1');
  const active = shown.filter((btn) => btn.dataset.appbarMenuOnly !== '1');
  const BTN_W = 40;
  const CENTER_MIN = 150;
  const LEFT_W = 40;
  const PADDING = 30;
  const barWidth = bar.clientWidth;
  if (!barWidth) {
    putActionsInOrder(inlineZone, all.filter((button) => !menuOnly.includes(button)));
    putActionsInOrder(panel, menuOnly);
    setAppBarOverflowOpen(panel, false);
    menu.style.display = 'none';
    return;
  }
  // On a phone, an empty back-button slot gives its room to the middle (OPEN-118); on wider bars it
  // stays, so titles do not shift between tabs with and without Back.
  const left = document.getElementById('app-bar-left');
  if (left) {
    const hasBack = Array.from(left.children).some((el) => getComputedStyle(el).display !== 'none');
    left.classList.toggle('is-empty', !hasBack && barWidth < 480);
  }
  const leftWidth = left?.classList.contains('is-empty') ? 0 : LEFT_W;
  // The middle needs room for what it shows (headcount, plus a view title on Me/Settings), so
  // buttons move to ⋯ before the headcount is cut off (owner, 2026-11-24: headcount + 1 button).
  const status = document.getElementById('header-status');
  const centerNeed = status && status.style.display !== 'none'
    ? Array.from(status.children)
      // What is drawn, not the hidden attribute: #status-bar-text's own display rule keeps the
      // headcount visible on every tab.
      .filter((el) => getComputedStyle(el).display !== 'none')
      .reduce((width, el) => width + naturalWidth(el as HTMLElement) + 8, 0)
    : 0;
  // A phone gives the middle up to 70%: its buttons are all still one tap away under ⋯.
  const center = Math.max(CENTER_MIN, Math.min(centerNeed, Math.floor(barWidth * (barWidth < 480 ? 0.7 : 0.6))));
  // Buttons beside the actions that never move to ⋯ (✉️ the DM inbox) take their room first.
  const fixed = Array.from(inlineZone.parentElement?.children ?? [])
    .filter((el) => el !== inlineZone && el !== menu && getComputedStyle(el).display !== 'none')
    .reduce((width, el) => width + (el as HTMLElement).getBoundingClientRect().width, 0);
  const available = barWidth - leftWidth - center - PADDING - BTN_W - fixed;
  const overflowing: HTMLElement[] = [];
  let used = 0;
  for (const btn of active) {
    used += BTN_W;
    if (used > available) overflowing.push(btn);
  }
  // If everything fits once the ⋯ slot is reclaimed, keep it all inline (no ⋯ when nothing needs it).
  if (!menuOnly.length && overflowing.length > 0 && active.length * BTN_W <= available + BTN_W) overflowing.length = 0;
  // The most important action always stays inline (Map on Nearby, ➕ on Talks).
  if (active.length > 0 && overflowing.length === active.length) overflowing.shift();
  const folded = [...overflowing, ...menuOnly];
  const foldedButtons = new Set(folded);
  putActionsInOrder(inlineZone, all.filter((button) => !foldedButtons.has(button)));
  putActionsInOrder(panel, folded);
  menu.style.display = folded.length > 0 ? 'flex' : 'none';
  if (folded.length === 0) setAppBarOverflowOpen(panel, false);
  else if (panel.classList.contains('open')) fitOpenPanel(panel);
  if (focusedAction && document.activeElement !== focusedAction && shown.includes(focusedAction)) {
    const focusTarget = foldedButtons.has(focusedAction) && !panel.classList.contains('open')
      ? document.getElementById('app-bar-overflow-btn')
      : focusedAction;
    focusTarget?.focus({ preventScroll: true });
  }
}

export type AppBarChromeDeps = {
  t: (key: import('./ui-translations').UiTranslationKey) => string;
  showBroadcastToGroupDialog: () => void;
};

/**
 * Binds the app bar's overflow-panel toggle/outside-click/Escape/action-click-closes behavior,
 * the mobile filter-bar disclosure toggles, and the Contacts-tab group-broadcast button — then
 * does the first `syncAppBarOverflow()` pass and wires it to `resize`.
 */
export function setupAppBarChrome(deps: AppBarChromeDeps): void {
  const overflowBtn = document.getElementById('app-bar-overflow-btn');
  const panel = document.getElementById('app-bar-overflow-panel');
  if (overflowBtn && panel) {
    overflowBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      setAppBarOverflowOpen(panel, !panel.classList.contains('open'));
    });
    const closeOutside = (event: Event): void => {
      if (!panel.classList.contains('open')) return;
      const target = event.target;
      if (target instanceof Node && (panel.contains(target) || overflowBtn.contains(target))) return;
      setAppBarOverflowOpen(panel, false);
    };
    document.addEventListener('click', closeOutside);
    document.addEventListener('focusin', closeOutside);
    if (typeof ResizeObserver !== 'undefined') {
      const view = document.querySelector('.app-container > .view-container');
      // A banner changes the view's height without resizing the window.
      if (view) new ResizeObserver(() => { if (panel.classList.contains('open')) fitOpenPanel(panel); }).observe(view);
    }
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !panel.classList.contains('open') || event.defaultPrevented) return;
      setAppBarOverflowOpen(panel, false, panel.contains(document.activeElement));
    });
    // Action buttons keep working from inside the panel (same elements, same
    // listeners); close the panel on any action click. Capture phase, because
    // some button handlers stopPropagation.
    panel.addEventListener(
      'click',
      (event) => {
        const target = event.target;
        if (target instanceof Element && target.closest('.app-bar-action-btn')) {
          setAppBarOverflowOpen(panel, false, panel.contains(document.activeElement));
        }
      },
      true,
    );
  }
  window.addEventListener('resize', () => syncAppBarOverflow());
  // The headcount and links arrive after the first pass and change on their own: reflow when the
  // middle's text changes, or a long headcount stays cut to "1." beside buttons (OPEN-118).
  // A Back button shown later must also bring its collapsed slot back.
  if (typeof MutationObserver !== 'undefined') {
    let scheduled = false;
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; syncAppBarOverflow(); });
    });
    for (const id of ['header-status', 'app-bar-left']) {
      const el = document.getElementById(id);
      if (el) observer.observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style'] });
    }
  }
  // Mobile filter disclosure: every .filter-bar-toggle opens its sibling content panel.
  document.querySelectorAll<HTMLButtonElement>('.filter-bar-toggle').forEach((toggle) => {
    toggle.addEventListener('click', () => {
      const content = toggle.parentElement?.querySelector<HTMLElement>('.filter-bar-content');
      if (!content) return;
      const open = content.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? `${deps.t('filters')} ▴` : `${deps.t('filters')} ▾`;
    });
  });
  // The words left of it (filter-summary.ts) open it too.
  document.querySelectorAll<HTMLElement>('.filter-summary').forEach((summary) => summary.addEventListener('click', () => {
    summary.parentElement?.querySelector<HTMLElement>('.filter-bar-toggle')?.click();
  }));
  // docs/TODO.md §U — broadcast to a contact group, from the Contacts tab.
  document.getElementById('contacts-broadcast-group-btn')?.addEventListener('click', () => {
    deps.showBroadcastToGroupDialog();
  });
  // OPEN-87: 🏷️ — find the people who like a tag: Contacts' "Tag or question" filter.
  document.getElementById('contacts-tag-directory-btn')?.addEventListener('click', () => focusContactsTopicFilter());
  syncAppBarOverflow();
}
