/** A 53-bit hash of a row (two FNV-1a passes), so millions of rows are remembered as numbers. */
export function rowHash(text: string): number {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0) * 0x200000 + ((b >>> 0) & 0x1fffff);
}

/** Round OO: millions of row hashes to look others up in: a third of the time and memory of a Set. */
export class RowHashes {
  private slots = new Float64Array(1 << 12).fill(-1);
  private size = 0;
  has(hash: number): boolean {
    const { slots } = this, mask = slots.length - 1;
    for (let at = hash % slots.length; ; at = at + 1 & mask) { const held = slots[at]; if (held === hash) return true; if (held < 0) return false; }
  }
  add(hash: number): void {
    if (this.size * 2 >= this.slots.length) {
      const before = this.slots;
      this.slots = new Float64Array(before.length * 4).fill(-1);
      for (const held of before) if (held >= 0) this.put(held);
    }
    if (this.put(hash)) this.size++;
  }
  private put(hash: number): boolean {
    const { slots } = this, mask = slots.length - 1;
    for (let at = hash % slots.length; ; at = at + 1 & mask) { const held = slots[at]; if (held === hash) return false; if (held < 0) { slots[at] = hash; return true; } }
  }
}
