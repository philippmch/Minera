// Round LM-C361: the column that says what is left to pay of an invoice ("Open balance", "Outstanding GBP", "Restbetrag").
//
// Of an invoice half of which is paid that is what is owed, not its total; and where it is 0 the invoice is paid, whatever else the file says of it.
const CURRENCY = "(?: (?:eur|usd|gbp|chf|sek|nok|dkk|pln|czk|aud|cad|nzd|inr|jpy|in local currency|in document currency|in hauswahrung))?";
const LEFT = new RegExp(`^(?:invoice |bill |rechnungs?)?(?:(?:open|outstanding|unpaid|remaining|unapplied|offene[rs]?|openstaande?) (?:balance|amount|value|total|saldo|betrag|bedrag|summe)|(?:balance|amount|total|saldo) (?:due|outstanding|open|owing|owed|remaining|unpaid|offen)|outstanding|amountdue|balancedue|rest ?betrag|rest ?saldo|noch offen|(?:montant |solde )?reste? a payer|(?:montant|solde) restant(?: du)?|(?:importe|saldo) pendiente|importo (?:aperto|residuo)|openstaand)${CURRENCY}$`);
const plain = (name: string) => name.replace(/^\w+:/, "").replace(/[([].*$/, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}]+/gu, " ").trim();
export const leftToPay = (name: string): boolean => LEFT.test(plain(name));
