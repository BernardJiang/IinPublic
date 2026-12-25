export type ApplySettingsSectionViewDeps = {
  setSettingsActiveSectionId: (id: string | null) => void;
};

export function applySettingsSectionView(sectionId: string | null, deps: ApplySettingsSectionViewDeps): void {
  const menu = document.getElementById('settings-menu-container');
  const detail = document.getElementById('settings-detail-container');
  const backBtn = document.getElementById('back-to-settings-menu') as HTMLElement | null;
  const sections = document.querySelectorAll<HTMLElement>('#settings-detail-container .settings-section:not(.settings-section-wrapper .settings-section), #settings-detail-container .settings-section-wrapper');
  const target = sectionId ? document.getElementById(sectionId) : null;
  // The menu and every page share one scrolling box. A re-render of the page already shown keeps
  // its place; another page starts at the top, and ‹ puts the menu back where it was.
  const scroller = document.querySelector<HTMLElement>('#settings-view .view-content');
  const shownPage = scroller?.dataset.settingsPage ?? '';
  const nextPage = target ? sectionId! : '';
  const menuScroll = scroller && !shownPage ? scroller.scrollTop : Number(scroller?.dataset.menuScroll ?? 0);
  if (sectionId && !target) {
    // The remembered section no longer exists in this render (shouldn't happen — the same 9
    // ids are always rendered — but fall back to the menu rather than show a blank detail).
    deps.setSettingsActiveSectionId(null);
    applySettingsSectionView(null, deps);
    return;
  }
  if (target) {
    sections.forEach((section) => { section.style.display = section === target ? '' : 'none'; });
    if (menu) menu.style.display = 'none';
    if (detail) detail.style.display = 'block';
    if (backBtn) backBtn.style.display = 'inline-flex';
  } else {
    // Hide the detail subtree before making all of its sections eligible for layout again. Doing
    // this in the opposite order briefly lays out every settings section on Back, even though the
    // parent is about to be hidden.
    if (detail) detail.style.display = 'none';
    sections.forEach((section) => { section.style.display = ''; });
    if (menu) menu.style.display = '';
    if (backBtn) backBtn.style.display = 'none';
  }
  if (scroller && shownPage !== nextPage) {
    scroller.dataset.settingsPage = nextPage;
    scroller.dataset.menuScroll = String(menuScroll);
    scroller.scrollTop = nextPage ? 0 : menuScroll;
  }
}
