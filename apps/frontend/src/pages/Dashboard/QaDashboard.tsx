// QaDashboard.tsx
import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";

import MicroMixReportFormView from "../Reports/MicroMixReportFormView";
import MicroMixWaterReportFormView from "../Reports/MicroMixWaterReportFormView";
import ChemistryMixReportFormView from "../Reports/ChemistryMixReportFormView";

import { useAuth } from "../../context/AuthContext";
import { api } from "../../lib/api";
import { logUiEvent } from "../../lib/uiAudit";

import {
  canShowUpdateButton,
  STATUS_COLORS,
  type ReportStatus,
  type Role,
} from "../../utils/microMixReportFormWorkflow";
import {
  canShowChemistryUpdateButton,
  CHEMISTRY_STATUS_COLORS,
  type ChemistryReportStatus,
} from "../../utils/chemistryReportFormWorkflow";
import { formatDate, type DatePreset } from "../../utils/dashboardsSharedTypes";
import SterilityReportFormView from "../Reports/SterilityReportFormView";
import {
  canShowSterilityUpdateButton,
  STERILITY_STATUS_COLORS,
  type SterilityReportStatus,
} from "../../utils/SterilityReportFormWorkflow";
import COAReportFormView from "../Reports/COAReportFormView";
import { parseIntSafe } from "../../utils/commonDashboardUtil";
import ReportWorkspaceModal from "../../utils/ReportWorkspaceModal";
import {
  ChemistryCOLS,
  COLS,
  type DashboardColKey,
} from "../../utils/globalUtils";
import { Eye, EyeOff, Pin } from "lucide-react";
import ApeReportFormView from "../Reports/ApeReportFormView";
import ApeValidationReport from "../LabReports/ApeValidationReport";
import ApeReport from "../LabReports/ApeReport";
import ApeValidationReportView from "../LabReports/ApeValidationReportView";
import ApeReportView from "../LabReports/ApeReportView";
import { socket } from "../../lib/socket";
import {
  getSuitability,
  loadSuitabilitySourceForm,
  type SuitabilityReport,
  type SuitabilitySourceForm,
} from "../LabReports/SystemSuitability60ReportForm";
import {
  SystemSuitabilityDashboardSheet,
  SystemSuitabilityWorkspaceReport,
} from "../LabReports/SystemSuitability60ReportFormView";

import {
  getIdentification,
  type IdentificationReport,
} from "../LabReports/IdentificationReportForm";
import {
  IdentificationDashboardSheet,
  IdentificationWorkspaceReport,
} from "../LabReports/IdentificationReportFormView";

// ---------------------------------
// Types
// ---------------------------------
type Report = {
  id: string;
  client: string;
  clientCode?: string | null;
  formType: string;
  dateSent: string | null;
  status: ReportStatus | ChemistryReportStatus | SterilityReportStatus | string;
  reportNumber: string | number | null;
  formNumber: string | null;
  createdAt: string;
  version: number;

  // optional searchable fields
  updatedAt?: string | null;

  dateTested?: string | null;
  dateReceived?: string | null;

  typeOfTest?: string | null;
  sampleType?: string | null;
  formulaNo?: string | null;
  description?: string | null;
  lotNo?: string | null;
  manufactureDate?: string | null;

  sampleDescription?: string | null;
  lotBatchNo?: string | null;
  formulaId?: string | null;
  sampleSize?: string | null;
  numberOfActives?: string | null;
  comments?: string | null;

  idNo?: string | null;
  samplingDate?: string | null;

  preliminaryResults?: string | null;
  tbc_result?: string | null;
  tbc_spec?: string | null;
  tmy_result?: string | null;
  tmy_spec?: string | null;

  volumeTested?: string | null;
  ftm_result?: string | null;
  scdb_result?: string | null;

  testedBy?: string | null;
  reviewedBy?: string | null;

  pathogens?: unknown;
  sampleTypes?: unknown;
  testTypes?: unknown;
  sampleCollected?: unknown;
  actives?: unknown;
  coaRows?: unknown;

  _searchBlob?: string;
};

// ---------------------------------
// Constants
// ---------------------------------
const formTypeToSlug: Record<string, string> = {
  MICRO_MIX: "micro-mix",
  MICRO_MIX_WATER: "micro-mix-water",
  STERILITY: "sterility",
  APE: "ape",
  CHEMISTRY_MIX: "chemistry-mix",
  COA: "coa",
};

const ALL_STATUSES: ("ALL" | ReportStatus)[] = [
  "ALL",

  "SUBMITTED_BY_CLIENT",
  "CLIENT_NEEDS_PRELIMINARY_CORRECTION",
  "CLIENT_NEEDS_FINAL_CORRECTION",
  "UNDER_CLIENT_PRELIMINARY_CORRECTION",
  "UNDER_CLIENT_FINAL_CORRECTION",
  "PRELIMINARY_RESUBMISSION_BY_CLIENT",
  "FINAL_RESUBMISSION_BY_CLIENT",
  "UNDER_CLIENT_PRELIMINARY_REVIEW",
  "UNDER_CLIENT_FINAL_REVIEW",
  "RECEIVED_BY_FRONTDESK",
  "FRONTDESK_ON_HOLD",
  "FRONTDESK_NEEDS_CORRECTION",
  "UNDER_PRELIMINARY_TESTING_REVIEW",
  "PRELIMINARY_TESTING_ON_HOLD",
  "PRELIMINARY_TESTING_NEEDS_CORRECTION",
  "PRELIMINARY_RESUBMISSION_BY_TESTING",
  "UNDER_PRELIMINARY_RESUBMISSION_TESTING_REVIEW",
  "FINAL_RESUBMISSION_BY_TESTING",
  "PRELIMINARY_APPROVED",
  "UNDER_FINAL_TESTING_REVIEW",
  "FINAL_TESTING_ON_HOLD",
  "FINAL_TESTING_NEEDS_CORRECTION",
  "UNDER_FINAL_RESUBMISSION_TESTING_REVIEW",
  "UNDER_QA_PRELIMINARY_REVIEW",
  "QA_NEEDS_PRELIMINARY_CORRECTION",
  "UNDER_QA_FINAL_REVIEW",
  "QA_NEEDS_FINAL_CORRECTION",
  "UNDER_ADMIN_REVIEW",
  "ADMIN_NEEDS_CORRECTION",
  "ADMIN_REJECTED",
  "UNDER_FINAL_RESUBMISSION_ADMIN_REVIEW",
  "FINAL_APPROVED",
  "LOCKED",
  "VOID",

  "UNDER_CHANGE_UPDATE",
  "CORRECTION_REQUESTED",
  "UNDER_CORRECTION_UPDATE",
  "CHANGE_REQUESTED",
];

// A status filter can be micro OR chemistry OR "ALL"
type DashboardStatus =
  | "ALL"
  | ReportStatus
  | ChemistryReportStatus
  | SterilityReportStatus;

const QA_MICRO_STATUSES: DashboardStatus[] = [
  "ALL",
  ...ALL_STATUSES.filter((s) => s !== "ALL"),
];

const QA_CHEM_STATUSES: DashboardStatus[] = [
  "ALL",

  "SUBMITTED_BY_CLIENT",
  "CLIENT_NEEDS_CORRECTION",
  "UNDER_CLIENT_CORRECTION",
  "RESUBMISSION_BY_CLIENT",
  "UNDER_CLIENT_REVIEW",
  "RECEIVED_BY_FRONTDESK",
  "FRONTDESK_ON_HOLD",
  "FRONTDESK_NEEDS_CORRECTION",
  "UNDER_TESTING_REVIEW",
  "TESTING_ON_HOLD",
  "TESTING_NEEDS_CORRECTION",
  "RESUBMISSION_BY_TESTING",
  "UNDER_RESUBMISSION_TESTING_REVIEW",
  "UNDER_QA_REVIEW",
  "QA_NEEDS_CORRECTION",
  "UNDER_ADMIN_REVIEW",
  "ADMIN_NEEDS_CORRECTION",
  "ADMIN_REJECTED",
  "UNDER_RESUBMISSION_ADMIN_REVIEW",
  "APPROVED",
  "LOCKED",
  "VOID",

  "UNDER_CHANGE_UPDATE",
  "CORRECTION_REQUESTED",
  "UNDER_CORRECTION_UPDATE",
  "CHANGE_REQUESTED",
];

const QA_STERILITY_STATUSES: DashboardStatus[] = [
  "ALL",

  "SUBMITTED_BY_CLIENT",
  "CLIENT_NEEDS_CORRECTION",
  "UNDER_CLIENT_CORRECTION",
  "RESUBMISSION_BY_CLIENT",
  "UNDER_CLIENT_REVIEW",
  "RECEIVED_BY_FRONTDESK",
  "FRONTDESK_ON_HOLD",
  "FRONTDESK_NEEDS_CORRECTION",
  "UNDER_TESTING_REVIEW",
  "TESTING_ON_HOLD",
  "TESTING_NEEDS_CORRECTION",
  "RESUBMISSION_BY_TESTING",
  "UNDER_RESUBMISSION_TESTING_REVIEW",
  "UNDER_QA_REVIEW",
  "QA_NEEDS_CORRECTION",
  "UNDER_ADMIN_REVIEW",
  "ADMIN_NEEDS_CORRECTION",
  "ADMIN_REJECTED",
  "UNDER_RESUBMISSION_ADMIN_REVIEW",
  "APPROVED",
  "LOCKED",
  "VOID",

  "UNDER_CHANGE_UPDATE",
  "CORRECTION_REQUESTED",
  "UNDER_CORRECTION_UPDATE",
  "CHANGE_REQUESTED",
];

const QA_SYS_ID_STATUSES: DashboardStatus[] = [
  "ALL",
  "UNDER_TESTING_REVIEW",
  "UNDER_CLIENT_REVIEW",
  "UNDER_QA_REVIEW",
  "UNDER_ADMIN_REVIEW",
  "APPROVED",
  "VOID",
  "LOCKED",
  "CORRECTION_REQUESTED",
  "CHANGE_REQUESTED",
];
const QA_ALL_REPORT_STATUSES = Array.from(
  new Set<DashboardStatus>([...QA_MICRO_STATUSES, ...QA_SYS_ID_STATUSES]),
);
const isSys = (r: Pick<Report, "formType">) =>
  r.formType === "SYSTEM_SUITABILITY";
const isId = (r: Pick<Report, "formType">) => r.formType === "ID_REPORT";
const isInternalReport = (r: Pick<Report, "formType">) => isSys(r) || isId(r);
const LAB_REQUEST_STATUSES = new Set([
  "UNDER_TESTING_REVIEW",
  "UNDER_QA_REVIEW",
  "UNDER_QA_FINAL_REVIEW",
  "UNDER_ADMIN_REVIEW",
  "UNDER_CLIENT_REVIEW",
  "APPROVED",
  "FINAL_APPROVED",
]);

// ---------------------------------
// Utilities
// ---------------------------------
function classNames(...xs: Array<string | false | null | undefined>) {
  return xs.filter(Boolean).join(" ");
}
function niceStatus(s: string) {
  return s.replace(/_/g, " ");
}
function displayReportNo(r: Report) {
  return r.reportNumber || "-";
}
function Spinner({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/60 border-t-white ${className}`}
      aria-hidden="true"
    />
  );
}
function SpinnerDark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700 ${className}`}
      aria-hidden="true"
    />
  );
}

// QA fields edited in Update view
const QA_FIELDS_ON_FORM = [
  "comments",
  "reviewedBy",
  "reviewedDate",
  "approvedBy",
  "approvedDate",
  "adminNotes",
  "dateCompleted",
];

// -----------------------------
// Bulk print area (QA)
// -----------------------------
// type PrintJob = {
//   report: Report;
//   isSingle: boolean;
// };

type ViewPane = "FORM" | "REPORT" | "ATTACHMENTS";

type ApeReportTab = "APE_VALIDATION_REPORT" | "APE_REPORT";

const defaultViewPane = (): ViewPane => "REPORT";

