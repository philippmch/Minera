import { describe, expect, it } from "vitest";
import { suggestCsvColumns } from "../src/app-logic";

describe("CSV column suggestions in other languages", () => {
  it("maps German export headers, accents or not", () => {
    expect(suggestCsvColumns(["Fall", "Aktivität", "Zeitstempel", "Ressource"]))
      .toEqual({ caseColumn: "Fall", activityColumn: "Aktivität", timestampColumn: "Zeitstempel", resourceColumn: "Ressource" });
    expect(suggestCsvColumns(["Vorgangsnummer", "Taetigkeit", "Tätigkeit", "Datum", "Bearbeiter"]))
      .toEqual({ caseColumn: "Vorgangsnummer", activityColumn: "Tätigkeit", timestampColumn: "Datum", resourceColumn: "Bearbeiter" });
  });

  it("maps Dutch, Spanish and French headers", () => {
    expect(suggestCsvColumns(["Zaak ID", "Activiteit", "Tijdstempel", "Medewerker"]))
      .toEqual({ caseColumn: "Zaak ID", activityColumn: "Activiteit", timestampColumn: "Tijdstempel", resourceColumn: "Medewerker" });
    expect(suggestCsvColumns(["ID Caso", "Actividad", "Fecha", "Recurso"]))
      .toEqual({ caseColumn: "ID Caso", activityColumn: "Actividad", timestampColumn: "Fecha", resourceColumn: "Recurso" });
    expect(suggestCsvColumns(["Dossier", "Activité", "Horodatage", "Utilisateur"]))
      .toEqual({ caseColumn: "Dossier", activityColumn: "Activité", timestampColumn: "Horodatage", resourceColumn: "Utilisateur" });
  });

  it("prefers the English name when a header has both", () => {
    expect(suggestCsvColumns(["Case ID", "Fall", "Activity", "Aktivität", "Timestamp", "Datum"]))
      .toEqual({ caseColumn: "Case ID", activityColumn: "Activity", timestampColumn: "Timestamp" });
  });
});
