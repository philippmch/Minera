import { carriedFiltersOffer, type CarriedFilters } from "../carry-filters";

/**
 * Round LM-C14: the filters of the log open before, offered on this one
 * ("orders_nov.csv was filtered: ... Apply the same filters"), with what in
 * them this log does not have.
 */
export function CarriedFiltersNotice({ carried, dataset, activities, resources, span, onApply, onDismiss }: {
  carried: CarriedFilters;
  dataset: string;
  activities: readonly string[];
  resources: readonly string[];
  span?: readonly [number, number] | null;
  onApply: (filters: CarriedFilters["filters"]) => void;
  onDismiss: () => void;
}) {
  const offer = carriedFiltersOffer(carried, { activities, resources, span, dataset });
  const same = carried.from === dataset;
  return (
    <div className="lifecycle-steps-notice carried-filters-notice" role="status">
      <p>
        <strong>{same ? `${carried.from} was filtered before it was opened again` : `${carried.from} was filtered`}:</strong>{" "}
        {offer.phrases.length ? offer.phrases.join(" · ") : "its settings were changed"}.
        {offer.missing.length > 0 && <> This log {offer.missing.join(" and ")}{offer.keepsNothing ? ", so the same filters would keep no case" : ""}.</>}
      </p>
      <span className="carried-filters-actions">
        {offer.withoutTimeFrame
          ? <button type="button" className="lifecycle-steps-action" onClick={() => onApply(offer.withoutTimeFrame!)}
              title={`Filter ${dataset} as ${carried.from} was filtered, leaving out its time frame; the Filters panel shows them and can change them`}>
              Apply them without the time frame
            </button>
          : <button type="button" className="lifecycle-steps-action" onClick={() => onApply(carried.filters)}
              title={`Filter ${dataset} as ${carried.from} was filtered; the Filters panel shows them and can change them`}>
              Apply the same filters
            </button>}
        <button type="button" className="btn-ghost" onClick={onDismiss}>Not now</button>
      </span>
    </div>
  );
}