function BulkPrintAreaQA({
  reports,
  onAfterPrint,
  printPane = "REPORT",
}: {
  reports: Report[];
  onAfterPrint: () => void;
  printPane?: "FORM" | "REPORT";
}) {
  const [sysPrint, setSysPrint] = useState<Record<
    string,
    { report: SuitabilityReport; sourceForm?: SuitabilitySourceForm }
  > | null>(null);
  const [idPrint, setIdPrint] = useState<Record<
    string,
    { report: IdentificationReport; sourceForm?: SuitabilitySourceForm }
  > | null>(null);
  const resolvePrintPane = (r: Report): "FORM" | "REPORT" =>
    printPane ??
    (["DRAFT", "UNDER_DRAFT_REVIEW", "SUBMITTED_BY_CLIENT"].includes(
      String(r.status),
    )
      ? "FORM"
      : "REPORT");
  const jobKey = reports
    .map((r) => `${r.id}:${r.version}:${resolvePrintPane(r)}`)
    .join("|");
  const afterRef = React.useRef(onAfterPrint);
  afterRef.current = onAfterPrint;
  const isSingle = reports.length === 1;
  React.useEffect(() => {
    let active = true;
    setSysPrint(null);
    setIdPrint(null);
    if (!reports.length) {
      afterRef.current();
      return;
    }
    const sourceRequests = new Map<string, Promise<SuitabilitySourceForm>>();
    Promise.all(
      reports.filter(isId).map(async (r) => {
        const report = await getIdentification(r.id);
        const sourceForm =
          resolvePrintPane(r) === "FORM"
            ? await loadSuitabilitySourceForm(report.sourceReportId)
            : undefined;
        return [r.id, { report, sourceForm }] as const;
      }),
    )
      .then((rows) => {
        if (active) setIdPrint(Object.fromEntries(rows));
      })
      .catch((e) => {
        if (active) {
          toast.error(e?.message || "Unable to load ID report for printing");
          afterRef.current();
        }
      });
    Promise.all(
      reports.filter(isSys).map(async (r) => {
        const report = await getSuitability(r.id);
        let sourceForm: SuitabilitySourceForm | undefined;
        if (resolvePrintPane(r) === "FORM") {
          const id = report.parentReportId;
          if (!sourceRequests.has(id))
            sourceRequests.set(id, loadSuitabilitySourceForm(id));
          sourceForm = await sourceRequests.get(id)!;
        }
        return [report.id, { report, sourceForm }] as const;
      }),
    )
      .then((rows) => {
        if (active) setSysPrint(Object.fromEntries(rows));
      })
      .catch((e) => {
        if (active) {
          toast.error(e?.message || "Unable to load SYS reports for printing");
          afterRef.current();
        }
      });
    return () => {
      active = false;
    };
  }, [jobKey]);
  React.useEffect(() => {
    if (!sysPrint || !idPrint) return;
    const tid = window.setTimeout(() => window.print(), 200);
    const handleAfterPrint = () => afterRef.current();
    window.addEventListener("afterprint", handleAfterPrint);
    return () => {
      clearTimeout(tid);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, [sysPrint, idPrint]);
  if (!reports.length || !sysPrint || !idPrint) return null;

  return (
    <div id="bulk-print-root" className="hidden print:block">
      {reports.map((r) => {
        const paneToPrint =
          printPane ??
          (["DRAFT", "UNDER_DRAFT_REVIEW", "SUBMITTED_BY_CLIENT"].includes(
            String(r.status),
          )
            ? "FORM"
            : "REPORT");

        if (isId(r)) {
          const entry = idPrint[r.id];
          return entry ? (
            <div
              key={r.id}
              className={`report-page ${paneToPrint === "REPORT" ? "id-bulk-page" : ""}`}
            >
              <IdentificationDashboardSheet
                report={entry.report}
                sourceForm={entry.sourceForm}
                pane={paneToPrint}
              />
            </div>
          ) : null;
        }
        if (isSys(r)) {
          const entry = sysPrint[r.id];
          return entry ? (
            <div
              key={r.id}
              className={`report-page ${paneToPrint === "REPORT" ? "sys-bulk-page" : ""}`}
            >
              <SystemSuitabilityDashboardSheet
                report={entry.report}
                sourceForm={entry.sourceForm}
                bulkPrint
                pane={paneToPrint}
              />
            </div>
          ) : null;
        }

        if (r.formType === "MICRO_MIX") {
          return (
            <div key={r.id} className="report-page">
              <MicroMixReportFormView
                report={r as any}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        }

        if (r.formType === "MICRO_MIX_WATER") {
          return (
            <div key={r.id} className="report-page">
              <MicroMixWaterReportFormView
                report={r as any}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        }

        if (r.formType === "STERILITY") {
          return (
            <div key={r.id} className="report-page">
              <SterilityReportFormView
                report={r as any}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        }

        if (r.formType === "APE") {
          return (
            <div key={r.id} className="report-page">
              <ApeReportFormView
                report={r as any}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        }

        if (r.formType === "CHEMISTRY_MIX") {
          return (
            <div key={r.id} className="report-page">
              <ChemistryMixReportFormView
                report={r as any}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        }

        if (r.formType === "COA") {
          return (
            <div key={r.id} className="report-page">
              <COAReportFormView
                report={r as any}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        }

        return (
          <div key={r.id} className="report-page">
            <h1>{r.formNumber}</h1>
            <p>Unknown form type: {r.formType}</p>
          </div>
        );
      })}
    </div>
  );
}

function ApeChildPrintArea({
  report,
  reportType,
  onAfterPrint,
}: {
  report: any;
  reportType: ApeReportTab;
  onAfterPrint: () => void;
}) {
  React.useEffect(() => {
    const tid = window.setTimeout(() => window.print(), 200);

    const handleAfterPrint = () => onAfterPrint();
    window.addEventListener("afterprint", handleAfterPrint);

    return () => {
      window.clearTimeout(tid);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, [onAfterPrint]);

  return (
    <div
      id="bulk-print-root"
      className="hidden print:block ape-child-print-root"
    >
      <div className="report-page">
        {reportType === "APE_VALIDATION_REPORT" ? (
          <ApeValidationReportView
            report={report}
            embedded={true}
            onClose={() => {}}
          />
        ) : (
          <ApeReportView report={report} embedded={true} onClose={() => {}} />
        )}
      </div>
    </div>
  );
}

type ReportFamily =
  | "MICRO"
  | "MICRO_WATER"
  | "STERILITY"
  | "APE"
  | "SYS"
  | "ID"
  | "CHEMISTRY"
  | "COA";

function getReportFamily(r: Report): ReportFamily {
  if (isSys(r)) return "SYS";
  if (isId(r)) return "ID";
  switch (r.formType) {
    case "MICRO_MIX":
      return "MICRO";
    case "MICRO_MIX_WATER":
      return "MICRO_WATER";
    case "STERILITY":
      return "STERILITY";
    case "APE":
      return "APE";
    case "CHEMISTRY_MIX":
      return "CHEMISTRY";
    case "COA":
      return "COA";
    default:
      return "MICRO";
  }
}

function getStatusesForReportFamily(family: ReportFamily): string[] {
  if (family === "SYS" || family === "ID") return []; // dedicated signed workflow only
  if (family === "CHEMISTRY" || family === "COA") {
    return QA_CHEM_STATUSES.filter((s) => s !== "ALL").map(String);
  }

  if (family === "STERILITY" || family === "APE") {
    return QA_STERILITY_STATUSES.filter((s) => s !== "ALL").map(String);
  }

  return QA_MICRO_STATUSES.filter((s) => s !== "ALL").map(String);
}

function getReportFamilyLabel(family: ReportFamily | null) {
  switch (family) {
    case "SYS":
      return "SYS";
    case "ID":
      return "ID";
    case "MICRO":
      return "Micro";
    case "MICRO_WATER":
      return "Micro Water";
    case "STERILITY":
      return "Sterility";
    case "APE":
      return "APE";
    case "CHEMISTRY":
      return "Chemistry";
    case "COA":
      return "COA";
    default:
      return "Report";
  }
}

const DEFAULT_QA_FILTERS = {
  formFilter: "ALL" as
    | "ALL"
    | "MICRO"
    | "MICROWATER"
    | "STERILITY"
    | "APE"
    | "SYS"
    | "ID"
    | "CHEMISTRY"
    | "COA",
  statusFilter: "ALL" as DashboardStatus,
  searchClient: "",
  searchReport: "",
  searchText: "",
  datePreset: "ALL" as DatePreset,
  dateFrom: "",
  dateTo: "",
  numberRangeType: "FORM" as "FORM" | "REPORT",
  formNoFrom: "",
  formNoTo: "",
  reportNoFrom: "",
  reportNoTo: "",
  perPage: 10,
  page: 1,
  dateField: "dateSent" as
    | "dateSent"
    | "dateTested"
    | "dateReceived"
    | "createdAt"
    | "updatedAt",
};

// ---------------------------------
// Component
// ---------------------------------
export default function QaDashboard() {
  const [reports, setReports] = useState<Report[]>([]);

  const [serverTotal, setServerTotal] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);

  const liveRefreshTimerRef = React.useRef<number | null>(null);
  const silentRefreshNextRef = React.useRef(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const colBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const [colPos, setColPos] = useState<{ top: number; left: number } | null>(
    null,
  );

  const colUserKey =
    (user as any)?.id ||
    (user as any)?.userId ||
    (user as any)?.sub ||
    (user as any)?.uid ||
    "qa";

  const COL_STORAGE_KEY = `qaDashboardCols:user:${colUserKey}`;

  const [colOpen, setColOpen] = useState(false);

  const DEFAULT_COLS: DashboardColKey[] = [
    "reportNumber",
    "formNumber",
    "client",
    "dateSent",
  ];

  const [selectedCols, setSelectedCols] =
    useState<DashboardColKey[]>(DEFAULT_COLS);
  const [colsHydrated, setColsHydrated] = useState(false);

  const userKey =
    (user as any)?.id ||
    (user as any)?.userId ||
    (user as any)?.sub ||
    (user as any)?.uid ||
    "qa";

  const FILTER_STORAGE_KEY = `qaDashboardFilters:user:${userKey}`;

  function getInitialQaFilters() {
    try {
      const spForm = searchParams.get("form");
      const spStatus = searchParams.get("status");
      const spClient = searchParams.get("client");
      const spReport = searchParams.get("report");
      const spDp = searchParams.get("dp");
      const spFrom = searchParams.get("from");
      const spTo = searchParams.get("to");
      const spPp = searchParams.get("pp");
      const spP = searchParams.get("p");
      const spQ = searchParams.get("q");
      const spFormFrom = searchParams.get("formFrom");
      const spFormTo = searchParams.get("formTo");
      const spReportFrom = searchParams.get("reportFrom");
      const spReportTo = searchParams.get("reportTo");
      const spRangeType = searchParams.get("rangeType");
      const spDateField = searchParams.get("dateField");
      const spSort = searchParams.get("sort");

      const hasUrlFilters =
        spForm ||
        spStatus ||
        spClient ||
        spReport ||
        spDp ||
        spFrom ||
        spTo ||
        spPp ||
        spP ||
        spQ ||
        spFormFrom ||
        spFormTo ||
        spReportFrom ||
        spReportTo ||
        spRangeType ||
        spSort ||
        spDateField;

      if (hasUrlFilters) {
        return {
          formFilter: (spForm as any) || DEFAULT_QA_FILTERS.formFilter,
          statusFilter: (spStatus as any) || DEFAULT_QA_FILTERS.statusFilter,
          searchClient: spClient || DEFAULT_QA_FILTERS.searchClient,
          searchReport: spReport || DEFAULT_QA_FILTERS.searchReport,
          datePreset: (spDp as DatePreset) || DEFAULT_QA_FILTERS.datePreset,
          dateFrom: spFrom || DEFAULT_QA_FILTERS.dateFrom,
          dateTo: spTo || DEFAULT_QA_FILTERS.dateTo,
          perPage: parseIntSafe(spPp, DEFAULT_QA_FILTERS.perPage),
          page: parseIntSafe(spP, DEFAULT_QA_FILTERS.page),
          searchText: spQ || DEFAULT_QA_FILTERS.searchText,
          formNoFrom: spFormFrom || DEFAULT_QA_FILTERS.formNoFrom,
          formNoTo: spFormTo || DEFAULT_QA_FILTERS.formNoTo,
          reportNoFrom: spReportFrom || DEFAULT_QA_FILTERS.reportNoFrom,
          reportNoTo: spReportTo || DEFAULT_QA_FILTERS.reportNoTo,
          dateField:
            (spDateField as
              | "dateSent"
              | "dateTested"
              | "dateReceived"
              | "createdAt"
              | "updatedAt") || DEFAULT_QA_FILTERS.dateField,
          sortOrder: (spSort as "asc" | "desc") || "desc",

          numberRangeType:
            (spRangeType as "FORM" | "REPORT") ||
            DEFAULT_QA_FILTERS.numberRangeType,
        };
      }

      const raw = localStorage.getItem(FILTER_STORAGE_KEY);
      if (raw) {
        return {
          ...DEFAULT_QA_FILTERS,
          ...JSON.parse(raw),
        };
      }
    } catch {
      // ignore
    }

    return DEFAULT_QA_FILTERS;
  }

  // Filters
  const initialFilters = getInitialQaFilters();

  const [searchClient, setSearchClient] = useState(initialFilters.searchClient);
  const [searchReport, setSearchReport] = useState(initialFilters.searchReport);
  const [dateFrom, setDateFrom] = useState(initialFilters.dateFrom);
  const [dateTo, setDateTo] = useState(initialFilters.dateTo);

  const [formFilter, setFormFilter] = useState<
    | "ALL"
    | "MICRO"
    | "MICROWATER"
    | "STERILITY"
    | "APE"
    | "SYS"
    | "ID"
    | "CHEMISTRY"
    | "COA"
  >(initialFilters.formFilter);

  const [statusFilter, setStatusFilter] = useState<DashboardStatus>(
    initialFilters.statusFilter,
  );

  const [perPage, setPerPage] = useState(initialFilters.perPage);
  const [page, setPage] = useState(initialFilters.page);

  const [datePreset, setDatePreset] = useState<DatePreset>(
    initialFilters.datePreset,
  );

  const [searchText, setSearchText] = useState(initialFilters.searchText);
  const [formNoFrom, setFormNoFrom] = useState(initialFilters.formNoFrom);
  const [formNoTo, setFormNoTo] = useState(initialFilters.formNoTo);
  const [reportNoFrom, setReportNoFrom] = useState(initialFilters.reportNoFrom);
  const [reportNoTo, setReportNoTo] = useState(initialFilters.reportNoTo);

  // Debounce all typed query filters; input fields themselves remain immediate.
  const typedFilters = [
    searchClient,
    searchReport,
    searchText,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
  ] as const;
  const [debouncedTypedFilters, setDebouncedTypedFilters] =
    useState(typedFilters);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedTypedFilters([
        searchClient,
        searchReport,
        searchText,
        formNoFrom,
        formNoTo,
        reportNoFrom,
        reportNoTo,
      ]);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    searchClient,
    searchReport,
    searchText,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
  ]);
  const [
    debouncedClient,
    debouncedReport,
    debouncedSearch,
    debouncedFormFrom,
    debouncedFormTo,
    debouncedReportFrom,
    debouncedReportTo,
  ] = debouncedTypedFilters;

  const [dateField, setDateField] = useState<
    "dateSent" | "dateTested" | "dateReceived" | "createdAt" | "updatedAt"
  >(initialFilters.dateField);
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(
    (initialFilters as any).sortOrder || "desc",
  );

  // Modal state
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);

  const [changeStatusReport, setChangeStatusReport] = useState<Report | null>(
    null,
  );
  const [newStatus, setNewStatus] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [eSignPassword, setESignPassword] = useState<string>("");
  const [eSignError, setESignError] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);
  const [selectedViewPane, setSelectedViewPane] = useState<ViewPane>("REPORT");

  const [selectedModalMode, setSelectedModalMode] = useState<"VIEW" | "UPDATE">(
    "VIEW",
  );

  const [apeReportTabs, setApeReportTabs] = useState<
    Record<string, ApeReportTab>
  >({});

  const [apeChildReports, setApeChildReports] = useState<Record<string, any>>(
    {},
  );

  const statusOptions =
    formFilter === "ALL"
      ? QA_ALL_REPORT_STATUSES
      : formFilter === "SYS" || formFilter === "ID"
        ? QA_SYS_ID_STATUSES
        : formFilter === "CHEMISTRY" || formFilter === "COA"
          ? QA_CHEM_STATUSES
          : formFilter === "STERILITY" || formFilter === "APE"
            ? QA_STERILITY_STATUSES
            : QA_MICRO_STATUSES;

  const [numberRangeType, setNumberRangeType] = useState<"FORM" | "REPORT">(
    (initialFilters as any).numberRangeType || "FORM",
  );

  // UX guards
  const [refreshing, setRefreshing] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // -----------------------------
  // Selection + Printing (QA)
  // -----------------------------
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedReportsById, setSelectedReportsById] = useState<
    Record<string, Report>
  >({});

  const scheduleLiveDashboardRefresh = React.useCallback(() => {
    /*
     * Debounce socket-triggered reloads.
     *
     * This is especially important when several reports are
     * updated together.
     */
    if (liveRefreshTimerRef.current !== null) {
      window.clearTimeout(liveRefreshTimerRef.current);
    }

    liveRefreshTimerRef.current = window.setTimeout(() => {
      silentRefreshNextRef.current = true;
      setRefreshKey((x) => x + 1);

      liveRefreshTimerRef.current = null;
    }, 750);
  }, []);

  useEffect(() => {
    const onStatusChanged = (payload: {
      reportId?: string;
      id?: string;
      status?: string;
    }) => {
      const id = payload?.reportId ?? payload?.id;
      const status = payload?.status;

      if (!id || !status) {
        return;
      }

      console.log("📣 QA dashboard live status:", {
        id,
        status,
      });

      /*
       * ---------------------------------------------------------
       * IMMEDIATE TABLE UPDATE
       * ---------------------------------------------------------
       */
      setReports((prev) =>
        prev.map((report) =>
          report.id === id
            ? {
                ...report,
                status,
              }
            : report,
        ),
      );

      /*
       * Keep selected reports synchronized.
       */
      setSelectedReportsById((prev) => {
        const existing = prev[id];

        if (!existing) {
          return prev;
        }

        return {
          ...prev,
          [id]: {
            ...existing,
            status,
          },
        };
      });

      /*
       * Keep View / Update modal synchronized.
       */
      setSelectedReport((prev) =>
        prev?.id === id
          ? {
              ...prev,
              status,
            }
          : prev,
      );

      /*
       * Keep Change Status modal synchronized.
       */
      setChangeStatusReport((prev) =>
        prev?.id === id
          ? {
              ...prev,
              status,
            }
          : prev,
      );

      /*
       * ---------------------------------------------------------
       * APE PARENT -> CHILD WORKFLOW STATUS
       * ---------------------------------------------------------
       *
       * APE Validation and APE Report use the parent workflow
       * status. Update any already-loaded child tabs too.
       */
      setApeChildReports((prev) => {
        let changed = false;
        const next = { ...prev };

        for (const key of Object.keys(next)) {
          if (!key.startsWith(`${id}:`)) {
            continue;
          }

          changed = true;

          next[key] = {
            ...next[key],
            parentStatus: status,
            workflowStatus: status,
            status,
          };
        }

        return changed ? next : prev;
      });

      /*
       * ---------------------------------------------------------
       * AUTHORITATIVE SERVER REFRESH
       * ---------------------------------------------------------
       *
       * The QA dashboard is server filtered and paginated.
       *
       * Therefore changing the local status alone isn't enough:
       * the report may need to disappear from the current filter,
       * another report may enter the page, and totals/pages may
       * change.
       */
      scheduleLiveDashboardRefresh();
    };

    const onReportUpdated = (_payload: any) => {
      /*
       * A normal report update can change fields involved in:
       *
       * - search
       * - sorting
       * - date filters
       * - displayed columns
       *
       * Reload DashboardReport rather than trying to reconstruct
       * its server-side projection here.
       */
      scheduleLiveDashboardRefresh();
    };

    const onReportCreated = (_payload: any) => {
      /*
       * The new report may or may not belong on this QA page
       * depending on current filters.
       */
      scheduleLiveDashboardRefresh();
    };

    const onSocketConnect = () => {
      /*
       * Re-sync after reconnect in case events were missed while
       * the browser/network was disconnected.
       */
      scheduleLiveDashboardRefresh();
    };

    socket.on("report.statusChanged", onStatusChanged);
    socket.on("report.updated", onReportUpdated);
    socket.on("report.created", onReportCreated);
    socket.on("connect", onSocketConnect);

    return () => {
      socket.off("report.statusChanged", onStatusChanged);
      socket.off("report.updated", onReportUpdated);
      socket.off("report.created", onReportCreated);
      socket.off("connect", onSocketConnect);

      if (liveRefreshTimerRef.current !== null) {
        window.clearTimeout(liveRefreshTimerRef.current);
        liveRefreshTimerRef.current = null;
      }
    };
  }, [scheduleLiveDashboardRefresh]);

  const PIN_STORAGE_KEY = userKey ? `qaDashboardPinned:user:${userKey}` : null;

  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pinsHydrated, setPinsHydrated] = useState(false);

  const CORRECTION_DISCARD_STORAGE_KEY = userKey
    ? `qaDashboardCorrectionDiscarded:user:${userKey}`
    : null;

  const [discardedCorrectionIds, setDiscardedCorrectionIds] = useState<
    string[]
  >([]);

  const [correctionDiscardHydrated, setCorrectionDiscardHydrated] =
    useState(false);

  const rowRefs = React.useRef<Record<string, HTMLTableRowElement | null>>({});
  const prevPositions = React.useRef<Record<string, DOMRect>>({});

  const hydratedFromUrlRef = React.useRef(false);

  const statusScrollerRef = React.useRef<HTMLDivElement | null>(null);
  const statusChipRefs = React.useRef<Record<string, HTMLButtonElement | null>>(
    {},
  );

  const [isBulkPrinting, setIsBulkPrinting] = useState(false);
  const [singlePrintJob, setSinglePrintJob] = useState<{
    report: Report;
    pane: "FORM" | "REPORT";
  } | null>(null);

  const [apeSinglePrintJob, setApeSinglePrintJob] = useState<{
    report: any;
    reportType: ApeReportTab;
  } | null>(null);
  const [printingBulk, setPrintingBulk] = useState(false);
  const [printingSingle, setPrintingSingle] = useState(false);

  const isRowSelected = (id: string) => selectedIds.includes(id);

  const toggleRow = (report: Report) => {
    setSelectedIds((prev) => {
      const alreadySelected = prev.includes(report.id);

      if (alreadySelected) {
        setSelectedReportsById((old) => {
          const next = { ...old };
          delete next[report.id];
          return next;
        });

        return prev.filter((x) => x !== report.id);
      }

      setSelectedReportsById((old) => ({
        ...old,
        [report.id]: report,
      }));

      return [...prev, report.id];
    });
  };

  type StatusActionModalState = {
    open: boolean;
    action: "VOID_SELECTED" | null;
    reason: string;
    password: string;
    submitting: boolean;
    error: string | null;
  };

  const [statusModal, setStatusModal] = useState<StatusActionModalState>({
    open: false,
    action: null,
    reason: "",
    password: "",
    submitting: false,
    error: null,
  });

  type WorkspaceMode = "VIEW" | "UPDATE";
  type CorrectionLaunchKind = "REQUEST_CHANGE" | "RAISE_CORRECTION";
  type WorkspaceLayout = "VERTICAL" | "HORIZONTAL";

  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("VIEW");
  const [workspaceLayout, setWorkspaceLayout] =
    useState<WorkspaceLayout>("VERTICAL");
  const [workspaceIds, setWorkspaceIds] = useState<string[]>([]);
  const [workspaceActiveId, setWorkspaceActiveId] = useState<string | null>(
    null,
  );

  const [workspaceLabSnapshots, setWorkspaceLabSnapshots] = useState<Report[]>(
    [],
  );
  const workspaceReports = useMemo(() => {
    const map = new Map<string, Report>();

    workspaceLabSnapshots.forEach((r) => map.set(r.id, r));
    reports.forEach((r) => map.set(r.id, r));
    Object.values(selectedReportsById).forEach((r) => {
      const current = map.get(r.id);
      if (!isInternalReport(r) || !current || r.version > current.version)
        map.set(r.id, r);
    });
    workspaceLabSnapshots.forEach((r) => {
      const current = map.get(r.id);
      if (!current || r.version > current.version) map.set(r.id, r);
    });

    return workspaceIds
      .map((id) => map.get(id))
      .filter(Boolean)
      .map((r) => ({
        ...r!,
        formNumber: r!.formNumber ?? "",
        reportNumber:
          r!.reportNumber != null ? String(r!.reportNumber) : undefined,
      }));
  }, [workspaceIds, reports, selectedReportsById, workspaceLabSnapshots]);

  const [workspaceCorrectionKinds, setWorkspaceCorrectionKinds] = useState<
    CorrectionLaunchKind[]
  >([]);

  const [correctionMenuOpen, setCorrectionMenuOpen] = useState(false);
  const correctionBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const [correctionMenuPos, setCorrectionMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    if (!correctionMenuOpen) return;

    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-correction-menu]")) {
        setCorrectionMenuOpen(false);
      }
    };

    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [correctionMenuOpen]);

  useEffect(() => {
    return () => {
      if (correctionCloseTimerRef.current != null) {
        window.clearTimeout(correctionCloseTimerRef.current);
      }
    };
  }, []);

  const correctionCloseTimerRef = React.useRef<number | null>(null);

  // -----------------------------
  // Bulk Change Status (QA)
  // -----------------------------
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);

  const [bulkChangeReports, setBulkChangeReports] = useState<Report[]>([]);
  const [bulkNewStatus, setBulkNewStatus] = useState<string>("");
  const [bulkReason, setBulkReason] = useState<string>("");
  const [bulkESignPassword, setBulkESignPassword] = useState<string>("");
  const [bulkESignError, setBulkESignError] = useState<string>("");
  const [bulkSaving, setBulkSaving] = useState<boolean>(false);

  async function setStatus(
    r: Report,
    newStatus: string,
    reason = "Client correction update",
    eSignPassword?: string,
  ): Promise<Report> {
    if (isInternalReport(r))
      throw new Error(
        "Use the report Update screen for SYS and ID status actions",
      );
    const isChemistry = r.formType === "CHEMISTRY_MIX" || r.formType === "COA";

    const url = isChemistry
      ? `/chemistry-reports/${r.id}/status`
      : `/reports/${r.id}/status`;

    const needsESign =
      newStatus === "VOID" ||
      newStatus === "LOCKED" ||
      newStatus === "UNDER_CLIENT_FINAL_REVIEW";

    if (needsESign && !eSignPassword) {
      throw new Error("Electronic signature (password) is required");
    }

    const body: any = {
      reason,
      status: newStatus,
      expectedVersion: r.version,
    };

    if (needsESign) {
      body.eSignPassword = eSignPassword;
    }

    const updated = await api<Partial<Report>>(url, {
      method: "PATCH",
      body: JSON.stringify(body),
    });

    const merged: Report = {
      ...r,
      ...updated,
      id: updated.id ?? r.id,
      status: updated.status ?? newStatus,
      reportNumber: updated.reportNumber ?? r.reportNumber,
      version:
        typeof updated.version === "number"
          ? updated.version
          : (r.version ?? 0) + 1,
    } as Report;

    setReports((prev) =>
      prev.map((x) =>
        x.id === r.id
          ? {
              ...x,
              ...merged,
            }
          : x,
      ),
    );

    setSelectedReportsById((prev) => {
      if (!prev[r.id]) return prev;

      return {
        ...prev,
        [r.id]: {
          ...prev[r.id],
          ...merged,
        },
      };
    });

    setSelectedReport((prev) =>
      prev?.id === r.id
        ? {
            ...prev,
            ...merged,
          }
        : prev,
    );

    setChangeStatusReport((prev) =>
      prev?.id === r.id
        ? {
            ...prev,
            ...merged,
          }
        : prev,
    );

    return merged;
  }

  const [showESignPassword, setShowESignPassword] = useState(false);
  const [showVoidPassword, setShowVoidPassword] = useState(false);

  function toDateOnlyLocal(d: Date) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function getPresetRange(
    preset: DatePreset,
    customFrom: string,
    customTo: string,
  ) {
    const now = new Date();

    const range = (from: Date, to: Date) => ({
      from: toDateOnlyLocal(from),
      to: toDateOnlyLocal(to),
    });

    switch (preset) {
      case "ALL":
        return { from: "", to: "" };

      case "CUSTOM":
        return { from: customFrom, to: customTo };

      case "TODAY":
        return range(now, now);

      case "YESTERDAY": {
        const y = new Date(now);
        y.setDate(now.getDate() - 1);
        return range(y, y);
      }

      case "LAST_7_DAYS": {
        const from = new Date(now);
        from.setDate(now.getDate() - 6);
        return range(from, now);
      }

      case "LAST_30_DAYS": {
        const from = new Date(now);
        from.setDate(now.getDate() - 29);
        return range(from, now);
      }

      case "THIS_MONTH": {
        const from = new Date(now.getFullYear(), now.getMonth(), 1);
        const to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
        return range(from, to);
      }

      case "LAST_MONTH": {
        const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const to = new Date(now.getFullYear(), now.getMonth(), 0);
        return range(from, to);
      }

      case "THIS_YEAR": {
        const from = new Date(now.getFullYear(), 0, 1);
        const to = new Date(now.getFullYear(), 11, 31);
        return range(from, to);
      }

      case "LAST_YEAR": {
        const from = new Date(now.getFullYear() - 1, 0, 1);
        const to = new Date(now.getFullYear() - 1, 11, 31);
        return range(from, to);
      }

      default:
        return { from: "", to: "" };
    }
  }

  const fetchQaDashboardReports = async () => {
    const params = new URLSearchParams();

    params.set("page", String(page));
    params.set("perPage", String(perPage));

    params.set("form", formFilter);
    params.set("status", String(statusFilter));

    params.set("dateField", dateField);
    params.set("sort", sortOrder);

    params.set("rangeType", numberRangeType);

    if (pinnedIds.length) {
      params.set("pinnedIds", pinnedIds.join(","));
    }

    if (discardedCorrectionIds.length) {
      params.set("discardedCorrectionIds", discardedCorrectionIds.join(","));
    }

    if (debouncedClient.trim()) params.set("client", debouncedClient.trim());
    if (debouncedReport.trim()) params.set("report", debouncedReport.trim());
    if (debouncedSearch.trim()) params.set("q", debouncedSearch.trim());

    const dateRange = getPresetRange(datePreset, dateFrom, dateTo);

    if (dateRange.from) params.set("from", dateRange.from);
    if (dateRange.to) params.set("to", dateRange.to);

    if (debouncedFormFrom.trim())
      params.set("formFrom", debouncedFormFrom.trim());
    if (debouncedFormTo.trim()) params.set("formTo", debouncedFormTo.trim());

    if (debouncedReportFrom.trim())
      params.set("reportFrom", debouncedReportFrom.trim());
    if (debouncedReportTo.trim())
      params.set("reportTo", debouncedReportTo.trim());

    return api<{
      rows: Report[];
      total: number;
      page: number;
      perPage: number;
      totalPages: number;
    }>(`/qa-dashboard/reports?${params.toString()}`);
  };

  useEffect(() => {
    if (!pinsHydrated || !correctionDiscardHydrated) return;
    let abort = false;

    /*
     * A WebSocket refresh should happen quietly.
     *
     * Normal user filter/page changes can still display the normal
     * loading state.
     */
    const silentRefresh = silentRefreshNextRef.current;
    silentRefreshNextRef.current = false;

    async function loadQaDashboardReports() {
      try {
        if (!silentRefresh) {
          setLoading(true);
        }

        setError(null);

        const res = await fetchQaDashboardReports();

        if (abort) return;

        setReports(res.rows);
        setServerTotal(res.total);
        setServerTotalPages(res.totalPages);

        /*
         * Synchronize selected reports with the fresh authoritative
         * dashboard rows whenever those reports are still present.
         */
        setSelectedReportsById((prev) => {
          if (!Object.keys(prev).length) {
            return prev;
          }

          const freshMap = new Map(res.rows.map((r) => [r.id, r]));
          let changed = false;
          const next = { ...prev };

          for (const id of Object.keys(next)) {
            const fresh = freshMap.get(id);

            if (!fresh) {
              continue;
            }

            next[id] = fresh;
            changed = true;
          }

          return changed ? next : prev;
        });

        /*
         * Keep an open modal fresh if the report still exists in
         * the current server result.
         */
        setSelectedReport((prev) => {
          if (!prev) return prev;

          const fresh = res.rows.find((r) => r.id === prev.id);

          return fresh
            ? {
                ...prev,
                ...fresh,
              }
            : prev;
        });

        setChangeStatusReport((prev) => {
          if (!prev) return prev;

          const fresh = res.rows.find((r) => r.id === prev.id);

          return fresh
            ? {
                ...prev,
                ...fresh,
              }
            : prev;
        });
      } catch (e: any) {
        if (!abort) {
          setError(e?.message ?? "Failed to fetch QA dashboard");
        }
      } finally {
        if (!abort) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    loadQaDashboardReports();

    return () => {
      abort = true;
    };
  }, [
    page,
    perPage,
    formFilter,
    statusFilter,
    debouncedClient,
    debouncedReport,
    debouncedSearch,
    datePreset,
    dateFrom,
    dateTo,
    numberRangeType,
    debouncedFormFrom,
    debouncedFormTo,
    debouncedReportFrom,
    debouncedReportTo,
    dateField,
    sortOrder,
    refreshKey,
    pinnedIds,
    discardedCorrectionIds,
    pinsHydrated,
    correctionDiscardHydrated,
  ]);
  // ✅ Reset invalid status when switching formFilter
  useEffect(() => {
    const opts = statusOptions.map(String);
    if (statusFilter !== "ALL" && !opts.includes(String(statusFilter))) {
      setStatusFilter("ALL");
    }
  }, [formFilter, statusOptions]); // ✅ include statusOptions

  const displayRows = useMemo(() => {
    const correctionRows: Report[] = [];
    const pinnedRows: Report[] = [];
    const normalRows: Report[] = [];

    for (const report of reports) {
      const hasCorrection =
        isCorrectionPriorityStatus(String(report.status)) &&
        !discardedCorrectionIds.includes(report.id);

      if (hasCorrection) {
        correctionRows.push(report);
        continue;
      }

      if (pinnedIds.includes(report.id)) {
        pinnedRows.push(report);
        continue;
      }

      normalRows.push(report);
    }

    return [...correctionRows, ...pinnedRows, ...normalRows];
  }, [reports, pinnedIds, discardedCorrectionIds]);

  const total = serverTotal;
  const totalPages = serverTotalPages;
  const pageClamped = Math.min(page, totalPages);
  const start = total === 0 ? 0 : (pageClamped - 1) * perPage;
  const end = start + displayRows.length;
  const pageRows = displayRows;

  React.useLayoutEffect(() => {
    if (loading) return;

    const nextPositions: Record<string, DOMRect> = {};

    for (const r of pageRows) {
      const el = rowRefs.current[r.id];

      if (!el) continue;

      const next = el.getBoundingClientRect();
      const prev = prevPositions.current[r.id];

      nextPositions[r.id] = next;

      if (!prev) continue;

      const dy = prev.top - next.top;

      if (Math.abs(dy) < 1) continue;

      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;

      requestAnimationFrame(() => {
        el.style.transition = "transform 280ms ease";
        el.style.transform = "translateY(0)";
      });

      const cleanup = () => {
        el.style.transition = "";
        el.style.transform = "";
        el.removeEventListener("transitionend", cleanup);
      };

      el.addEventListener("transitionend", cleanup);
    }

    prevPositions.current = nextPositions;
  }, [pageRows, loading, selectedCols]);

  useEffect(() => {
    rowRefs.current = {};
    prevPositions.current = {};
  }, [
    page,
    perPage,
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    searchText,
    datePreset,
    dateFrom,
    dateTo,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    dateField,
    sortOrder,
    refreshKey,
  ]);

  function saveDashboardPage(nextPage: number) {
    const sp = new URLSearchParams(searchParams);

    if (nextPage > 1) {
      sp.set("p", String(nextPage));
    } else {
      sp.delete("p");
    }
    sessionStorage.setItem("/qaDashboard:lastSearch", `?${sp.toString()}`);
    sessionStorage.setItem("lastSearch:/qaDashboard", `?${sp.toString()}`);

    setSearchParams(sp, { replace: true });
    setPage(nextPage);
  }

  useEffect(() => {
    setPage(1);
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    searchText,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    numberRangeType,
    datePreset,
    dateFrom,
    dateTo,
    perPage,
    dateField,
    sortOrder,
  ]);

  useEffect(() => {
    if (!hydratedFromUrlRef.current) return;

    const sp = new URLSearchParams();

    if (formFilter && formFilter !== "ALL") sp.set("form", formFilter);
    sp.set("status", String(statusFilter));

    if (searchClient.trim()) sp.set("client", searchClient.trim());
    if (searchReport.trim()) sp.set("report", searchReport.trim());
    if (searchText.trim()) sp.set("q", searchText.trim());

    sp.set("dp", datePreset);
    if (dateFrom) sp.set("from", dateFrom);
    if (dateTo) sp.set("to", dateTo);

    sp.set("pp", String(perPage));
    // sp.set("p", String(pageClamped));

    if (page !== 1) {
      sp.set("p", String(page));
    } else {
      sp.delete("p");
    }

    if (formNoFrom.trim()) sp.set("formFrom", formNoFrom.trim());
    if (formNoTo.trim()) sp.set("formTo", formNoTo.trim());
    if (reportNoFrom.trim()) sp.set("reportFrom", reportNoFrom.trim());
    if (reportNoTo.trim()) sp.set("reportTo", reportNoTo.trim());

    sp.set("rangeType", numberRangeType);
    sp.set("dateField", dateField);
    sp.set("sort", sortOrder);
    if (
      workspaceOpen &&
      workspaceLabSnapshots.length === 1 &&
      workspaceCorrectionKinds.length
    ) {
      sp.set("correction", workspaceCorrectionKinds[0]);
    }

    if (sp.toString() !== searchParams.toString()) {
      setSearchParams(sp, { replace: true });
    }
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    datePreset,
    dateFrom,
    dateTo,
    perPage,
    page,
    searchText,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    numberRangeType,
    dateField,
    sortOrder,
    searchParams,
    setSearchParams,
    workspaceOpen,
    workspaceLabSnapshots,
    workspaceCorrectionKinds,
  ]);

  useEffect(() => {
    const next = getInitialQaFilters();

    setFormFilter(next.formFilter);
    setStatusFilter(next.statusFilter);
    setSearchClient(next.searchClient);
    setSearchReport(next.searchReport);
    setDatePreset(next.datePreset);
    setDateFrom(next.dateFrom);
    setDateTo(next.dateTo);
    setPerPage(next.perPage);
    setPage(next.page);
    setSearchText(next.searchText);
    setFormNoFrom(next.formNoFrom);
    setFormNoTo(next.formNoTo);
    setReportNoFrom(next.reportNoFrom);
    setReportNoTo(next.reportNoTo);
    setNumberRangeType(next.numberRangeType);
    setDateField(next.dateField);
    setSortOrder((next as any).sortOrder || "desc");

    hydratedFromUrlRef.current = true;
  }, [searchParams, FILTER_STORAGE_KEY]);

  useEffect(() => {
    if (!hydratedFromUrlRef.current) return;

    const tid = window.setTimeout(() => {
      const chip = statusChipRefs.current[String(statusFilter)];
      if (!chip) return;

      chip.scrollIntoView({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });
    }, 80);

    return () => window.clearTimeout(tid);
  }, [statusFilter, statusOptions, searchParams]);

  useEffect(() => {
    if (!CORRECTION_DISCARD_STORAGE_KEY) {
      setCorrectionDiscardHydrated(true);
      return;
    }

    try {
      const raw = localStorage.getItem(CORRECTION_DISCARD_STORAGE_KEY);

      if (raw) {
        const parsed = JSON.parse(raw);

        if (Array.isArray(parsed)) {
          setDiscardedCorrectionIds(parsed);
        }
      }
    } catch {
      // ignore
    } finally {
      setCorrectionDiscardHydrated(true);
    }
  }, [CORRECTION_DISCARD_STORAGE_KEY]);

  useEffect(() => {
    if (!CORRECTION_DISCARD_STORAGE_KEY) return;
    if (!correctionDiscardHydrated) return;

    localStorage.setItem(
      CORRECTION_DISCARD_STORAGE_KEY,
      JSON.stringify(discardedCorrectionIds),
    );
  }, [
    CORRECTION_DISCARD_STORAGE_KEY,
    correctionDiscardHydrated,
    discardedCorrectionIds,
  ]);

  useEffect(() => {
    setDiscardedCorrectionIds((prev) => {
      const next = prev.filter((id) => {
        const report = reports.find((r) => r.id === id);

        if (!report) {
          return true;
        }

        return isCorrectionPriorityStatus(String(report.status));
      });

      return next.length === prev.length ? prev : next;
    });
  }, [reports]);

  const allOnPageSelectedNow =
    pageRows.length > 0 && pageRows.every((r) => selectedIds.includes(r.id));

  const toggleSelectPage = () => {
    if (allOnPageSelectedNow) {
      setSelectedIds((prev) =>
        prev.filter((id) => !pageRows.some((r) => r.id === id)),
      );

      setSelectedReportsById((old) => {
        const next = { ...old };
        pageRows.forEach((r) => {
          delete next[r.id];
        });
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const set = new Set(prev);
        pageRows.forEach((r) => set.add(r.id));
        return Array.from(set);
      });

      setSelectedReportsById((old) => {
        const next = { ...old };
        pageRows.forEach((r) => {
          next[r.id] = r;
        });
        return next;
      });
    }
  };

  useEffect(() => {
    if (!selectedIds.length) return;

    setSelectedReportsById((prev) => {
      const next = { ...prev };

      reports.forEach((r) => {
        if (selectedIds.includes(r.id)) {
          next[r.id] = r;
        }
      });

      return next;
    });
  }, [reports, selectedIds]);

  const selectedReportObjects = selectedIds
    .map((id) => selectedReportsById[id] || reports.find((r) => r.id === id))
    .filter(Boolean) as Report[];

  const handlePrintSelected = () => {
    if (printingBulk) return;
    if (!selectedIds.length) return;

    logUiEvent({
      action: "UI_PRINT_SELECTED",
      entity: "Report",
      details: `QA printed selected reports (${selectedIds.length})`,
      entityId: selectedIds.join(","),
      meta: { reportIds: selectedIds, count: selectedIds.length },
      formNumber: selectedReportObjects.map((r) => r.formNumber).join(","),
      reportNumber: selectedReportObjects.map((r) => r.reportNumber).join(","),
      formType: selectedReportObjects.map((r) => r.formType).join(","),
      clientCode: selectedReportObjects.map((r) => r.client || null).join(","),
    });

    setPrintingBulk(true);
    setIsBulkPrinting(true);
  };

  // clear selection when filters change (recommended)
  useEffect(() => {
    setSelectedIds([]);
    setSelectedReportsById({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    datePreset,
    dateFrom,
    dateTo,
    perPage,
    searchText,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
  ]);

  // Permissions
  function canUpdateThisMicro(r: Report, userObj?: any) {
    return canShowUpdateButton(
      userObj?.role as Role,
      r.status as ReportStatus,
      QA_FIELDS_ON_FORM,
    );
  }
  function canUpdateThisSterility(r: Report, userObj?: any) {
    return canShowSterilityUpdateButton(
      userObj?.role as Role,
      r.status as SterilityReportStatus,
      QA_FIELDS_ON_FORM,
    );
  }
  function canUpdateThisChem(r: Report, userObj?: any) {
    return canShowChemistryUpdateButton(
      userObj?.role,
      r.status as ChemistryReportStatus,
      QA_FIELDS_ON_FORM,
    );
  }

  const needsESign = (_s: string) => true;

  async function handleChangeStatus(report: Report, nextStatus: string) {
    if (isInternalReport(report)) {
      toast.error("Use the report Update screen");
      return;
    }
    const token = localStorage.getItem("token");
    if (!token) {
      alert("Missing auth token");
      return;
    }

    setSaving(true);
    setESignError("");

    try {
      if (!reason.trim()) {
        setSaving(false);
        alert("Reason for change is required.");
        return;
      }
      if (needsESign(nextStatus) && !eSignPassword) {
        setSaving(false);
        setESignError("E-signature password is required.");
        return;
      }

      if (
        report.formType === "APE" &&
        requiresBothApeChildReports(nextStatus)
      ) {
        const canChange = await validateBothApeChildReportsBeforeStatusChange(
          report,
          nextStatus,
        );

        if (!canChange) return;
      }

      const endpoint =
        report.formType === "CHEMISTRY_MIX" || report.formType === "COA"
          ? `/chemistry-reports/${report.id}/change-status`
          : `/reports/${report.id}/change-status`;

      const updated = await api<Partial<Report>>(endpoint, {
        method: "PATCH",
        body: JSON.stringify({
          status: nextStatus,
          reason,
          eSignPassword,
        }),
      });

      const merged: Report = {
        ...report,
        ...updated,
        status: updated.status ?? nextStatus,
        reportNumber: updated.reportNumber ?? report.reportNumber,
        version:
          typeof updated.version === "number"
            ? updated.version
            : (report.version ?? 0) + 1,
      } as Report;

      setReports((prev) =>
        prev.map((r) =>
          r.id === report.id
            ? {
                ...r,
                ...merged,
              }
            : r,
        ),
      );

      setSelectedReportsById((prev) => {
        if (!prev[report.id]) return prev;

        return {
          ...prev,
          [report.id]: {
            ...prev[report.id],
            ...merged,
          },
        };
      });
      setChangeStatusReport(null);
      setReason("");
      setESignPassword("");
      toast.success("Status updated successfully");
    } catch (err: any) {
      const backendMsg =
        err?.message ||
        err?.response?.data?.message ||
        err?.error ||
        err?.toString() ||
        "";

      if (backendMsg.toLowerCase().includes("electronic")) {
        setESignError("❌ Invalid e-signature password. Please try again.");
      } else if (backendMsg.toLowerCase().includes("reason")) {
        setESignError("⚠️ Please provide a valid reason for this change.");
      } else {
        setESignError("⚠️ Something went wrong while changing status.");
        console.error("Status change error:", err);
      }
    } finally {
      setSaving(false);
    }
  }

  // function goToReportEditor(r: Report) {
  //   const slug = formTypeToSlug[r.formType] || "micro-mix";
  //   const returnTo = encodeURIComponent(location.pathname + location.search);

  //   if (r.formType === "CHEMISTRY_MIX" || r.formType === "COA") {
  //     navigate(`/chemistry-reports/${slug}/${r.id}?returnTo=${returnTo}`);
  //   } else {
  //     navigate(`/reports/${slug}/${r.id}?returnTo=${returnTo}`);
  //   }
  // }

  const badgeClasses = (r: Report) => {
    const isChem = r.formType === "CHEMISTRY_MIX" || r.formType === "COA";
    const isSterility =
      r.formType === "STERILITY" || r.formType === "APE" || isInternalReport(r);
    return (
      (isChem
        ? CHEMISTRY_STATUS_COLORS?.[r.status as ChemistryReportStatus]
        : isSterility
          ? STERILITY_STATUS_COLORS?.[r.status as SterilityReportStatus]
          : STATUS_COLORS?.[r.status as ReportStatus]) ||
      "bg-slate-100 text-slate-800 ring-1 ring-slate-200"
    );
  };

  const hasActiveFilters = useMemo(() => {
    return (
      formFilter !== DEFAULT_QA_FILTERS.formFilter ||
      String(statusFilter) !== String(DEFAULT_QA_FILTERS.statusFilter) ||
      searchClient.trim() !== "" ||
      searchReport.trim() !== "" ||
      searchText.trim() !== "" ||
      datePreset !== DEFAULT_QA_FILTERS.datePreset ||
      dateFrom !== DEFAULT_QA_FILTERS.dateFrom ||
      dateTo !== DEFAULT_QA_FILTERS.dateTo ||
      formNoFrom !== DEFAULT_QA_FILTERS.formNoFrom ||
      formNoTo !== DEFAULT_QA_FILTERS.formNoTo ||
      reportNoFrom !== DEFAULT_QA_FILTERS.reportNoFrom ||
      reportNoTo !== DEFAULT_QA_FILTERS.reportNoTo ||
      perPage !== DEFAULT_QA_FILTERS.perPage ||
      numberRangeType !== DEFAULT_QA_FILTERS.numberRangeType ||
      dateField !== DEFAULT_QA_FILTERS.dateField ||
      sortOrder !== "desc" ||
      selectedIds.length > 0
    );
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    searchText,
    datePreset,
    dateFrom,
    dateTo,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    perPage,
    numberRangeType,
    dateField,
    sortOrder,
    selectedIds,
  ]);

  const filterControlBase =
    "h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm transition focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100";

  const activeInputClass = (active: boolean) =>
    active
      ? "bg-blue-50/60 border-blue-300 shadow-[inset_0_0_0_1px_rgba(37,99,235,0.25)]"
      : "bg-white";

  function niceFormFilter(ft: string) {
    switch (ft) {
      case "SYS":
        return "SYS";
      case "ID":
        return "ID";
      case "MICRO":
        return "Micro";
      case "MICROWATER":
        return "Micro Water";
      case "STERILITY":
        return "Sterility";
      case "APE":
        return "APE";
      case "CHEMISTRY":
        return "Chemistry";
      case "COA":
        return "COA";
      default:
        return "All forms";
    }
  }

  function niceDateField(value: string) {
    switch (value) {
      case "dateSent":
        return "Date Sent";
      case "dateReceived":
        return "Date Received";
      case "dateTested":
        return "Date Tested";
      case "createdAt":
        return "Created At";
      case "updatedAt":
        return "Updated At";
      default:
        return value;
    }
  }

  const activeFilterChips = useMemo(() => {
    const chips: { key: string; label: string; onClear: () => void }[] = [];

    if (formFilter !== DEFAULT_QA_FILTERS.formFilter) {
      chips.push({
        key: "form",
        label: `Form: ${niceFormFilter(formFilter)}`,
        onClear: () => setFormFilter(DEFAULT_QA_FILTERS.formFilter),
      });
    }

    if (String(statusFilter) !== String(DEFAULT_QA_FILTERS.statusFilter)) {
      chips.push({
        key: "status",
        label: `Status: ${niceStatus(String(statusFilter))}`,
        onClear: () => setStatusFilter(DEFAULT_QA_FILTERS.statusFilter),
      });
    }

    if (searchClient.trim()) {
      chips.push({
        key: "client",
        label: `Client: ${searchClient.trim()}`,
        onClear: () => setSearchClient(DEFAULT_QA_FILTERS.searchClient),
      });
    }

    if (searchReport.trim()) {
      chips.push({
        key: "report",
        label: `Report: ${searchReport.trim()}`,
        onClear: () => setSearchReport(DEFAULT_QA_FILTERS.searchReport),
      });
    }

    if (searchText.trim()) {
      chips.push({
        key: "search",
        label: `Search: ${searchText.trim()}`,
        onClear: () => setSearchText(DEFAULT_QA_FILTERS.searchText),
      });
    }

    if (datePreset !== DEFAULT_QA_FILTERS.datePreset || dateFrom || dateTo) {
      chips.push({
        key: "date",
        label:
          datePreset === "CUSTOM"
            ? `Date: ${dateFrom || "Any"} → ${dateTo || "Any"}`
            : `Date: ${niceStatus(datePreset)}`,
        onClear: () => {
          setDatePreset(DEFAULT_QA_FILTERS.datePreset);
          setDateFrom(DEFAULT_QA_FILTERS.dateFrom);
          setDateTo(DEFAULT_QA_FILTERS.dateTo);
        },
      });
    }

    const rangeFrom = numberRangeType === "FORM" ? formNoFrom : reportNoFrom;
    const rangeTo = numberRangeType === "FORM" ? formNoTo : reportNoTo;

    if (
      numberRangeType !== DEFAULT_QA_FILTERS.numberRangeType ||
      rangeFrom.trim() ||
      rangeTo.trim()
    ) {
      chips.push({
        key: "range",
        label: `${numberRangeType === "FORM" ? "Form" : "Report"} #: ${
          rangeFrom || "Any"
        } → ${rangeTo || "Any"}`,
        onClear: () => {
          setNumberRangeType(DEFAULT_QA_FILTERS.numberRangeType);
          setFormNoFrom(DEFAULT_QA_FILTERS.formNoFrom);
          setFormNoTo(DEFAULT_QA_FILTERS.formNoTo);
          setReportNoFrom(DEFAULT_QA_FILTERS.reportNoFrom);
          setReportNoTo(DEFAULT_QA_FILTERS.reportNoTo);
        },
      });
    }

    if (dateField !== DEFAULT_QA_FILTERS.dateField || sortOrder !== "desc") {
      chips.push({
        key: "sort",
        label: `Sort: ${niceDateField(dateField)} ${
          sortOrder === "asc" ? "Asc" : "Desc"
        }`,
        onClear: () => {
          setDateField(DEFAULT_QA_FILTERS.dateField);
          setSortOrder("desc");
        },
      });
    }

    if (perPage !== DEFAULT_QA_FILTERS.perPage) {
      chips.push({
        key: "perPage",
        label: `Rows: ${perPage}`,
        onClear: () => setPerPage(DEFAULT_QA_FILTERS.perPage),
      });
    }

    if (selectedIds.length > 0) {
      chips.push({
        key: "selected",
        label: `Selected: ${selectedIds.length}`,
        onClear: () => {
          setSelectedIds([]);
          setSelectedReportsById({});
        },
      });
    }

    return chips;
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    searchText,
    datePreset,
    dateFrom,
    dateTo,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    dateField,
    sortOrder,
    perPage,
    selectedIds,
  ]);

  const clearFilters = () => {
    setSearchClient(DEFAULT_QA_FILTERS.searchClient);
    setSearchReport(DEFAULT_QA_FILTERS.searchReport);
    setDatePreset(DEFAULT_QA_FILTERS.datePreset);
    setDateFrom(DEFAULT_QA_FILTERS.dateFrom);
    setDateTo(DEFAULT_QA_FILTERS.dateTo);
    setStatusFilter(DEFAULT_QA_FILTERS.statusFilter);
    setFormFilter(DEFAULT_QA_FILTERS.formFilter);
    setPerPage(DEFAULT_QA_FILTERS.perPage);
    setPage(DEFAULT_QA_FILTERS.page);
    setSearchText(DEFAULT_QA_FILTERS.searchText);
    setFormNoFrom(DEFAULT_QA_FILTERS.formNoFrom);
    setFormNoTo(DEFAULT_QA_FILTERS.formNoTo);
    setReportNoFrom(DEFAULT_QA_FILTERS.reportNoFrom);
    setReportNoTo(DEFAULT_QA_FILTERS.reportNoTo);
    setNumberRangeType(DEFAULT_QA_FILTERS.numberRangeType);
    setDateField(DEFAULT_QA_FILTERS.dateField);
    setSortOrder("desc");
    setSelectedIds([]);
    setSelectedReportsById({});

    try {
      localStorage.setItem(
        FILTER_STORAGE_KEY,
        JSON.stringify({
          ...DEFAULT_QA_FILTERS,
          sortOrder: "desc",
        }),
      );
    } catch {
      // ignore
    }
  };

  function niceFormType(ft?: string) {
    switch (ft) {
      case "SYSTEM_SUITABILITY":
        return "SYS";
      case "ID_REPORT":
        return "ID";
      case "MICRO_MIX":
        return "MICRO";
      case "MICRO_MIX_WATER":
        return "MICRO_WATER";
      case "STERILITY":
        return "STERILITY";
      case "APE":
        return "APE";
      case "CHEMISTRY_MIX":
        return "CHEMISTRY";
      case "COA":
        return "COA";
      default:
        return ft || "-";
    }
  }

  const handleVoidSelected = async (reason: string, password: string) => {
    if (!voidableSelected.length) return;

    logUiEvent({
      action: "UI_VOID_SELECTED",
      entity: "Report",
      details: `Voided selected reports (${voidableSelected.length})`,
      entityId: voidableSelected.map((r) => r.id).join(","),
      meta: {
        reportIds: voidableSelected.map((r) => r.id),
        count: voidableSelected.length,
        reason,
      },
      formNumber: voidableSelected.map((r) => r.formNumber).join(","),
      reportNumber: voidableSelected.map((r) => r.reportNumber).join(","),
      formType: voidableSelected.map((r) => r.formType).join(","),
      clientCode: voidableSelected.map((r) => r.client || null).join(","),
    });

    const voidedReports: Report[] = [];

    const BATCH_SIZE = 2;

    for (let i = 0; i < voidableSelected.length; i += BATCH_SIZE) {
      const batch = voidableSelected.slice(i, i + BATCH_SIZE);

      const batchResults = await Promise.all(
        batch.map((r) => setStatus(r, "VOID", reason, password)),
      );

      voidedReports.push(...batchResults);
    }

    toast.success(`Voided ${voidedReports.length} report(s)`);

    setSelectedIds([]);
    setSelectedReportsById({});

    // reload authoritative dashboard state
    setRefreshKey((x) => x + 1);
  };

  const selectedHasInternal = selectedReportObjects.some(isInternalReport);
  const voidableSelected = selectedHasInternal
    ? []
    : selectedReportObjects.filter((r) => String(r.status) !== "VOID");

  const voidableCount = voidableSelected.length;
  const allSelectedAreVoid =
    !selectedHasInternal &&
    selectedReportObjects.length > 0 &&
    voidableCount === 0;

  const selectedFamilies = Array.from(
    new Set(selectedReportObjects.map(getReportFamily)),
  );
  const selectedSameFamily = selectedFamilies.length === 1;
  const selectedFamily = selectedSameFamily ? selectedFamilies[0] : null;

  const bulkStatusOptions = selectedFamily
    ? getStatusesForReportFamily(selectedFamily)
    : [];

  async function handleBulkChangeStatus(
    reportsToChange: Report[],
    nextStatus: string,
  ) {
    if (reportsToChange.some(isInternalReport)) {
      toast.error("Use the report Update screen");
      return;
    }
    const token = localStorage.getItem("token");
    if (!token) {
      alert("Missing auth token");
      return;
    }

    setBulkSaving(true);
    setBulkESignError("");

    try {
      if (!bulkReason.trim()) {
        setBulkSaving(false);
        alert("Reason for change is required.");
        return;
      }

      if (needsESign(nextStatus) && !bulkESignPassword) {
        setBulkSaving(false);
        setBulkESignError("E-signature password is required.");
        return;
      }

      const apeTargets = reportsToChange.filter(
        (report) => report.formType === "APE",
      );

      for (const apeTarget of apeTargets) {
        const canChange = await validateBothApeChildReportsBeforeStatusChange(
          apeTarget,
          nextStatus,
        );

        if (!canChange) return;
      }

      const updatedReports: Report[] = [];

      const BATCH_SIZE = 2;

      for (let i = 0; i < reportsToChange.length; i += BATCH_SIZE) {
        const batch = reportsToChange.slice(i, i + BATCH_SIZE);

        const batchResults = await Promise.all(
          batch.map(async (report) => {
            const endpoint =
              report.formType === "CHEMISTRY_MIX" || report.formType === "COA"
                ? `/chemistry-reports/${report.id}/change-status`
                : `/reports/${report.id}/change-status`;

            const updated = await api<Partial<Report>>(endpoint, {
              method: "PATCH",
              body: JSON.stringify({
                status: nextStatus,
                reason: bulkReason,
                eSignPassword: bulkESignPassword,
              }),
            });

            return {
              ...report,
              ...updated,
              status: updated.status ?? nextStatus,
              reportNumber: updated.reportNumber ?? report.reportNumber,
              version:
                typeof updated.version === "number"
                  ? updated.version
                  : (report.version ?? 0) + 1,
            } as Report;
          }),
        );

        updatedReports.push(...batchResults);
      }

      const updatedMap = new Map(updatedReports.map((r) => [r.id, r]));

      setReports((prev) =>
        prev.map((r) =>
          updatedMap.has(r.id)
            ? {
                ...r,
                ...updatedMap.get(r.id)!,
              }
            : r,
        ),
      );

      toast.success(`Updated ${reportsToChange.length} report(s)`);

      // reset
      setBulkChangeReports([]);
      setBulkNewStatus("");
      setBulkReason("");
      setBulkESignPassword("");
      setBulkESignError("");
      setSelectedIds([]);
      setSelectedReportsById({});

      setRefreshKey((x) => x + 1);
    } catch (err: any) {
      const backendMsg =
        err?.message ||
        err?.response?.data?.message ||
        err?.error ||
        err?.toString() ||
        "";

      if (backendMsg.toLowerCase().includes("electronic")) {
        setBulkESignError("❌ Invalid e-signature password. Please try again.");
      } else if (backendMsg.toLowerCase().includes("reason")) {
        setBulkESignError("⚠️ Please provide a valid reason for this change.");
      } else {
        setBulkESignError("⚠️ Something went wrong while changing status.");
        console.error("Bulk status change error:", err);
      }
    } finally {
      setBulkSaving(false);
    }
  }

  useEffect(() => {
    const close = () => setBulkMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  const ENABLE_BULK_STATUS = false;

  useEffect(() => {
    try {
      localStorage.setItem(
        FILTER_STORAGE_KEY,
        JSON.stringify({
          formFilter,
          statusFilter,
          searchClient,
          searchReport,
          searchText,
          datePreset,
          dateFrom,
          dateTo,
          numberRangeType,
          formNoFrom,
          formNoTo,
          reportNoFrom,
          reportNoTo,
          perPage,
          page,
          dateField,
          sortOrder,
        }),
      );
    } catch {
      // ignore
    }
  }, [
    FILTER_STORAGE_KEY,
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    searchText,
    datePreset,
    dateFrom,
    dateTo,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    perPage,
    page,
    dateField,
    sortOrder,
  ]);

  function getTargetsForAction(clicked: Report): Report[] {
    const selected = selectedReportObjects;

    if (!selected.length) return [clicked];

    const clickedInsideSelection = selected.some((r) => r.id === clicked.id);

    if (!clickedInsideSelection) return [clicked];

    return selected.map((r) =>
      r.id === clicked.id
        ? {
            ...r,
            ...clicked,
            status: clicked.status,
            reportNumber: clicked.reportNumber ?? r.reportNumber,
            version:
              typeof clicked.version === "number" ? clicked.version : r.version,
          }
        : r,
    );
  }

  function canUpdateAnyReport(r: Report, userObj?: any) {
    if (isInternalReport(r))
      return (
        ["QA", "ADMIN", "SYSTEMADMIN"].includes(userObj?.role || "") &&
        r.status !== "VOID"
      );
    if (r.formType === "STERILITY" || r.formType === "APE") {
      return canUpdateThisSterility(r, userObj);
    }

    if (r.formType === "CHEMISTRY_MIX" || r.formType === "COA") {
      return canUpdateThisChem(r, userObj);
    }

    return canUpdateThisMicro(r, userObj);
  }

  function openViewTarget(clicked: Report) {
    const targets = getTargetsForAction(clicked);

    if (targets.length <= 1) {
      setSelectedModalMode("VIEW");
      setSelectedViewPane(defaultViewPane());

      if (clicked.formType === "APE") {
        setApeReportTabs((prev) => ({
          ...prev,
          [clicked.id]: prev[clicked.id] ?? "APE_VALIDATION_REPORT",
        }));
      }

      setSelectedReport(clicked);
      return;
    }

    setSelectedReport(null);
    setSelectedModalMode("VIEW");
    setSelectedViewPane("REPORT");

    setWorkspaceLabSnapshots(targets.filter(isInternalReport));
    setWorkspaceCorrectionKinds([]);
    setWorkspaceIds(targets.map((r) => r.id));
    setWorkspaceMode("VIEW");
    setWorkspaceLayout("VERTICAL");
    setWorkspaceActiveId(clicked.id);
    setWorkspaceOpen(true);
  }

  function openUpdateTarget(clicked: Report) {
    const targets = getTargetsForAction(clicked).filter((r) =>
      canUpdateAnyReport(r, user),
    );

    if (!targets.length) {
      toast.error("No selected reports are available for update");
      return;
    }

    // ✅ IMPORTANT:
    // Normal Update must NEVER inherit a previous correction launch.
    setWorkspaceCorrectionKinds([]);

    // APE should open normal modal with APE Validation Report / APE Report tabs
    if (targets.length === 1 && targets[0].formType === "APE") {
      const target = targets[0];

      setWorkspaceOpen(false);
      setWorkspaceIds([]);
      setWorkspaceActiveId(null);
      setWorkspaceCorrectionKinds([]);

      setSelectedModalMode("UPDATE");
      setSelectedViewPane("REPORT");

      setApeReportTabs((prev) => ({
        ...prev,
        [target.id]: prev[target.id] ?? "APE_VALIDATION_REPORT",
      }));

      setSelectedReport(target);
      return;
    }

    setSelectedReport(null);
    setSelectedModalMode("UPDATE");
    setSelectedViewPane("REPORT");

    setWorkspaceLabSnapshots(targets.filter(isInternalReport));
    setWorkspaceIds(targets.map((r) => r.id));
    setWorkspaceMode("UPDATE");
    setWorkspaceLayout("VERTICAL");
    setWorkspaceActiveId(clicked.id);
    setWorkspaceOpen(true);
  }

  function handleWorkspaceReportChanged(updated: any) {
    if (!updated?.id) return;
    if (isInternalReport(updated)) {
      setWorkspaceLabSnapshots((prev) =>
        prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)),
      );
      if (
        updated.status === "CORRECTION_REQUESTED" ||
        updated.status === "CHANGE_REQUESTED"
      ) {
        setWorkspaceCorrectionKinds([]);
      }
      silentRefreshNextRef.current = true;
      setRefreshKey((x) => x + 1);
    }

    setReports((prev) =>
      prev.map((r) =>
        r.id === updated.id
          ? {
              ...r,
              ...updated,
              status: updated.status ?? r.status,
              reportNumber: updated.reportNumber ?? r.reportNumber,
              version:
                typeof updated.version === "number"
                  ? updated.version
                  : (r.version ?? 0) + 1,
            }
          : r,
      ),
    );

    setSelectedReportsById((prev) => {
      if (!prev[updated.id]) return prev;

      return {
        ...prev,
        [updated.id]: {
          ...prev[updated.id],
          ...updated,
          status: updated.status ?? prev[updated.id].status,
          reportNumber: updated.reportNumber ?? prev[updated.id].reportNumber,
          version:
            typeof updated.version === "number"
              ? updated.version
              : (prev[updated.id].version ?? 0) + 1,
        },
      };
    });

    setSelectedReport((prev) => {
      if (!prev) return prev;

      if (prev.id !== updated.id) return prev;

      return {
        ...prev,
        ...updated,
        status: updated.status ?? prev.status,
        reportNumber: updated.reportNumber ?? prev.reportNumber,
        version:
          typeof updated.version === "number"
            ? updated.version
            : (prev.version ?? 0) + 1,
      };
    });
  }

  const DASHBOARD_COLS = useMemo(() => {
    const map = new Map<string, { key: DashboardColKey; label: string }>();

    for (const c of COLS) {
      map.set(c.key, c as { key: DashboardColKey; label: string });
    }

    for (const c of ChemistryCOLS) {
      map.set(c.key, c as { key: DashboardColKey; label: string });
    }

    return Array.from(map.values());
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(COL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DashboardColKey[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSelectedCols(parsed);
        }
      }
    } catch {
      // ignore
    } finally {
      setColsHydrated(true);
    }
  }, [COL_STORAGE_KEY]);

  useEffect(() => {
    if (!colsHydrated) return;
    try {
      localStorage.setItem(COL_STORAGE_KEY, JSON.stringify(selectedCols));
    } catch {
      // ignore
    }
  }, [COL_STORAGE_KEY, colsHydrated, selectedCols]);

  useEffect(() => {
    if (!PIN_STORAGE_KEY) {
      setPinsHydrated(true);
      return;
    }

    try {
      const raw = localStorage.getItem(PIN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        if (Array.isArray(parsed)) {
          setPinnedIds(parsed);
        }
      }
    } catch {
      // ignore
    } finally {
      setPinsHydrated(true);
    }
  }, [PIN_STORAGE_KEY]);

  useEffect(() => {
    if (!PIN_STORAGE_KEY) return;
    if (!pinsHydrated) return;
    localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(pinnedIds));
  }, [PIN_STORAGE_KEY, pinsHydrated, pinnedIds]);

  const isPinned = (id: string) => pinnedIds.includes(id);

  const togglePin = (id: string) => {
    setPinnedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev],
    );
  };

  function discardCorrectionPriority(reportId: string) {
    const ok = window.confirm(
      "Remove this correction from priority?\n\n" +
        "The correction will NOT be resolved or deleted. " +
        "The report will remain on your dashboard.",
    );

    if (!ok) return;

    setDiscardedCorrectionIds((prev) => {
      if (prev.includes(reportId)) return prev;

      return [...prev, reportId];
    });
  }

  useEffect(() => {
    if (!colOpen) return;

    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-col-dropdown]")) setColOpen(false);
    };

    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [colOpen]);

  function getCellValue(r: Report, key: DashboardColKey) {
    switch (key) {
      case "reportNumber":
        return displayReportNo(r);

      case "formNumber":
        return r.formNumber || "-";

      case "client":
        return r.client || "-";

      case "formType":
        return niceFormType(r.formType);

      case "dateSent":
        return formatDate(r.dateSent);
      case "dateTested":
        return formatDate(r.dateTested ?? null);

      case "dateReceived":
        return formatDate(r.dateReceived ?? null);

      case "manufactureDate":
        return formatDate(r.manufactureDate ?? null);

      case "createdAt":
        return formatDate(r.createdAt ?? null);

      case "updatedAt":
        return formatDate(r.updatedAt ?? null);

      case "actives": {
        const list =
          typeof r.actives === "string"
            ? r.actives
            : Array.isArray(r.actives)
              ? r.actives.join(", ")
              : "-";
        return list || "-";
      }

      default: {
        const v = (r as any)[key];
        return v == null || v === "" ? "-" : String(v);
      }
    }
  }

  const toggleCol = (key: DashboardColKey) => {
    setSelectedCols((prev) => {
      const exists = prev.includes(key);
      if (exists) return prev.filter((k) => k !== key);
      return [...prev, key];
    });
  };

  function getApeReportTab(parentId: string): ApeReportTab {
    return apeReportTabs[parentId] ?? "APE_VALIDATION_REPORT";
  }

  function setApeReportTab(parentId: string, tab: ApeReportTab) {
    setApeReportTabs((prev) => ({
      ...prev,
      [parentId]: tab,
    }));
  }

  function apeChildKey(parentId: string, reportType: ApeReportTab) {
    return `${parentId}:${reportType}`;
  }

  function makeApeChildReport(parent: Report, reportType: ApeReportTab) {
    const key = apeChildKey(parent.id, reportType);
    const saved = apeChildReports[key];

    if (saved) {
      return {
        ...parent,
        ...saved,

        // child identity
        id: saved.id,
        reportType,
        parentReportId: parent.id,

        // Preserve the real parent APE identifiers after spreading child data.
        parentFormNumber: parent.formNumber,
        parentReportNumber: parent.reportNumber,

        // ✅ parent workflow source
        parentStatus: parent.status,
        workflowStatus: parent.status,
        parentVersion: parent.version ?? 0,

        // keep child info separately
        childStatus: saved.status,
        childVersion: saved.version,

        // ✅ child screen should use parent status
        status: parent.status,
      };
    }

    return {
      ...parent,
      id: null,
      parentReportId: parent.id,
      reportType,

      // Preserve the real parent APE identifiers.
      parentFormNumber: parent.formNumber,
      parentReportNumber: parent.reportNumber,

      // ✅ parent workflow source
      parentStatus: parent.status,
      workflowStatus: parent.status,
      parentVersion: parent.version ?? 0,

      childStatus: "DRAFT",
      childVersion: 0,

      // ✅ start child screen from parent status
      status: parent.status || "UNDER_TESTING_REVIEW",

      reportNumber: "",
      formType: undefined,

      clientCode:
        parent.clientCode ||
        String(parent.formNumber || "").split("-")[0] ||
        "",
      dateSent: parent.dateSent ?? "",
      typeOfTest: parent.typeOfTest ?? "APE",
      sampleType: parent.sampleType ?? "",
      formulaNo: parent.formulaNo ?? "",
      description: parent.description ?? "",
      lotNo: parent.lotNo ?? "",
      manufactureDate: parent.manufactureDate ?? "",
      testSopNo: (parent as any).testSopNo ?? "",
      testReference: (parent as any).testReference ?? "USP <51> CURRENT",
      dateTested: parent.dateTested ?? "",
      dateCompleted: (parent as any).dateCompleted ?? "",
    };
  }

  function handleApeChildSaved(
    parent: Report,
    reportType: ApeReportTab,
    updated: any,
  ) {
    const key = apeChildKey(parent.id, reportType);
    const base = makeApeChildReport(parent, reportType);

    setApeChildReports((prev) => ({
      ...prev,
      [key]: {
        ...base,
        ...updated,

        id: updated?.id ?? base.id,
        reportType,
        parentReportId: parent.id,

        // Preserve the real parent APE identifiers after spreading updated child data.
        parentFormNumber: parent.formNumber,
        parentReportNumber: parent.reportNumber,

        // ✅ parent workflow status remains source of truth
        parentStatus: parent.status,
        workflowStatus: parent.status,
        parentVersion: parent.version ?? 0,
        status: parent.status,

        // child saved status/version stored separately
        childStatus: updated?.status,
        childVersion: updated?.version,
      },
    }));
  }

  function handleApeParentStatusChanged(parent: Report, updated: any) {
    const nextStatus = updated?.status ?? parent.status;

    const nextVersion =
      typeof updated?.version === "number"
        ? updated.version
        : (parent.version ?? 0) + 1;

    const mergedParent: Report = {
      ...parent,
      ...updated,
      id: parent.id,
      status: nextStatus,
      version: nextVersion,
      reportNumber: updated?.reportNumber ?? parent.reportNumber,
    };

    setReports((prev) =>
      prev.map((r) =>
        r.id === parent.id
          ? {
              ...r,
              ...mergedParent,
            }
          : r,
      ),
    );

    setSelectedReport((prev) =>
      prev?.id === parent.id
        ? {
            ...prev,
            ...mergedParent,
          }
        : prev,
    );

    // Add this only if this dashboard has selectedReportsById state
    setSelectedReportsById?.((prev: any) => {
      if (!prev[parent.id]) return prev;

      return {
        ...prev,
        [parent.id]: {
          ...prev[parent.id],
          ...mergedParent,
        },
      };
    });

    // ✅ update both child tabs with same parent status
    setApeChildReports((prev) => {
      const next = { ...prev };

      (["APE_VALIDATION_REPORT", "APE_REPORT"] as ApeReportTab[]).forEach(
        (reportType) => {
          const key = apeChildKey(parent.id, reportType);

          if (next[key]) {
            next[key] = {
              ...next[key],
              parentStatus: nextStatus,
              workflowStatus: nextStatus,
              parentVersion: nextVersion,
              status: nextStatus,
            };
          }
        },
      );

      return next;
    });
  }

  function isBlankApeValue(value: unknown) {
    return value === null || value === undefined || String(value).trim() === "";
  }

  function addApeMissing(missing: string[], label: string, value: unknown) {
    if (isBlankApeValue(value)) missing.push(label);
  }

  function requiresBothApeChildReports(targetStatus: string) {
    const s = String(targetStatus).toUpperCase();

    // Only block forward/approval statuses. Hold, rejection, correction,
    // void, and draft-style statuses must stay available for fixes.
    return (
      s === "UNDER_QA_REVIEW" ||
      s === "UNDER_ADMIN_REVIEW" ||
      s === "UNDER_CLIENT_REVIEW" ||
      s === "APPROVED" ||
      s === "LOCKED"
    );
  }

  function requiresApeReviewedSignature(targetStatus: string) {
    const s = String(targetStatus).toUpperCase();

    return (
      s === "UNDER_CLIENT_REVIEW" ||
      s === "UNDER_ADMIN_REVIEW" ||
      s === "APPROVED" ||
      s === "LOCKED"
    );
  }

  function getMissingApeValidationFields(child: any, targetStatus: string) {
    const missing: string[] = [];

    if (!child?.id) {
      missing.push("APE Validation Report must be saved");
    }

    addApeMissing(missing, "APE Validation Report - Client", child?.client);
    addApeMissing(
      missing,
      "APE Validation Report - Date Sent",
      child?.dateSent,
    );
    addApeMissing(
      missing,
      "APE Validation Report - Type of Test",
      child?.typeOfTest,
    );
    addApeMissing(
      missing,
      "APE Validation Report - Sample Type",
      child?.sampleType,
    );
    addApeMissing(
      missing,
      "APE Validation Report - Formula #",
      child?.formulaNo,
    );
    addApeMissing(
      missing,
      "APE Validation Report - Description",
      child?.description,
    );
    addApeMissing(missing, "APE Validation Report - Lot #", child?.lotNo);
    addApeMissing(
      missing,
      "APE Validation Report - Test SOP #",
      child?.testSopNo,
    );
    addApeMissing(
      missing,
      "APE Validation Report - Test Reference",
      child?.testReference,
    );
    addApeMissing(
      missing,
      "APE Validation Report - Date Tested",
      child?.dateTested,
    );
    addApeMissing(
      missing,
      "APE Validation Report - Date Completed",
      child?.dateCompleted,
    );

    const sections = Array.isArray(child?.validationSections)
      ? child.validationSections
      : [];

    if (!sections.length) {
      missing.push("APE Validation Report - Validation table");
    }

    sections.forEach((section: any) => {
      const rows = Array.isArray(section?.rows) ? section.rows : [];

      if (!rows.length) {
        missing.push(
          `APE Validation Report - ${section?.title || section?.key || "section"} rows`,
        );
      }

      rows.forEach((row: any) => {
        const labelPrefix = `${section?.title || section?.key || "Validation"} - ${
          row?.organism || "Organism"
        }`;

        addApeMissing(
          missing,
          `APE Validation Report - ${labelPrefix} Control`,
          row?.control,
        );
        addApeMissing(
          missing,
          `APE Validation Report - ${labelPrefix} Avg CFU for Test Sample`,
          row?.avgCfuForTestSample,
        );
      });
    });

    if (requiresApeReviewedSignature(targetStatus)) {
      addApeMissing(
        missing,
        "APE Validation Report - Reviewed By",
        child?.reviewedBy,
      );
      addApeMissing(
        missing,
        "APE Validation Report - Reviewed Date",
        child?.reviewedDate,
      );
    }

    return missing;
  }

  function getMissingApeReportFields(child: any, targetStatus: string) {
    const missing: string[] = [];

    if (!child?.id) {
      missing.push("APE Report must be saved");
    }

    addApeMissing(missing, "APE Report - Client", child?.client);
    addApeMissing(missing, "APE Report - Date Sent", child?.dateSent);
    addApeMissing(missing, "APE Report - Type of Test", child?.typeOfTest);
    addApeMissing(missing, "APE Report - Sample Type", child?.sampleType);
    addApeMissing(missing, "APE Report - Formula #", child?.formulaNo);
    addApeMissing(missing, "APE Report - Description", child?.description);
    addApeMissing(missing, "APE Report - Lot #", child?.lotNo);
    addApeMissing(missing, "APE Report - Test SOP #", child?.testSopNo);
    addApeMissing(missing, "APE Report - Test Reference", child?.testReference);
    addApeMissing(missing, "APE Report - Date Tested", child?.dateTested);
    addApeMissing(missing, "APE Report - Date Completed", child?.dateCompleted);

    const sections = Array.isArray(child?.apeReportSections)
      ? child.apeReportSections
      : [];

    if (!sections.length) {
      missing.push("APE Report - Results table");
    }

    sections.forEach((section: any) => {
      const rows = Array.isArray(section?.rows) ? section.rows : [];

      if (!rows.length) {
        missing.push(
          `APE Report - ${section?.dayLabel || section?.key || "section"} rows`,
        );
      }

      rows.forEach((row: any) => {
        const labelPrefix = `${section?.dayLabel || section?.key || "Day"} - ${
          row?.organism || "Organism"
        }`;

        addApeMissing(
          missing,
          `APE Report - ${labelPrefix} Control Growth`,
          row?.controlGrowth,
        );
        addApeMissing(
          missing,
          `APE Report - ${labelPrefix} Sample Growth`,
          row?.sampleGrowth,
        );
        addApeMissing(
          missing,
          `APE Report - ${labelPrefix} % Decrease`,
          row?.decrease,
        );
        addApeMissing(
          missing,
          section?.key === "DAY_0"
            ? `APE Report - ${labelPrefix} Innoculum Level`
            : `APE Report - ${labelPrefix} Log Reduction`,
          row?.innoculumLevel,
        );
      });
    });

    if (requiresApeReviewedSignature(targetStatus)) {
      addApeMissing(missing, "APE Report - Reviewed By", child?.reviewedBy);
      addApeMissing(missing, "APE Report - Reviewed Date", child?.reviewedDate);
    }

    return missing;
  }

  async function fetchLatestApeChildReport(
    parentId: string,
    reportType: ApeReportTab,
  ) {
    try {
      const child = await api<any>(
        `/reports/ape-child/by-parent?parentReportId=${encodeURIComponent(
          parentId,
        )}&reportType=${reportType}`,
      );

      return child?.id ? child : null;
    } catch {
      return null;
    }
  }

  async function validateBothApeChildReportsBeforeStatusChange(
    parent: Report,
    targetStatus: string,
    currentChild?: any,
  ) {
    if (!requiresBothApeChildReports(targetStatus)) {
      return true;
    }

    const validationChildBase = makeApeChildReport(
      parent,
      "APE_VALIDATION_REPORT",
    );
    const apeChildBase = makeApeChildReport(parent, "APE_REPORT");

    const [latestValidation, latestApeReport] = await Promise.all([
      fetchLatestApeChildReport(parent.id, "APE_VALIDATION_REPORT"),
      fetchLatestApeChildReport(parent.id, "APE_REPORT"),
    ]);

    if (latestValidation?.id || latestApeReport?.id) {
      setApeChildReports((prev) => {
        const next = { ...prev };

        if (latestValidation?.id) {
          next[apeChildKey(parent.id, "APE_VALIDATION_REPORT")] = {
            ...parent,
            ...latestValidation,
            reportType: "APE_VALIDATION_REPORT",
            parentReportId: parent.id,
            parentFormNumber: parent.formNumber,
            parentReportNumber: parent.reportNumber,
            parentStatus: parent.status,
            workflowStatus: parent.status,
            parentVersion: parent.version ?? 0,
            childStatus: latestValidation.status,
            childVersion: latestValidation.version,
            status: parent.status,
            clientCode:
              latestValidation.clientCode ||
              parent.clientCode ||
              String(parent.formNumber || "").split("-")[0] ||
              "",
          };
        }

        if (latestApeReport?.id) {
          next[apeChildKey(parent.id, "APE_REPORT")] = {
            ...parent,
            ...latestApeReport,
            reportType: "APE_REPORT",
            parentReportId: parent.id,
            parentFormNumber: parent.formNumber,
            parentReportNumber: parent.reportNumber,
            parentStatus: parent.status,
            workflowStatus: parent.status,
            parentVersion: parent.version ?? 0,
            childStatus: latestApeReport.status,
            childVersion: latestApeReport.version,
            status: parent.status,
            clientCode:
              latestApeReport.clientCode ||
              parent.clientCode ||
              String(parent.formNumber || "").split("-")[0] ||
              "",
          };
        }

        return next;
      });
    }

    const validationChild =
      currentChild?.reportType === "APE_VALIDATION_REPORT"
        ? { ...validationChildBase, ...latestValidation, ...currentChild }
        : { ...validationChildBase, ...latestValidation };

    const apeChild =
      currentChild?.reportType === "APE_REPORT"
        ? { ...apeChildBase, ...latestApeReport, ...currentChild }
        : { ...apeChildBase, ...latestApeReport };

    const validationMissing = getMissingApeValidationFields(
      validationChild,
      targetStatus,
    );
    const apeReportMissing = getMissingApeReportFields(apeChild, targetStatus);
    const missing = [...validationMissing, ...apeReportMissing];

    if (!missing.length) return true;

    const firstInvalidTab =
      validationMissing.length > 0 ? "APE_VALIDATION_REPORT" : "APE_REPORT";

    setApeReportTab(parent.id, firstInvalidTab);

    toast(
      `Warning: Please complete both APE Validation Report and APE Report before changing status to ${niceStatus(
        targetStatus,
      )}.`,
      {
        icon: "⚠️",
        duration: 5000,
        style: {
          border: "1px solid #f59e0b",
          background: "#fffbeb",
          color: "#92400e",
        },
      },
    );

    return false;
  }

  function renderApeReportTabs(parent: Report, readOnly = false) {
    const activeTab = getApeReportTab(parent.id);

    const validationChild = makeApeChildReport(parent, "APE_VALIDATION_REPORT");

    const apeChild = makeApeChildReport(parent, "APE_REPORT");

    const beforeParentStatusChange = (
      targetStatus: string,
      currentChild?: any,
    ) =>
      validateBothApeChildReportsBeforeStatusChange(
        parent,
        targetStatus,
        currentChild,
      );

    const tabClass = (tab: ApeReportTab) =>
      classNames(
        "rounded-lg px-3 py-1.5 text-sm font-semibold border transition",
        activeTab === tab
          ? "bg-slate-900 text-white border-slate-900"
          : "bg-white text-slate-700 hover:bg-slate-50",
      );

    return (
      <div>
        <div className="no-print mb-4 rounded-xl border bg-white px-3 py-2 mx-auto">
          <div className="flex flex-wrap gap-2 justify-center">
            <button
              type="button"
              className={tabClass("APE_VALIDATION_REPORT")}
              onClick={() =>
                setApeReportTab(parent.id, "APE_VALIDATION_REPORT")
              }
            >
              APE Validation Report
            </button>

            <button
              type="button"
              className={tabClass("APE_REPORT")}
              onClick={() => setApeReportTab(parent.id, "APE_REPORT")}
            >
              APE Report
            </button>
          </div>
        </div>

        {activeTab === "APE_VALIDATION_REPORT" &&
          (readOnly ? (
            <ApeValidationReportView
              key={
                validationChild.id ?? `${parent.id}:APE_VALIDATION_REPORT:view`
              }
              report={validationChild}
              embedded={true}
              pageMode="VIEW"
              forcePageReadOnly={true}
              hideTopActions={true}
              hideBottomActions={true}
              onClose={() => {}}
            />
          ) : (
            <ApeValidationReport
              key={
                validationChild.id ??
                `${parent.id}:APE_VALIDATION_REPORT:update`
              }
              report={validationChild}
              embedded={true}
              pageMode="UPDATE"
              forcePageReadOnly={false}
              hideTopActions={false}
              hideBottomActions={false}
              onClose={() => {}}
              onSaved={(updated) =>
                handleApeChildSaved(parent, "APE_VALIDATION_REPORT", updated)
              }
              onStatusChanged={(updated) =>
                handleApeParentStatusChanged(parent, updated)
              }
              beforeParentStatusChange={beforeParentStatusChange}
            />
          ))}

        {activeTab === "APE_REPORT" &&
          (readOnly ? (
            <ApeReportView
              key={apeChild.id ?? `${parent.id}:APE_REPORT:view`}
              report={apeChild}
              embedded={true}
              pageMode="VIEW"
              forcePageReadOnly={true}
              hideTopActions={true}
              hideBottomActions={true}
              onClose={() => {}}
            />
          ) : (
            <ApeReport
              key={apeChild.id ?? `${parent.id}:APE_REPORT:update`}
              report={apeChild}
              embedded={true}
              pageMode="UPDATE"
              forcePageReadOnly={false}
              hideTopActions={false}
              hideBottomActions={false}
              onClose={() => {}}
              onSaved={(updated) =>
                handleApeChildSaved(parent, "APE_REPORT", updated)
              }
              onStatusChanged={(updated) =>
                handleApeParentStatusChanged(parent, updated)
              }
              beforeParentStatusChange={beforeParentStatusChange}
            />
          ))}
      </div>
    );
  }

  function renderSelectedApeBody(report: Report) {
    if (selectedModalMode === "UPDATE") {
      return renderApeReportTabs(report, false);
    }

    if (selectedViewPane === "FORM") {
      return (
        <ApeReportFormView
          report={report as any}
          onClose={() => setSelectedReport(null)}
          showSwitcher={false}
          pane="FORM"
          onPaneChange={setSelectedViewPane}
        />
      );
    }

    if (selectedViewPane === "ATTACHMENTS") {
      return (
        <ApeReportFormView
          report={report as any}
          onClose={() => setSelectedReport(null)}
          showSwitcher={false}
          pane="ATTACHMENTS"
          onPaneChange={setSelectedViewPane}
        />
      );
    }

    return renderApeReportTabs(report, true);
  }

  // Load saved APE Validation Report / APE Report after reload
  useEffect(() => {
    const currentParent = selectedReport;

    if (!currentParent || currentParent.formType !== "APE") return;

    const parent: Report = currentParent;
    const parentId = parent.id;

    let cancelled = false;

    async function loadSavedApeChildReports() {
      try {
        const [validationReport, apeReport] = await Promise.all([
          api<any>(
            `/reports/ape-child/by-parent?parentReportId=${encodeURIComponent(
              parentId,
            )}&reportType=APE_VALIDATION_REPORT`,
          ),
          api<any>(
            `/reports/ape-child/by-parent?parentReportId=${encodeURIComponent(
              parentId,
            )}&reportType=APE_REPORT`,
          ),
        ]);

        if (cancelled) return;

        setApeChildReports((prev) => {
          const next = { ...prev };

          if (validationReport?.id) {
            next[`${parentId}:APE_VALIDATION_REPORT`] = {
              ...parent,
              ...validationReport,
              reportType: "APE_VALIDATION_REPORT",
              parentReportId: parentId,
              parentFormNumber: parent.formNumber,
              parentReportNumber: parent.reportNumber,
              clientCode:
                validationReport.clientCode ||
                parent.clientCode ||
                String(parent.formNumber || "").split("-")[0] ||
                "",
            };
          }

          if (apeReport?.id) {
            next[`${parentId}:APE_REPORT`] = {
              ...parent,
              ...apeReport,
              reportType: "APE_REPORT",
              parentReportId: parentId,
              parentFormNumber: parent.formNumber,
              parentReportNumber: parent.reportNumber,
              clientCode:
                apeReport.clientCode ||
                parent.clientCode ||
                String(parent.formNumber || "").split("-")[0] ||
                "",
            };
          }

          return next;
        });
      } catch (e) {
        console.error("Failed to load saved APE child reports", e);
      }
    }

    loadSavedApeChildReports();

    return () => {
      cancelled = true;
    };
  }, [selectedReport?.id, selectedReport?.formType]);

  if (!colsHydrated || !pinsHydrated || !correctionDiscardHydrated) {
    return <div className="p-6 text-slate-500">Loading dashboard…</div>;
  }

  function openSelectedForCorrection(kinds: CorrectionLaunchKind[]) {
    const selected = selectedReportObjects;

    if (!selected.length) return;
    if (selected.some(isInternalReport)) {
      if (selected.length !== 1) {
        toast.error("Select one SYS or ID report for correction.");
        return;
      }
      const r = selected[0];
      if (!LAB_REQUEST_STATUSES.has(String(r.status))) {
        toast.error("Correction is not allowed in this status");
        return;
      }
      // The standalone edit routes may exclude QA. Open the existing QA workspace instead.
      // The shared SYS/ID viewer reads the correction launch from the query string.
      const sp = new URLSearchParams(searchParams);
      sp.set("correction", kinds[0]);
      setSearchParams(sp, { replace: true });
      setSelectedReport(null);
      setWorkspaceLabSnapshots([r]);
      setWorkspaceCorrectionKinds(kinds);
      setWorkspaceIds([r.id]);
      setWorkspaceMode("UPDATE");
      setWorkspaceLayout("VERTICAL");
      setWorkspaceActiveId(r.id);
      setWorkspaceOpen(true);
      return;
    }

    const hasBlockedStatus = selected.some((r) =>
      isCorrectionFlowStatus(String(r.status)),
    );

    if (hasBlockedStatus) {
      toast.error(
        "Correction is not allowed for reports already in correction/change workflow",
      );
      return;
    }

    if (selected.length === 1) {
      const r = selected[0];
      const slug = formTypeToSlug[(r.formType ?? "").trim()] || "micro-mix";
      const returnTo = location.pathname + location.search;

      const navState = {
        correctionLaunch: true,
        correctionKinds: kinds,
      };

      if (r.formType === "CHEMISTRY_MIX" || r.formType === "COA") {
        navigate(
          `/chemistry-reports/${slug}/${r.id}?returnTo=${encodeURIComponent(returnTo)}`,
          { state: navState },
        );
      } else {
        navigate(
          `/reports/${slug}/${r.id}?returnTo=${encodeURIComponent(returnTo)}`,
          { state: navState },
        );
      }
      return;
    }

    setWorkspaceIds(selected.map((r) => r.id));
    setWorkspaceMode("UPDATE"); // ✅ still UPDATE only
    setWorkspaceLayout("VERTICAL");
    setWorkspaceActiveId(selected[0].id);
    setWorkspaceCorrectionKinds(kinds);
    setWorkspaceOpen(true);
  }

  function clearCorrectionCloseTimer() {
    if (correctionCloseTimerRef.current != null) {
      window.clearTimeout(correctionCloseTimerRef.current);
      correctionCloseTimerRef.current = null;
    }
  }

  function openCorrectionMenu() {
    clearCorrectionCloseTimer();

    if (!selectedIds.length || !correctionBtnRef.current) return;

    const r = correctionBtnRef.current.getBoundingClientRect();
    setCorrectionMenuPos({
      top: r.bottom + 8,
      left: r.right - 220,
    });
    setCorrectionMenuOpen(true);
  }

  function scheduleCloseCorrectionMenu() {
    clearCorrectionCloseTimer();
    correctionCloseTimerRef.current = window.setTimeout(() => {
      setCorrectionMenuOpen(false);
      correctionCloseTimerRef.current = null;
    }, 180);
  }

  function closeCorrectionMenu() {
    clearCorrectionCloseTimer();
    setCorrectionMenuOpen(false);
  }

  function isCorrectionFlowStatus(status: string) {
    const s = String(status).toUpperCase();

    return (
      s.includes("CORRECTION") ||
      s.includes("CHANGE_REQUESTED") ||
      s.includes("UNDER_CHANGE_UPDATE") ||
      s.includes("VOID") ||
      s.includes("LOCKED") ||
      s.includes("DRAFT") ||
      s.includes("UNDER_DRAFT_REVIEW")
    );
  }

  function isCorrectionPriorityStatus(status: string) {
    return [
      "CORRECTION_REQUESTED",
      "UNDER_CORRECTION_UPDATE",
      "CHANGE_REQUESTED",
      "UNDER_CHANGE_UPDATE",
    ].includes(String(status));
  }
  const selectedHasCorrectionLockedStatus = selectedReportObjects.some((r) =>
    isInternalReport(r)
      ? !LAB_REQUEST_STATUSES.has(String(r.status)) ||
        selectedReportObjects.length !== 1
      : isCorrectionFlowStatus(String(r.status)),
  );

  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

  return (
    <div className="p-6">
      {/* -----------------------------
          PRINT PORTAL (bulk + single)
         ----------------------------- */}
      {(isBulkPrinting || !!singlePrintJob || !!apeSinglePrintJob) &&
        createPortal(
          <>
            <style>
              {`
    @media print {
      body > *:not(#bulk-print-root) { display: none !important; }
      #bulk-print-root { display: block !important; position: absolute; inset: 0; background: white; }
      @page { size: A4 portrait; margin: 8mm 10mm 10mm 10mm; }

      #bulk-print-root .sheet {
        width: 100% !important;
        max-width: 100% !important;
        margin: 0 !important;
        box-shadow: none !important;
        border: none !important;
        padding: 0 !important;

        display: flex !important;
        flex-direction: column !important;
        min-height: 279mm !important;
      }

      #bulk-print-root .print-footer {
        margin-top: auto !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }

      #bulk-print-root .report-page {
        break-inside: avoid-page;
        page-break-inside: avoid;
        min-height: 279mm !important;
      }

      #bulk-print-root.ape-child-print-root .sheet {
  min-height: auto !important;
  height: auto !important;
  max-width: 100% !important;
  margin: 0 auto !important;
}

#bulk-print-root.ape-child-print-root .report-page {
  min-height: auto !important;
  height: auto !important;
  break-inside: auto !important;
  page-break-inside: auto !important;
}

      #bulk-print-root .report-page + .report-page {
        break-before: page;
        page-break-before: always;
      }

      @supports (margin-trim: block) {
        @page { margin-trim: block; }
      }
    }
  `}
            </style>

            {apeSinglePrintJob ? (
              <ApeChildPrintArea
                report={apeSinglePrintJob.report}
                reportType={apeSinglePrintJob.reportType}
                onAfterPrint={() => {
                  setApeSinglePrintJob(null);
                  setPrintingSingle(false);
                }}
              />
            ) : (
              <BulkPrintAreaQA
                reports={
                  isBulkPrinting
                    ? selectedReportObjects
                    : [singlePrintJob!.report]
                }
                printPane={isBulkPrinting ? undefined : singlePrintJob!.pane}
                onAfterPrint={() => {
                  if (isBulkPrinting) setIsBulkPrinting(false);
                  if (singlePrintJob) setSinglePrintJob(null);
                  setPrintingBulk(false);
                  setPrintingSingle(false);
                }}
              />
            )}
          </>,
          document.body,
        )}

      {/* Header */}
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">QA Dashboard</h1>
          <p className="text-sm text-slate-500">
            Oversee all reports and manage status transitions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {ENABLE_BULK_STATUS && (
            <div className="relative">
              <button
                type="button"
                disabled={
                  !selectedIds.length ||
                  !selectedSameFamily ||
                  selectedHasInternal ||
                  printingBulk ||
                  bulkSaving
                }
                onClick={(e) => {
                  e.stopPropagation();
                  setBulkMenuOpen((o) => !o);
                }}
                className={classNames(
                  "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium shadow-sm disabled:opacity-60 disabled:cursor-not-allowed",
                  selectedIds.length &&
                    selectedSameFamily &&
                    !selectedHasInternal
                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                    : "bg-slate-200 text-slate-500",
                )}
                title={
                  !selectedIds.length
                    ? "Select reports first"
                    : selectedHasInternal
                      ? "Use Update for SYS and ID status actions"
                      : !selectedSameFamily
                        ? "Select same report type family only"
                        : "Bulk status change"
                }
              >
                ⚡ Bulk Status ({selectedIds.length})
              </button>

              {bulkMenuOpen && bulkStatusOptions.length > 0 && (
                <div className="absolute right-0 mt-2 w-64 rounded-xl border bg-white shadow-lg ring-1 ring-black/5 z-20">
                  <div className="max-h-80 overflow-auto py-1 text-sm">
                    {bulkStatusOptions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="flex w-full items-center px-3 py-2 hover:bg-slate-100 text-left"
                        onClick={() => {
                          setBulkMenuOpen(false);
                          setBulkChangeReports(selectedReportObjects);
                          setBulkNewStatus(s);
                          setBulkReason("");
                          setBulkESignPassword("");
                          setBulkESignError("");
                        }}
                      >
                        {niceStatus(s)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div
            className="relative"
            data-correction-menu
            onMouseEnter={() => {
              if (selectedIds.length && !selectedHasCorrectionLockedStatus) {
                openCorrectionMenu();
              }
            }}
            onMouseLeave={() => {
              scheduleCloseCorrectionMenu();
            }}
          >
            <button
              ref={correctionBtnRef}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!selectedIds.length || selectedHasCorrectionLockedStatus)
                  return;

                if (correctionMenuOpen) {
                  closeCorrectionMenu();
                } else {
                  openCorrectionMenu();
                }
              }}
              disabled={!selectedIds.length || printingBulk}
              className={classNames(
                "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium shadow-sm disabled:opacity-60 disabled:cursor-not-allowed",
                selectedIds.length && !selectedHasCorrectionLockedStatus
                  ? "bg-amber-600 text-white hover:bg-amber-700"
                  : "bg-slate-200 text-slate-500",
              )}
            >
              📝 Corrections ({selectedIds.length})
              <span className="text-xs">▾</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!voidableCount) return; // ✅ nothing to void
              setStatusModal({
                open: true,
                action: "VOID_SELECTED",
                reason: "",
                password: "",
                submitting: false,
                error: null,
              });
              setShowVoidPassword(false);
            }}
            disabled={!voidableCount || printingBulk}
            className={classNames(
              "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium shadow-sm disabled:opacity-60 disabled:cursor-not-allowed",
              voidableCount
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "bg-slate-200 text-slate-500", // ✅ not red anymore
            )}
            title={
              selectedHasInternal
                ? "Use Update to void SYS or ID reports"
                : allSelectedAreVoid
                  ? "All selected reports are already VOID"
                  : "Void selected reports"
            }
          >
            ⛔ Void ({voidableCount})
          </button>
          {/* ✅ Print selected */}
          <button
            type="button"
            onClick={handlePrintSelected}
            disabled={!selectedIds.length || printingBulk}
            className={classNames(
              "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium shadow-sm disabled:opacity-60 disabled:cursor-not-allowed",
              selectedIds.length
                ? "bg-indigo-600 text-white hover:bg-indigo-700"
                : "bg-slate-200 text-slate-500",
            )}
          >
            {printingBulk ? <Spinner /> : "🖨️"}
            {printingBulk
              ? "Preparing..."
              : `Print selected (${selectedIds.length})`}
          </button>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => {
              if (refreshing) return;
              setRefreshing(true);
              setRefreshKey((x) => x + 1);
            }}
            className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium shadow-sm hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
            aria-label="Refresh"
          >
            {refreshing ? <SpinnerDark /> : "↻"}
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* Form type tabs */}
      <div className="mb-4 border-b border-slate-200">
        <nav className="-mb-px flex gap-6 text-sm">
          {(
            [
              "ALL",
              "MICRO",
              "MICROWATER",
              "STERILITY",
              "APE",
              "SYS",
              "ID",
              "CHEMISTRY",
              "COA",
            ] as const
          ).map((ft) => {
            const isActive = formFilter === ft;
            return (
              <button
                key={ft}
                type="button"
                onClick={() => setFormFilter(ft)}
                className={classNames(
                  "pb-2 border-b-2 text-sm font-medium",
                  isActive
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300",
                )}
              >
                {ft === "ALL"
                  ? "All forms"
                  : ft === "MICRO"
                    ? "Micro"
                    : ft === "MICROWATER"
                      ? "Micro Water"
                      : ft === "STERILITY"
                        ? "Sterility"
                        : ft === "APE"
                          ? "APE"
                          : ft === "SYS" || ft === "ID"
                            ? ft
                            : ft === "COA"
                              ? "COA"
                              : "Chemistry"}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Controls */}
      <div className="mb-4 rounded-2xl border bg-white p-4 shadow-sm overflow-hidden">
        {/* Status chips */}
        <div
          ref={statusScrollerRef}
          className="flex items-center gap-2 overflow-x-auto pb-2 scroll-smooth"
        >
          {statusOptions.map((s) => (
            <button
              key={String(s)}
              ref={(el) => {
                statusChipRefs.current[String(s)] = el;
              }}
              onClick={() => setStatusFilter(s)}
              className={classNames(
                "whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ring-1 transition",
                statusFilter === s
                  ? "bg-blue-600 text-white ring-blue-600"
                  : "bg-slate-50 text-slate-700 hover:bg-slate-100 ring-slate-200",
              )}
              aria-pressed={statusFilter === s}
            >
              {niceStatus(String(s))}
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          {/* Status */}
          <select
            value={String(statusFilter)}
            onChange={(e) => setStatusFilter(e.target.value as DashboardStatus)}
            className={classNames(
              `w-[25rem] shrink-0 ${filterControlBase}`,
              activeInputClass(
                String(statusFilter) !==
                  String(DEFAULT_QA_FILTERS.statusFilter),
              ),
            )}
          >
            {statusOptions.map((s) => (
              <option key={String(s)} value={String(s)}>
                {niceStatus(String(s))}
              </option>
            ))}
          </select>

          {/* Global search */}
          <div className="relative flex-1 min-w-[260px]">
            <input
              placeholder="Search client, code, form #, report #, lot #, formula, description, status..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className={classNames(
                `w-full pr-9 ${filterControlBase}`,
                activeInputClass(searchText.trim() !== ""),
              )}
            />

            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                title="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          {/* Date preset + custom */}
          <div className="flex flex-wrap gap-3">
            <select
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as DatePreset)}
              className={classNames(
                `w-52 shrink-0 ${filterControlBase}`,
                activeInputClass(
                  datePreset !== DEFAULT_QA_FILTERS.datePreset ||
                    !!dateFrom ||
                    !!dateTo,
                ),
              )}
            >
              <option value="ALL">All dates</option>
              <option value="TODAY">Today</option>
              <option value="YESTERDAY">Yesterday</option>
              <option value="LAST_7_DAYS">Last 7 days</option>
              <option value="LAST_30_DAYS">Last 30 days</option>
              <option value="THIS_MONTH">This month</option>
              <option value="LAST_MONTH">Last month</option>
              <option value="THIS_YEAR">This year</option>
              <option value="LAST_YEAR">Last year</option>
              <option value="CUSTOM">Custom range</option>
            </select>

            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setDatePreset("CUSTOM");
              }}
              disabled={datePreset !== "CUSTOM"}
              className={classNames(
                `w-40 ${filterControlBase}`,
                activeInputClass(!!dateFrom),
                datePreset !== "CUSTOM" && "opacity-60 cursor-not-allowed",
              )}
            />

            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setDatePreset("CUSTOM");
              }}
              disabled={datePreset !== "CUSTOM"}
              className={classNames(
                `w-40 ${filterControlBase}`,
                activeInputClass(!!dateTo),
                datePreset !== "CUSTOM" && "opacity-60 cursor-not-allowed",
              )}
            />
          </div>

          {/* Number range */}
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={numberRangeType}
              onChange={(e) =>
                setNumberRangeType(e.target.value as "FORM" | "REPORT")
              }
              className={classNames(
                `w-32 ${filterControlBase}`,
                activeInputClass(
                  numberRangeType !== DEFAULT_QA_FILTERS.numberRangeType ||
                    !!formNoFrom ||
                    !!formNoTo ||
                    !!reportNoFrom ||
                    !!reportNoTo,
                ),
              )}
            >
              <option value="FORM">Forms</option>
              <option value="REPORT">Reports</option>
            </select>

            <input
              type="number"
              placeholder={`${numberRangeType === "FORM" ? "Form" : "Report"} # from`}
              value={numberRangeType === "FORM" ? formNoFrom : reportNoFrom}
              onChange={(e) => {
                if (numberRangeType === "FORM") {
                  setFormNoFrom(e.target.value);
                } else {
                  setReportNoFrom(e.target.value);
                }
              }}
              className={classNames(
                `w-36 ${filterControlBase}`,
                activeInputClass(
                  numberRangeType === "FORM"
                    ? formNoFrom.trim() !== ""
                    : reportNoFrom.trim() !== "",
                ),
              )}
            />

            <input
              type="number"
              placeholder={`${numberRangeType === "FORM" ? "Form" : "Report"} # to`}
              value={numberRangeType === "FORM" ? formNoTo : reportNoTo}
              onChange={(e) => {
                if (numberRangeType === "FORM") {
                  setFormNoTo(e.target.value);
                } else {
                  setReportNoTo(e.target.value);
                }
              }}
              className={classNames(
                `w-36 ${filterControlBase}`,
                activeInputClass(
                  numberRangeType === "FORM"
                    ? formNoTo.trim() !== ""
                    : reportNoTo.trim() !== "",
                ),
              )}
            />
          </div>

          {/* Sort field */}
          <select
            value={dateField}
            onChange={(e) => setDateField(e.target.value as any)}
            className={classNames(
              `w-44 ${filterControlBase}`,
              activeInputClass(dateField !== DEFAULT_QA_FILTERS.dateField),
            )}
          >
            <option value="dateSent">Date Sent</option>
            <option value="dateReceived">Date Received</option>
            <option value="dateTested">Date Tested</option>
            <option value="createdAt">Created At</option>
            <option value="updatedAt">Updated At</option>
          </select>

          <button
            type="button"
            onClick={() => setSortOrder((d) => (d === "asc" ? "desc" : "asc"))}
            className={classNames(
              "inline-flex h-10 min-w-[42px] items-center justify-center rounded-lg border px-3 text-sm transition hover:bg-slate-50",
              sortOrder !== "desc"
                ? "border-blue-500 bg-blue-50 text-blue-700 ring-2 ring-blue-300 shadow-sm"
                : "bg-white ring-1 ring-inset ring-slate-200",
            )}
            title={sortOrder === "asc" ? "Ascending" : "Descending"}
          >
            {sortOrder === "asc" ? "↑" : "↓"}
          </button>

          {/* Clear */}
          <button
            type="button"
            onClick={clearFilters}
            disabled={!hasActiveFilters}
            className={classNames(
              "ml-auto inline-flex h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium shadow-sm transition",
              hasActiveFilters
                ? "bg-rose-600 text-white hover:bg-rose-700 ring-2 ring-rose-300"
                : "border bg-slate-100 text-slate-400 cursor-not-allowed",
            )}
            title={hasActiveFilters ? "Clear filters" : "No filters applied"}
          >
            ✕ Clear
          </button>
        </div>

        {activeFilterChips.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Active filters:
            </span>

            {activeFilterChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex max-w-[320px] items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700 shadow-sm"
              >
                <span className="truncate">{chip.label}</span>

                <button
                  type="button"
                  onClick={chip.onClear}
                  className="ml-1 shrink-0 rounded-full px-1 text-blue-500 hover:bg-blue-100 hover:text-blue-800"
                  title={`Remove ${chip.label}`}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Table */}
      <div className="rounded-2xl border bg-white shadow-sm flex flex-col">
        {error && (
          <div className="border-b bg-rose-50 p-3 text-sm text-rose-700">
            {error}
          </div>
        )}
        <div className="min-h-0">
          <div className="max-h-[60vh] overflow-auto scrollbar-thin">
            <table className="min-w-max w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-30 bg-slate-50">
                <tr className="text-left text-slate-600">
                  <th className="bg-slate-50 px-3 py-3 font-medium w-6 whitespace-nowrap text-center"></th>
                  {/* ✅ selection column */}
                  <th className="bg-slate-50 px-4 py-3 font-medium w-10 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={allOnPageSelectedNow}
                      onChange={toggleSelectPage}
                    />
                  </th>

                  {selectedCols.map((k) => (
                    <th
                      key={k}
                      className="bg-slate-50 px-4 py-3 font-medium whitespace-nowrap"
                    >
                      {DASHBOARD_COLS.find((c) => c.key === k)?.label ?? k}
                    </th>
                  ))}
                  <th className="bg-slate-50 px-4 py-3 font-medium whitespace-nowrap">
                    Status
                  </th>
                  <th className="sticky right-0 z-20 px-4 py-3 font-medium bg-slate-50 shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.12)]">
                    <div className="flex items-center justify-between gap-2">
                      <span>Actions</span>

                      <div className="relative" data-col-dropdown>
                        <button
                          ref={colBtnRef}
                          type="button"
                          onClick={() => {
                            setColOpen((v) => {
                              const next = !v;
                              if (next && colBtnRef.current) {
                                const r =
                                  colBtnRef.current.getBoundingClientRect();
                                setColPos({
                                  top: r.bottom + 8,
                                  left: r.right - 288,
                                });
                              }
                              return next;
                            });
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border text-slate-600 hover:bg-slate-100"
                          title="Choose columns"
                          aria-label="Choose columns"
                        >
                          ▾
                        </button>

                        {colOpen &&
                          colPos &&
                          createPortal(
                            <div
                              className="fixed z-[9999] w-72 rounded-xl border bg-white p-3 shadow-lg"
                              style={{ top: colPos.top, left: colPos.left }}
                              data-col-dropdown
                            >
                              <div className="mb-2 flex items-center justify-between">
                                <div className="text-xs font-semibold text-slate-600">
                                  Columns ({selectedCols.length})
                                </div>
                                <button
                                  type="button"
                                  className="text-xs text-slate-500 hover:text-slate-800"
                                  onClick={() => setColOpen(false)}
                                  aria-label="Close"
                                  title="Close"
                                >
                                  ✕
                                </button>
                              </div>

                              <div className="grid max-h-72 grid-cols-1 gap-2 overflow-auto pr-1">
                                {DASHBOARD_COLS.map((c) => {
                                  const checked = selectedCols.includes(c.key);

                                  return (
                                    <label
                                      key={c.key}
                                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm cursor-pointer hover:bg-slate-50"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleCol(c.key)}
                                      />
                                      <span>{c.label}</span>
                                    </label>
                                  );
                                })}
                              </div>

                              <div className="mt-3 flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  className="text-xs font-medium text-slate-600 hover:underline"
                                  onClick={() => setSelectedCols(DEFAULT_COLS)}
                                >
                                  Reset defaults
                                </button>

                                <button
                                  type="button"
                                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                                  onClick={() => setColOpen(false)}
                                >
                                  Done
                                </button>
                              </div>
                            </div>,
                            document.body,
                          )}
                      </div>
                    </div>
                  </th>
                </tr>
              </thead>

              <tbody>
                {loading &&
                  [...Array(6)].map((_, i) => (
                    <tr key={`skel-${i}`} className="border-t">
                      <td className="pl-2 pr-1 py-3">
                        <div className="mx-auto h-4 w-4 rounded bg-slate-200" />
                      </td>
                      <td className="pl-1 pr-3 py-3">
                        <div className="h-4 w-4 rounded bg-slate-200" />
                      </td>
                      {selectedCols.map((k) => (
                        <td key={`${k}-${i}`} className="px-4 py-3">
                          <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />
                        </td>
                      ))}

                      <td className="px-4 py-3">
                        <div className="h-8 w-28 animate-pulse rounded bg-slate-200" />
                      </td>
                      <td className="px-4 py-3">
                        <div className="h-8 w-40 animate-pulse rounded bg-slate-200" />
                      </td>
                    </tr>
                  ))}

                {!loading &&
                  pageRows.map((r) => {
                    const isMicro =
                      r.formType === "MICRO_MIX" ||
                      r.formType === "MICRO_MIX_WATER";
                    const isChemistry =
                      r.formType === "CHEMISTRY_MIX" || r.formType === "COA";
                    const rowBusy = updatingId === r.id;

                    const isCorrectionImportant =
                      isCorrectionPriorityStatus(String(r.status)) &&
                      !discardedCorrectionIds.includes(r.id);

                    return (
                      <tr
                        key={r.id}
                        ref={(el) => {
                          rowRefs.current[r.id] = el;
                        }}
                        className={classNames(
                          "border-t hover:bg-slate-50",
                          isCorrectionImportant
                            ? "bg-red-50/70"
                            : isPinned(r.id)
                              ? "bg-blue-50/40"
                              : "",
                        )}
                      >
                        <td className="pl-2 pr-1 py-3 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              togglePin(r.id);
                            }}
                            className="inline-flex items-center justify-center transition hover:scale-110"
                            aria-label={
                              isPinned(r.id) ? "Unpin report" : "Pin report"
                            }
                            title={isPinned(r.id) ? "Unpin" : "Pin"}
                          >
                            <Pin
                              className={classNames(
                                "h-3 w-3 rotate-45 transition",
                                isPinned(r.id)
                                  ? "text-blue-600 fill-blue-600"
                                  : "text-slate-400 hover:text-slate-600",
                              )}
                            />
                          </button>
                        </td>

                        {/* ✅ row checkbox */}
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={isRowSelected(r.id)}
                            onChange={() => toggleRow(r)}
                            disabled={rowBusy}
                          />
                        </td>

                        {selectedCols.map((k) => (
                          <td key={k} className="px-4 py-3 whitespace-nowrap">
                            {k === "formNumber" || k === "reportNumber" ? (
                              <span className="font-medium">
                                {getCellValue(r, k)}
                              </span>
                            ) : (
                              getCellValue(r, k)
                            )}
                          </td>
                        ))}

                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span
                              className={classNames(
                                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ring-1",
                                badgeClasses(r),
                              )}
                            >
                              {niceStatus(String(r.status))}
                            </span>

                            {isCorrectionImportant && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-1 text-xs font-bold text-red-700 ring-1 ring-red-200 whitespace-nowrap">
                                ⚠ Correction
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="sticky right-0 z-20 bg-white px-4 py-3 shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.08)]">
                          <div className="flex items-center gap-2">
                            <button
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed"
                              onClick={() => {
                                logUiEvent({
                                  action: "UI_VIEW",
                                  entity:
                                    r.formType === "CHEMISTRY_MIX"
                                      ? "ChemistryReport"
                                      : r.formType === "COA"
                                        ? "CoaReport"
                                        : "Micro Report",
                                  entityId: r.id,
                                  details: `Viewed ${r.formNumber}`,
                                  meta: {
                                    formNumber: r.formNumber,
                                    formType: r.formType,
                                    status: r.status,
                                  },
                                  formNumber: r.formNumber,
                                  reportNumber:
                                    r.reportNumber != null
                                      ? String(r.reportNumber)
                                      : null,
                                  formType: r.formType,
                                  clientCode: r.client || null,
                                });

                                openViewTarget(r);
                              }}
                              disabled={rowBusy}
                            >
                              View
                            </button>

                            {/* ✅ Update buttons with your existing transitions */}
                            {isInternalReport(r) &&
                              canUpdateAnyReport(r, user) && (
                                <button
                                  type="button"
                                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed"
                                  disabled={rowBusy}
                                  onClick={() => openUpdateTarget(r)}
                                >
                                  Update
                                </button>
                              )}
                            {isMicro && canUpdateThisMicro(r, user) && (
                              <button
                                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                disabled={rowBusy}
                                onClick={async () => {
                                  if (rowBusy) return;
                                  setUpdatingId(r.id);
                                  try {
                                    let target = r;

                                    if (
                                      r.status ===
                                      "CLIENT_NEEDS_FINAL_CORRECTION"
                                    ) {
                                      target = await setStatus(
                                        r,
                                        "UNDER_FINAL_TESTING_REVIEW",
                                        "set by qa",
                                      );
                                      toast.success("Report Status Updated");
                                    }

                                    openUpdateTarget(target);
                                  } catch (e: any) {
                                    toast.error(
                                      e?.message || "Failed to update status",
                                    );
                                  } finally {
                                    setUpdatingId(null);
                                  }
                                }}
                              >
                                {rowBusy ? <Spinner /> : null}
                                {rowBusy ? "Updating..." : "Update"}
                              </button>
                            )}

                            {isChemistry && canUpdateThisChem(r, user) && (
                              <button
                                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                disabled={rowBusy}
                                onClick={async () => {
                                  if (rowBusy) return;
                                  setUpdatingId(r.id);
                                  try {
                                    let target = r;

                                    if (
                                      r.status === "CLIENT_NEEDS_CORRECTION"
                                    ) {
                                      target = await setStatus(
                                        r,
                                        "UNDER_TESTING_REVIEW",
                                        "set by qa",
                                      );
                                      toast.success("Report Status Updated");
                                    }

                                    openUpdateTarget(target);
                                  } catch (e: any) {
                                    toast.error(
                                      e?.message || "Failed to update status",
                                    );
                                  } finally {
                                    setUpdatingId(null);
                                  }
                                }}
                              >
                                {rowBusy ? <Spinner /> : null}
                                {rowBusy ? "Updating..." : "Update"}
                              </button>
                            )}

                            {(r.formType === "STERILITY" ||
                              r.formType === "APE") &&
                              canUpdateThisSterility(r, user) && (
                                <button
                                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                  disabled={rowBusy}
                                  onClick={async () => {
                                    if (rowBusy) return;
                                    setUpdatingId(r.id);
                                    try {
                                      let target = r;

                                      if (
                                        r.status === "CLIENT_NEEDS_CORRECTION"
                                      ) {
                                        target = await setStatus(
                                          r,
                                          "UNDER_TESTING_REVIEW",
                                          "set by qa",
                                        );
                                        toast.success("Report Status Updated");
                                      }

                                      openUpdateTarget(target);
                                    } catch (e: any) {
                                      toast.error(
                                        e?.message || "Failed to update status",
                                      );
                                    } finally {
                                      setUpdatingId(null);
                                    }
                                  }}
                                >
                                  {rowBusy ? <Spinner /> : null}
                                  {rowBusy ? "Updating..." : "Update"}
                                </button>
                              )}

                            {/* Change status dialog */}
                            {!isInternalReport(r) && (
                              <button
                                className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-purple-700"
                                onClick={() => {
                                  setChangeStatusReport(r);

                                  const options =
                                    r.formType === "CHEMISTRY_MIX" ||
                                    r.formType === "COA"
                                      ? QA_CHEM_STATUSES
                                      : r.formType === "STERILITY" ||
                                          r.formType === "APE"
                                        ? QA_STERILITY_STATUSES
                                        : QA_MICRO_STATUSES;

                                  const current = String(r.status);
                                  setNewStatus(
                                    options.map(String).includes(current)
                                      ? current
                                      : String(options[0] ?? "DRAFT"),
                                  );

                                  setReason("");
                                  setESignPassword("");
                                  setESignError("");
                                  setShowESignPassword(false);
                                }}
                              >
                                Change Status
                              </button>
                            )}

                            {isCorrectionImportant && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  discardCorrectionPriority(r.id);
                                }}
                                className="
      inline-flex h-7 w-7
      items-center justify-center
      rounded-full
      border border-slate-200
      bg-white
      text-sm font-bold
      text-slate-400
      transition
      hover:border-red-200
      hover:bg-red-50
      hover:text-red-600
    "
                                title="Dismiss correction priority"
                                aria-label="Dismiss correction priority"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                {!loading && pageRows.length === 0 && (
                  <tr>
                    <td
                      colSpan={2 + selectedCols.length + 2}
                      className="px-4 py-12 text-center text-slate-500"
                    >
                      No reports match filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Pagination */}
        {!loading && total > 0 && (
          <div className="sticky bottom-0 z-20 flex flex-col items-center justify-between gap-3 border-t bg-white px-4 py-3 text-sm md:flex-row">
            <div className="text-slate-600">
              Showing <span className="font-medium">{start + 1}</span>–{" "}
              <span className="font-medium">{Math.min(end, total)}</span> of{" "}
              <span className="font-medium">{total}</span>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="perPage" className="sr-only">
                Rows
              </label>
              <select
                id="perPage"
                value={perPage}
                onChange={(e) => setPerPage(Number(e.target.value))}
                className="rounded-lg border bg-white px-3 py-1.5 text-sm ring-1 ring-inset ring-slate-200"
              >
                {[10, 20, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>

              <button
                className="rounded-lg border px-3 py-1.5 disabled:opacity-50"
                // onClick={() => setPage((p: number) => Math.max(1, p - 1))}
                onClick={() => saveDashboardPage(Math.max(1, pageClamped - 1))}
                disabled={pageClamped === 1}
              >
                Prev
              </button>

              <span className="tabular-nums">
                {pageClamped} / {totalPages}
              </span>

              <button
                className="rounded-lg border px-3 py-1.5 disabled:opacity-50"
                onClick={() =>
                  saveDashboardPage(Math.min(totalPages, pageClamped + 1))
                }
                disabled={pageClamped === totalPages}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal: read-only full form */}
      {selectedReport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Report details"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedReport(null);
              setSelectedModalMode("VIEW");
              setSelectedViewPane("REPORT");
            }
          }}
        >
          <div className="h-[90vh] max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-2xl bg-white shadow-xl flex flex-col">
            <div className="sticky top-0 z-10 relative flex items-center justify-between border-b bg-white px-6 py-4">
              <h2 className="text-lg font-semibold">
                Report #{displayReportNo(selectedReport)}
              </h2>

              {/* ✅ Pane switcher */}
              {!(
                selectedReport.formType === "APE" &&
                selectedModalMode === "UPDATE"
              ) && (
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 no-print">
                  <div className="inline-flex items-center rounded-full border border-slate-300 bg-white p-1 shadow-sm">
                    {(["FORM", "REPORT", "ATTACHMENTS"] as ViewPane[]).map(
                      (p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setSelectedViewPane(p)}
                          className={classNames(
                            "rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-200",
                            selectedViewPane === p
                              ? "bg-blue-600 text-white shadow-sm"
                              : "text-slate-600 hover:bg-slate-100 hover:text-blue-600",
                          )}
                        >
                          {p === "ATTACHMENTS"
                            ? "Attachments"
                            : p[0] + p.slice(1).toLowerCase()}
                        </button>
                      ),
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 justify-self-end">
                {/* ✅ Print single */}
                <button
                  disabled={printingSingle}
                  className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                  onClick={() => {
                    if (printingSingle) return;

                    // ✅ APE Report tab should print active child report
                    if (
                      selectedReport.formType === "APE" &&
                      selectedViewPane === "REPORT"
                    ) {
                      const activeApeTab = getApeReportTab(selectedReport.id);
                      const childReport = makeApeChildReport(
                        selectedReport,
                        activeApeTab,
                      );

                      if (!childReport?.id) {
                        toast.error(
                          activeApeTab === "APE_VALIDATION_REPORT"
                            ? "APE Validation Report is not generated yet"
                            : "APE Report is not generated yet",
                        );
                        return;
                      }

                      logUiEvent({
                        action: "UI_PRINT_SINGLE",
                        entity: activeApeTab,
                        entityId: childReport.id,
                        details: `QA printed ${activeApeTab} for ${
                          selectedReport.formNumber ?? selectedReport.id
                        }`,
                        meta: {
                          formNumber: selectedReport.formNumber,
                          parentReportId: selectedReport.id,
                          childReportId: childReport.id,
                          formType: selectedReport.formType,
                          reportType: activeApeTab,
                          status: selectedReport.status,
                          pane: selectedViewPane,
                        },
                        formNumber: selectedReport.formNumber,
                        reportNumber:
                          childReport.reportNumber != null
                            ? String(childReport.reportNumber)
                            : selectedReport.reportNumber != null
                              ? String(selectedReport.reportNumber)
                              : null,
                        formType: selectedReport.formType,
                        clientCode: selectedReport.client || null,
                      });

                      setPrintingSingle(true);
                      setApeSinglePrintJob({
                        report: childReport,
                        reportType: activeApeTab,
                      });
                      return;
                    }

                    // ✅ Existing print behavior for all normal reports
                    logUiEvent({
                      action: "UI_PRINT_SINGLE",
                      entity:
                        selectedReport.formType === "CHEMISTRY_MIX" ||
                        selectedReport.formType === "COA"
                          ? "ChemistryReport"
                          : "MicroReport",
                      entityId: selectedReport.id,
                      details: `QA printed ${selectedReport.formNumber ?? selectedReport.id}`,
                      meta: {
                        formNumber: selectedReport.formNumber,
                        formType: selectedReport.formType,
                        status: selectedReport.status,
                        pane: selectedViewPane,
                      },
                      formNumber: selectedReport.formNumber,
                      reportNumber:
                        selectedReport.reportNumber != null
                          ? String(selectedReport.reportNumber)
                          : null,
                      formType: selectedReport.formType,
                      clientCode: selectedReport.client || null,
                    });

                    setPrintingSingle(true);
                    setSinglePrintJob({
                      report: selectedReport,
                      pane: selectedViewPane === "FORM" ? "FORM" : "REPORT",
                    });
                  }}
                >
                  {printingSingle ? <SpinnerDark /> : "🖨️"}
                  {printingSingle ? "Preparing..." : "Print"}
                </button>

                {/* ✅ show Update in modal for micro OR chem */}
                {!(
                  selectedReport.formType === "APE" &&
                  selectedModalMode === "UPDATE"
                ) &&
                  canUpdateAnyReport(selectedReport, user) && (
                    <button
                      className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
                      onClick={async () => {
                        try {
                          let target = selectedReport;

                          if (
                            (target.formType === "MICRO_MIX" ||
                              target.formType === "MICRO_MIX_WATER") &&
                            target.status ===
                              "PRELIMINARY_TESTING_NEEDS_CORRECTION"
                          ) {
                            target = await setStatus(
                              target,
                              "UNDER_CLIENT_PRELIMINARY_CORRECTION",
                              "Sent back to client for correction",
                            );
                          }

                          setSelectedReport(null);
                          openUpdateTarget(target);
                        } catch (e: any) {
                          alert(e?.message || "Failed to update status");
                        }
                      }}
                    >
                      Update
                    </button>
                  )}

                <button
                  className="rounded-lg border px-3 py-1.5 text-sm hover:bg-slate-50"
                  onClick={() => {
                    setSelectedReport(null);
                    setSelectedModalMode("VIEW");
                    setSelectedViewPane("REPORT");
                  }}
                >
                  Close
                </button>
              </div>
            </div>

            <div className="modal-body flex-1 min-h-0 overflow-y-auto px-6 py-4 max-h-[calc(90vh-72px)]">
              {isId(selectedReport) ? (
                <IdentificationWorkspaceReport
                  key={selectedReport.id}
                  id={selectedReport.id}
                  version={selectedReport.version}
                  pane={selectedViewPane}
                  mode="VIEW"
                  onChanged={handleWorkspaceReportChanged}
                />
              ) : isSys(selectedReport) ? (
                <SystemSuitabilityWorkspaceReport
                  key={selectedReport.id}
                  id={selectedReport.id}
                  version={selectedReport.version}
                  pane={selectedViewPane}
                  mode="VIEW"
                  onChanged={handleWorkspaceReportChanged}
                />
              ) : selectedReport?.formType === "MICRO_MIX" ? (
                <MicroMixReportFormView
                  report={selectedReport as any}
                  onClose={() => setSelectedReport(null)}
                  showSwitcher={false}
                  pane={selectedViewPane}
                  onPaneChange={setSelectedViewPane}
                />
              ) : selectedReport?.formType === "STERILITY" ? (
                <SterilityReportFormView
                  report={selectedReport as any}
                  onClose={() => setSelectedReport(null)}
                  showSwitcher={false}
                  pane={selectedViewPane}
                  onPaneChange={setSelectedViewPane}
                />
              ) : selectedReport?.formType === "MICRO_MIX_WATER" ? (
                <MicroMixWaterReportFormView
                  report={selectedReport as any}
                  onClose={() => setSelectedReport(null)}
                  showSwitcher={false}
                  pane={selectedViewPane}
                  onPaneChange={setSelectedViewPane}
                />
              ) : selectedReport?.formType === "APE" ? (
                renderSelectedApeBody(selectedReport)
              ) : selectedReport?.formType === "CHEMISTRY_MIX" ? (
                <ChemistryMixReportFormView
                  report={selectedReport as any}
                  onClose={() => setSelectedReport(null)}
                  showSwitcher={false}
                  pane={selectedViewPane}
                  onPaneChange={setSelectedViewPane}
                />
              ) : selectedReport?.formType === "COA" ? (
                <COAReportFormView
                  report={selectedReport as any}
                  onClose={() => setSelectedReport(null)}
                  showSwitcher={false}
                  pane={selectedViewPane}
                  onPaneChange={setSelectedViewPane}
                />
              ) : (
                <div className="text-sm text-slate-600">
                  This form type ({selectedReport?.formType}) doesn’t have a
                  viewer yet.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Change Status Dialog */}
      {changeStatusReport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Change status"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) {
              setChangeStatusReport(null);
              setReason("");
              setESignPassword("");
              setESignError("");
              setShowESignPassword(false);
            }
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            {/* Header */}
            <div className="border-b bg-gradient-to-r from-violet-600 to-purple-600 px-5 py-4 text-white">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Change Status</h2>
                  <p className="mt-1 text-sm text-white/85">
                    {niceFormType(changeStatusReport.formType)} report workflow
                    update
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (saving) return;
                    setChangeStatusReport(null);
                    setReason("");
                    setESignPassword("");
                    setESignError("");
                    setShowESignPassword(false);
                  }}
                  className="rounded-md px-2 py-1 text-white/80 hover:bg-white/10 hover:text-white"
                  aria-label="Close"
                  title="Close"
                >
                  ✕
                </button>
              </div>
            </div>

            <form
              autoComplete="off"
              name="status-change-form"
              action="about:blank"
              onSubmit={(e) => {
                e.preventDefault();
                handleChangeStatus(changeStatusReport, newStatus);
              }}
              className="px-5 py-4"
            >
              {/* Report summary */}
              <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Form Number
                    </div>
                    <div className="mt-1 font-semibold text-slate-800">
                      {changeStatusReport.formNumber || "-"}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Report Number
                    </div>
                    <div className="mt-1 font-semibold text-slate-800">
                      {changeStatusReport.reportNumber || "-"}
                    </div>
                  </div>

                  <div className="col-span-2">
                    <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Current Status
                    </div>
                    <div className="mt-1">
                      <span
                        className={classNames(
                          "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1",
                          badgeClasses(changeStatusReport),
                        )}
                      >
                        {niceStatus(String(changeStatusReport.status))}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Next status */}
              <div className="mb-4">
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  New Status
                </label>
                <select
                  value={newStatus}
                  onChange={(e) => {
                    setNewStatus(e.target.value);
                    setESignError("");
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:border-violet-500 focus:ring-2 focus:ring-violet-500"
                >
                  {(changeStatusReport.formType === "CHEMISTRY_MIX" ||
                  changeStatusReport.formType === "COA"
                    ? QA_CHEM_STATUSES
                    : changeStatusReport.formType === "STERILITY" ||
                        changeStatusReport.formType === "APE"
                      ? QA_STERILITY_STATUSES
                      : QA_MICRO_STATUSES
                  )
                    .filter((s) => s !== "ALL")
                    .map((s) => (
                      <option key={String(s)} value={String(s)}>
                        {niceStatus(String(s))}
                      </option>
                    ))}
                </select>
              </div>

              {/* Reason */}
              <div className="mb-4">
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Reason for Change
                </label>
                <textarea
                  placeholder="Explain why this status is being changed..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:border-violet-500 focus:ring-2 focus:ring-violet-500"
                />
                <p className="mt-1 text-xs text-slate-500">
                  This reason will be used for audit and e-sign review.
                </p>
              </div>

              {/* E-sign */}
              {needsESign(newStatus) && (
                <div className="mb-2">
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    E-signature Password
                  </label>

                  <div className="relative">
                    <input
                      type={showESignPassword ? "text" : "password"}
                      placeholder="Enter e-signature password"
                      value={eSignPassword}
                      onChange={(e) => {
                        setESignPassword(e.target.value);
                        setESignError("");
                      }}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 pr-11 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:border-violet-500 focus:ring-2 focus:ring-violet-500"
                      autoComplete="off"
                      aria-invalid={!!eSignError}
                    />

                    <button
                      type="button"
                      onClick={() => setShowESignPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-700"
                      aria-label={
                        showESignPassword ? "Hide password" : "Show password"
                      }
                      title={
                        showESignPassword ? "Hide password" : "Show password"
                      }
                    >
                      {showESignPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {eSignError ? (
                    <p className="mt-2 text-xs text-rose-600">{eSignError}</p>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">
                      Required for controlled workflow transitions.
                    </p>
                  )}
                </div>
              )}

              {/* Footer */}
              <div className="mt-5 flex items-center justify-end gap-2 border-t pt-4">
                <button
                  type="button"
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  onClick={() => {
                    if (saving) return;
                    setChangeStatusReport(null);
                    setReason("");
                    setESignPassword("");
                    setESignError("");
                    setShowESignPassword(false);
                  }}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-50"
                  disabled={
                    saving ||
                    !reason.trim() ||
                    (needsESign(newStatus) && !eSignPassword)
                  }
                >
                  {saving ? <Spinner /> : null}
                  {saving ? "Saving..." : "Save Change"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {statusModal.open &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            aria-label="Void selected reports"
            onClick={(e) => {
              if (e.target === e.currentTarget && !statusModal.submitting) {
                setStatusModal((s) => ({
                  ...s,
                  open: false,
                  reason: "",
                  password: "",
                  error: null,
                }));
                setShowVoidPassword(false);
              }
            }}
          >
            <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              {/* Header */}
              <div className="border-b bg-gradient-to-r from-rose-600 to-pink-600 px-5 py-4 text-white">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">
                      Void Selected Reports
                    </h2>
                    <p className="mt-1 text-sm text-white/85">
                      {selectedReportObjects.length} selected report(s) will be
                      marked VOID
                    </p>
                  </div>

                  <button
                    type="button"
                    className="rounded-md px-2 py-1 text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-50"
                    disabled={statusModal.submitting}
                    onClick={() => {
                      setStatusModal((s) => ({
                        ...s,
                        open: false,
                        reason: "",
                        password: "",
                        error: null,
                      }));
                      setShowVoidPassword(false);
                    }}
                    aria-label="Close"
                    title="Close"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <form
                className="px-5 py-4"
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault();
                }}
              >
                {/* Selected reports summary */}
                <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Selected Reports
                    </div>
                    <div className="text-xs font-medium text-slate-600">
                      {selectedReportObjects.length}
                    </div>
                  </div>

                  <div className="max-h-44 overflow-auto rounded-lg bg-white ring-1 ring-slate-200">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-white">
                        <tr className="text-left text-slate-600">
                          <th className="px-3 py-2 font-medium">Form #</th>
                          <th className="px-3 py-2 font-medium">Report #</th>
                          <th className="px-3 py-2 font-medium">Type</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedReportObjects.map((r) => (
                          <tr key={r.id} className="border-t">
                            <td className="px-3 py-2 font-medium text-slate-900">
                              {r.formNumber || "-"}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {r.reportNumber || "-"}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {niceFormType(r.formType)}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={classNames(
                                  "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1",
                                  badgeClasses(r),
                                )}
                              >
                                {niceStatus(String(r.status))}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Reason */}
                <div className="mb-4">
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Reason for Void
                  </label>
                  <textarea
                    value={statusModal.reason}
                    onChange={(e) =>
                      setStatusModal((s) => ({
                        ...s,
                        reason: e.target.value,
                        error: null,
                      }))
                    }
                    rows={3}
                    placeholder="Explain why these reports are being voided..."
                    className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-500"
                    disabled={statusModal.submitting}
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    This reason will be recorded in the audit trail.
                  </p>
                </div>

                {/* Password */}
                <div className="mb-2">
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    E-signature Password
                  </label>

                  <div className="relative">
                    <input
                      type={showVoidPassword ? "text" : "password"}
                      value={statusModal.password}
                      onChange={(e) =>
                        setStatusModal((s) => ({
                          ...s,
                          password: e.target.value,
                          error: null,
                        }))
                      }
                      name="void_esign_password"
                      autoComplete="new-password"
                      placeholder="Enter e-signature password"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 pr-11 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-500"
                      disabled={statusModal.submitting}
                    />

                    <button
                      type="button"
                      onClick={() => setShowVoidPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-700"
                      aria-label={
                        showVoidPassword ? "Hide password" : "Show password"
                      }
                      title={
                        showVoidPassword ? "Hide password" : "Show password"
                      }
                    >
                      {showVoidPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {statusModal.error ? (
                    <p className="mt-2 text-xs text-rose-600">
                      {statusModal.error}
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">
                      Required for 21 CFR Part 11 controlled actions.
                    </p>
                  )}
                </div>

                {/* Footer */}
                <div className="mt-5 flex items-center justify-end gap-2 border-t pt-4">
                  <button
                    type="button"
                    className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    disabled={statusModal.submitting}
                    onClick={() => {
                      setStatusModal((s) => ({
                        ...s,
                        open: false,
                        reason: "",
                        password: "",
                        error: null,
                      }));
                      setShowVoidPassword(false);
                    }}
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-60"
                    disabled={
                      statusModal.submitting ||
                      !statusModal.reason.trim() ||
                      !statusModal.password.trim()
                    }
                    onClick={async () => {
                      const reason = statusModal.reason.trim();
                      const pwd = statusModal.password.trim();

                      if (!reason) {
                        setStatusModal((s) => ({
                          ...s,
                          error: "Reason is required.",
                        }));
                        return;
                      }

                      if (!pwd) {
                        setStatusModal((s) => ({
                          ...s,
                          error: "E-sign password is required.",
                        }));
                        return;
                      }

                      setStatusModal((s) => ({
                        ...s,
                        submitting: true,
                        error: null,
                      }));

                      try {
                        await handleVoidSelected(reason, pwd);
                        setStatusModal((s) => ({
                          ...s,
                          open: false,
                          submitting: false,
                          reason: "",
                          password: "",
                          error: null,
                        }));
                        setShowVoidPassword(false);
                      } catch (e: any) {
                        setStatusModal((s) => ({
                          ...s,
                          submitting: false,
                          error:
                            e?.message || "Failed to void selected reports.",
                        }));
                      }
                    }}
                  >
                    {statusModal.submitting ? <Spinner /> : null}
                    {statusModal.submitting ? "Voiding..." : "Confirm Void"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {bulkChangeReports.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Bulk change status"
          onClick={(e) => {
            if (e.target === e.currentTarget && !bulkSaving) {
              setBulkChangeReports([]);
              setBulkNewStatus("");
              setBulkReason("");
              setBulkESignPassword("");
              setBulkESignError("");
            }
          }}
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="border-b bg-gradient-to-r from-emerald-600 to-emerald-700 px-5 py-4 text-white">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Bulk Change Status</h2>
                  <p className="mt-1 text-sm text-white/85">
                    {bulkChangeReports.length} selected{" "}
                    {getReportFamilyLabel(selectedFamily)} report(s) will be
                    updated
                  </p>
                </div>

                <button
                  type="button"
                  disabled={bulkSaving}
                  onClick={() => {
                    setBulkChangeReports([]);
                    setBulkNewStatus("");
                    setBulkReason("");
                    setBulkESignPassword("");
                    setBulkESignError("");
                  }}
                  className="rounded-md px-2 py-1 text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-50"
                >
                  ✕
                </button>
              </div>
            </div>

            <form
              autoComplete="off"
              name="bulk-status-change-form"
              action="about:blank"
              onSubmit={(e) => {
                e.preventDefault();
                handleBulkChangeStatus(bulkChangeReports, bulkNewStatus);
              }}
              className="px-5 py-4"
            >
              <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="grid grid-cols-2 gap-3 text-sm mb-3">
                  <div>
                    <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Selected Reports
                    </div>
                    <div className="mt-1 font-semibold text-slate-800">
                      {bulkChangeReports.length}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      New Status
                    </div>
                    <div className="mt-1 font-semibold text-violet-700">
                      {niceStatus(bulkNewStatus)}
                    </div>
                  </div>
                </div>

                <div className="mb-2 flex items-center justify-between">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Reports
                  </div>
                </div>

                <div className="max-h-44 overflow-auto rounded-lg bg-white ring-1 ring-slate-200">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-white">
                      <tr className="text-left text-slate-600">
                        <th className="px-3 py-2 font-medium">Form #</th>
                        <th className="px-3 py-2 font-medium">Report #</th>
                        <th className="px-3 py-2 font-medium">
                          Current Status
                        </th>
                      </tr>
                    </thead>

                    <tbody>
                      {bulkChangeReports.map((r) => (
                        <tr key={r.id} className="border-t">
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {r.formNumber || "-"}
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            {r.reportNumber || "-"}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={classNames(
                                "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1",
                                badgeClasses(r),
                              )}
                            >
                              {niceStatus(String(r.status))}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="mb-4">
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  New Status
                </label>
                <select
                  value={bulkNewStatus}
                  onChange={(e) => {
                    setBulkNewStatus(e.target.value);
                    setBulkESignError("");
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:border-violet-500 focus:ring-2 focus:ring-violet-500"
                >
                  {bulkStatusOptions.map((s) => (
                    <option key={String(s)} value={String(s)}>
                      {niceStatus(String(s))}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mb-4">
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Reason for Change
                </label>
                <textarea
                  placeholder="Explain why these statuses are being changed..."
                  value={bulkReason}
                  onChange={(e) => setBulkReason(e.target.value)}
                  rows={3}
                  disabled={bulkSaving}
                  className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:border-violet-500 focus:ring-2 focus:ring-violet-500 disabled:opacity-60"
                />
                <p className="mt-1 text-xs text-slate-500">
                  This reason will be captured for audit and e-sign review.
                </p>
              </div>

              {needsESign(bulkNewStatus) && (
                <div className="mb-2">
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    E-signature Password
                  </label>

                  <div className="relative">
                    <input
                      type={showESignPassword ? "text" : "password"}
                      placeholder="Enter e-signature password"
                      value={bulkESignPassword}
                      onChange={(e) => {
                        setBulkESignPassword(e.target.value);
                        setBulkESignError("");
                      }}
                      disabled={bulkSaving}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 pr-11 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:border-violet-500 focus:ring-2 focus:ring-violet-500 disabled:opacity-60"
                      aria-invalid={!!bulkESignError}
                      autoComplete="off"
                      name="bulk_esign_pwd_manual_only"
                      inputMode="text"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      data-1p-ignore="true"
                      data-lpignore="true"
                      data-bwignore="true"
                      data-form-type="other"
                    />

                    <button
                      type="button"
                      onClick={() => setShowESignPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-700"
                      aria-label={
                        showESignPassword ? "Hide password" : "Show password"
                      }
                      title={
                        showESignPassword ? "Hide password" : "Show password"
                      }
                    >
                      {showESignPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {bulkESignError ? (
                    <p className="mt-2 text-xs text-rose-600">
                      {bulkESignError}
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">
                      Required for controlled workflow transitions.
                    </p>
                  )}
                </div>
              )}

              <div className="mt-5 flex items-center justify-end gap-2 border-t pt-4">
                <button
                  type="button"
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  onClick={() => {
                    setBulkChangeReports([]);
                    setBulkNewStatus("");
                    setBulkReason("");
                    setBulkESignPassword("");
                    setBulkESignError("");
                  }}
                  disabled={bulkSaving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-50"
                  disabled={
                    bulkSaving ||
                    !bulkReason.trim() ||
                    (needsESign(bulkNewStatus) && !bulkESignPassword)
                  }
                >
                  {bulkSaving ? <Spinner /> : null}
                  {bulkSaving ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {correctionMenuOpen &&
        correctionMenuPos &&
        createPortal(
          <div
            className="fixed z-[9999] w-56 rounded-xl border bg-white p-1 shadow-lg ring-1 ring-black/5"
            style={{
              top: correctionMenuPos.top,
              left: correctionMenuPos.left,
            }}
            data-correction-menu
            onMouseEnter={() => {
              clearCorrectionCloseTimer();
              setCorrectionMenuOpen(true);
            }}
            onMouseLeave={() => {
              scheduleCloseCorrectionMenu();
            }}
          >
            <button
              type="button"
              className="flex w-full items-center rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100"
              onClick={() => {
                closeCorrectionMenu();
                openSelectedForCorrection(["REQUEST_CHANGE"]);
              }}
            >
              Request Change
            </button>

            <button
              type="button"
              className="flex w-full items-center rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100"
              onClick={() => {
                closeCorrectionMenu();
                openSelectedForCorrection(["RAISE_CORRECTION"]);
              }}
            >
              Raise Correction
            </button>
          </div>,
          document.body,
        )}

      <ReportWorkspaceModal
        open={workspaceOpen}
        reports={workspaceReports}
        mode={workspaceMode}
        layout={workspaceLayout}
        activeId={workspaceActiveId}
        correctionKinds={workspaceCorrectionKinds}
        onClose={() => {
          setWorkspaceOpen(false);
          setWorkspaceIds([]);
          setWorkspaceLabSnapshots([]);
          setWorkspaceActiveId(null);
          setWorkspaceCorrectionKinds([]);
        }}
        onLayoutChange={(layout) => setWorkspaceLayout(layout)}
        onFocus={(id) => setWorkspaceActiveId(id)}
        onReportChanged={handleWorkspaceReportChanged}
      />
    </div>
  );
}
