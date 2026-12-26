/** @jest-environment jsdom */
import { handToPhoneApp, openFileElsewhere, type SharedFileBridge } from '../../web/ui/open-file-elsewhere';
import { uiText } from '../../web/ui/ui-translations';

const deps = {
  t: (key: any) => uiText('en', key),
  tf: (key: any, values: Record<string, string | number>) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), uiText('en', key)),
  notify: jest.fn(),
};
const click = (id: string) => (document.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click();

function phone(opens = true) {
  const parts: string[] = [];
  const bridge: SharedFileBridge & { parts: string[] } = {
    parts,
    begin: jest.fn(() => 'token'),
    append: jest.fn((_token, part) => { parts.push(part); return true; }),
    open: jest.fn(() => opens),
  };
  return bridge;
}

beforeEach(() => {
  document.body.innerHTML = '';
  jest.clearAllMocks();
  delete (window as any).IinPublicFiles;
});

describe('a shared file opens in its own app', () => {
  it('warns first; Cancel opens and saves nothing', () => {
    const bridge = phone();
    (window as any).IinPublicFiles = bridge;
    openFileElsewhere('blob:x', 'menu.pdf', 'application/pdf', deps);
    expect(document.getElementById('leave-app-modal')!.textContent).toContain('You are leaving IinPublic');
    expect(document.getElementById('leave-app-modal')!.textContent).toContain('"menu.pdf" opens in another app');
    click('leave-app-cancel');
    expect(document.getElementById('leave-app-modal')).toBeNull();
    expect(bridge.begin).not.toHaveBeenCalled();
  });

  it('in a browser it says that the file is saved, and shows the sender\'s name as plain text', () => {
    openFileElsewhere('blob:x', '<img src=x>.pdf', 'application/pdf', deps);
    const modal = document.getElementById('leave-app-modal')!;
    expect(modal.textContent).toContain('is saved on this device');
    expect(modal.querySelector('img')).toBeNull();
  });

  it('gives the phone the whole file, in order', async () => {
    const bytes = new Uint8Array(900_000).map((_, i) => (i * 7) % 251);
    const bridge = phone();
    expect(await handToPhoneApp(bridge, bytes, 'clip.mp4', 'video/mp4')).toBe(true);
    expect(bridge.begin).toHaveBeenCalledWith('clip.mp4', 'video/mp4');
    expect(bridge.parts.length).toBe(3);
    expect(Buffer.concat(bridge.parts.map((part) => Buffer.from(part, 'base64'))).equals(Buffer.from(bytes))).toBe(true);
  });

  it('says so when no app opens the file, or the phone refuses it', async () => {
    (globalThis as any).fetch = jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(3) }));
    (window as any).IinPublicFiles = phone(false);
    openFileElsewhere('blob:x', 'odd.xyz', '', deps);
    click('leave-app-open');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deps.notify).toHaveBeenCalledWith('No app on this phone opens "odd.xyz".');
    expect(await handToPhoneApp({ ...phone(), begin: () => '' }, new Uint8Array(1), 'game.apk', '')).toBe(false);
  });
});
