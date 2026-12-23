/**
 * Round MZ: how a table picked was read, while its columns are being chosen.
 *
 * A table whose columns are not known is read into shape first (steps told in
 * sentences without the values in them, a case written once on all of its
 * rows, amounts as numbers), and the column picker shows it so. Open then
 * read the file as picked into the same shape again: on a million rows that
 * was another 5 s before the log was sent. Each reading is kept with the file
 * it read until the log opens.
 */
export class ReadingsApart {
  private kept = new WeakMap<File, Map<unknown, Promise<unknown>>>();

  /** `read` of this file, or what it gave before. A reading that failed is not kept. */
  once<T>(file: File, read: (file: File, sample: string, truncated: boolean) => Promise<T> | T, sample: string, truncated: boolean): Promise<T> {
    let ofFile = this.kept.get(file);
    if (!ofFile) this.kept.set(file, ofFile = new Map());
    let found = ofFile.get(read) as Promise<T> | undefined;
    if (!found) {
      found = Promise.resolve(read(file, sample, truncated));
      ofFile.set(read, found);
      const own = ofFile;
      found.catch(() => own.delete(read));
    }
    return found;
  }

  /** The files read so far are let go. */
  forget(): void { this.kept = new WeakMap(); }
}
