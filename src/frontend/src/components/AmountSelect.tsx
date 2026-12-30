import { amountOptions, chosenAmount, pickAmount, unitsText, useAmountPicks, type AmountHow, type CaseAmounts, type ChosenAmount } from "../case-amounts";

export { useAmountPicks };

/** Round LM-C94: the amount of the cases that is added up, picked last or told by its name; null for none. */
export function useChosenAmount(amounts: CaseAmounts | null | undefined): ChosenAmount | null {
  return chosenAmount(amounts, useAmountPicks());
}

/** Round LM-C94: which of the log's numbers is added up for the cases, on every view; nothing for a log without any. */
export function AmountSelect({ amounts, amount }: { amounts: CaseAmounts | null | undefined; amount: ChosenAmount | null }) {
  if (!amounts?.columns.length) return null;
  const options = amountOptions(amounts), several = amounts.currencies.length > 1;
  const units = amount && amounts.columns.find((column) => column.id === amount.id)?.units;
  const steps = amount && amounts.columns.find((column) => column.id === amount.id)?.steps?.names;
  return (
    <div className="amount-pick">
      <label>Add up{" "}
        <select value={amount ? `${amount.how} ${amount.id}` : ""} onChange={(event) => {
          const value = event.target.value, space = value.indexOf(" ");
          pickAmount(value ? { ids: [value.slice(space + 1)], how: value.slice(0, space) as AmountHow } : { ids: amounts.columns.map((column) => column.id), how: null });
        }}>
          <option value="">nothing</option>
          {options.map(({ column, how, words }) => <option key={`${how} ${column.id}`} value={`${how} ${column.id}`}>{words}</option>)}
        </select></label>
      {steps && <label>{" "}at{" "}
        <select value={amount.step ?? ""} onChange={(event) => pickAmount({ ids: [amount.id], how: amount.how, ...(event.target.value ? { step: event.target.value } : {}) })}>
          <option value="">every step</option>
          {steps.map((step) => <option key={step} value={step}>{step}</option>)}
        </select></label>}
      {units && <span className="filters-hint">{" "}It is in {unitsText(units)}: the numbers are added up as written, whatever their unit. Filter to one of them for a sum that says something.</span>}
      {several && <span className="filters-hint">{" "}The log holds {listed(amounts.currencies)}: {amount ? "their amounts are added up as written, whatever the currency." : "filter to one of them before adding up its amounts."}</span>}
    </div>
  );
}

const listed = (names: readonly string[]) => names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more currencies` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
