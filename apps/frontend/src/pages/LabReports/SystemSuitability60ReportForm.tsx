// USP 60: editable report, local types, template and printable layout.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBlocker, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { api, API_URL, getToken } from "../../lib/api";
import * as QRCode from "qrcode";
import pjla from "../../assets/pjla.png";
import ilacmra from "../../assets/ilacmra.png";
import MicroMixReportFormView from "../Reports/MicroMixReportFormView";
import MicroMixWaterReportFormView from "../Reports/MicroMixWaterReportFormView";
import SterilityReportFormView from "../Reports/SterilityReportFormView";
import ApeReportFormView from "../Reports/ApeReportFormView";

export type UspChapter = "USP_60" | "USP_61" | "USP_62";
export type SuitabilityResult = "PASS" | "FAIL";
export type OrganismRow = {
  key: string;
  microorganism: string;
  sampleDilution: string;
  inoculumLevel: string;
  positiveControl: string;
  negativeControl: string;
  result: string;
};
export type SourceReport = {
  id: string;
  formNumber: string;
  reportNumber: string | null;
  formType: string;
  reportType: string | null;
  status: string;
  clientCode: string | null;
  client: string | null;
  description: string | null;
  lotNo: string | null;
};
export type SuitabilityFields = {
  testReference: string;
  testSopNo: string;
  dateTested: string | null;
  dateCompleted: string | null;
  result: SuitabilityResult | null;
  organisms: OrganismRow[];
  comments: string;
};
export type SuitabilityReport = SuitabilityFields & {
  id: string;
  formNumber: string;
  reportNumber: string | null;
  parentReportId: string;
  sourceFormNumber: string;
  sourceReportNumber: string | null;
  chapter: UspChapter;
  client: string | null;
  clientCode: string | null;
  description: string | null;
  lotNo: string | null;
  status: string;
  version: number;
  lockedAt?: string | null;
  testedBy: string | null;
  testedDate: string | null;
  reviewedBy: string | null;
  reviewedDate: string | null;
};
export type ChapterTemplate = {
  chapter: UspChapter;
  title: string;
  testReference: string;
  sop: string;
  organisms: readonly {
    key: string;
    microorganism: string;
    inhibitoryControl?: boolean;
  }[];
};
export const blankRows = (template: ChapterTemplate): OrganismRow[] =>
  template.organisms.map(({ key, microorganism }) => ({
    key,
    microorganism,
    sampleDilution: "1:10",
    inoculumLevel: "≤100 CFU",
    positiveControl: "",
    negativeControl: "",
    result: "",
  }));
export const chapterNumber = (c: UspChapter) => c.slice(4);
export const inputDate = (value: string | null | undefined) =>
  value?.slice(0, 10) ?? "";
export function displayDate(value: string | null | undefined) {
  const d = inputDate(value);
  return d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : "";
}

export const USP60: ChapterTemplate = {
  chapter: "USP_60",
  title: "System Suitability Report <60>",
  testReference: "USP <60>",
  sop: "OM 42",
  organisms: [
    { key: "B_CEP", microorganism: "Burkholderia cepacia" },
    { key: "B_MULT", microorganism: "Burkholderia multivorans" },
    {
      key: "P_AER",
      microorganism: "Pseudomonas aeruginosa",
      inhibitoryControl: true,
    },
    {
      key: "S_AUR",
      microorganism: "Staphylococcus aureus",
      inhibitoryControl: true,
    },
  ],
};

const BASE = "/reports/system-suitability";
export const searchSources = (q: string, page: number) =>
  api<{ items: SourceReport[]; hasMore: boolean }>(
    `${BASE}/sources?${new URLSearchParams({ q, page: String(page) })}`,
  );
export const getSource = (id: string) =>
  api<SourceReport>(`${BASE}/sources/${encodeURIComponent(id)}`);
export const getSuitability = (id: string) =>
  api<SuitabilityReport>(`${BASE}/${encodeURIComponent(id)}`);
export const listSuitability = (q: string, page: number) =>
  api<{ items: SuitabilityReport[]; hasMore: boolean }>(
    `${BASE}?${new URLSearchParams({ q, page: String(page) })}`,
  );
export const createSuitability = (
  sourceReportId: string,
  chapter: UspChapter,
  requestId: string,
  fields: SuitabilityFields,
) =>
  api<SuitabilityReport>(BASE, {
    method: "POST",
    body: JSON.stringify({ sourceReportId, chapter, requestId, ...fields }),
  });
export const createSuitabilityBatch = (
  sourceReportId: string,
  reports: { chapter: UspChapter; requestId: string }[],
) =>
  api<{ items: SuitabilityReport[] }>(`${BASE}/batch`, {
    method: "POST",
    body: JSON.stringify({ sourceReportId, reports }),
  });
