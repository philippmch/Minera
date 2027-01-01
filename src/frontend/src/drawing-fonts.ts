// Round LM-C352: a drawing shown as a picture, or opened as a file of its own, sees no fonts of the page: its words stood
// in whatever letters the computer has, often wider than their boxes. The app's own typefaces go along inside it.

interface Face { family: string; css: string; url: string; range: readonly (readonly [number, number])[]; }

/** "U+20-7E, U+131, U+4??" as the first and last letter of each stretch; nothing said is every letter. */
export function letterRanges(text: string): readonly (readonly [number, number])[] {
  const found = [...text.matchAll(/U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/gi)].map(([, from, to]) => [parseInt(from.replaceAll("?", "0"), 16), parseInt(to ?? from.replaceAll("?", "F"), 16)] as const);
  return found.length ? found : [[0, 0x10ffff]];
}
const unquoted = (family: string) => family.trim().replace(/^["']|["']$/g, "");

/** The typefaces the page's own stylesheets bring. */
function pageFaces(): Face[] {
  const faces: Face[] = [];
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    // A stylesheet of an extension is closed to the page.
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const said = (name: string) => rule.style.getPropertyValue(name), url = /url\(\s*["']?([^"')]+)/.exec(said("src"))?.[1];
      if (url) faces.push({ family: unquoted(said("font-family")), url: new URL(url, sheet.href ?? document.baseURI).href, range: letterRanges(said("unicode-range")),
        css: ["font-family", "font-style", "font-weight", "unicode-range"].flatMap((name) => said(name) ? [`${name}:${said(name)}`] : []).join(";") });
    }
  }
  return faces;
}

const kept = new Map<string, Promise<string>>();
/** A font file as an address that holds the file itself; asked for once. */
function inside(url: string): Promise<string> {
  let data = kept.get(url);
  if (!data) {
    data = (async () => {
      const answer = await fetch(url);
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      const bytes = new Uint8Array(await answer.arrayBuffer());
      let text = "";
      for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
      return `data:font/woff2;base64,${btoa(text)}`;
    })();
    kept.set(url, data);
    data.catch(() => kept.delete(url));
  }
  return data;
}

/** The typefaces the words of `drawing` are set in, as the rules of a stylesheet; "" where the page brings none of them, or they cannot be had. */
export async function drawingFonts(drawing: Element): Promise<string> {
  const letters = new Map<string, Set<number>>();
  for (const word of drawing.querySelectorAll("text")) {
    const family = unquoted(getComputedStyle(word.querySelector("tspan") ?? word).fontFamily.split(",")[0]), own = letters.get(family) ?? new Set<number>();
    for (const letter of word.textContent ?? "") own.add(letter.codePointAt(0)!);
    letters.set(family, own);
  }
  if (!letters.size) return "";
  const wanted = pageFaces().filter(({ family, range, css }) => !/font-style:\s*italic/.test(css) && [...letters.get(family) ?? []].some((letter) => range.some(([from, to]) => letter >= from && letter <= to)));
  const rules = await Promise.all(wanted.map(({ css, url }) => inside(url).then((data) => `@font-face{${css};src:url(${data}) format("woff2")}`, () => "")));
  return rules.join("");
}
