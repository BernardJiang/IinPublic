/** Retries due host effects while the page is active; lifecycle foreground recovery remains immediate. */
export class DurableRecoveryRuntime {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly ports: {
    recover(): void;
    active?(): boolean;
    intervalMs?: number;
  }) {}

  start(): void {
    this.ports.recover();
    if (this.timer) return;
    this.timer = setInterval(() => {
      const active = this.ports.active?.() ?? (typeof document === 'undefined' || !document.hidden);
      if (active) this.ports.recover();
    }, this.ports.intervalMs ?? 60_000);
    (this.timer as ReturnType<typeof setInterval> & { unref?: () => void }).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
