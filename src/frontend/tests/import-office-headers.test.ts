// Round LM-C134: tables as offices keep them and databases name them, in nine languages. One in four opened with a column
// taken for the wrong thing: the mechanics for the steps, the staff's numbers for the cases, or nobody for who did it.
import { describe, expect, it } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";

/**
 * A header a line, each column with what it holds: P and C the case ("AB-70421", 70421), S steps in words, K in codes,
 * T a time, D a day, B and E when a step began and ended, W who did it, L their login, k and v a kind (of the case, of the
 * row), N a customer, A an amount, q a number, i the row's own, s a result, t remarks.
 */
const OFFICES = `
Schadennummer:P;Vorgang:S;Datum:T;Sachbearbeiter:W;Sparte:k
Reparaturauftrag:C;Arbeitsgang:S;Fertig am:T;Mechaniker:W;Kennzeichen:N
Patient:C;Leistung:S;Uhrzeit Beginn:B;Uhrzeit Ende:E;Station:v
Rezeptnr:C;Schritt:S;Zeit:T;Apotheker:W;Kasse:k
Baugesuch:P;Verfahrensschritt:S;Datum:D;Zuständige Stelle:v;Gemeinde:k
Mandat:P;Tätigkeit:S;Datum:D;Anwalt:W;Stunden:q
Lieferschein:C;Status:S;Zeitpunkt:T;Lager:v;Spediteur:k
Charge:P;Prozessschritt:S;Start:B;Ende:E;Anlage:v;Bediener:W
Zählerwechsel Nr:C;Meldung:S;am:T;Monteur:W;PLZ:k
Mitglied:C;Ereignis:S;Datum:D;Verein:k
Störungs-ID:P;Zustand:S;geändert am:T;geändert durch:W;Priorität:k
Kreditantrag:C;Bearbeitungsstand:S;Datum/Uhrzeit:T;Berater:W;Summe:A
Bewerbung:C;Phase:S;seit:T;Recruiter:W;Stelle:k
Kommission:C;Arbeitsplatz:S;Buchung:T;Personal-Nr:L;Menge:q
Fahrt:C;Haltestelle:S;Ankunft:B;Abfahrt:E;Fahrer:W
Policy No:P;Transaction:S;Processed On:T;Underwriter:W;Premium:A
Work Order:C;Task Description:S;Date Completed:T;Technician:W;Asset:k
Referral:C;Milestone:S;Date:D;Coordinator:W;Clinic:k
Batch:P;Process Step:S;Start:B;End:E;Line:v
Shipment Ref:P;Milestone:S;Actual:T;Location:v;Carrier:k
Applicant:C;Decision Stage:S;Updated:T;Officer:W;Program:k
Loan #:C;Milestone Name:S;Milestone Date:T;Loan Officer:W;Amount:A
Passport no:P;Checkpoint:S;Time:T;Lane:v
Sample ID:P;Test:S;Reported:T;Analyst:W;Result:s
Request:C;Workflow State:S;Entered:T;Changed By:W;Team:k
Enquiry No.:P;Activity Description:S;Logged at:T;Logged by:W
Tenancy:C;Action Taken:S;Date:D;Housing Officer:W;Area:k
Vehicle Reg:N;Job Stage:S;Time In:B;Time Out:E;Bay:v
Student:C;Milestone:S;Date:D;Supervisor:W;Programme:k
Encounter:C;Service:S;Start Date/Time:B;End Date/Time:E;Provider:W
N° de sinistre:P;Statut:S;Date de modification:T;Gestionnaire:W;Montant:A
Demande:C;Étape:S;Terminé le:T;Traité par:W;Service:v
Commande:C;Événement:S;Horodatage:T;Entrepôt:v
Dossier patient:C;Acte:S;Heure de début:B;Heure de fin:E;Médecin:W
Bon de travail:C;Opération:S;Date:T;Technicien:W;Machine:v
Permis:P;Phase:S;Date:D;Inspecteur:W;Commune:k
Expediente:P;Trámite:S;Fecha:D;Funcionario:W;Municipio:k
Pedido:C;Estado:S;Fecha y hora:T;Usuario:L;Importe:A
Siniestro:P;Actuación:S;Fecha:T;Perito:W;Ramo:k
Orden de trabajo:C;Operación:S;Inicio:B;Fin:E;Operario:W
Solicitud:C;Etapa:S;Fecha de cambio:T;Analista:W;Monto:A
Pratica:P;Fase:S;Data:D;Incaricato:W;Comune:k
Ordine:C;Stato:S;Data e ora:T;Operatore:W;Importo:A
Reclamo:C;Attività:S;Data:T;Addetto:W;Motivo:k
Ricovero:C;Prestazione:S;Data inizio:B;Data fine:E;Reparto:v
Zaaknummer:P;Processtap:S;Datum:D;Medewerker:W;Gemeente:k
Bestelling:C;Status:S;Tijdstip:T;Magazijn:v
Aanvraag:C;Handeling:S;Datum afgerond:T;Behandelaar:W;Product:k
Werkbon:C;Taak:S;Begintijd:B;Eindtijd:E;Monteur:W
Zlecenie:C;Czynność:S;Data wykonania:T;Wykonał:W;Klient:N
Nr sprawy:P;Etap:S;Data:D;Referent:W;Wydział:v
Reklamacja:C;Status:S;Data zmiany:T;Użytkownik:L;Produkt:k
Processo:P;Fase:S;Data:D;Relator:W;Vara:k
Pedido nº:C;Situação:S;Data/Hora:T;Atendente:W;Valor:A
Ordem de serviço:C;Serviço:S;Início:B;Término:E;Técnico:W
Ärende:P;Händelse:S;Tidpunkt:T;Handläggare:W;Kommun:k
Order nr:C;Status:S;Dato:T;Medarbejder:W;Lager:v
Sag:P;Hændelse:S;Dato:D;Sagsbehandler:W;Afdeling:v
Tilaus:C;Tila:S;Aikaleima:T;Käsittelijä:W
Objednávka:C;Stav:S;Datum a čas:T;Vyřídil:W;Sklad:v
i:i;Auftragsposition:P;Rückmeldung:S;Zeitstempel:T;Schicht:v
#:i;Ref:P;What:S;When:T;Who:W;Notes:t
Row:i;Booking Ref:P;Status Change:S;Changed:T;Agent:W;Remarks:t
ID:i;Invoice:P;Approval Step:S;Approved On:T;Approver:W;Vendor:N;Amount:A
Log ID:i;Case Ref:P;Log Entry:S;Created:T;Created By:W
Record:i;Asset:C;Event:S;Date:T;Severity:v
Nr:i;Vertrag:P;Ereignis:S;Datum:T;Filiale:k;Betrag:A
Client:N;File:P;Stage:S;Date:D;Owner:W
Project:N;Ticket:P;Column:S;Moved at:T;Moved by:W
Company:N;Deal:C;Pipeline Stage:S;Stage Date:T;Deal Owner:k
Site:k;Permit No:P;Review:S;Date Out:T;Reviewer:W;Outcome:s
Department:v;Req No:P;Status:S;Status Date:T;Buyer:W;Total:A
Country:k;Application:P;Step Completed:S;On:T;By:W
Product:k;Lot:P;Station:S;Scan Time:T;Operator ID:L;Pass/Fail:s
Employee:N;Request ID:P;Approval Status:S;Action Date:T;Approver Name:W
Member ID:C;Claim No:P;Claim Status:S;Status Date:T;Examiner:W;Billed:A`;
/** Written after the rules, to see whether they hold for others. */
const MORE_OFFICES = `
Vertrags-Nr.:P;Bearbeitungsschritt:S;Erledigt am:T;Erledigt durch:W;Tarif:k
Wartung:C;Tätigkeit:S;Ausgeführt am:D;Ausgeführt von:W;Objekt:N
Aufnahme-Nr:C;Maßnahme:S;Beginn:B;Ende:E;Pflegekraft:W
Beschwerde:C;Bearbeitungsphase:S;Eingang:T;Zuständig:W;Kanal:k
Gerät:N;Störung:P;Aktion:S;Zeitstempel:T;Techniker:W
Kundennummer:C;Kontaktart:S;Kontaktdatum:T;Betreuer:W
Filiale:k;Bon-Nr:C;Buchungsart:S;Uhrzeit:T;Kassierer:W;Betrag:A
Projekt:P;Meilenstein:S;Ist-Termin:D;Projektleiter:W;Budget:A
Rechnung:P;Freigabestufe:S;Freigegeben am:T;Freigeber:W;Kostenstelle:k
Sendung:P;Scan-Ereignis:S;Scanzeit:T;Depot:v;Empfängerland:k
Fall:C;Meldung:S;Datum:D;Revier:k;Polizist:W
Leitstelle:k;Einsatznummer:P;Statusmeldung:S;Zeit:T;Fahrzeug:v
Kurs:k;Teilnehmer:N;Anmeldung Nr:C;Schritt:S;Datum:D
Bestellnr:C;Bestellstatus:S;Statusdatum:T;Mitarbeiterin:W;Warenwert:A
Case:C;Disposition:S;Disposition Date:T;Judge:W;Court:k
Docket No:P;Proceeding:S;Filed On:D;Clerk:W;County:k
Mortgage App:C;Condition:S;Cleared Date:T;Processor:W;Loan Amount:A
Turbine:N;Work Pack:P;Activity:S;Actual Finish:T;Crew:v
Prescription:P;Fill Step:S;Completed:T;Pharmacist:W;Store:k
Grant:P;Review Stage:S;Decision Date:D;Program Officer:W;Requested:A
Hire:N;Req ID:P;Onboarding Task:S;Completed Date:T;Completed By:W
Flight:P;Turnaround Task:S;Start:B;End:E;Gate:v
Room:v;Stay:C;Housekeeping Task:S;Done At:T;Attendant:W
Meter:C;Read Status:S;Read Date:T;Field Tech:W;Route:k
Case Number:P;Queue Activity:S;Activity Time:T;Specialist:W;Severity:k
PR:C;Transition:S;At:T;Developer:W;Repo:k
Donation:P;Processing Step:S;Date & Time:T;Nurse:W;Blood Type:k
Parcel ID:P;Hearing Step:S;Date:D;Planner:W;Zone:k
Order:C;Kitchen Event:S;Time:T;Station:v;Table:k
Facture:P;Action:S;Date d'action:T;Comptable:W;Fournisseur:N
Dossier:C;Tâche:S;Fin:T;Responsable:W;Agence:k
Consultation:C;Étape:S;Heure:T;Infirmière:W
Réclamation:C;Traitement:S;Date de traitement:T;Conseiller:W;Canal:k
Colis:P;Scan:S;Date/heure:T;Agence:v;Destination:k
Contrat:P;Avenant:S;Signé le:D;Commercial:W;Prime:A
Factura:P;Paso:S;Aprobado el:T;Aprobador:W;Proveedor:N
Cita:C;Evento:S;Hora:T;Médico:W;Consultorio:v
Envío:P;Suceso:S;Fecha/Hora:T;Centro:v;Destino:k
Licencia:P;Fase:S;Fecha fin:D;Técnico:W;Distrito:k
Fattura:P;Passaggio:S;Data approvazione:T;Approvatore:W;Fornitore:N
Spedizione:P;Evento:S;Data/Ora:T;Filiale:v
Commessa:C;Lavorazione:S;Inizio:B;Fine:E;Operaio:W
Permesso:P;Istruttoria:S;Data:D;Tecnico:W;Zona:k
Factuur:P;Goedkeuringsstap:S;Goedgekeurd op:T;Goedgekeurd door:W;Bedrag:A
Melding:C;Actie:S;Datum en tijd:T;Agent:W;Wijk:k
Dossiernr:P;Fase:S;Datum:D;Consulent:W;Regio:k
Faktura:P;Krok:S;Data zatwierdzenia:T;Zatwierdził:W;Kwota:A
Wniosek:C;Etap sprawy:S;Data:D;Urzędnik:W;Gmina:k
Paczka:P;Zdarzenie:S;Data i godzina:T;Oddział:v
Chamado:C;Atividade:S;Concluído em:T;Analista:W;Categoria:k
Nota fiscal:P;Etapa:S;Data:T;Conferente:W;Fornecedor:N
Faktura nr:P;Aktivitet:S;Tid:T;Utförd av:W
Bygglov:P;Moment:S;Datum:D;Handläggare:W;Distrikt:k
Skade nr:P;Handling:S;Utført:T;Saksbehandler:W;Beløp:A
Lasku:P;Vaihe:S;Päivä:D;Hyväksyjä:W;Summa:A
Faktura č.:P;Krok:S;Schváleno dne:T;Schválil:W;Částka:A
Megrendelés:C;Állapot:S;Időpont:T;Ügyintéző:W;Összeg:A
Sipariş No:C;Durum:S;Tarih:T;Kullanıcı:W;Şube:v
Заказ:C;Статус:S;Дата:T;Сотрудник:W;Склад:v
注文番号:C;ステータス:S;日時:T;担当者:W;倉庫:v
订单号:C;状态:S;时间:T;操作人:W;仓库:v`;
const DATABASES = `
claim_id:C;status_cd:S;eff_dt:T;upd_usr:L;lob:k
ORD_NO:C;STAT_DESC:S;STAT_TS:T;WHSE:v;CUST_NO:q
id:i;loan_id:C;from_status:v;to_status:S;changed_at:T;changed_by_id:L
hist_seq:i;policy_nbr:P;trans_type_desc:S;trans_dt:D;agent_nm:W
pk:i;fk_case:C;log_text:S;log_dt:T;log_user:L
PATIENT_ENC_CSN_ID:C;EVENT_TYPE_NAME:S;EVENT_TIME:T;DEPARTMENT_NAME:v
ticketId:C;eventType:S;occurredAt:T;actorName:W;queue:v
orderNumber:P;fulfillmentStatus:S;statusUpdatedAt:T;warehouseCode:v
shipment_guid:P;milestone_code:K;milestone_dt:T;port:v
employee_id:C;hr_event:S;effective_date:D;manager:W
WF_INSTANCE_ID:C;WF_STEP_NAME:S;STEP_START_DT:B;STEP_END_DT:E;ASSIGNED_TO:W
batch_no:P;phase_name:S;phase_begin:B;phase_finish:E;reactor:v
row_id:i;request_no:P;approval_level:S;approval_date:T;approver_name:W
app_id:C;decision:S;decision_ts:T;underwriter_cd:L;amt:A
sample_no:P;test_nm:S;result_dt:T;instr:v;analyst_init:L
CaseNumber:P;OldStatus:v;NewStatus:S;ModifiedOn:T;ModifiedBy:W
IncidentNo:P;TimelineEntry:S;EntryTime:T;EnteredBy:W
SRNumber:P;ActivityName:S;ActivityDate:T;OwnerName:W;Priority:k
data.order_id:C;data.event:S;data.time:T;data.location:v
work_item_id:C;column_name:S;entered_column:T;moved_by:W;swimlane:k
invoice_key:P;stage_nm:S;stage_dttm:T;approver_uid:L;vendor_nm:N
visit_occurrence_id:C;procedure_name:S;procedure_datetime:T;provider_name:W
deal_id:C;stage_name:S;entered_at:T;owner_name:k
permit_num:P;task:S;task_completed:T;staff:W;parcel:q
contract_id:C;lifecycle_event:S;event_date:D;csm:W
device_sn:P;op_desc:S;op_time:T;line_no:v;op_result:s
session_uuid:P;page_name:S;viewed_at:T;browser:k
job_ref:P;job_status:S;status_time:T;engineer_name:W;postcode:k
parcel_barcode:P;scan_description:S;scan_datetime:T;hub:v
auftrag_nr:C;status_text:S;status_zeit:T;bearbeiter_kz:L
vorgang_id:P;schritt_bez:S;beginn_ts:B;ende_ts:E;sb_name:W
kunde_nr:q;vertrag_nr:P;ereignis_txt:S;ereignis_dat:D
antrags_id:C;bearb_status:S;aend_datum:T;aend_user:L
num_dossier:P;lib_etape:S;dt_etape:T;code_agent:L
id_pedido:C;estado_desc:S;fec_estado:T;usr_mod:L
cd_processo:P;ds_andamento:S;dt_andamento:T;nm_usuario:W
nr_zlecenia:P;nazwa_etapu:S;data_etapu:T;pracownik:W
Seq:i;Lot No:P;Process Name:S;Track In:B;Track Out:E;Equipment:v
Container No:P;Move Type:S;Gate Time:T;Truck Plate:N
Rx Number:P;Queue:S;In Queue:B;Out Of Queue:E
Reg No:P;Module:S;Completion Date:D;Grade:s
Ticket Number:P;Status From:v;Status To:S;Change Time:T;Changed By:W
Opportunity ID:P;Stage Name:S;Last Stage Change Date:T;Opportunity Owner:k
Doc No:P;Rev:q;Workflow Task:S;Task Closed:T;Task Owner:W
Study ID:P;Visit Name:S;Visit Date:D;Site:k
Bill ID:P;Action Description:S;Action Date:D;Chamber:v
Exam:P;Exam Status:S;Status Changed:T;Room:v`;

