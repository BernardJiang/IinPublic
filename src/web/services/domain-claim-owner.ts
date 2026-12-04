/** A fresh owner per claim distinguishes a late receipt from a subsequent lease. */
export class DomainClaimOwner {
  private readonly instance = Math.random().toString(36).slice(2);
  private sequence = 0;

  constructor(private readonly base: string) {}

  next(): string {
    return `${this.base.slice(0, 190)}:${this.instance}:${++this.sequence}`;
  }
}
