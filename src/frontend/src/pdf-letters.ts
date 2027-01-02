// Round LM-C369: what the letters of Chinese, Japanese and Korean PDFs are. Programs there often write a PDF that only names
// the font, as every reader has it; without these tables of Adobe's, which pdf.js brings, such a file reads as if it held
// no text. Each is a file of its own, fetched when a PDF names it.
const TABLES = import.meta.glob<string>("../node_modules/pdfjs-dist/cmaps/*.bcmap", { query: "?url&no-inline", import: "default", eager: true });

export async function letterTable(filename: string): Promise<Uint8Array> {
  const url = TABLES[`../node_modules/pdfjs-dist/cmaps/${filename}`], answer = url ? await fetch(url) : null;
  if (!answer?.ok) throw new Error(`no table of letters ${filename}`);
  return new Uint8Array(await answer.arrayBuffer());
}
