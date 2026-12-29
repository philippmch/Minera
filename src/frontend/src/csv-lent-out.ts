// Round LM-C277: what is lent out and comes back.
//
// A library's circulation log ("barcode", "itemtype", "branch", "type", "datetime", "borrowernumber") names no loan: a book is
// issued, renewed and returned, again and again. Its borrowers were taken for the cases and its three branches for their steps, and
// every row without a borrower was left out. The same goes for tools of a workshop, rental cars and a school's laptops. A column that
// says "issue" and "return" (or "checked out" and "checked in") is what was done, and the case is what is out and back in turns: a
// book is not issued twice before it is returned, while a borrower has several at once. That each loan becomes a case of its own is
// offered once the log is open (log-rounds.ts).

const words = (list: string) => new RegExp(`^(?:${list})(?:[^\\p{L}].*)?$`, "u");
const OUT = words("issued?|check(?:ed)?[ _-]?out|on[ _-]?loan|loan(?:ed)?(?:[ _-]out)?|lent(?:[ _-]out)?|lend|borrow(?:ed)?|rent(?:ed)?(?:[ _-]out)?|hired?(?:[ _-]out)?|hand(?:ed)?[ _-]out|given[ _-]out|ausgabe|ausgegeben|ausleihe|ausgeliehen|verleih|verliehen|entliehen|uitlenen|uitleen|uitgeleend|pret|prete|emprunt|emprunte|sortie|prestamo|prestado|prestito|prestato|emprestimo|emprestado|utlan|udlan|utlant|udlant|wypozyczenie|wypozyczono");
const BACK = words("return(?:s|ed)?|check(?:ed)?[ _-]?in|brought[ _-]back|hand(?:ed)?[ _-]back|given[ _-]back|ruckgabe|zuruckgegeben|zuruckgebracht|zuruck|retour|retourne|ingeleverd|inleveren|teruggebracht|rendu|restitution|restitue|devolucion|devuelto|devolucao|devolvido|restituito|restituzione|reso|retur|returnert|aterlamnad|aflevering|afleveret|innlevering|innlevert|zwrot|zwrocono");
/** Names of what is lent, where the rows hold too few returns to tell by. */
const THING = /barcode|strichcode|exemplar|inventar|inventory|(^|[^a-z])(?:item|copy|asset|tool|device|bike|equipment|vehicle|car|laptop|serial|medien|gerat|werkzeug|fahrzeug|objekt|object)(?:[^a-z]|$|number|nummer|num|no|nr|id)/;
const PERSON = /borrower|patron|member|reader|customer|client|user|student|employee|staff|person|renter|tenant|leser|ausleiher|entleiher|nutzer|benutzer|kunde|mieter|mitarbeiter|lecteur|emprunteur|lener|klant|usuario|lector|utente/;

const folded = (text: string) => text.trim().replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ø/g, "o").replace(/ł/g, "l");

/** Kinds of steps at most; the part of the rows that are one of the two at least; turns that must be seen, and the part of them that go out and back. */
const KINDS = 25, PART = 0.3, TURNS = 10, IN_TURN = 0.93;

/** A number of its own for each time something is lent: the case, whatever else comes and goes in turns. */
const LOAN = /(?:loan|lending|rental|rent|hire|trip|booking|reservation|contract|agreement|ausleih\w*|miet\w*|vertrag\w*|buchung\w*|pret|location|prestamo|alquiler)[ _-]?(?:id|key|no|nr|num|number|nummer|ref)\.?$/;

export interface LentOut { /** What is lent (or each loan). */ thing: string; /** The column that says what was done. */ action: string; }

/** The columns of a list of things lent out and returned, or null. `dated`: whether a column's values are dates or times. */
export function lentOut(names: readonly string[], rows: readonly (readonly string[])[], dated: (index: number) => boolean): LentOut | null {
  if (rows.length < 20) return null;
  for (const [at, action] of names.entries()) {
    const cells = rows.map((row) => row[at] ?? ""), kinds = new Map<string, number>();
    for (const cell of cells) { if (!cell.trim()) continue; if (!kinds.has(cell) && kinds.size === KINDS) { kinds.clear(); break; } kinds.set(cell, (kinds.get(cell) ?? 0) + 1); }
    const turn = new Map<string, number>();
    for (const cell of kinds.keys()) { const text = folded(cell); if (OUT.test(text)) turn.set(cell, 1); else if (BACK.test(text)) turn.set(cell, 2); }
    const sides = [...turn.values()];
    if (!sides.includes(1) || !sides.includes(2) || [...turn.keys()].reduce((sum, cell) => sum + kinds.get(cell)!, 0) < PART * rows.length) continue;
    let best: { name: string; distinct: number } | null = null, seldom: { name: string; distinct: number } | null = null;
    for (const [index, name] of names.entries()) {
      if (index === at || dated(index) || PERSON.test(folded(name))) continue;
      const last = new Map<string, number>();
      let filled = 0, good = 0, bad = 0;
      rows.forEach((row, line) => {
        const value = (row[index] ?? "").trim(), now = turn.get(cells[line]);
        if (!value) return;
        filled++;
        const before = last.get(value);
        if (!now) { if (before === undefined) last.set(value, 0); return; }
        if (before) { if (before === now) bad++; else good++; }
        last.set(value, now);
      });
      if (filled < 0.9 * rows.length || last.size < 2) continue;
      if (good >= TURNS && good >= IN_TURN * (good + bad)) { if (!best || last.size > best.distinct) best = { name, distinct: last.size }; }
      else if (good + bad < TURNS && THING.test(folded(name)) && last.size > KINDS && (!seldom || last.size > seldom.distinct)) seldom = { name, distinct: last.size };
    }
    const thing = best ?? (names.some((name) => LOAN.test(folded(name))) ? null : seldom);
    if (thing) return { action, thing: thing.name };
  }
  return null;
}
