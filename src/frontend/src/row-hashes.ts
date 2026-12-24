import { rowHash } from "./row-hash";

/** Where a hash is looked for first: its upper 32 bits. */
const placeOf = (hash: number, mask: number) => Math.floor(hash / 0x200000) & mask;

/**
 * Round NJ: how many different texts there were, remembered as numbers (row-hash.ts) in one block of memory: 16 bytes a
 * text and nothing for the browser to tidy up. A million document numbers as the keys of a map took a second and 100 MB.
 */
export class DifferentTexts {
  size = 0;
  private slots = new Float64Array(1 << 12);

  add(text: string): void {
    // 0 is an empty slot.
    const hash = rowHash(text) || 1, mask = this.slots.length - 1;
    let at = placeOf(hash, mask);
    for (; this.slots[at] !== 0; at = at + 1 & mask) if (this.slots[at] === hash) return;
    this.slots[at] = hash;
    if (++this.size * 2 > this.slots.length) this.grow();
  }

  private grow(): void {
    const old = this.slots, slots = this.slots = new Float64Array(old.length * 2), mask = slots.length - 1;
    for (const hash of old) if (hash !== 0) {
      let at = placeOf(hash, mask);
      while (slots[at] !== 0) at = at + 1 & mask;
      slots[at] = hash;
    }
  }
}
