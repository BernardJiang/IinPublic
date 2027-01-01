type AppBridge = { postMessage(data: Record<string, unknown>): Promise<unknown> };

function iosAppBridge(): AppBridge | undefined {
  const host = window as Window & { webkit?: { messageHandlers?: { iinpublicApp?: AppBridge } } };
  return host.webkit?.messageHandlers?.iinpublicApp;
}

export function canShareIosTalk(): boolean {
  return !!iosAppBridge();
}

export async function shareIosTalk(talkId: string, anchor: HTMLElement): Promise<boolean> {
  const { x, y, width, height } = anchor.getBoundingClientRect();
  return await iosAppBridge()?.postMessage({ action: 'shareTalk', talkId, anchor: [x, y, width, height] }) === true;
}

export async function connectIosAppUI(openTalk: (talkId: string) => void): Promise<void> {
  const bridge = iosAppBridge();
  if (!bridge) return;
  const open = (value: unknown) => {
    if (typeof value === 'string' && value.length <= 160
      && /^[A-Za-z0-9]/.test(value) && !/[^A-Za-z0-9_-]/.test(value)) openTalk(value);
  };
  const scaleText = (value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      document.documentElement.style.fontSize = `${value * 100}%`;
    }
  };
  window.addEventListener('iinpublic-open-talk', (event) => open((event as CustomEvent<unknown>).detail));
  window.addEventListener('iinpublic-text-scale', (event) => scaleText((event as CustomEvent<unknown>).detail));
  const result = await bridge.postMessage({ action: 'ready' }) as { talkId?: unknown; textScale?: unknown } | undefined;
  scaleText(result?.textScale);
  open(result?.talkId);
}