const WORDS = ["Received", "Checked", "Approved", "Sent out", "Archived"], LIKE_NAMES = ["Check Invoice", "Request Approval", "Approve Order", "Send Goods", "Close File"], CODES = ["AR", "CK", "AP", "DP", "ZZ"];
const PEOPLE = ["Anna Schulz", "Tom Reiter", "Jana Wolf", "Omar Said", "Eva Lind"], NAMES = ["Holm", "Sander", "Petzold", "Weber", "Klein", "Vogt", "Arslan", "Behr", "Otto", "Yilmaz"];
const two = (n: number) => String(n).padStart(2, "0"), day = (time: number) => { const at = new Date(time); return `${two(at.getUTCDate())}.${two(at.getUTCMonth() + 1)}.${at.getUTCFullYear()}`; };
const moment = (time: number) => `${day(time)} ${new Date(time).toISOString().slice(11, 16)}`;

/** 200 rows under a header, in the order of their times or case by case. */
function rowsOf(kinds: readonly string[], byCase: boolean, words: readonly string[]): string[][] {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, pick = (from: readonly string[]) => from[Math.floor(random() * from.length)];
  const events: { of: number; step: number; time: number }[] = [];
  for (let of = 0; of < 60; of++) {
    let time = Date.UTC(2025, 2, 3, 8) + of * 7 * 3_600_000 + Math.floor(random() * 200) * 60_000;
    for (let step = 0; step < 5; step++) { if (step && step < 4 && random() < 0.25) continue; events.push({ of, step, time }); time += Math.floor(20 + random() * 1800) * 60_000; }
  }
  if (!byCase) events.sort((a, b) => a.time - b.time);
  return events.slice(0, 200).map(({ of, step, time }, at) => {
    const who = pick(PEOPLE), cells: Record<string, () => string> = {
      C: () => String(70421 + of * 3), P: () => `AB-${70421 + of * 3}`, N: () => `${NAMES[of % 10]} ${NAMES[(of * 7) % 9]} ${of}`, S: () => words[step], K: () => CODES[step], T: () => moment(time), E: () => moment(time), B: () => moment(time - 900_000), D: () => day(time),
      W: () => who, L: () => who.slice(0, 2).toUpperCase() + who.length, k: () => ["North", "South", "West"][of % 3], v: () => pick(["Hall 1", "Hall 2", "Hall 3"]), A: () => `${(of * 137) % 900 + 50}.${two(of)}`, q: () => String(Math.floor(random() * 9) + 1),
      i: () => String(at + 1), t: () => random() < 0.2 ? "called back twice" : "", s: () => random() < 0.9 ? "ok" : "failed",
    };
    return kinds.map((kind) => cells[kind]());
  });
}

const list = (text: string) => text.trim().split("\n");
describe.each([["offices", OFFICES, WORDS], ["more offices", MORE_OFFICES, LIKE_NAMES], ["databases", DATABASES, WORDS]] as const)("the columns of %s (round LM-C134)", (_, headers, words) => {
  it.each(list(headers))("%s", (header) => {
    const columns = header.split(";").map((column) => [column.slice(0, -2), column.slice(-1)] as const), names = columns.map(([name]) => name);
    const of = (kinds: string) => columns.filter(([, kind]) => kinds.includes(kind)).map(([name]) => name), cases = ["P", "C", "N"].map(of).find((found) => found.length)!, people = of("WL");
    for (const byCase of [false, true]) {
      const roles = guessedCsvRoles(names, rowsOf(columns.map(([, kind]) => kind), byCase, words));
      expect(cases).toContain(roles.caseColumn);
      expect(of("SK")).toContain(roles.activityColumn);
      expect(of("TDE")).toContain(roles.timestampColumn);
      if (people.length) expect(people).toContain(roles.resourceColumn);
    }
  });
});