export const updateSuitability = (
  id: string,
  expectedVersion: number,
  fields: SuitabilityFields,
) =>
  api<SuitabilityReport>(`${BASE}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ expectedVersion, ...fields }),
  });

// Match the ID / Micro Mix report presentation. All rules are scoped to SYS.
const PRINT_AND_REPORT_STYLES = `
.sys-sheet-wrap { overflow-x:auto; padding:0 0 16px; }
.sys-sheet { box-sizing:border-box; width:100%; max-width:800px; min-height:1122px; margin:0 auto; padding:16px; border:1px solid #000; background:#fff; color:#000; display:flex; flex-direction:column; font-family:inherit; font-size:12px; line-height:1.375; box-shadow:0 1px 3px #0002; }
.sys-sheet > :not(style) { flex-shrink:0; }
.sys-sheet .sys-letterhead { text-align:center; margin-bottom:8px; font-size:12px; line-height:1.375; }
.sys-sheet .sys-letterhead h1 { font:inherit; font-size:22px; font-weight:700; letter-spacing:.025em; color:blue; margin:0; }
.sys-sheet .sys-fda { color:blue; font-size:16px; }
.sys-sheet .sys-email { color:blue; }
.sys-sheet .sys-title-row { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,3fr) minmax(0,1fr); align-items:center; gap:8px; margin-top:4px; }
.sys-sheet .sys-number { font-size:12px; font-weight:700; overflow-wrap:anywhere; }
.sys-sheet .sys-title { font-size:18px; font-weight:700; text-align:center; text-decoration:underline; margin:0; overflow-wrap:anywhere; }
.sys-sheet .sys-info,.sys-sheet .sys-organisms { border-collapse:collapse; width:100%; table-layout:fixed; }
.sys-sheet .sys-info td,.sys-sheet .sys-organisms td,.sys-sheet .sys-organisms th { border:1px solid #000; padding:3px 8px; overflow-wrap:anywhere; }
.sys-sheet .sys-info td { vertical-align:middle; font-size:12px; font-weight:400; }
.sys-sheet .sys-field-label,.sys-sheet .sys-organisms th { font-weight:600; }
.sys-sheet .sys-field { display:flex; align-items:center; gap:4px; min-width:0; min-height:20px; }
.sys-sheet .sys-field > .sys-field-label { flex-shrink:0; }
.sys-sheet .sys-field > .sys-value { flex:1; min-width:0; }
.sys-sheet .sys-value { font-weight:400; white-space:pre-wrap; overflow-wrap:anywhere; }
.sys-sheet .sys-description { min-height:40px; white-space:pre-wrap; }
.sys-sheet .sys-result-heading { margin:16px 0 8px; font-weight:600; font-size:12px; }
.sys-sheet .sys-organisms th { font-size:12px; padding:6px 4px; vertical-align:middle; text-align:center; }
.sys-sheet .sys-organisms td,.sys-sheet .sys-organisms tbody th { height:52px; padding:5px 4px; text-align:center; vertical-align:middle; font-size:12px; }
.sys-sheet .sys-organism { font-weight:600; font-style:italic; }
.sys-sheet .sys-control { flex:1; min-width:0; max-width:100%; width:100%; box-sizing:border-box; border:1px solid rgba(0,0,0,.7); border-radius:0; padding:2px 4px; font:inherit; color:#000; background:white; }
.sys-sheet .sys-control:focus { outline:1px solid #2563eb; border-color:#2563eb; }
.sys-sheet .sys-organisms .sys-control { text-align:center; }
.sys-sheet .sys-overall { margin:10px 0 0; font-weight:400; }
.sys-sheet .sys-overall select { width:auto; min-width:100px; }
.sys-sheet .sys-comments { margin-top:16px; border:1px solid #000; padding:8px; white-space:pre-wrap; overflow-wrap:anywhere; }
.sys-sheet .sys-comments textarea { min-height:48px; resize:vertical; display:block; line-height:1.5; }
.sys-sheet .sys-comments .sys-value { display:block; min-height:48px; }
.sys-sheet .sys-footer { margin-top:16px; break-inside:avoid; }
.sys-sheet .sys-denotes { font-size:11px; margin:0 0 12px; line-height:1.375; font-style:italic; }
.sys-sheet .sys-signatures { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:24px; font-size:12px; font-weight:400; }
.sys-sheet .sys-sign-block { padding:8px; }
.sys-sheet .sys-sign-row { display:flex; align-items:baseline; gap:8px; margin-bottom:8px; }
.sys-sheet .sys-sign-row > .sys-field-label { white-space:nowrap; }
.sys-sheet .sys-sign-line { flex:1; min-width:0; min-height:20px; border-bottom:1px solid #000; overflow-wrap:anywhere; }
.sys-sheet .sys-report-footer { display:flex; align-items:flex-end; justify-content:space-between; gap:12px; margin-top:auto; padding-top:16px; font-size:10px; line-height:1.4; color:#475569; break-inside:avoid; }
.sys-sheet .sys-accreditation { min-width:0; flex:1; }
.sys-sheet .sys-logos { display:flex; gap:8px; align-items:center; }
.sys-sheet .sys-logos img { width:64px; height:64px; object-fit:contain; background:#fff; }
.sys-sheet .sys-accreditation-no { width:136px; font-size:8px; text-align:center; font-weight:600; margin:4px 0 6px; }
.sys-sheet .sys-revision { margin-top:8px; font-size:10px; }
.sys-sheet .sys-document-status { font-size:10px; font-weight:600; margin-top:6px; }
.sys-sheet .sys-document-status-void { color:#991b1b; font-weight:700; }
.sys-sheet .sys-qr-block { display:flex; align-items:flex-end; gap:8px; min-width:0; }
.sys-sheet .sys-qr-meta { text-align:right; font-size:11px; max-width:175px; overflow-wrap:anywhere; }
.sys-sheet .sys-qr-meta strong { color:#111; font-weight:600; }
.sys-sheet .sys-qr-code { width:36mm; height:36mm; flex:0 0 36mm; display:block; background:white; }
.sys-sheet .sys-qr-code svg { display:block; width:100%; height:100%; }
.sys-sheet .sys-print-value,.sys-sheet .sys-comments .sys-print-value { display:none; }
.sys-alert { max-width:800px; margin:0 auto 12px; padding:10px; border:1px solid #fca5a5; border-radius:8px; background:#fef2f2; color:#991b1b; }
@media screen and (max-width:640px) {
 .sys-sheet { min-width:620px; }
}
@media print {
 @page { size:A4 portrait; margin:6mm 10mm 12mm 10mm; }
 body:not(:has(#bulk-print-root)):has(.sys-sheet) * { visibility:hidden!important; }
 body:not(:has(#bulk-print-root)):has(.sys-sheet) .sys-sheet,body:not(:has(#bulk-print-root)):has(.sys-sheet) .sys-sheet * { visibility:visible!important; }
 body:not(:has(#bulk-print-root)):has(.sys-sheet) .sys-sheet { position:absolute; left:0; top:0; width:100%!important; max-width:none!important; min-height:276mm!important; margin:0!important; padding:0!important; border:0!important; box-shadow:none!important; }
 #bulk-print-root .sys-bulk-page .sys-sheet { position:static!important; width:100%!important; max-width:none!important; min-height:278mm!important; margin:0!important; padding:0!important; border:0!important; box-shadow:none!important; }
 .sys-no-print,.sys-sheet .sys-control { display:none!important; }
 .sys-sheet .sys-print-value { display:block!important; }
 .sys-sheet .sys-overall .sys-print-value { display:inline!important; }
 .sys-sheet-wrap { overflow:visible!important; padding:0!important; }
 .sys-sheet tr,.sys-sheet .sys-footer,.sys-sheet .sys-report-footer { break-inside:avoid; page-break-inside:avoid; }
 .sys-sheet { -webkit-print-color-adjust:exact; print-color-adjust:exact; }
}
`;

export type SheetHeader = {
  client?: string | null;
  description?: string | null;
  lotNo?: string | null;
  loginNumber?: string | null;
  sourceFormNumber?: string | null;
  reportId?: string | null;
  status?: string;
  testedBy?: string | null;
  testedDate?: string | null;
  reviewedBy?: string | null;
  reviewedDate?: string | null;
};
export type SheetProps = {
  template: ChapterTemplate;
  header: SheetHeader;
  fields: SuitabilityFields;
  onChange?: (fields: SuitabilityFields) => void;
  bulkPrint?: boolean;
  formPreview?: boolean;
  topActions?: ReactNode;
};
const TEXT_CONTROL = ["", "(+)", "(-)", "Inhibitory (-)", "N/A"] as const;
const RESULT_OPTIONS = ["", "GROWTH", "NO GROWTH", "N/A"] as const;
function SelectCell({
  value,
  options,
  label,
  onChange,
}: {
  value: string;
  options: readonly string[];
  label: string;
  onChange: (s: string) => void;
}) {
  const all = value && !options.includes(value) ? [...options, value] : options;
  return (
    <>
      <select
        className="input-editable sys-control"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {all.map((o) => (
          <option key={o} value={o}>
            {o || "Select"}
          </option>
        ))}
      </select>
      <span className="sys-value sys-print-value">
        {label === "Overall result"
          ? value === "PASS"
            ? "Pass"
            : value === "FAIL"
              ? "Fail"
              : "Pending"
          : value}
      </span>
    </>
  );
}
function SystemSuitabilityReportFooter({
  header,
  formPreview,
}: {
  header: SheetHeader;
  formPreview: boolean;
}) {
  const qr = useMemo(() => {
    if (!header.reportId || typeof window === "undefined") return null;
    try {
      const url = new URL(
        `/reports/system-suitability/${encodeURIComponent(header.reportId)}`,
        window.location.origin,
      ).href;
      const modules = QRCode.create(url, { errorCorrectionLevel: "H" }).modules;
      const size = modules.size;
      const segments: string[] = [];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (modules.get(y, x)) segments.push(`M${x + 4} ${y + 4}h1v1h-1z`);
        }
      }
      return { size: size + 8, path: segments.join("") };
    } catch {
      return null;
    }
  }, [header.reportId]);
  const released =
    ["APPROVED", "FINAL_APPROVED", "LOCKED"].includes(header.status || "") &&
    !!header.testedBy &&
    !!header.testedDate &&
    !!header.reviewedBy &&
    !!header.reviewedDate;
  const status =
    header.status === "VOID"
      ? "VOID — NOT VALID"
      : formPreview
        ? "Blank testing form — not a test report"
        : !released
          ? `Status: ${header.status?.replaceAll("_", " ") || "DRAFT"} (not released)`
          : null;
  return (
    <footer className="sys-report-footer">
      <div className="sys-accreditation">
        <div className="sys-logos">
          <img src={ilacmra} alt="ILAC MRA" loading="eager" />
          <img src={pjla} alt="PJLA Testing" loading="eager" />
        </div>
        <div className="sys-accreditation-no">Accreditation No: 109344</div>
        <div>
          This report is confidential and intended only for the recipient.
        </div>
        <div className="sys-revision">Rev-02 [Date Effective : 06/03/2026]</div>
        {status && (
          <div
            className={`sys-document-status ${header.status === "VOID" ? "sys-document-status-void" : ""}`}
          >
            {status}
          </div>
        )}
      </div>
      <div className="sys-qr-block">
        <div className="sys-qr-meta">
          {header.reportId && (
            <>
              <strong>Report ID</strong>
              <div>{header.reportId}</div>
            </>
          )}
          <div>
            <strong>Report #</strong> {header.loginNumber || "Assigned on save"}
          </div>
          {qr ? (
            <div>Scan to open in LIMS</div>
          ) : header.reportId ? (
            <div>QR unavailable</div>
          ) : (
            <div>QR assigned after saving</div>
          )}
        </div>
        {qr && (
          <div className="sys-qr-code" aria-label="Report QR code">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox={`0 0 ${qr.size} ${qr.size}`}
              role="img"
              aria-label="Scan to open this report in LIMS"
              shapeRendering="crispEdges"
            >
              <rect width={qr.size} height={qr.size} fill="#fff" />
              <path d={qr.path} fill="#000" />
            </svg>
          </div>
        )}
      </div>
    </footer>
  );
}

export function SystemSuitabilitySheet({
  template,
  header,
  fields,
  onChange,
  bulkPrint = false,
  formPreview = false,
  topActions,
}: SheetProps) {
  const editing = !!onChange;
  const set = <K extends keyof SuitabilityFields>(
    key: K,
    value: SuitabilityFields[K],
  ) => onChange?.({ ...fields, [key]: value });
  const rowSet = (
    key: string,
    field: keyof Pick<
      OrganismRow,
      "positiveControl" | "negativeControl" | "result"
    >,
    value: string,
  ) =>
    set(
      "organisms",
      fields.organisms.map((r) =>
        r.key === key ? { ...r, [field]: value } : r,
      ),
    );
  const text = (
    value: string,
    label: string,
    cb: (v: string) => void,
    placeholder = "",
  ) =>
    editing ? (
      <>
        <input
          className="input-editable sys-control"
          aria-label={label}
          value={value}
          maxLength={120}
          placeholder={placeholder}
          onChange={(e) => cb(e.target.value)}
        />
        <span className="sys-value sys-print-value">{value}</span>
      </>
    ) : (
      <span className="sys-value">{value}</span>
    );
  const date = (key: "dateTested" | "dateCompleted", label: string) =>
    editing ? (
      <>
        <input
          className="input-editable sys-control"
          type="date"
          aria-label={label}
          value={fields[key]?.slice(0, 10) ?? ""}
          onChange={(e) => set(key, e.target.value || null)}
        />
        <span className="sys-value sys-print-value">
          {displayDate(fields[key])}
        </span>
      </>
    ) : (
      <span className="sys-value">{displayDate(fields[key])}</span>
    );
  const field = (label: string, value: ReactNode) => (
    <div className="sys-field">
      <span className="sys-field-label">{label}</span>
      {value}
    </div>
  );
  const fixed = (value?: string | null) => (
    <span className="sys-value">{value ?? ""}</span>
  );
  const renderRow = (r: OrganismRow): ReactNode => {
    const quantitative = template.chapter === "USP_61";
    const def = template.organisms.find((o) => o.key === r.key);
    const ctrl = (key: "positiveControl" | "negativeControl") => {
      const label = `${r.microorganism} ${key === "positiveControl" ? "positive" : "negative"} control`;
      if (!editing) return <span className="sys-value">{r[key]}</span>;
      if (quantitative && key === "positiveControl")
        return text(r[key], label, (v) => rowSet(r.key, key, v), "CFU count");
      const opts =
        key === "negativeControl"
          ? ["", "(-)", "(+)", "N/A"]
          : def?.inhibitoryControl
            ? ["", "Inhibitory (-)", "(+)", "(-)", "N/A"]
            : TEXT_CONTROL;
      return (
        <SelectCell
          value={r[key]}
          label={label}
          options={opts}
          onChange={(v) => rowSet(r.key, key, v)}
        />
      );
    };
    return (
      <tr key={r.key}>
        <th scope="row" className="sys-organism">
          {r.microorganism}
        </th>
        <td>{r.sampleDilution}</td>
        <td>{r.inoculumLevel}</td>
        <td>{ctrl("positiveControl")}</td>
        <td>{ctrl("negativeControl")}</td>
        <td>
          {editing && !quantitative ? (
            <SelectCell
              value={r.result}
              label={`${r.microorganism} result`}
              options={RESULT_OPTIONS}
              onChange={(v) => rowSet(r.key, "result", v)}
            />
          ) : (
            text(
              r.result,
              `${r.microorganism} result`,
              (v) => rowSet(r.key, "result", v),
              quantitative ? "CFU/gm" : "",
            )
          )}
        </td>
      </tr>
    );
  };
  const signed = (label: string, name?: string | null, dt?: string | null) => (
    <div className="sys-sign-block">
      <div className="sys-sign-row">
        <span className="sys-field-label">{label}:</span>
        <span className="sys-sign-line">{name || "\u00a0"}</span>
      </div>
      <div className="sys-sign-row">
        <span className="sys-field-label">DATE:</span>
        <span className="sys-sign-line">{displayDate(dt) || "\u00a0"}</span>
      </div>
    </div>
  );
  return (
    <article className="sys-sheet relative shadow print:shadow-none">
      <style>
        {bulkPrint
          ? PRINT_AND_REPORT_STYLES.replace(
              "@page { size:A4 portrait; margin:6mm 10mm 12mm 10mm; }",
              "",
            )
          : PRINT_AND_REPORT_STYLES}
      </style>
      {topActions}
      <header className="sys-letterhead">
        <h1>OMEGA / BIOCHEM LABORATORIES, INC.</h1>
        <div className="sys-fda">(FDA REG.)</div>
        <div>56 PARK AVENUE, LYNDHURST, NJ 07071</div>
        <div>Tel: (201) 883 1222 • Fax: (201) 883 0449</div>
        <div>
          Email: <span className="sys-email">lab@omegabiochem.com</span>
        </div>
        <div className="sys-title-row">
          <div className="sys-number text-left">
            {header.sourceFormNumber || ""}
          </div>
          <h2 className="sys-title">
            {(formPreview
              ? template.title.replace("Report", "Form")
              : template.title
            ).toUpperCase()}
          </h2>
          <div className="sys-number text-right">
            {header.loginNumber || ""}
          </div>
        </div>
      </header>
      <table className="sys-info" aria-label="Sample and testing information">
        <colgroup>
          <col style={{ width: "50%" }} />
          <col style={{ width: "50%" }} />
        </colgroup>
        <tbody>
          <tr>
            <td>{field("CLIENT:", fixed(header.client))}</td>
            <td>{field("LOT #:", fixed(header.lotNo))}</td>
          </tr>
          <tr>
            <td colSpan={2}>
              <div className="sys-description">
                <span className="sys-field-label">DESCRIPTION:</span>{" "}
                {fixed(header.description)}
              </div>
            </td>
          </tr>
          <tr>
            <td>
              {field(
                "TEST REF:",
                text(fields.testReference, "Test reference", (v) =>
                  set("testReference", v),
                ),
              )}
            </td>
            <td>
              {field(
                "SOP #:",
                text(fields.testSopNo, "SOP number", (v) =>
                  set("testSopNo", v),
                ),
              )}
            </td>
          </tr>
          <tr>
            <td>{field("DATE TESTED:", date("dateTested", "Date tested"))}</td>
            <td>
              {field(
                "DATE COMPLETED:",
                date("dateCompleted", "Date completed"),
              )}
            </td>
          </tr>
        </tbody>
      </table>
      <h3 className="sys-result-heading">SYSTEM SUITABILITY TEST RESULTS:</h3>
      <table
        className="sys-organisms"
        aria-label="System Suitability test results"
      >
        <colgroup>
          {[25, 13, 14, 16, 16, 16].map((w, i) => (
            <col key={i} style={{ width: `${w}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th>Microorganism</th>
            <th>
              Sample
              <br />
              Dilution
            </th>
            <th>
              Inoculum
              <br />
              Level
            </th>
            <th>
              Positive
              <br />
              Control
            </th>
            <th>
              Negative
              <br />
              Control
            </th>
            <th>Results</th>
          </tr>
        </thead>
        <tbody>{fields.organisms.map(renderRow)}</tbody>
      </table>
      <div className="sys-overall">
        <span className="sys-field-label">Result:</span>{" "}
        {editing ? (
          <SelectCell
            label="Overall result"
            value={fields.result || ""}
            options={["", "PASS", "FAIL"]}
            onChange={(v) =>
              set("result", v === "PASS" || v === "FAIL" ? v : null)
            }
          />
        ) : fields.result === "PASS" ? (
          "Pass"
        ) : fields.result === "FAIL" ? (
          "Fail"
        ) : (
          "Pending"
        )}
      </div>
      <div className="sys-comments">
        <div className="sys-field-label mb-1">Comments:</div>
        {editing ? (
          <>
            <textarea
              className="input-editable sys-control"
              aria-label="Comments"
              value={fields.comments}
              maxLength={5000}
              onChange={(e) => set("comments", e.target.value)}
            />
            <div className="sys-value sys-print-value">{fields.comments}</div>
          </>
        ) : (
          <div className="sys-value">{fields.comments}</div>
        )}
      </div>
      <section className="sys-footer">
        <div className="sys-denotes">
          <strong className="sys-field-label">
            <u>DENOTES:</u>
          </strong>{" "}
          (+) Growth / (-) No Growth
        </div>
        <div className="sys-signatures">
          {signed("TESTED BY", header.testedBy, header.testedDate)}
          {signed("REVIEWED BY", header.reviewedBy, header.reviewedDate)}
        </div>
      </section>
      <SystemSuitabilityReportFooter
        header={header}
        formPreview={formPreview}
      />
    </article>
  );
}

export type ReportFormProps = {
  source?: SourceReport;
  report?: SuitabilityReport;
  embedded?: boolean;
  onSaved?: (report: SuitabilityReport) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
};
export default function SystemSuitability60ReportForm(props: ReportFormProps) {
  return <SystemSuitabilityEditor {...props} template={USP60} />;
}

function SysNavigationGuard({
  dirty,
  allowLeave,
}: {
  dirty: boolean;
  allowLeave: { current: boolean };
}) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      !allowLeave.current &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (window.confirm("You have unsaved changes. Leave anyway?"))
        blocker.proceed();
      else blocker.reset();
    }
  }, [blocker]);
  return null;
}

export function SystemSuitabilityEditor({
  source,
  report,
  template,
  embedded = false,
  onSaved,
  onDirtyChange,
  onBusyChange,
}: ReportFormProps & { template: ChapterTemplate }) {
  const navigate = useNavigate();
  const location = useLocation();
  const requestedReturn = new URLSearchParams(location.search).get("returnTo");
  const returnTo =
    requestedReturn && /^\/microDashboard(?:\?|$)/.test(requestedReturn)
      ? requestedReturn
      : null;
  const returnQuery = returnTo
    ? `?returnTo=${encodeURIComponent(returnTo)}`
    : "";
  const { user } = useAuth();
  const canWrite = ["MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(
    user?.role || "",
  );
  const [fields, setFields] = useState<SuitabilityFields>(() =>
    report
      ? {
          testSopNo: report.testSopNo,
          testReference: report.testReference,
          dateTested: inputDate(report.dateTested) || null,
          dateCompleted: inputDate(report.dateCompleted) || null,
          result: report.result,
          organisms: report.organisms,
          comments: report.comments,
        }
      : {
          testSopNo: template.sop,
          testReference: template.testReference,
          dateTested: null,
          dateCompleted: null,
          result: null,
          organisms: blankRows(template),
          comments: "",
        },
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const allowLeave = useRef(false);
  const inFlight = useRef(false);
  const requestId = useRef<string | null>(null);
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  const fixedRowsValid =
    fields.organisms.length === template.organisms.length &&
    template.organisms.every((o, i) => {
      const r = fields.organisms[i];
      return (
        r?.key === o.key &&
        r.microorganism === o.microorganism &&
        r.sampleDilution === "1:10" &&
        ["≤100 CFU", "≤100CFU"].includes(r.inoculumLevel)
      );
    });
  const editable =
    canWrite &&
    fixedRowsValid &&
    (!report ||
      (["DRAFT", "UNDER_TESTING_REVIEW"].includes(report.status) &&
        !report.lockedAt &&
        !report.testedBy &&
        !report.reviewedBy));
  const save = async () => {
    if (inFlight.current || !editable || (!source && !report)) return;
    if (!fields.testSopNo.trim() || !fields.testReference.trim()) {
      setError("SOP number and test reference are required.");
      return;
    }
    if (
      fields.dateTested &&
      fields.dateCompleted &&
      fields.dateCompleted < fields.dateTested
    ) {
      setError("Date completed cannot be before date tested.");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    onBusyChange?.(true);
    setError("");
    try {
      let saved: SuitabilityReport;
      if (report)
        saved = await updateSuitability(report.id, report.version, fields);
      else {
        requestId.current ??= crypto.randomUUID();
        saved = await createSuitability(
          source!.id,
          template.chapter,
          requestId.current,
          fields,
        );
      }
      allowLeave.current = true;
      setDirty(false);
      onDirtyChange?.(false);
      if (embedded) onSaved?.(saved);
      else
        navigate(`/reports/system-suitability/${saved.id}${returnQuery}`, {
          replace: true,
        });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save report.");
    } finally {
      inFlight.current = false;
      setSaving(false);
      onBusyChange?.(false);
    }
  };
  const actions = (
    <div className="no-print sys-no-print mb-4 flex justify-end gap-2 text-sm">
      {!embedded && (
        <button
          type="button"
          disabled={saving}
          className="px-3 py-1 rounded-md border bg-gray-600 text-white"
          onClick={() =>
            navigate(
              report
                ? `/reports/system-suitability/${report.id}${returnQuery}`
                : "/reports/system-suitability/new",
            )
          }
        >
          Close
        </button>
      )}
      {editable && (
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || (!source && !report)}
          className="px-3 py-1 rounded-md border bg-blue-600 text-white disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
        >
          {saving && (
            <span
              className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/60 border-t-white"
              aria-hidden="true"
            />
          )}
          {saving ? "Saving…" : report ? "Update Report" : "Save Report"}
        </button>
      )}
    </div>
  );
  return (
    <div className={embedded ? "min-w-0" : "p-4"}>
      {!embedded && (
        <SysNavigationGuard dirty={dirty} allowLeave={allowLeave} />
      )}
      {error && (
        <div role="alert" className="sys-alert sys-no-print">
          {error}
        </div>
      )}
      {!editable && (
        <div className="sys-alert sys-no-print">
          {!fixedRowsValid
            ? "Saved microorganism, dilution or inoculum values differ from the fixed template. A controlled correction is required before editing."
            : "Editing requires an authorized laboratory role and an unsigned, unlocked draft."}
        </div>
      )}
      <div className="sys-sheet-wrap">
        <SystemSuitabilitySheet
          template={template}
          topActions={actions}
          header={{
            client: report?.client ?? source?.client,
            description: report?.description ?? source?.description,
            lotNo: report?.lotNo ?? source?.lotNo,
            loginNumber: report?.reportNumber,
            sourceFormNumber: report?.sourceFormNumber ?? source?.formNumber,
            reportId: report?.id,
            status: report?.status || "DRAFT",
            testedBy: report?.testedBy,
            testedDate: report?.testedDate,
            reviewedBy: report?.reviewedBy,
            reviewedDate: report?.reviewedDate,
          }}
          fields={fields}
          onChange={
            editable && !saving
              ? (v) => {
                  setFields(v);
                  setDirty(true);
                  onDirtyChange?.(true);
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}

// Source selection page, kept here to avoid a seventh frontend file.
const SOURCE_CHAPTERS = [
  { chapter: "USP_60" as const, organisms: USP60.organisms, sop: USP60.sop },
  {
    chapter: "USP_61" as const,
    organisms: Array.from({ length: 5 }),
    sop: "OM 22E",
  },
  {
    chapter: "USP_62" as const,
    organisms: Array.from({ length: 4 }),
    sop: "OM 22E",
  },
];
export function SystemSuitabilitySourcePicker() {
  const navigate = useNavigate();
  const location = useLocation();
  const requestedReturn = new URLSearchParams(location.search).get("returnTo");
  const returnTo =
    requestedReturn && /^\/microDashboard(?:\?|$)/.test(requestedReturn)
      ? requestedReturn
      : null;
  const returnQuery = returnTo
    ? `?returnTo=${encodeURIComponent(returnTo)}`
    : "";
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<SourceReport[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<SourceReport | null>(null);
  const [chapters, setChapters] = useState<UspChapter[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [created, setCreated] = useState<SuitabilityReport[]>([]);
  const busy = useRef(false);
  // Keep IDs across retries, including partial selections. A successful batch clears them.
  const requestIds = useRef(new Map<string, string>());
  const toggleChapter = (chapter: UspChapter) => {
    setChapters((current) =>
      current.includes(chapter)
        ? current.filter((c) => c !== chapter)
        : [...current, chapter],
    );
  };
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      searchSources(q, page)
        .then((r) => {
          if (active) {
            setItems(r.items);
            setHasMore(r.hasMore);
          }
        })
        .catch((e) => {
          if (active) {
            setError(
              e instanceof Error ? e.message : "Unable to load source reports",
            );
            setItems([]);
            setHasMore(false);
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [q, page]);
  const choose = async () => {
    if (!selected || !chapters.length || busy.current) return;
    busy.current = true;
    setCreating(true);
    setCreateError("");
    try {
      const sourceId = selected.id;
      const reports = SOURCE_CHAPTERS.filter((t) =>
        chapters.includes(t.chapter),
      ).map(({ chapter }) => {
        const key = `${sourceId}:${chapter}`;
        const requestId = requestIds.current.get(key) ?? crypto.randomUUID();
        requestIds.current.set(key, requestId);
        return { chapter, requestId };
      });
      const response = await createSuitabilityBatch(sourceId, reports);
      setCreated(response.items);
      for (const { chapter } of reports)
        requestIds.current.delete(`${sourceId}:${chapter}`);
    } catch (e) {
      setCreateError(
        e instanceof Error ? e.message : "Unable to create reports",
      );
    } finally {
      busy.current = false;
      setCreating(false);
    }
  };
  if (created.length)
    return (
      <main className="min-h-screen bg-slate-100 p-4 sm:p-8 text-slate-900">
        <section className="mx-auto max-w-4xl rounded-2xl bg-white p-6 shadow-sm">
          <h1 className="text-xl font-bold">
            {created.length} System Suitability{" "}
            {created.length === 1 ? "report" : "reports"} created
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Shared SYS login: <strong>{created[0].reportNumber}</strong>
          </p>
          <p className="mt-1 text-sm text-slate-600">
            Source:{" "}
            {created[0].sourceReportNumber || created[0].sourceFormNumber}. Open
            each draft to enter testing data separately.
          </p>
          <div className="my-5 divide-y rounded-xl border">
            {created.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 p-4"
              >
                <div>
                  <strong>USP &lt;{chapterNumber(r.chapter)}&gt;</strong>
                  <p className="text-sm text-slate-500">
                    {r.reportNumber} · {r.status}
                  </p>
                </div>
                <button
                  type="button"
                  className="rounded-lg bg-blue-700 px-4 py-2 text-white"
                  onClick={() =>
                    navigate(
                      `${BASE}/${r.id}${["DRAFT", "UNDER_TESTING_REVIEW"].includes(r.status) && !r.lockedAt ? "/edit" : ""}${returnQuery}`,
                    )
                  }
                >
                  {["DRAFT", "UNDER_TESTING_REVIEW"].includes(r.status) &&
                  !r.lockedAt
                    ? "Open draft"
                    : "View report"}
                </button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="rounded-lg border px-4 py-2"
              onClick={() => {
                setCreated([]);
                setChapters([]);
              }}
            >
              Create more reports
            </button>
            <button
              type="button"
              className="rounded-lg border px-4 py-2"
              onClick={() => navigate(returnTo || BASE)}
            >
              View all reports
            </button>
          </div>
        </section>
      </main>
    );
  return (
    <main className="min-h-screen bg-slate-100 p-4 sm:p-8 text-slate-900">
      <section className="mx-auto max-w-6xl rounded-2xl bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">
              Create System Suitability Reports
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Select the original microbiology submission or report.
            </p>
          </div>
          <button
            type="button"
            disabled={creating}
            onClick={() => navigate(returnTo || "/reports/system-suitability")}
            className="rounded-lg border px-3 py-2 text-sm"
          >
            Existing reports
          </button>
        </div>
        <fieldset disabled={creating} className="min-w-0">
          <h2 className="mt-6 text-sm font-semibold">
            1. Select source form or report
          </h2>
          <input
            aria-label="Search source report"
            className="my-3 w-full rounded-lg border px-3 py-2"
            placeholder="Form #, login #, client, description or lot #"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  {[
                    "Select",
                    "Form number",
                    "Login number",
                    "Client",
                    "Description",
                    "Lot #",
                    "Status",
                  ].map((t) => (
                    <th key={t} className="p-3">
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="p-4">
                      Loading reports…
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-4">
                      No matching submitted reports.
                    </td>
                  </tr>
                ) : (
                  items.map((r) => (
                    <tr
                      key={r.id}
                      className={`border-t ${selected?.id === r.id ? "bg-blue-50" : ""}`}
                    >
                      <td className="p-3">
                        <input
                          type="radio"
                          name="sourceReport"
                          aria-label={`Select ${r.formNumber}`}
                          checked={selected?.id === r.id}
                          onChange={() => {
                            setSelected(r);
                            setChapters([]);
                            setCreateError("");
                          }}
                        />
                      </td>
                      <td className="p-3 font-medium">{r.formNumber}</td>
                      <td className="p-3">
                        {r.reportNumber || "Not assigned"}
                      </td>
                      <td className="p-3">{r.client || r.clientCode}</td>
                      <td className="p-3">{r.description}</td>
                      <td className="p-3">{r.lotNo}</td>
                      <td className="p-3">{r.status.replaceAll("_", " ")}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center gap-3 text-sm">
            <button
              disabled={page === 1 || loading}
              onClick={() => setPage((p) => p - 1)}
              className="rounded border px-3 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <span>Page {page}</span>
            <button
              disabled={!hasMore || loading}
              onClick={() => setPage((p) => p + 1)}
              className="rounded border px-3 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
          {selected && (
            <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
              <strong>Selected:</strong>{" "}
              {selected.reportNumber || selected.formNumber} —{" "}
              {selected.client || selected.clientCode} — {selected.description}{" "}
              — Lot {selected.lotNo || "—"}{" "}
              <button
                className="ml-2 underline"
                onClick={() => {
                  setSelected(null);
                  setChapters([]);
                  setCreateError("");
                }}
              >
                Clear
              </button>
            </div>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              2. Select one or more USP chapters
            </h2>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={!selected}
                checked={chapters.length === SOURCE_CHAPTERS.length}
                onChange={(e) =>
                  setChapters(
                    e.target.checked
                      ? SOURCE_CHAPTERS.map((t) => t.chapter)
                      : [],
                  )
                }
              />
              Select all
            </label>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {SOURCE_CHAPTERS.map((t) => (
              <label
                key={t.chapter}
                className={`flex items-start gap-3 rounded-xl border p-4 ${!selected ? "opacity-40" : "cursor-pointer"} ${chapters.includes(t.chapter) ? "border-blue-600 bg-blue-50" : "hover:bg-slate-50"}`}
              >
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={!selected}
                  checked={chapters.includes(t.chapter)}
                  onChange={() => toggleChapter(t.chapter)}
                />
                <div>
                  <div className="text-lg font-bold">
                    USP &lt;{chapterNumber(t.chapter)}&gt;
                  </div>
                  <div className="mt-1 text-sm text-slate-600">
                    {t.organisms.length} microorganisms ·{" "}
                    {t.chapter === "USP_61" ? "Quantitative" : "Qualitative"}
                  </div>
                  <div className="text-xs text-slate-500">SOP {t.sop}</div>
                </div>
              </label>
            ))}
          </div>
          <p className="mt-3 text-sm text-slate-600">
            All selected chapters will be saved as separate drafts with one
            shared SYS login number.
          </p>
          {createError && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {createError}
              <p>
                Retry the same selection without refreshing the page. If the
                connection was interrupted, check Existing reports before
                starting a new batch.
              </p>
            </div>
          )}
          <div className="mt-6 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="rounded-lg border px-4 py-2"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selected || !chapters.length || creating}
              onClick={choose}
              className="rounded-lg bg-blue-700 px-5 py-2 font-semibold text-white disabled:opacity-40"
            >
              {creating
                ? "Creating…"
                : chapters.length
                  ? `Create ${chapters.length} ${chapters.length === 1 ? "report" : "reports"}`
                  : "Create reports"}
            </button>
          </div>
        </fieldset>
      </section>
    </main>
  );
}

// Proposed dedicated signature endpoint. The backend must verify the authenticated
// actor, password, role, report version, completion, state transition and separation
// of duties; it must assign signature names/dates and audit the action atomically.
export function SystemSuitabilitySigning({
  report,
  onSigned,
  onBusyChange,
}: {
  report: SuitabilityReport;
  onSigned: (updated: SuitabilityReport) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { user } = useAuth();
  const role = user?.role || "";
  const [action, setAction] = useState<"TESTED" | "REVIEWED" | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const flight = useRef(false);
  const complete = Boolean(
    report.dateTested &&
    report.dateCompleted &&
    report.testSopNo?.trim() &&
    report.testReference?.trim() &&
    report.result &&
    report.organisms.length === (report.chapter === "USP_61" ? 5 : 4) &&
    report.organisms.every(
      (r) =>
        r.positiveControl.trim() && r.negativeControl.trim() && r.result.trim(),
    ),
  );
  const canTest =
    ["MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(role) &&
    ["DRAFT", "UNDER_TESTING_REVIEW"].includes(report.status) &&
    !report.lockedAt &&
    !report.testedBy &&
    !report.reviewedBy;
  const canReview =
    ["QA", "ADMIN", "SYSTEMADMIN"].includes(role) &&
    ["UNDER_QA_FINAL_REVIEW", "UNDER_QA_REVIEW"].includes(report.status) &&
    !report.lockedAt &&
    Boolean(report.testedBy && report.testedDate) &&
    !report.reviewedBy;
  // Hide the signing controls until the saved report is complete.
  if ((!canTest && !canReview) || !complete) return null;
  const sign = async () => {
    if (
      flight.current ||
      !action ||
      !password ||
      !complete ||
      (action === "TESTED" ? !canTest : !canReview)
    )
      return;
    flight.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const updated = await api<SuitabilityReport>(
        `${BASE}/${encodeURIComponent(report.id)}/sign`,
        {
          method: "POST",
          body: JSON.stringify({
            action,
            expectedVersion: report.version,
            eSignPassword: password,
          }),
        },
      );
      setPassword("");
      setAction(null);
      onSigned(updated);
    } catch (e) {
      setPassword("");
      setError(e instanceof Error ? e.message : "Unable to sign report.");
    } finally {
      setBusy(false);
      onBusyChange?.(false);
      flight.current = false;
    }
  };
  return (
    <div className="no-print sys-no-print mx-auto mt-4 flex max-w-[800px] flex-wrap items-center gap-2 text-sm">
      {!action ? (
        <>
          <button
            type="button"
            className="px-4 py-2 rounded-md border bg-green-600 text-white hover:bg-green-700 disabled:opacity-60"
            disabled={!complete}
            onClick={() => {
              setError("");
              setAction(canTest ? "TESTED" : "REVIEWED");
            }}
          >
            {canTest ? "Sign as Tested By" : "Sign as Reviewed By"}
          </button>
        </>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void sign();
          }}
        >
          <label
            className="text-sm font-semibold"
            htmlFor={`sys-sign-${report.id}`}
          >
            {action === "TESTED"
              ? "Confirm testing signature"
              : "Confirm review signature"}
          </label>
          <input
            id={`sys-sign-${report.id}`}
            className="rounded border px-2 py-1"
            type="password"
            autoComplete="current-password"
            value={password}
            disabled={busy}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-md border bg-green-600 text-white disabled:opacity-60"
            disabled={busy || !password || !complete}
          >
            {busy ? "Signing…" : "Confirm signature"}
          </button>
          <button
            type="button"
            className="rounded-md border px-3 py-2 hover:bg-slate-50"
            disabled={busy}
            onClick={() => {
              setAction(null);
              setPassword("");
              setError("");
            }}
          >
            Cancel
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

export type SuitabilityPane = "FORM" | "REPORT" | "ATTACHMENTS";
export type SuitabilityViewProps = {
  report: SuitabilityReport;
  onClose?: () => void;
  hideActions?: boolean;
  showSwitcher?: boolean;
  pane?: SuitabilityPane;
  onPaneChange?: (pane: SuitabilityPane) => void;
  isBulkPrint?: boolean;
  isSingleBulk?: boolean;
  onChanged?: (report: SuitabilityReport) => void;
};

// Read the exact persisted source ID, never look up by the shared SYS number.
// APE child reports have a submission form on their parent APE record.
export type SuitabilitySourceForm = {
  id: string;
  formType: "MICRO_MIX" | "MICRO_MIX_WATER" | "STERILITY" | "APE";
  reportType?: string | null;
  parentReportId?: string | null;
  [key: string]: any;
};
const SOURCE_FORM_VIEWS = {
  MICRO_MIX: MicroMixReportFormView,
  MICRO_MIX_WATER: MicroMixWaterReportFormView,
  STERILITY: SterilityReportFormView,
  APE: ApeReportFormView,
};
export async function loadSuitabilitySourceForm(
  sourceId: string,
): Promise<SuitabilitySourceForm> {
  if (!sourceId) throw new Error("This SYS report has no linked source form.");
  const source = await api<SuitabilitySourceForm>(
    `/reports/${encodeURIComponent(sourceId)}`,
  );
  if (
    !source ||
    source.id !== sourceId ||
    !Object.prototype.hasOwnProperty.call(SOURCE_FORM_VIEWS, source.formType)
  ) {
    throw new Error("The selected source form is unavailable or unsupported.");
  }
  if (
    source.reportType === "APE_VALIDATION_REPORT" ||
    source.reportType === "APE_REPORT"
  ) {
    if (
      source.formType !== "APE" ||
      !source.parentReportId ||
      source.parentReportId === source.id
    ) {
      throw new Error("The selected APE report has no linked submission form.");
    }
    const parent = await api<SuitabilitySourceForm>(
      `/reports/${encodeURIComponent(source.parentReportId)}`,
    );
    if (
      !parent ||
      parent.id !== source.parentReportId ||
      parent.formType !== "APE" ||
      parent.reportType
    ) {
      throw new Error("The linked APE submission form is unavailable.");
    }
    return parent;
  }
  return source;
}

type SourceFormState = {
  sourceId: string;
  data?: SuitabilitySourceForm;
  error?: string;
};
function useSuitabilitySourceForm(sourceId: string, enabled: boolean) {
  const [state, setState] = useState<SourceFormState | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setState({ sourceId });
    loadSuitabilitySourceForm(sourceId)
      .then((data) => {
        if (alive) setState({ sourceId, data });
      })
      .catch((e) => {
        if (alive)
          setState({
            sourceId,
            error: e?.message || "Unable to load selected form.",
          });
      });
    return () => {
      alive = false;
    };
  }, [sourceId, enabled]);
  return state?.sourceId === sourceId ? state : null;
}
const closeSourceForm = () => {};
function SuitabilitySourceFormSheet({
  report,
  sourceForm,
  bulkPrint = false,
}: {
  report: SuitabilityReport;
  sourceForm?: SuitabilitySourceForm;
  bulkPrint?: boolean;
}) {
  const state = useSuitabilitySourceForm(
    report.parentReportId,
    !sourceForm && !bulkPrint,
  );
  const source = sourceForm ?? state?.data;
  if (!source)
    return (
      <p
        className={state?.error ? "p-4 text-red-700" : "p-4 text-slate-500"}
        role={state?.error ? "alert" : "status"}
      >
        {state?.error ||
          (bulkPrint
            ? "Source form unavailable for printing."
            : "Loading selected form…")}
      </p>
    );
  const View = SOURCE_FORM_VIEWS[source.formType];
  return (
    <div className="sys-linked-source-form min-w-0">
      <View
        report={source as any}
        onClose={closeSourceForm}
        pane="FORM"
        showSwitcher={false}
        isBulkPrint={bulkPrint}
      />
    </div>
  );
}

export function SystemSuitabilityReadOnlySheet({
  report,
  template,
  pane = "REPORT",
  bulkPrint = false,
  sourceForm,
}: {
  report: SuitabilityReport;
  template: ChapterTemplate;
  pane?: "FORM" | "REPORT";
  bulkPrint?: boolean;
  sourceForm?: SuitabilitySourceForm;
}) {
  if (pane === "FORM")
    return (
      <SuitabilitySourceFormSheet
        report={report}
        sourceForm={sourceForm}
        bulkPrint={bulkPrint}
      />
    );
  return (
    <SystemSuitabilitySheet
      template={template}
      bulkPrint={bulkPrint}
      header={{
        client: report.client,
        description: report.description,
        lotNo: report.lotNo,
        loginNumber: report.reportNumber,
        sourceFormNumber: report.sourceFormNumber,
        reportId: report.id,
        status: report.status,
        testedBy: report.testedBy,
        testedDate: report.testedDate,
        reviewedBy: report.reviewedBy,
        reviewedDate: report.reviewedDate,
      }}
      fields={report}
    />
  );
}

type SuitabilityAttachment = {
  id: string;
  filename: string;
  kind: string;
  createdAt: string;
};
function SuitabilityAttachmentThumb({
  reportId,
  item,
}: {
  reportId: string;
  item: SuitabilityAttachment;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl: string | undefined;
    setUrl(null);
    const token = getToken();
    const path = `${BASE}/${encodeURIComponent(reportId)}/attachments/${encodeURIComponent(item.id)}/file`;
    fetch(`${API_URL}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: abort.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Attachment unavailable (${res.status})`);
        const blob = await res.blob();
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!abort.signal.aborted) setUrl(null);
      });
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [reportId, item.id]);
  return url ? (
    <img
      src={url}
      alt={item.filename}
      className="max-h-full max-w-full object-contain"
    />
  ) : (
    <div className="text-xs text-slate-600">Image • click to preview</div>
  );
}

export function SystemSuitabilityAttachments({
  reportId,
}: {
  reportId: string;
}) {
  const [items, setItems] = useState<SuitabilityAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<SuitabilityAttachment | null>(null);
  const [file, setFile] = useState<{ id: string; url: string } | null>(null);
  const [fileError, setFileError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setItems([]);
    setSelected(null);
    api<SuitabilityAttachment[]>(
      `${BASE}/${encodeURIComponent(reportId)}/attachments`,
    )
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch((e) => {
        if (active) setError(e?.message || "Unable to load attachments.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reportId, refresh]);
  useEffect(() => {
    setFile(null);
    setFileError("");
    if (!selected) return;
    const abort = new AbortController();
    let url: string | undefined;
    // Dedicated authenticated SYS route, bound to this report and attachment.
    const path = `${BASE}/${encodeURIComponent(reportId)}/attachments/${encodeURIComponent(selected.id)}/file`;
    const token = getToken();
    fetch(`${API_URL}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: abort.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Attachment unavailable (${r.status}).`);
        const blob = await r.blob();
        if (abort.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setFile({ id: selected.id, url });
      })
      .catch((e) => {
        if (!abort.signal.aborted)
          setFileError(e?.message || "Unable to open attachment.");
      });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [reportId, selected]);
  const ext = selected?.filename.split(".").pop()?.toLowerCase() || "";
  const previewUrl = file?.id === selected?.id ? file?.url : undefined;
  return (
    <section className="no-print sys-no-print relative mx-auto max-w-[800px] border border-black bg-white p-4 text-black shadow">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900">Attachments</h3>
        <button
          type="button"
          onClick={() => setRefresh((v) => v + 1)}
          className="rounded-md border px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-60"
          disabled={loading}
        >
          Refresh
        </button>
      </div>
      {loading ? (
        <p className="text-sm text-slate-500">Loading attachments…</p>
      ) : error ? (
        <p role="alert" className="text-sm text-rose-600">
          {error}
        </p>
      ) : !items.length ? (
        <p className="text-sm text-slate-500">No attachments</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setSelected(a)}
              className="group text-left border rounded-lg p-3 hover:shadow-sm transition bg-white"
              title="Click to preview"
            >
              <div className="h-28 w-full border rounded flex items-center justify-center overflow-hidden bg-slate-50">
                {/\.(png|jpe?g|gif|webp)$/i.test(a.filename) ? (
                  <SuitabilityAttachmentThumb reportId={reportId} item={a} />
                ) : /\.pdf$/i.test(a.filename) ? (
                  <div className="text-xs text-slate-600">
                    PDF • click to preview
                  </div>
                ) : (
                  <div className="text-xs text-slate-600 uppercase">
                    {a.filename.split(".").pop() || "file"}
                  </div>
                )}
              </div>
              <div
                className="mt-2 truncate text-sm font-medium"
                title={a.filename}
              >
                {a.filename}
              </div>
              <div className="text-xs text-slate-500">
                {a.kind} · {new Date(a.createdAt).toLocaleString()}
              </div>
            </button>
          ))}
        </div>
      )}
      {selected &&
        createPortal(
          <div
            className="no-print fixed inset-0 z-[10001] bg-black/60 flex items-center justify-center p-4"
            onClick={(e) => {
              e.stopPropagation();
              setSelected(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Attachment preview"
              className="bg-white rounded-lg shadow max-w-5xl w-full h-[80vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b p-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">Preview</div>
                  <div
                    className="truncate text-xs text-slate-600"
                    title={selected.filename}
                  >
                    {selected.filename}
                  </div>
                </div>
                <div className="flex gap-2">
                  {previewUrl && (
                    <a
                      href={previewUrl}
                      download={selected.filename}
                      className="rounded-md border px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-60"
                    >
                      Download
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="rounded border px-2 py-1 text-sm hover:bg-slate-50"
                  >
                    Close
                  </button>
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-auto">
                {fileError ? (
                  <p role="alert" className="p-4 text-sm text-rose-600">
                    {fileError}
                  </p>
                ) : !previewUrl ? (
                  <p className="p-4 text-sm text-slate-500">Loading file…</p>
                ) : ["png", "jpg", "jpeg", "gif", "webp"].includes(ext) ? (
                  <img
                    src={previewUrl}
                    alt={selected.filename}
                    className="w-full h-full object-contain"
                  />
                ) : ext === "pdf" ? (
                  <iframe
                    src={previewUrl}
                    title={selected.filename}
                    sandbox=""
                    className="w-full h-full"
                  />
                ) : (
                  <p className="p-4 text-sm text-slate-600">
                    Preview not available. Use Download.
                  </p>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}

export function SystemSuitabilityPaneSwitcher({
  pane,
  onChange,
  disabled = false,
  actions,
  showTabs = true,
}: {
  pane: SuitabilityPane;
  onChange: (pane: SuitabilityPane) => void;
  disabled?: boolean;
  actions?: ReactNode;
  showTabs?: boolean;
}) {
  return (
    <div className="no-print sys-no-print sticky top-0 z-40 mx-auto mb-3 flex max-w-[800px] flex-wrap items-center justify-between gap-2 border-b border-black/20 bg-white/95 px-4 backdrop-blur">
      {showTabs && (
        <div className="flex items-center gap-2 py-2">
          {(["FORM", "REPORT", "ATTACHMENTS"] as SuitabilityPane[]).map((p) => (
            <button
              key={p}
              type="button"
              disabled={disabled}
              aria-pressed={pane === p}
              onClick={() => onChange(p)}
              className={`rounded-full px-3 py-1 text-sm transition disabled:opacity-60 ${pane === p ? "bg-blue-600 text-white" : "text-slate-700 hover:bg-slate-100"}`}
            >
              {p === "FORM" ? "Form" : p === "REPORT" ? "Report" : "Attachment"}
            </button>
          ))}
        </div>
      )}
      {actions}
    </div>
  );
}

export function SystemSuitabilityViewer({
  report: initialReport,
  template,
  onClose,
  hideActions = false,
  showSwitcher = true,
  pane,
  onPaneChange,
  isBulkPrint = false,
  onChanged,
}: SuitabilityViewProps & { template: ChapterTemplate }) {
  const [internalPane, setInternalPane] = useState<SuitabilityPane>("REPORT");
  const [signed, setSigned] = useState<SuitabilityReport | null>(null);
  const report =
    signed?.id === initialReport.id && signed.version >= initialReport.version
      ? signed
      : initialReport;
  const activePane = pane ?? internalPane;
  const sourceState = useSuitabilitySourceForm(
    report.parentReportId,
    activePane === "FORM" && !isBulkPrint && !hideActions,
  );
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const requestedReturn = new URLSearchParams(location.search).get("returnTo");
  const returnTo =
    requestedReturn && /^\/microDashboard(?:\?|$)/.test(requestedReturn)
      ? requestedReturn
      : null;
  const returnQuery = returnTo
    ? `?returnTo=${encodeURIComponent(returnTo)}`
    : "";
  const canEdit =
    ["MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(user?.role || "") &&
    ["DRAFT", "UNDER_TESTING_REVIEW"].includes(report.status) &&
    !report.lockedAt &&
    !report.testedBy &&
    !report.reviewedBy;
  const selectPane = (next: SuitabilityPane) => {
    if (pane === undefined) setInternalPane(next);
    onPaneChange?.(next);
  };
  if (isBulkPrint)
    return (
      <SystemSuitabilityReadOnlySheet
        report={report}
        template={template}
        pane={activePane === "FORM" ? "FORM" : "REPORT"}
        bulkPrint
      />
    );
  return (
    <div className="min-w-0">
      {(showSwitcher || !hideActions) && (
        <SystemSuitabilityPaneSwitcher
          pane={activePane}
          onChange={selectPane}
          showTabs={showSwitcher}
          actions={
            !hideActions ? (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  disabled={
                    activePane === "ATTACHMENTS" ||
                    (activePane === "FORM" && !sourceState?.data)
                  }
                  className="rounded-md border px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-60"
                >
                  Print
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/reports/system-suitability/${report.id}/edit${returnQuery}`,
                      )
                    }
                    className="rounded-md border bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700"
                  >
                    Update
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onClose
                      ? onClose()
                      : navigate(returnTo || "/reports/system-suitability")
                  }
                  className="rounded-md border px-3 py-1 text-sm hover:bg-slate-100"
                >
                  Close
                </button>
              </div>
            ) : undefined
          }
        />
      )}
      {activePane === "ATTACHMENTS" ? (
        <SystemSuitabilityAttachments key={report.id} reportId={report.id} />
      ) : (
        <>
          {!hideActions && activePane === "REPORT" && (
            <SystemSuitabilitySigning
              key={`${report.id}:${report.version}`}
              report={report}
              onSigned={(updated) => {
                setSigned(updated);
                onChanged?.(updated);
              }}
            />
          )}
          <div className="sys-sheet-wrap">
            {activePane === "FORM" && !hideActions && sourceState?.data && (
              <style>{`@media print { body:not(:has(#bulk-print-root)):has(.sys-linked-source-form) * { visibility: hidden !important; } body:not(:has(#bulk-print-root)):has(.sys-linked-source-form) .sys-linked-source-form .sheet, body:not(:has(#bulk-print-root)):has(.sys-linked-source-form) .sys-linked-source-form .sheet * { visibility: visible !important; } body:not(:has(#bulk-print-root)):has(.sys-linked-source-form) .sys-linked-source-form .sheet { position: absolute; top: 0; left: 0; width: 100% !important; } .sys-sheet-wrap { overflow: visible !important; padding: 0 !important; } }`}</style>
            )}
            {activePane === "FORM" && !hideActions && !sourceState?.data ? (
              <p
                role={sourceState?.error ? "alert" : "status"}
                className={
                  sourceState?.error ? "p-4 text-red-700" : "p-4 text-slate-500"
                }
              >
                {sourceState?.error || "Loading selected form…"}
              </p>
            ) : (
              <SystemSuitabilityReadOnlySheet
                report={report}
                template={template}
                pane={activePane}
                sourceForm={sourceState?.data}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
