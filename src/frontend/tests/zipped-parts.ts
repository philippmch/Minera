import { crc32 } from "../src/sheet-export";

/** A zip written by hand: stored (not deflated) files, optionally with zip64 records for sizes and offsets. */
export function zippedParts(parts: Array<[string, string]>, zip64 = false, flags = 0): Uint8Array {
  const encoder = new TextEncoder(), out: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const [path, text] of parts) {
    const name = encoder.encode(path), data = encoder.encode(text), crc = crc32([data]);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(6, flags, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, name.length, true);
    const extra = new DataView(new ArrayBuffer(zip64 ? 28 : 0));
    if (zip64) { extra.setUint16(0, 1, true); extra.setUint16(2, 24, true); extra.setUint32(4, data.length, true); extra.setUint32(12, data.length, true); extra.setUint32(20, offset, true); }
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(8, flags, true); entry.setUint32(16, crc, true);
    entry.setUint32(20, zip64 ? 0xffffffff : data.length, true); entry.setUint32(24, zip64 ? 0xffffffff : data.length, true);
    entry.setUint16(28, name.length, true); entry.setUint16(30, extra.byteLength, true); entry.setUint32(42, zip64 ? 0xffffffff : offset, true);
    out.push(new Uint8Array(local.buffer), name, data);
    central.push(new Uint8Array(entry.buffer), name, new Uint8Array(extra.buffer));
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((sum, bytes) => sum + bytes.length, 0);
  const tail: Uint8Array[] = [];
  if (zip64) {
    const record = new DataView(new ArrayBuffer(56));
    record.setUint32(0, 0x06064b50, true); record.setUint32(24, parts.length, true); record.setUint32(32, parts.length, true);
    record.setUint32(40, centralSize, true); record.setUint32(48, offset, true);
    const locator = new DataView(new ArrayBuffer(20));
    locator.setUint32(0, 0x07064b50, true); locator.setUint32(8, offset + centralSize, true); locator.setUint32(16, 1, true);
    tail.push(new Uint8Array(record.buffer), new Uint8Array(locator.buffer));
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, zip64 ? 0xffff : parts.length, true); end.setUint16(10, zip64 ? 0xffff : parts.length, true);
  end.setUint32(12, zip64 ? 0xffffffff : centralSize, true); end.setUint32(16, zip64 ? 0xffffffff : offset, true);
  const all = [...out, ...central, ...tail, new Uint8Array(end.buffer)];
  const bytes = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of all) { bytes.set(part, at); at += part.length; }
  return bytes;
}
