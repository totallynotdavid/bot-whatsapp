const REMEMBERED = 1000;

// The ids of what this process sent. Baileys delivers its own sends back as
// inbound events, which must not look like the account owner typing.
export class OwnSends {
  private readonly ids = new Set<string>();

  add(id: string): void {
    this.ids.add(id);
    if (this.ids.size <= REMEMBERED) return;
    this.ids.delete(this.ids.values().next().value as string);
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }
}
