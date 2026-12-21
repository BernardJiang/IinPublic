import { expect, type Page } from '@playwright/test';
import { uiText, type UiTranslationKey } from '../../../src/web/ui/ui-translations';

/** Use the app's actual UI language when checking visible text on a physical device. */
export async function translated(page: Page, key: UiTranslationKey, values: Record<string, string | number> = {}): Promise<string> {
  const language = await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.getUiLanguage());
  expect(['en', 'zh']).toContain(language);
  let text = uiText(language, key);
  for (const [name, value] of Object.entries(values)) text = text.replace(`{${name}}`, String(value));
  return text;
}
