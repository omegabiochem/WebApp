import {
  LAB_FIELD_STYLES,
  labFieldState,
  useLabResolvedAnimation,
  type LabCorrection,
  type LabSignatureButtons,
  labSignatureButtons,
} from "./SystemSuitability60ReportForm";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useBlocker } from "react-router-dom";
import { api } from "../../lib/api";
import * as QRCode from "qrcode";
import pjla from "../../assets/pjla.png";
import ilacmra from "../../assets/ilacmra.png";

export const ID_BASE = "/reports/identification";
export type IdentificationSource = {
  id: string;
  formNumber: string;
  reportNumber: string | null;
  formType: string;
  reportType: string | null;
  client: string | null;
  description: string | null;
  lotNo: string | null;
  formulaNo: string | null;
};
export type IdentificationFields = {
  dateTested: string;
  dateCompleted: string;
  testReference: string;
  idKitLotNo: string;
  idKitExpiryDate: string;
  orderNo: string;
  idKit: string;
  gramStain: string;
  result: string;
  confidenceLevel: string;
  comments: string;
};
export type IdentificationReport = IdentificationFields & {
  corrections?: LabCorrection[];
  testedBy?: string | null;
  testedDate?: string | null;
  reviewedBy?: string | null;
  reviewedDate?: string | null;
  id: string;
  reportNumber: string;
  sourceReportId: string;
  sourceFormNumber: string;
  sourceReportNumber: string | null;
  client: string | null;
  description: string | null;
  lotNo: string | null;
  formulaNo: string | null;
  status: string;
  version: number;
  lockedAt: string | null;
};
export const getIdentification = (id: string) =>
  api<IdentificationReport>(`${ID_BASE}/${encodeURIComponent(id)}`);
const toDate = (v?: string | null) => v?.slice(0, 10) || "";
const fmt = (v?: string | null) => {
  const d = toDate(v);
  return d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : "";
};
export function identificationFields(
  r: IdentificationReport,
): IdentificationFields {
  return {
    dateTested: toDate(r.dateTested),
    dateCompleted: toDate(r.dateCompleted),
    testReference: r.testReference || "",
    idKitLotNo: r.idKitLotNo || "",
    idKitExpiryDate: toDate(r.idKitExpiryDate),
    orderNo: r.orderNo || "",
    idKit: r.idKit || "",
    gramStain: r.gramStain || "",
    result: r.result || "",
    confidenceLevel: r.confidenceLevel || "",
    comments: r.comments || "",
  };
}
// Keep the same compact report presentation as the existing Micro Mix forms.
// Scope all CSS to ID so source form views and other report types are unaffected.
const STYLES = `
.id-sheet { box-sizing:border-box; width:100%; max-width:800px; min-height:1122px; margin:0 auto; padding:16px; border:1px solid #000; background:#fff; color:#000; display:flex; flex-direction:column; font-family:inherit; font-size:12px; line-height:1.375; }
.id-sheet table { border-collapse:collapse; width:100%; table-layout:fixed; }
.id-sheet th,.id-sheet td { border:1px solid #000; padding:3px 8px; vertical-align:top; overflow-wrap:anywhere; }
.id-sheet .id-label,.id-sheet th { font-weight:600; }
.id-sheet .id-meta td { vertical-align:middle; }
.id-sheet .id-field { display:flex; align-items:center; gap:4px; min-width:0; min-height:20px; }
.id-sheet .id-field .id-label { flex-shrink:0; }
.id-sheet .id-value { flex:1; min-width:0; font-weight:400; white-space:pre-wrap; overflow-wrap:anywhere; }
.id-sheet .id-control { flex:1; min-width:0; max-width:100%; width:100%; box-sizing:border-box; border:1px solid rgba(0,0,0,.7); border-radius:0; padding:2px 4px; font:inherit; color:#000; background:white; }
.id-sheet .id-control:focus { outline:1px solid #2563eb; border-color:#2563eb; }
.id-sheet textarea.id-control { resize:vertical; min-height:44px; display:block; }
.id-sheet .id-result th { padding:6px 4px; vertical-align:middle; text-align:center; }
.id-sheet .id-result td { height:52px; padding:5px 4px; text-align:center; vertical-align:middle; white-space:pre-wrap; }
.id-sheet .id-result .id-control { text-align:center; }
.id-sheet .id-result textarea.id-control { min-height:44px; }
.id-sheet .id-comments textarea { min-height:48px; line-height:24px; }
.id-sheet .id-footer { margin-top:16px; padding-top:8px; font-size:10px; break-inside:avoid; }
.id-sheet .id-signatures { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:24px; margin-top:auto; padding-top:28px; break-inside:avoid; }
.id-sheet .id-sign-row { display:flex; align-items:baseline; gap:8px; margin-bottom:8px; }
.id-sheet .id-sign-row .id-label { white-space:nowrap; }
.id-sheet .id-sign-line { flex:1; min-width:0; border-bottom:1px solid #000; height:20px; }
.id-sheet .id-logos { display:flex; gap:8px; align-items:center; }
.id-sheet .id-logos img { width:64px; height:64px; flex-shrink:0; object-fit:contain; border:1px solid rgba(0,0,0,.1); border-radius:4px; background:#fff; }
.id-sheet .id-accreditation-no { width:136px; font-size:8px; line-height:1.25; font-weight:700; text-align:center; color:#334155; }
.id-sheet .id-qr { width:36mm; height:36mm; flex-shrink:0; }
.id-sheet .id-print-value { display:none; }
@media print {
 @page { size:A4 portrait; margin:6mm 10mm 12mm 10mm; }
 body:not(:has(#bulk-print-root)):has(.id-sheet) * { visibility:hidden!important; }
 body:not(:has(#bulk-print-root)):has(.id-sheet) .id-sheet,body:not(:has(#bulk-print-root)):has(.id-sheet) .id-sheet * { visibility:visible!important; }
 body:not(:has(#bulk-print-root)):has(.id-sheet) .id-sheet { position:absolute; inset:0 auto auto 0; width:100%!important; max-width:none; min-height:276mm; margin:0; padding:0; border:0; box-shadow:none; }
 #bulk-print-root .id-sheet { position:static!important; width:100%!important; max-width:none; min-height:274mm; margin:0; padding:0; border:0; box-shadow:none; }
 .id-no-print,.id-sheet .id-control { display:none!important; }
 .id-sheet .id-print-value { display:block!important; }
 .id-sheet tr,.id-sheet .id-signatures,.id-sheet .id-footer { break-inside:avoid; page-break-inside:avoid; }
 .id-sheet { print-color-adjust:exact; -webkit-print-color-adjust:exact; }
}
`;

