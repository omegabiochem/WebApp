// USP 60: editable report, local types, template and printable layout.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff } from "lucide-react";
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
export type LabCorrection = {
  id: string;
  fieldKey: string;
  message: string;
  kind: "CORRECTION" | "CHANGE";
  status: "OPEN" | "RESOLVED";
  requestedByRole: string;
  createdAt: string;
  resolutionNote?: string;
};
// A successful resolution may remount the sheet (report version changes).
// Remember it briefly so the new sheet can animate once, not on later opens.
const pendingLabResolutions = new Map<string, number>();
const LAB_RESOLUTION_ANIMATION_MS = 2500;
export function markLabCorrectionResolved(id: string) {
  const now = Date.now();
  for (const [key, expiry] of pendingLabResolutions) {
    if (expiry <= now) pendingLabResolutions.delete(key);
  }
  pendingLabResolutions.set(id, now + 30000);
}
export function useLabResolvedAnimation(items: LabCorrection[] | undefined) {
  const previous = useRef(new Map<string, LabCorrection["status"]>());
  const [active, setActive] = useState<Record<string, number>>({});
  useEffect(() => {
    const now = Date.now();
    const next = new Map<string, LabCorrection["status"]>();
    const fresh: Record<string, number> = {};
    for (const item of items || []) {
      next.set(item.id, item.status);
      if (item.status !== "RESOLVED") continue;
      const pending = pendingLabResolutions.get(item.id) || 0;
      if (previous.current.get(item.id) === "OPEN" || pending > now) {
        fresh[item.id] = now + LAB_RESOLUTION_ANIMATION_MS;
        pendingLabResolutions.delete(item.id);
      }
    }
    previous.current = next;
    if (Object.keys(fresh).length) setActive((old) => ({ ...old, ...fresh }));
  }, [items]);
  useEffect(() => {
    const expiries = Object.values(active);
    if (!expiries.length) return;
    const timer = window.setTimeout(
      () => {
        const now = Date.now();
        setActive((old) =>
          Object.fromEntries(
            Object.entries(old).filter(([, expiry]) => expiry > now),
          ),
        );
      },
      Math.max(0, Math.min(...expiries) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [active]);
  return active;
}
export function labFieldState(
  items: LabCorrection[] | undefined,
  key: string,
  missing = false,
  animating: Record<string, number> = {},
) {
  const related = (items || []).filter((c) => c.fieldKey === key);
  const open = related.some((c) => c.status === "OPEN");
  const justResolved =
    !open &&
    !missing &&
    related.some(
      (c) => c.status === "RESOLVED" && (animating[c.id] || 0) > Date.now(),
    );
  return `${missing ? " lab-required-missing" : ""}${open ? " lab-correction-open" : justResolved ? " lab-correction-just-resolved" : ""}`;
}
export const LAB_FIELD_STYLES = `
@media screen {
 .lab-required-missing {outline:2px solid #dc2626!important;outline-offset:1px;background:#fff1f2!important;}
 .lab-control-wrap {display:inline-flex;flex:1;min-width:0;max-width:100%;width:100%;vertical-align:middle;}
 .sys-overall .lab-control-wrap {width:auto;}
 .lab-correction-open:not(input,select,textarea),.lab-correction-just-resolved:not(.lab-required-missing),.lab-control-wrap:has(> .lab-correction-open),.lab-control-wrap:has(> .lab-correction-just-resolved:not(.lab-required-missing)) {position:relative;z-index:0;}
 .lab-correction-open,.lab-control-wrap:has(> .lab-correction-open) {--lab-dash:#dc2626;}
 .lab-correction-just-resolved,.lab-control-wrap:has(> .lab-correction-just-resolved:not(.lab-required-missing)) {--lab-dash:#16a34a;}
 .lab-correction-open:not(input,select,textarea)::after,.lab-control-wrap:has(> .lab-correction-open)::after,.lab-correction-just-resolved:not(.lab-required-missing):not(input,select,textarea)::after,.lab-control-wrap:has(> .lab-correction-just-resolved:not(.lab-required-missing))::after {content:"";position:absolute;inset:-3px;border-radius:6px;pointer-events:none;z-index:10;background:linear-gradient(90deg,var(--lab-dash) 0 8px,transparent 8px 16px) 0 0/16px 2px repeat-x,linear-gradient(90deg,var(--lab-dash) 0 8px,transparent 8px 16px) 0 100%/16px 2px repeat-x,linear-gradient(0deg,var(--lab-dash) 0 8px,transparent 8px 16px) 0 0/2px 16px repeat-y,linear-gradient(0deg,var(--lab-dash) 0 8px,transparent 8px 16px) 100% 0/2px 16px repeat-y;}
 .lab-correction-open:not(input,select,textarea)::after,.lab-control-wrap:has(> .lab-correction-open)::after {animation:lab-dash-move 1.05s linear infinite;}
 .lab-correction-just-resolved:not(input,select,textarea)::after,.lab-control-wrap:has(> .lab-correction-just-resolved)::after {animation:lab-dash-move 1.25s linear 2,lab-resolution-hide 2.5s step-end forwards;}
 @keyframes lab-resolution-hide {from{opacity:1;}to{opacity:0;}}
 @keyframes lab-dash-move {to{background-position:16px 0,-16px 100%,0 16px,100% -16px;}}
 .lab-correction-open:is(input,select,textarea):not(.lab-required-missing) {outline:none!important;}
 .lab-correction-just-resolved:is(input,select,textarea):not(.lab-required-missing) {outline:none!important;}
 .lab-selecting [data-lab-field] {cursor:crosshair;min-height:18px;min-width:18px;}
 .lab-selecting [data-lab-field]:hover,.lab-selecting [data-lab-field]:focus-visible {outline:2px dashed #dc2626;outline-offset:2px;background:#fff1f2;}
 .lab-selecting [data-lab-field][data-lab-selected="true"] {outline:2px dashed #dc2626;outline-offset:2px;}
 @media(prefers-reduced-motion:reduce){.lab-correction-open:not(input,select,textarea)::after,.lab-control-wrap:has(> .lab-correction-open)::after{animation:none;}.lab-correction-just-resolved:not(input,select,textarea)::after,.lab-control-wrap:has(> .lab-correction-just-resolved)::after{animation:lab-resolution-hide 2.5s step-end forwards;}}
 .lab-required-label {color:#b91c1c;font-size:10px;}
}
@media print { .lab-required-label,.lab-control-wrap {display:none!important;} }
`;

export type SuitabilityReport = SuitabilityFields & {
  corrections?: LabCorrection[];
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
  corrections?: LabCorrection[];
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
  signatureButtons?: LabSignatureButtons;
};
const TEXT_CONTROL = ["", "(+)", "(-)", "Inhibitory (-)", "N/A"] as const;
const RESULT_OPTIONS = ["", "GROWTH", "NO GROWTH", "N/A"] as const;
function SelectCell({
  value,
  options,
  label,
  onChange,
  fieldClass = "",
}: {
  fieldClass?: string;
  value: string;
  options: readonly string[];
  label: string;
  onChange: (s: string) => void;
}) {
  const all = value && !options.includes(value) ? [...options, value] : options;
  return (
    <>
      <span className="lab-control-wrap">
        <select
          className={`input-editable sys-control ${fieldClass}`}
          aria-invalid={!value.trim()}
          required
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
      </span>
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
    ["UNDER_CLIENT_REVIEW", "APPROVED", "FINAL_APPROVED", "LOCKED"].includes(
      header.status || "",
    ) &&
    !!header.testedBy &&
    !!header.testedDate &&
    !!header.reviewedBy &&
    !!header.reviewedDate;
  const status =
    header.status === "VOID"
      ? "VOID — NOT VALID"
      : formPreview
        ? "Blank testing form — not a test report"
        : header.status === "UNDER_CLIENT_REVIEW"
          ? "Status: UNDER CLIENT REVIEW"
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
  signatureButtons,
}: SheetProps) {
  const editing = !!onChange;
  const animating = useLabResolvedAnimation(
    bulkPrint ? undefined : header.corrections,
  );
  const fieldClass = (key: string, value: unknown, required = true) =>
    labFieldState(
      bulkPrint ? undefined : header.corrections,
      key,
      editing && required && !String(value ?? "").trim(),
      animating,
    );
  const fieldNote = (key: string, value: unknown, required = true) => {
    const messages = (header.corrections || [])
      .filter((c) => c.fieldKey === key && c.status === "OPEN")
      .map((c) => c.message);
    if (
      bulkPrint ||
      !editing ||
      messages.length ||
      !(required && !String(value ?? "").trim())
    )
      return null;
    return (
      <span
        className="no-print sys-no-print lab-required-label block"
        title={messages.join("; ")}
      >
        {messages.length ? "Correction requested" : "Required"}
      </span>
    );
  };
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
    key = label === "Test reference" ? "testReference" : "testSopNo",
  ) =>
    editing ? (
      <>
        <span className="lab-control-wrap">
          <input
            className={`input-editable sys-control ${fieldClass(key, value)}`}
            aria-invalid={!value.trim()}
            required
            aria-label={label}
            value={value}
            maxLength={120}
            placeholder={placeholder}
            onChange={(e) => cb(e.target.value)}
          />
        </span>
        {fieldNote(key, value)}
        <span className="sys-value sys-print-value">{value}</span>
      </>
    ) : (
      <span
        data-lab-field={key}
        className={`sys-value ${fieldClass(key, value)}`}
      >
        {value}
        {fieldNote(key, value)}
      </span>
    );
  const date = (key: "dateTested" | "dateCompleted", label: string) =>
    editing ? (
      <>
        <span className="lab-control-wrap">
          <input
            className={`input-editable sys-control ${fieldClass(key, fields[key], true)} ${editing && key === "dateCompleted" && fields.dateCompleted && fields.dateTested && fields.dateCompleted < fields.dateTested ? "lab-required-missing" : ""}`}
            required
            aria-invalid={
              !fields[key] ||
              (key === "dateCompleted" &&
                !!fields.dateCompleted &&
                !!fields.dateTested &&
                fields.dateCompleted < fields.dateTested)
            }
            type="date"
            aria-label={label}
            value={fields[key]?.slice(0, 10) ?? ""}
            onChange={(e) => set(key, e.target.value || null)}
          />
        </span>
        {fieldNote(key, fields[key])}
        <span className="sys-value sys-print-value">
          {displayDate(fields[key])}
        </span>
      </>
    ) : (
      <span
        data-lab-field={key}
        className={`sys-value ${fieldClass(key, fields[key])}`}
      >
        {displayDate(fields[key])}
        {fieldNote(key, fields[key])}
      </span>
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
      if (!editing)
        return (
          <span
            className={`sys-value ${fieldClass(`organisms:${r.key}:${key}`, r[key])}`}
          >
            {r[key]}
            {fieldNote(`organisms:${r.key}:${key}`, r[key])}
          </span>
        );
      if (quantitative && key === "positiveControl")
        return text(
          r[key],
          label,
          (v) => rowSet(r.key, key, v),
          "CFU count",
          `organisms:${r.key}:${key}`,
        );
      const opts =
        key === "negativeControl"
          ? ["", "(-)", "(+)", "N/A"]
          : def?.inhibitoryControl
            ? ["", "Inhibitory (-)", "(+)", "(-)", "N/A"]
            : TEXT_CONTROL;
      return (
        <SelectCell
          fieldClass={fieldClass(`organisms:${r.key}:${key}`, r[key])}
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
        <td data-lab-field={`organisms:${r.key}:positiveControl`}>
          {ctrl("positiveControl")}
          {editing &&
            fieldNote(`organisms:${r.key}:positiveControl`, r.positiveControl)}
        </td>
        <td data-lab-field={`organisms:${r.key}:negativeControl`}>
          {ctrl("negativeControl")}
          {editing &&
            fieldNote(`organisms:${r.key}:negativeControl`, r.negativeControl)}
        </td>
        <td data-lab-field={`organisms:${r.key}:result`}>
          {editing && !quantitative ? (
            <SelectCell
              fieldClass={fieldClass(`organisms:${r.key}:result`, r.result)}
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
              `organisms:${r.key}:result`,
            )
          )}
          {editing &&
            !quantitative &&
            fieldNote(`organisms:${r.key}:result`, r.result)}
        </td>
      </tr>
    );
  };
  const signed = (label: string, name?: string | null, dt?: string | null) => (
    <div className="sys-sign-block">
      <div className="sys-sign-row">
        <span className="sys-field-label">{label}:</span>
        <span className="sys-sign-line">
          {name ||
            (label === "TESTED BY"
              ? signatureButtons?.tested
              : signatureButtons?.reviewed) ||
            "\u00a0"}
        </span>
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
      <style>{LAB_FIELD_STYLES}</style>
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
      <div
        data-lab-field="result"
        className={`sys-overall ${!editing ? fieldClass("result", fields.result) : ""}`}
      >
        <span className="sys-field-label">Result:</span>{" "}
        {editing ? (
          <SelectCell
            fieldClass={fieldClass("result", fields.result)}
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
        {fieldNote("result", fields.result)}
      </div>
      <div
        data-lab-field="comments"
        className={`sys-comments ${fieldClass("comments", fields.comments, false)}`}
      >
        <div className="sys-field-label mb-1">Comments:</div>
        {fieldNote("comments", fields.comments, false)}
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
          signatureButtons={
            report && onSaved
              ? labSignatureButtons(
                  "SYS",
                  report,
                  suitabilityComplete(report),
                  onSaved,
                  dirty || saving,
                  onBusyChange,
                )
              : undefined
          }
          header={{
            client: report?.client ?? source?.client,
            description: report?.description ?? source?.description,
            lotNo: report?.lotNo ?? source?.lotNo,
            loginNumber: report?.reportNumber,
            sourceFormNumber: report?.sourceFormNumber ?? source?.formNumber,
            reportId: report?.id,
            status: report?.status || "DRAFT",
            corrections: report?.corrections,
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

export type LabSignatureReport = {
  id: string;
  reportNumber: string | null;
  status: string;
  version: number;
  lockedAt?: string | null;
  testedBy?: string | null;
  testedDate?: string | null;
  reviewedBy?: string | null;
  reviewedDate?: string | null;
  corrections?: LabCorrection[];
};
export type LabSignatureButtons = { tested?: ReactNode; reviewed?: ReactNode };
export function LabElectronicAuthorization({
  report,
  action,
  onConfirm,
  onClose,
  onBusyChange,
}: {
  report: Pick<LabSignatureReport, "reportNumber" | "status">;
  action: "TESTED" | "REVIEWED" | "SUBMIT_QA" | "SUBMIT_ADMIN" | "REVIEW";
  onConfirm: (reason: string, password: string) => Promise<void>;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { user } = useAuth();
  const field = action === "TESTED" || action === "REVIEWED";
  const title =
    action === "TESTED"
      ? "Electronic Tested By Signature"
      : action === "REVIEWED"
        ? "Electronic Reviewed By Signature"
        : "Electronic Review Authorization";
  const meaning =
    action === "TESTED"
      ? "TESTED BY SIGNATURE"
      : action === "REVIEWED"
        ? "REVIEWED BY SIGNATURE"
        : action === "SUBMIT_QA"
          ? "UNDER QA REVIEW"
          : action === "SUBMIT_ADMIN"
            ? "UNDER ADMIN REVIEW"
            : "UNDER CLIENT REVIEW";
  const [reason, setReason] = useState(
    field
      ? `Electronic signature authorization for ${action === "TESTED" ? "Tested By" : "Reviewed By"}.`
      : `Electronic signature authorization for status transition from ${report.status.replace(/_/g, " ")} to ${meaning}.`,
  );
  const [password, setPassword] = useState(""),
    [show, setShow] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef<{
      x: number;
      y: number;
      left: number;
      top: number;
    } | null>(null),
    flight = useRef(false);
  const busyRef = useRef(onBusyChange);
  busyRef.current = onBusyChange;
  useEffect(() => {
    busyRef.current?.(true);
    return () => busyRef.current?.(false);
  }, []);
  async function submit() {
    if (flight.current || !confirmed || !reason.trim() || !password) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim(), password);
      setPassword("");
      onClose();
    } catch (e) {
      setPassword("");
      setError(e instanceof Error ? e.message : "Electronic signature failed");
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  return createPortal(
    <div
      className="no-print fixed inset-0 z-[10050] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
        style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
      >
        <div
          className="mb-4 flex items-start gap-3 cursor-move select-none touch-none"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            drag.current = {
              x: e.clientX,
              y: e.clientY,
              left: pos.x,
              top: pos.y,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const v = drag.current;
            if (v)
              setPos({
                x: Math.max(
                  -window.innerWidth / 3,
                  Math.min(window.innerWidth / 3, v.left + e.clientX - v.x),
                ),
                y: Math.max(
                  -window.innerHeight / 4,
                  Math.min(window.innerHeight / 4, v.top + e.clientY - v.y),
                ),
              });
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-50 text-blue-700 ring-1 ring-blue-200">
            🔐
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">{title}</h2>
            <p className="mt-1 text-xs font-medium text-slate-500">
              21 CFR Part 11 Electronic Signature Authorization
            </p>
          </div>
        </div>
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Authorization Summary
          </div>
          <div className="space-y-2">
            <div className="flex justify-between gap-4">
              <span className="text-slate-500">Current Status</span>
              <span className="text-right font-semibold text-slate-800">
                {report.status.replace(/_/g, " ")}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-500">Action</span>
              <span className="text-right font-semibold text-blue-700">
                {meaning}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-500">Report No.</span>
              <span className="text-right font-semibold text-slate-800">
                {report.reportNumber || "Not assigned"}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-500">Signing By</span>
              <span className="text-right font-semibold text-slate-800">
                {user?.name || user?.email}
              </span>
            </div>
          </div>
        </div>
        {field && (
          <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            This action records the signer name and date only. The report status
            will not change until the separate Approve button is clicked.
          </p>
        )}
        <label className="mt-4 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <input
            type="checkbox"
            disabled={busy}
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            I confirm that this electronic signature represents my legally
            binding authorization for this action.
          </span>
        </label>
        <input
          type="text"
          aria-label="Reason for signature"
          placeholder="Reason for signature"
          value={reason}
          maxLength={500}
          disabled={busy}
          onChange={(e) => setReason(e.target.value)}
          className="mt-3 mb-3 w-full rounded-lg border px-3 py-2 text-sm ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-blue-500"
        />
        <div className="relative">
          <input
            autoComplete="current-password"
            aria-label="E-sign password"
            type={show ? "text" : "password"}
            value={password}
            disabled={busy}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded border px-3 py-2 pr-10"
            placeholder="Enter e-sign password"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => setShow((v) => !v)}
            className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-500 hover:text-slate-700 transition"
            aria-label="Show or hide e-sign password"
          >
            {show ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {error && (
          <div
            role="alert"
            className="mt-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {error}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border px-4 py-2 text-sm hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !confirmed || !reason.trim() || !password}
            onClick={() => void submit()}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
          >
            {busy ? (
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/60 border-t-white" />
            ) : null}
            {busy
              ? field
                ? "Signing..."
                : "Verifying..."
              : field
                ? "Verify & Sign"
                : "Verify & Continue"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
export function LabSignatureButton<T extends LabSignatureReport>({
  kind,
  report,
  action,
  disabled = false,
  complete,
  onSigned,
  onBusyChange,
}: {
  kind: "SYS" | "ID";
  report: T;
  action: "TESTED" | "REVIEWED";
  disabled?: boolean;
  complete: boolean;
  onSigned: (r: T) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const tested = action === "TESTED";
  const allowed =
    !report.lockedAt &&
    !report.reviewedBy &&
    (tested
      ? !report.testedBy &&
        ["DRAFT", "UNDER_TESTING_REVIEW"].includes(report.status) &&
        ["MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(user?.role || "")
      : !!report.testedBy &&
        !!report.testedDate &&
        report.status === "UNDER_ADMIN_REVIEW" &&
        ["ADMIN", "SYSTEMADMIN"].includes(user?.role || ""));
  if (!allowed) return null;
  return (
    <>
      <button
        type="button"
        disabled={disabled || open}
        onClick={(e) => {
          e.stopPropagation();
          if (
            !complete ||
            report.corrections?.some((c) => c.status === "OPEN")
          ) {
            window.alert(
              "Please complete all required fields and resolve corrections before e-signature.",
            );
            return;
          }
          setOpen(true);
        }}
        className={`no-print inline-flex items-center rounded-md border ${tested ? "border-blue-700 bg-blue-600 hover:bg-blue-700 focus:ring-blue-300" : "border-indigo-700 bg-indigo-600 hover:bg-indigo-700 focus:ring-indigo-300"} px-3 py-1 text-[11px] font-bold text-white shadow-sm transition focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50`}
      >
        Sign
      </button>
      {open && (
        <LabElectronicAuthorization
          report={report}
          action={action}
          onClose={() => setOpen(false)}
          onBusyChange={onBusyChange}
          onConfirm={async (reason, password) => {
            const updated = await api<T>(
              `/reports/${kind === "SYS" ? "system-suitability" : "identification"}/${encodeURIComponent(report.id)}/sign`,
              {
                method: "POST",
                body: JSON.stringify({
                  action,
                  reason,
                  eSignPassword: password,
                  expectedVersion: report.version,
                  confirmed: true,
                }),
              },
            );
            onSigned(updated);
          }}
        />
      )}
    </>
  );
}
export function labSignatureButtons<T extends LabSignatureReport>(
  kind: "SYS" | "ID",
  report: T,
  complete: boolean,
  onSigned: (r: T) => void,
  disabled = false,
  onBusyChange?: (busy: boolean) => void,
): LabSignatureButtons {
  return {
    tested: (
      <LabSignatureButton
        key={`${report.id}:tested:${report.version}`}
        {...{ kind, report, complete, onSigned, disabled, onBusyChange }}
        action="TESTED"
      />
    ),
    reviewed: (
      <LabSignatureButton
        key={`${report.id}:reviewed:${report.version}`}
        {...{ kind, report, complete, onSigned, disabled, onBusyChange }}
        action="REVIEWED"
      />
    ),
  };
}
export function suitabilityComplete(r: SuitabilityReport) {
  return !!(
    r.dateTested &&
    r.dateCompleted &&
    r.dateCompleted >= r.dateTested &&
    r.testSopNo?.trim() &&
    r.testReference?.trim() &&
    r.result &&
    r.organisms.length === (r.chapter === "USP_61" ? 5 : 4) &&
    r.organisms.every(
      (x) =>
        x.positiveControl.trim() && x.negativeControl.trim() && x.result.trim(),
    )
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
  signatureButtons,
}: {
  report: SuitabilityReport;
  template: ChapterTemplate;
  pane?: "FORM" | "REPORT";
  bulkPrint?: boolean;
  sourceForm?: SuitabilitySourceForm;
  signatureButtons?: LabSignatureButtons;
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
      signatureButtons={bulkPrint ? undefined : signatureButtons}
      header={{
        client: report.client,
        description: report.description,
        lotNo: report.lotNo,
        loginNumber: report.reportNumber,
        sourceFormNumber: report.sourceFormNumber,
        reportId: report.id,
        status: report.status,
        corrections: report.corrections,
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
}: SuitabilityViewProps & { template: ChapterTemplate }) {
  const [internalPane, setInternalPane] = useState<SuitabilityPane>("REPORT");
  const report = initialReport;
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
    !report.lockedAt &&
    ((["MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(user?.role || "") &&
      ["DRAFT", "UNDER_TESTING_REVIEW"].includes(report.status)) ||
      (["QA", "ADMIN", "SYSTEMADMIN"].includes(user?.role || "") &&
        ["UNDER_QA_REVIEW", "UNDER_QA_FINAL_REVIEW"].includes(report.status)) ||
      (["ADMIN", "SYSTEMADMIN"].includes(user?.role || "") &&
        report.status === "UNDER_ADMIN_REVIEW"));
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