export function IdentificationReportSheet({
  report,
  fields,
  onChange,
  actions,
  signatureButtons,
}: {
  report: IdentificationReport;
  fields: IdentificationFields;
  onChange?: (v: IdentificationFields) => void;
  actions?: ReactNode;
  signatureButtons?: LabSignatureButtons;
}) {
  const animating = useLabResolvedAnimation(report.corrections);
  const input = (
    key: keyof IdentificationFields,
    label: string,
    date = false,
    multi = false,
  ) => {
    const value = fields[key];
    const displayed = date ? fmt(value) : value;
    const required = key !== "comments";
    const missing = !!onChange && required && !value.trim();
    const invalidDate =
      !!onChange &&
      key === "dateCompleted" &&
      !!fields.dateCompleted &&
      !!fields.dateTested &&
      fields.dateCompleted < fields.dateTested;
    const cls = labFieldState(
      report.corrections,
      key,
      missing || invalidDate,
      animating,
    );
    const notes = (report.corrections || []).filter(
      (c) => c.fieldKey === key && c.status === "OPEN",
    );
    const note =
      notes.length || missing || invalidDate ? (
        <span
          className="no-print id-no-print lab-required-label block"
          title={notes.map((c) => c.message).join("; ")}
        >
          {notes.length
            ? "Correction requested"
            : invalidDate
              ? "Date cannot precede testing"
              : "Required"}
        </span>
      ) : null;
    if (!onChange)
      return (
        <span data-lab-field={key} className={`id-value ${cls}`}>
          {displayed || "\u00a0"}
        </span>
      );
    const update = (v: string) => onChange({ ...fields, [key]: v });
    return (
      <>
        <span className="lab-control-wrap">
          {multi ? (
            <textarea
              className={`input-editable id-control ${cls}`}
              required={required}
              aria-invalid={missing || invalidDate}
              aria-label={label}
              maxLength={key === "comments" ? 4000 : 1000}
              value={value}
              onChange={(e) => update(e.target.value)}
            />
          ) : (
            <input
              className={`input-editable id-control ${cls}`}
              required={required}
              aria-invalid={missing || invalidDate}
              aria-label={label}
              type={date ? "date" : "text"}
              maxLength={250}
              value={value}
              onChange={(e) => update(e.target.value)}
            />
          )}
        </span>
        {note}
        <span className="id-value id-print-value">{displayed}</span>
      </>
    );
  };
  const field = (label: string, value: ReactNode) => (
    <div className="id-field">
      <span className="id-label">{label}</span>
      {value}
    </div>
  );
  const fixed = (value: string | null) => (
    <span className="id-value">{value ?? ""}</span>
  );
  const signature = (label: string) => (
    <div className="p-2">
      <div className="id-sign-row">
        <span className="id-label">{label}:</span>
        <span className="id-sign-line">
          {label === "TESTED BY"
            ? report.testedBy || signatureButtons?.tested
            : report.reviewedBy || signatureButtons?.reviewed}
        </span>
      </div>
      <div className="id-sign-row">
        <span className="id-label">DATE:</span>
        <span className="id-sign-line">
          {fmt(label === "TESTED BY" ? report.testedDate : report.reviewedDate)}
        </span>
      </div>
    </div>
  );
  return (
    <article className="id-sheet relative shadow print:shadow-none">
      <style>{STYLES + LAB_FIELD_STYLES}</style>
      {actions && <div className="no-print id-no-print mb-4">{actions}</div>}
      <header className="mb-2 text-center">
        <div
          className="font-bold tracking-wide text-[22px]"
          style={{ color: "blue" }}
        >
          OMEGA / BIOCHEM LABORATORIES, INC.
        </div>
        <div className="text-[16px]" style={{ color: "blue" }}>
          (FDA REG.)
        </div>
        <div className="text-[12px]">
          56 PARK AVENUE, LYNDHURST, NJ 07071
          <br />
          Tel: (201) 883 1222 • Fax: (201) 883 0449
        </div>
        <div className="text-[12px]">
          Email: <span style={{ color: "blue" }}>lab@omegabiochem.com</span>
        </div>
        <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
          <div className="break-words text-left text-[12px] font-bold">
            {report.sourceFormNumber}
          </div>
          <h2 className="text-center text-[18px] font-bold underline">
            IDENTIFICATION REPORT
          </h2>
          <div className="break-words text-right text-[12px] font-bold">
            {report.reportNumber}
          </div>
        </div>
      </header>
      <table className="id-meta" aria-label="Sample and testing information">
        <colgroup>
          <col style={{ width: "55%" }} />
          <col style={{ width: "45%" }} />
        </colgroup>
        <tbody>
          <tr>
            <td>{field("CLIENT:", fixed(report.client))}</td>
            <td>
              {field("DATE TESTED:", input("dateTested", "Date tested", true))}
            </td>
          </tr>
          <tr>
            <td className="align-top">
              <span className="id-label">DESCRIPTION: </span>
              {fixed(report.description)}
            </td>
            <td>
              {field(
                "DATE COMPLETED:",
                input("dateCompleted", "Date completed", true),
              )}
            </td>
          </tr>
          <tr>
            <td>{field("LOT #:", fixed(report.lotNo))}</td>
            <td>
              {field("TEST REF:", input("testReference", "Test reference"))}
            </td>
          </tr>
          <tr>
            <td>{field("FORMULA #:", fixed(report.formulaNo))}</td>
            <td>
              <div className="space-y-1">
                {field(
                  "ID KIT LOT #:",
                  input("idKitLotNo", "ID kit lot number"),
                )}
                {field(
                  "EXP DATE:",
                  input("idKitExpiryDate", "ID kit expiry date", true),
                )}
              </div>
            </td>
          </tr>
          <tr>
            <td>{field("ORDER #:", input("orderNo", "Order number"))}</td>
            <td>
              {field(
                "OM #:",
                fixed(report.sourceReportNumber || "Not assigned"),
              )}
            </td>
          </tr>
        </tbody>
      </table>
      <h3 className="mb-2 mt-4 text-[12px] font-semibold">
        IDENTIFICATION TEST RESULTS:
      </h3>
      <table className="id-result" aria-label="Identification test results">
        <colgroup>
          <col style={{ width: "21%" }} />
          <col style={{ width: "18%" }} />
          <col style={{ width: "37%" }} />
          <col style={{ width: "24%" }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">ID KIT</th>
            <th scope="col">GRAM STAIN</th>
            <th scope="col">RESULT</th>
            <th scope="col">CONFIDENCE LEVEL</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{input("idKit", "ID kit")}</td>
            <td>{input("gramStain", "Gram stain")}</td>
            <td className="italic">{input("result", "Result", false, true)}</td>
            <td>{input("confidenceLevel", "Confidence level")}</td>
          </tr>
        </tbody>
      </table>
      <div className="mt-4 text-[11px] italic">
        <span className="id-label underline">DENOTES:</span>
        <br />
        NA: Not Applicable / N.G.: No Growth / GM. (+) B: Gram (+) Bacilli / GM.
        (+) C: Gram (+) Cocci / GM. NEG: Gram Negative / CG. NEG: Coagulase Test
        Negative / NT: Not Tested / TNTC: Too Numerous To Count
      </div>
      <div className="id-comments mt-4 border border-black p-2">
        <div className="mb-1 id-label">Comments:</div>
        <div className="min-h-[48px]">
          {input("comments", "Comments", false, true)}
        </div>
      </div>
      <section className="id-signatures" aria-label="Signatures">
        {signature("TESTED BY")}
        {signature("REVIEWED BY")}
      </section>
      <footer className="id-footer flex items-end justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1 text-slate-600">
          <div className="id-logos">
            <img src={pjla} alt="PJLA Testing" loading="eager" />
            <img src={ilacmra} alt="ILAC MRA" loading="eager" />
          </div>
          <div className="id-accreditation-no">Accreditation No: 109344</div>
          <div>
            This report is confidential and intended only for the recipient.
          </div>
          <div>
            {report.status === "VOID"
              ? "VOID — NOT VALID"
              : `Status: ${report.status.replace(/_/g, " ")}`}
          </div>
        </div>
        <div className="flex min-w-0 items-end gap-3">
          <div className="min-w-0 break-words text-right text-[11px] leading-tight">
            <div className="font-semibold">Report ID</div>
            <div>{report.id}</div>
            <div>
              Report # {report.reportNumber} • Version {report.version}
            </div>
            <div className="mt-1 text-[10px] text-slate-600">
              Scan to open in LIMS
            </div>
          </div>
          <IdentificationQr id={report.id} />
        </div>
      </footer>
    </article>
  );
}
// QR points to the authenticated ID detail route, never the shared source OM number.
function IdentificationQr({ id }: { id: string }) {
  try {
    const qr = QRCode.create(
      `${window.location.origin}/reports/id-report/${encodeURIComponent(id)}`,
      { errorCorrectionLevel: "H" },
    );
    const n = qr.modules.size;
    let d = "";
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        if (qr.modules.get(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return (
      <svg
        role="img"
        aria-label="Scan to open ID report in LIMS"
        viewBox={`0 0 ${n + 8} ${n + 8}`}
        className="id-qr"
        width="136"
        height="136"
        shapeRendering="crispEdges"
      >
        <rect width={n + 8} height={n + 8} fill="white" />
        <path d={d} fill="black" />
      </svg>
    );
  } catch {
    return null;
  }
}
function LeaveGuard({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (window.confirm("You have unsaved changes. Leave anyway?"))
        blocker.proceed();
      else blocker.reset();
    }
  }, [blocker]);
  return null;
}
export function identificationComplete(r: IdentificationReport) {
  const fields = identificationFields(r);
  return (
    Object.entries(fields).every(([k, v]) => k === "comments" || !!v.trim()) &&
    fields.dateCompleted >= fields.dateTested
  );
}
export default function IdentificationReportForm({
  report,
  onSaved,
  embedded = false,
  onDirtyChange,
  onBusyChange,
}: {
  report: IdentificationReport;
  onSaved: (r: IdentificationReport) => void;
  embedded?: boolean;
  onDirtyChange?: (b: boolean) => void;
  onBusyChange?: (b: boolean) => void;
}) {
  const [fields, setFields] = useState(() => identificationFields(report));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty =
    JSON.stringify(fields) !== JSON.stringify(identificationFields(report));
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  const busyCallback = useRef(onBusyChange);
  busyCallback.current = onBusyChange;
  useEffect(() => {
    dirtyCallback.current?.(dirty);
    return () => dirtyCallback.current?.(false);
  }, [dirty]);
  useEffect(() => {
    busyCallback.current?.(busy);
    return () => busyCallback.current?.(false);
  }, [busy]);
  useEffect(() => {
    if (!dirty) return;
    const fn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", fn);
    return () => window.removeEventListener("beforeunload", fn);
  }, [dirty]);
  async function save() {
    if (busy || !dirty) return;
    const reason = window.prompt(
      "Enter the reason for saving or changing this report:",
    );
    if (!reason?.trim()) return;
    setBusy(true);
    setError("");
    try {
      const updated = await api<IdentificationReport>(
        `${ID_BASE}/${encodeURIComponent(report.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            ...fields,
            expectedVersion: report.version,
            reason: reason.trim(),
          }),
        },
      );
      setFields(identificationFields(updated));
      onSaved(updated);
    } catch (e: any) {
      setError(e?.message || "Unable to save report");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      {!embedded && <LeaveGuard dirty={dirty && !busy} />}
      <IdentificationReportSheet
        report={report}
        fields={fields}
        signatureButtons={labSignatureButtons(
          "ID",
          report,
          identificationComplete(report),
          onSaved,
          dirty || busy,
          onBusyChange,
        )}
        onChange={busy ? undefined : setFields}
        actions={
          <>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={!dirty || busy}
                className="flex items-center gap-2 rounded-md border bg-blue-600 px-3 py-1 text-white disabled:cursor-not-allowed disabled:opacity-60"
                onClick={save}
              >
                {busy && (
                  <span
                    aria-hidden="true"
                    className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/60 border-t-white"
                  />
                )}
                {busy ? "Saving…" : "Update Report"}
              </button>
            </div>
            {error && (
              <p role="alert" className="mt-2 text-sm text-red-700">
                {error}
              </p>
            )}
          </>
        }
      />
    </div>
  );
}
