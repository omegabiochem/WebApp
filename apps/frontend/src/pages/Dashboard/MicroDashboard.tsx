
import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import MicroMixReportFormView from "../Reports/MicroMixReportFormView";
import { useAuth } from "../../context/AuthContext";
import {
  STATUS_TRANSITIONS as MICRO_STATUS_TRANSITIONS,
  STATUS_COLORS,
  canShowUpdateButton,
  type ReportStatus,
  type Role,
} from "../../utils/microMixReportFormWorkflow";
import { api } from "../../lib/api";
import toast from "react-hot-toast";
import MicroMixWaterReportFormView from "../Reports/MicroMixWaterReportFormView";
import { createPortal } from "react-dom";
import { formatDate, type DatePreset } from "../../utils/dashboardsSharedTypes";

import { logUiEvent } from "../../lib/uiAudit";
import SterilityReportFormView from "../Reports/SterilityReportFormView";
import { parseIntSafe } from "../../utils/commonDashboardUtil";
import {
  canShowSterilityUpdateButton,
  STERILITY_STATUS_COLORS,
  STERILITY_STATUS_TRANSITIONS,
  type SterilityReportStatus,
} from "../../utils/SterilityReportFormWorkflow";
import ReportWorkspaceModal from "../../utils/ReportWorkspaceModal";
import { COLS, isTerminalStatus, type ColKey } from "../../utils/globalUtils";
import { Pin } from "lucide-react";
import ApeReportFormView from "../Reports/ApeReportFormView";
import ApeReport from "../LabReports/ApeReport";
import ApeValidationReport from "../LabReports/ApeValidationReport";
import ApeReportView from "../LabReports/ApeReportView";
import ApeValidationReportView from "../LabReports/ApeValidationReportView";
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
import { canShowEnvironmentalUpdateButton } from "../../utils/environmentalReportFormWorkflow";
import EnvironmentalReportFormView from "../Reports/EnviromentalReportFormView";

// -----------------------------
// Types
// -----------------------------
type Report = {
  id: string;
  client: string;
  clientCode?: string | null;
  formType: string;
  dateSent: string | null;
  status: string;
  reportNumber: string | null;
  formNumber: string;
  prefix?: string;
  version: number;

  // extra searchable fields
  createdAt?: string | null;
  updatedAt?: string | null;

  dateTested?: string | null;

  typeOfTest?: string | null;
  sampleType?: string | null;
  formulaNo?: string | null;
  description?: string | null;
  lotNo?: string | null;
  manufactureDate?: string | null;

  idNo?: string | null;
  samplingDate?: string | null;

  preliminaryResults?: string | null;
  preliminaryResultsDate?: string | null;
  tbc_result?: string | null;
  tbc_spec?: string | null;
  tmy_result?: string | null;
  tmy_spec?: string | null;

  volumeTested?: string | null;
  ftm_result?: string | null;
  scdb_result?: string | null;

  comments?: string | null;
  testedBy?: string | null;
  reviewedBy?: string | null;

  pathogens?: unknown;

  _searchBlob?: string;
};

// -----------------------------
// Statuses
// -----------------------------
// Micro + Micro Water (prelim/final workflow)
const MICRO_ONLY_STATUSES = [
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
] as const;

// Sterility (chemistry-like workflow)
const STERILITY_ONLY_STATUSES = [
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
] as const;

const SYS_ONLY_STATUSES = [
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
] as const;
const ALL_STATUS_OPTIONS = [
  ...new Set<string>([
    ...MICRO_ONLY_STATUSES,
    ...STERILITY_ONLY_STATUSES,
    ...SYS_ONLY_STATUSES,
  ]),
];
const isSys = (r: Pick<Report, "formType">) =>
  r.formType === "SYSTEM_SUITABILITY";
const isId = (r: Pick<Report, "formType">) => r.formType === "ID_REPORT";
const isInternalReport = (r: Pick<Report, "formType">) => isSys(r) || isId(r);
type ReportKind = "MICRO" | "MICRO_WATER" | "STERILITY" | "APE" | "SYS" | "ID";

function getReportKind(r: Report): ReportKind {
  if (isId(r)) return "ID";
  if (isSys(r)) return "SYS";
  if (r.formType === "MICRO_MIX") return "MICRO";
  if (r.formType === "MICRO_MIX_WATER") return "MICRO_WATER";
  if (r.formType === "APE") return "APE";
  return "STERILITY";
}

function getNextStatusesForReport(r: Report): string[] {
  if (r.formType === "ENVIRONMENTAL") return [];
  // SYS status transitions require individual electronic signatures.
  if (isInternalReport(r)) return [];
  const s = String(r.status);

  if (r.formType === "STERILITY" || r.formType === "APE") {
    return (
      STERILITY_STATUS_TRANSITIONS?.[s as SterilityReportStatus]?.next ?? []
    );
  }

  return MICRO_STATUS_TRANSITIONS?.[s as ReportStatus]?.next ?? [];
}

function intersectAll(lists: string[][]): string[] {
  if (!lists.length) return [];
  const set = new Set(lists[0]);

  for (let i = 1; i < lists.length; i++) {
    const current = new Set(lists[i]);
    for (const v of Array.from(set)) {
      if (!current.has(v)) set.delete(v);
    }
  }

  return Array.from(set);
}

// -----------------------------
// Utilities
// -----------------------------
const formTypeToSlug: Record<string, string> = {
  MICRO_MIX: "micro-mix",
  MICRO_MIX_WATER: "micro-mix-water",
  STERILITY: "sterility",
  ENVIRONMENTAL: "environmental",
  APE: "ape",
};
function classNames(...xs: Array<string | false | null | undefined>) {
  return xs.filter(Boolean).join(" ");
}
function niceStatus(s: string) {
  return s.replace(/_/g, " ");
}

function displayReportNo(r: Report) {
  return r.reportNumber || "-";
}

// -----------------------------
// API helper
// -----------------------------
async function setStatus(
  r: Report,
  newStatus: string,
  reason = "Common Status Change",
): Promise<Report> {
  const updated = await api<Partial<Report>>(`/reports/${r.id}/status`, {
    method: "PATCH",
    body: JSON.stringify({
      reason,
      status: newStatus,
      expectedVersion: r.version,
    }),
  });

  return {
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
}

// -----------------------------
// Spinners
// -----------------------------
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

type ViewPane = "FORM" | "REPORT" | "ATTACHMENTS";

type ApeReportTab = "APE_VALIDATION_REPORT" | "APE_REPORT";

const defaultViewPane = (): ViewPane => "REPORT";

// -----------------------------
// Bulk print area
// -----------------------------
function BulkPrintArea({
  reports,
  onAfterPrint,
  printPane,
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

        if (r.formType === "ENVIRONMENTAL")
          return (
            <div key={r.id} className="report-page env-bulk-page">
              <EnvironmentalReportFormView
                report={r}
                showSwitcher={false}
                isBulkPrint
                pane="FORM"
              />
            </div>
          );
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

const DEFAULT_MICRO_FILTERS = {
  formFilter: "ALL" as
    | "ALL"
    | "MICRO"
    | "MICRO_WATER"
    | "STERILITY"
    | "ENVIRONMENTAL"
    | "APE"
    | "SYS"
    | "ID",
  statusFilter: "ALL",
  searchClient: "",
  searchReport: "",
  searchText: "",
  numberRangeType: "FORM" as "FORM" | "REPORT",
  formNoFrom: "",
  formNoTo: "",
  reportNoFrom: "",
  reportNoTo: "",
  sortBy: "dateSent" as
    | "dateSent"
    | "reportNumber"
    | "dateTested"
    | "createdAt"
    | "updatedAt",
  sortDir: "desc" as "asc" | "desc",
  activeFilter: "ALL",
  perPage: 10,
  page: 1,
  datePreset: "ALL" as DatePreset,
  fromDate: "",
  toDate: "",
};

function isCorrectionPriorityStatus(status: string) {
  return [
    "CORRECTION_REQUESTED",
    "UNDER_CORRECTION_UPDATE",
    "CHANGE_REQUESTED",
    "UNDER_CHANGE_UPDATE",
  ].includes(String(status));
}

// Debounce network filters while keeping inputs and URL state responsive.
function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

// -----------------------------
// Component
// -----------------------------
export default function MicroDashboard() {
  const location = useLocation();
  const { user } = useAuth();

  const userKey =
    (user as any)?.id ||
    (user as any)?.userId ||
    (user as any)?.sub ||
    (user as any)?.uid ||
    "micro";
  const [reports, setReports] = useState<Report[]>([]);

  const [loading, setLoading] = useState<boolean>(true);

  const [serverTotal, setServerTotal] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);

  const liveRefreshTimerRef = React.useRef<number | null>(null);
  const silentRefreshNextRef = React.useRef(false);

  const [error, setError] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const FILTER_STORAGE_KEY = `microDashboardFilters:user:${userKey || "micro"}`;

  const initialFilters = getInitialMicroFilters(
    searchParams,
    FILTER_STORAGE_KEY,
  );

  function getInitialMicroFilters(
    searchParams: URLSearchParams,
    storageKey: string,
  ) {
    try {
      const spForm = searchParams.get("form");
      const spStatus = searchParams.get("status");
      const spClient = searchParams.get("client");
      const spReport = searchParams.get("report");
      const spQ = searchParams.get("q");
      const spRangeType = searchParams.get("rangeType");
      const spFormFrom = searchParams.get("formFrom");
      const spFormTo = searchParams.get("formTo");
      const spReportFrom = searchParams.get("reportFrom");
      const spReportTo = searchParams.get("reportTo");
      const spSortBy = searchParams.get("sortBy");
      const spSortDir = searchParams.get("sortDir");
      const spPp = searchParams.get("pp");
      const spP = searchParams.get("p");
      const spDp = searchParams.get("dp");
      const spFrom = searchParams.get("from");
      const spTo = searchParams.get("to");

      const hasUrlFilters =
        spForm ||
        spStatus ||
        spClient ||
        spReport ||
        spQ ||
        spRangeType ||
        spFormFrom ||
        spFormTo ||
        spReportFrom ||
        spReportTo ||
        spSortBy ||
        spSortDir ||
        spPp ||
        spP ||
        spDp ||
        spFrom ||
        spTo;

      if (hasUrlFilters) {
        return {
          formFilter: (spForm as any) || DEFAULT_MICRO_FILTERS.formFilter,
          statusFilter: spStatus || DEFAULT_MICRO_FILTERS.statusFilter,
          searchClient: spClient || DEFAULT_MICRO_FILTERS.searchClient,
          searchReport: spReport || DEFAULT_MICRO_FILTERS.searchReport,
          searchText: spQ || DEFAULT_MICRO_FILTERS.searchText,
          numberRangeType:
            (spRangeType as "FORM" | "REPORT") ||
            DEFAULT_MICRO_FILTERS.numberRangeType,
          formNoFrom: spFormFrom || DEFAULT_MICRO_FILTERS.formNoFrom,
          formNoTo: spFormTo || DEFAULT_MICRO_FILTERS.formNoTo,
          reportNoFrom: spReportFrom || DEFAULT_MICRO_FILTERS.reportNoFrom,
          reportNoTo: spReportTo || DEFAULT_MICRO_FILTERS.reportNoTo,
          sortBy:
            (spSortBy as
              | "dateSent"
              | "reportNumber"
              | "dateTested"
              | "createdAt"
              | "updatedAt") || DEFAULT_MICRO_FILTERS.sortBy,
          sortDir:
            (spSortDir as "asc" | "desc") || DEFAULT_MICRO_FILTERS.sortDir,
          perPage: parseIntSafe(spPp, DEFAULT_MICRO_FILTERS.perPage),
          page: parseIntSafe(spP, DEFAULT_MICRO_FILTERS.page),
          datePreset: (spDp as DatePreset) || DEFAULT_MICRO_FILTERS.datePreset,
          fromDate: spFrom || DEFAULT_MICRO_FILTERS.fromDate,
          toDate: spTo || DEFAULT_MICRO_FILTERS.toDate,
        };
      }

      const raw = localStorage.getItem(storageKey);
      if (raw) {
        return {
          ...DEFAULT_MICRO_FILTERS,
          ...JSON.parse(raw),
        };
      }
    } catch {
      // ignore
    }

    return DEFAULT_MICRO_FILTERS;
  }

  const colBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const [colPos, setColPos] = useState<{ top: number; left: number } | null>(
    null,
  );

  const colUserKey =
    (user as any)?.id ||
    (user as any)?.userId ||
    (user as any)?.sub ||
    (user as any)?.uid ||
    "micro";

  const COL_STORAGE_KEY = `microDashboardCols:user:${colUserKey}`;

  const [colOpen, setColOpen] = useState(false);

  const DEFAULT_COLS: ColKey[] = [
    "reportNumber",
    "formNumber",
    "formType",
    "dateSent",
  ];

  const [selectedCols, setSelectedCols] = useState<ColKey[]>(DEFAULT_COLS);
  const [colsHydrated, setColsHydrated] = useState(false);

  const PIN_STORAGE_KEY = userKey
    ? `microDashboardPinned:user:${userKey}`
    : null;

  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pinsHydrated, setPinsHydrated] = useState(false);

  const CORRECTION_DISCARD_STORAGE_KEY = `microDashboardCorrectionDiscarded:user:${userKey}`;

  const [discardedCorrectionIds, setDiscardedCorrectionIds] = useState<
    string[]
  >(() => {
    try {
      const raw = localStorage.getItem(CORRECTION_DISCARD_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];

      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const rowRefs = React.useRef<Record<string, HTMLTableRowElement | null>>({});
  const prevPositions = React.useRef<Record<string, DOMRect>>({});
  const hydratedFromUrlRef = React.useRef(false);

  const statusScrollerRef = React.useRef<HTMLDivElement | null>(null);
  const statusChipRefs = React.useRef<Record<string, HTMLButtonElement | null>>(
    {},
  );

  useEffect(() => {
    try {
      localStorage.setItem(
        CORRECTION_DISCARD_STORAGE_KEY,
        JSON.stringify(discardedCorrectionIds),
      );
    } catch {
      // ignore
    }
  }, [CORRECTION_DISCARD_STORAGE_KEY, discardedCorrectionIds]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(COL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ColKey[];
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

  useEffect(() => {
    if (!colOpen) return;

    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-col-dropdown]")) setColOpen(false);
    };

    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [colOpen]);

  function niceFormType(ft?: string) {
    switch (ft) {
      case "MICRO_MIX":
        return "MICRO";
      case "MICRO_MIX_WATER":
        return "MICRO_WATER";
      case "ENVIRONMENTAL":
        return "ENVIRONMENTAL";
      case "STERILITY":
        return "STERILITY";
      case "APE":
        return "APE";
      case "ID_REPORT":
        return "ID";
      case "SYSTEM_SUITABILITY":
        return "SYS";
      default:
        return ft || "-";
    }
  }

  function getCellValue(r: Report, key: ColKey) {
    switch (key) {
      case "reportNumber":
        return displayReportNo(r);

      case "formNumber":
        return r.formNumber || "-";

      case "client":
        return r.client || "-";

      case "formType":
        return isSys(r)
          ? `SYS ${String(r.typeOfTest || "").replace(/^USP\s*/, "")}`.trim()
          : niceFormType(r.formType);

      case "dateSent":
        return formatDate(r.dateSent);

      case "manufactureDate":
        return formatDate(r.manufactureDate ?? null);

      case "createdAt":
        return formatDate(r.createdAt ?? null);

      case "updatedAt":
        return formatDate(r.updatedAt ?? null);

      default: {
        const v = (r as any)[key];
        return v == null || v === "" ? "-" : String(v);
      }
    }
  }

  const toggleCol = (key: ColKey) => {
    setSelectedCols((prev) => {
      const exists = prev.includes(key);
      if (exists) return prev.filter((k) => k !== key);
      return [...prev, key];
    });
  };

  type FormFilter =
    | "ALL"
    | "MICRO"
    | "MICRO_WATER"
    | "STERILITY"
    | "ENVIRONMENTAL"
    | "APE"
    | "SYS"
    | "ID";

  const [formFilter, setFormFilter] = useState<FormFilter>(
    initialFilters.formFilter,
  );

  const [statusFilter, setStatusFilter] = useState<string>(
    initialFilters.statusFilter,
  );

  const [searchClient, setSearchClient] = useState(initialFilters.searchClient);
  const [searchReport, setSearchReport] = useState(initialFilters.searchReport);
  const [searchText, setSearchText] = useState(initialFilters.searchText);

  const [numberRangeType, setNumberRangeType] = useState<"FORM" | "REPORT">(
    initialFilters.numberRangeType,
  );

  const [formNoFrom, setFormNoFrom] = useState(initialFilters.formNoFrom);
  const [formNoTo, setFormNoTo] = useState(initialFilters.formNoTo);
  const [reportNoFrom, setReportNoFrom] = useState(initialFilters.reportNoFrom);
  const [reportNoTo, setReportNoTo] = useState(initialFilters.reportNoTo);

  const [sortBy, setSortBy] = useState<
    "dateSent" | "reportNumber" | "dateTested" | "createdAt" | "updatedAt"
  >(initialFilters.sortBy as any);

  const [sortDir, setSortDir] = useState<"asc" | "desc">(
    initialFilters.sortDir,
  );

  const [perPage, setPerPage] = useState(initialFilters.perPage);
  const [page, setPage] = useState(initialFilters.page);

  const [datePreset, setDatePreset] = useState<DatePreset>(
    initialFilters.datePreset,
  );

  const [fromDate, setFromDate] = useState(initialFilters.fromDate);
  const [toDate, setToDate] = useState(initialFilters.toDate);

  const debouncedSearchClient = useDebouncedValue(searchClient);
  const debouncedSearchReport = useDebouncedValue(searchReport);
  const debouncedSearchText = useDebouncedValue(searchText);
  const debouncedFormNoFrom = useDebouncedValue(formNoFrom);
  const debouncedFormNoTo = useDebouncedValue(formNoTo);
  const debouncedReportNoFrom = useDebouncedValue(reportNoFrom);
  const debouncedReportNoTo = useDebouncedValue(reportNoTo);

  const [selectedReport, setSelectedReport] = useState<Report | null>(null);

  const [selectedModalMode, setSelectedModalMode] = useState<"VIEW" | "UPDATE">(
    "VIEW",
  );

  // selection & printing
  // const [selectedIds, setSelectedIds] = useState<string[]>(
  //   (searchParams.get("sel") || "").split(",").filter(Boolean),
  // );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedReportsById, setSelectedReportsById] = useState<
    Record<string, Report>
  >({});

  const [isBulkPrinting, setIsBulkPrinting] = useState(false);
  const [selectedViewPane, setSelectedViewPane] = useState<ViewPane>("REPORT");

  const [apeReportTabs, setApeReportTabs] = useState<
    Record<string, ApeReportTab>
  >({});

  const [apeChildReports, setApeChildReports] = useState<Record<string, any>>(
    {},
  );

  const scheduleLiveDashboardRefresh = React.useCallback(() => {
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

      if (!id || !status) return;

      console.log("📣 Micro dashboard live status:", {
        id,
        status,
      });

      // Immediate status badge update.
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

      // Keep selected reports synchronized.
      setSelectedReportsById((prev) => {
        const existing = prev[id];

        if (!existing) return prev;

        return {
          ...prev,
          [id]: {
            ...existing,
            status,
          },
        };
      });

      // Keep an open View / Update modal synchronized.
      setSelectedReport((prev) =>
        prev?.id === id
          ? {
              ...prev,
              status,
            }
          : prev,
      );

      // APE Validation Report + APE Report use the parent workflow status.
      setApeChildReports((prev) => {
        let changed = false;
        const next = { ...prev };

        for (const key of Object.keys(next)) {
          if (!key.startsWith(`${id}:`)) continue;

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

      // Server-side filters / pagination / totals must be recalculated.
      scheduleLiveDashboardRefresh();
    };

    const onReportUpdated = () => {
      scheduleLiveDashboardRefresh();
    };

    const onReportCreated = () => {
      scheduleLiveDashboardRefresh();
    };

    const onSocketConnect = () => {
      // Recover anything missed during a temporary disconnect.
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
  useEffect(() => {
    if (formFilter !== "SYS" && formFilter !== "ID" && formFilter !== "ALL")
      return;
    const refresh = () => {
      if (document.visibilityState === "visible")
        scheduleLiveDashboardRefresh();
    };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [formFilter, scheduleLiveDashboardRefresh]);

  const [singlePrintJob, setSinglePrintJob] = useState<{
    report: Report;
    pane: "FORM" | "REPORT";
  } | null>(null);

  const [apeSinglePrintJob, setApeSinglePrintJob] = useState<{
    report: any;
    reportType: ApeReportTab;
  } | null>(null);

  // ✅ Loading guards for buttons
  const [printingBulk, setPrintingBulk] = useState(false);
  const [printingSingle, setPrintingSingle] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // ✅ Per-row update guard
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // ✅ Modal update guard
  const [modalUpdating, setModalUpdating] = useState(false);

  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);

  const navigate = useNavigate();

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
  const [workspaceSysSnapshots, setWorkspaceSysSnapshots] = useState<Report[]>(
    [],
  );
  const workspaceReports = useMemo(() => {
    const map = new Map<string, Report>();

    workspaceSysSnapshots.forEach((r) => map.set(r.id, r));
    Object.values(selectedReportsById).forEach((r) => map.set(r.id, r));
    reports.forEach((r) => map.set(r.id, r));
    workspaceSysSnapshots.forEach((r) => {
      const current = map.get(r.id);
      if (!current || (r.version ?? 0) > (current.version ?? 0))
        map.set(r.id, r);
    });

    return workspaceIds.map((id) => map.get(id)).filter(Boolean) as Report[];
  }, [workspaceIds, reports, selectedReportsById, workspaceSysSnapshots]);

  const fetchMicroDashboardReports = async () => {
    const params = new URLSearchParams();

    params.set("page", String(page));
    params.set("perPage", String(perPage));

    params.set("form", formFilter);
    params.set("status", String(statusFilter));

    params.set("sortBy", sortBy);
    params.set("sortDir", sortDir);

    const dateField =
      sortBy === "dateTested"
        ? "dateTested"
        : sortBy === "createdAt"
          ? "createdAt"
          : sortBy === "updatedAt"
            ? "updatedAt"
            : "dateSent";

    params.set("dateField", dateField);
    params.set("rangeType", numberRangeType);
    if (pinnedIds.length) {
      params.set("pinnedIds", pinnedIds.join(","));
    }

    if (discardedCorrectionIds.length) {
      params.set("discardedCorrectionIds", discardedCorrectionIds.join(","));
    }

    if (debouncedSearchClient.trim())
      params.set("client", debouncedSearchClient.trim());
    if (debouncedSearchReport.trim())
      params.set("report", debouncedSearchReport.trim());
    if (debouncedSearchText.trim()) params.set("q", debouncedSearchText.trim());

    const dateRange = getPresetRange(datePreset, fromDate, toDate);

    if (dateRange.from) params.set("from", dateRange.from);
    if (dateRange.to) params.set("to", dateRange.to);

    if (debouncedFormNoFrom.trim())
      params.set("formFrom", debouncedFormNoFrom.trim());
    if (debouncedFormNoTo.trim())
      params.set("formTo", debouncedFormNoTo.trim());

    if (debouncedReportNoFrom.trim())
      params.set("reportFrom", debouncedReportNoFrom.trim());
    if (debouncedReportNoTo.trim())
      params.set("reportTo", debouncedReportNoTo.trim());

    return api<{
      rows: Report[];
      total: number;
      page: number;
      perPage: number;
      totalPages: number;
    }>(`/micro-dashboard/reports?${params.toString()}`);
  };

  useEffect(() => {
    let abort = false;

    /*
     * WebSocket refreshes should not replace the table with
     * loading skeletons.
     */
    const silentRefresh = silentRefreshNextRef.current;
    silentRefreshNextRef.current = false;

    async function loadMicroDashboardReports() {
      try {
        if (!silentRefresh) {
          setLoading(true);
        }

        setError(null);

        const res = await fetchMicroDashboardReports();

        if (abort) return;

        setReports(res.rows);
        setServerTotal(res.total);
        setServerTotalPages(res.totalPages);

        /*
         * Refresh selected copies with authoritative dashboard data.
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

            if (!fresh) continue;

            next[id] = fresh;
            changed = true;
          }

          return changed ? next : prev;
        });

        /*
         * Keep an open report modal synchronized when that report
         * is still in the current dashboard result.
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
      } catch (e: any) {
        if (!abort) {
          setError(e?.message ?? "Failed to fetch micro dashboard");
        }
      } finally {
        if (!abort) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    if (pinsHydrated) loadMicroDashboardReports();

    return () => {
      abort = true;
    };
  }, [
    page,
    perPage,
    formFilter,
    statusFilter,
    debouncedSearchClient,
    debouncedSearchReport,
    debouncedSearchText,
    numberRangeType,
    debouncedFormNoFrom,
    debouncedFormNoTo,
    debouncedReportNoFrom,
    debouncedReportNoTo,
    sortBy,
    sortDir,
    datePreset,
    fromDate,
    toDate,
    refreshKey,
    pinnedIds,
    pinsHydrated,
    discardedCorrectionIds,
  ]);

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

  const statusOptions = useMemo(() => {
    if (formFilter === "ID" || formFilter === "SYS") return SYS_ONLY_STATUSES;
    if (formFilter === "ALL") return ALL_STATUS_OPTIONS;
    if (
      formFilter === "ENVIRONMENTAL" ||
      formFilter === "STERILITY" ||
      formFilter === "APE"
    ) {
      return STERILITY_ONLY_STATUSES;
    }

    return MICRO_ONLY_STATUSES;
  }, [formFilter]);

  useEffect(() => {
    if (!statusOptions.includes(statusFilter as any)) {
      setStatusFilter("ALL");
    }
  }, [statusOptions, statusFilter]);

  // pagination
  // const displayRows = useMemo(() => {
  //   return [...reports].sort((a, b) => {
  //     const aPinned = pinnedIds.includes(a.id) ? 1 : 0;
  //     const bPinned = pinnedIds.includes(b.id) ? 1 : 0;

  //     if (aPinned !== bPinned) {
  //       return bPinned - aPinned;
  //     }

  //     return 0;
  //   });
  // }, [reports, pinnedIds]);

  const displayRows = useMemo(() => {
    const correctionRows: Report[] = [];
    const pinnedRows: Report[] = [];
    const normalRows: Report[] = [];

    for (const report of reports) {
      const hasCorrection =
        isCorrectionPriorityStatus(report.status) &&
        !discardedCorrectionIds.includes(report.id);

      if (hasCorrection) {
        // Priority 1
        correctionRows.push(report);
        continue;
      }

      if (pinnedIds.includes(report.id)) {
        // Priority 2
        pinnedRows.push(report);
        continue;
      }

      // Priority 3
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
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    datePreset,
    fromDate,
    toDate,
    sortBy,
    sortDir,
    refreshKey,
  ]);

  function saveDashboardPage(nextPage: number) {
    const sp = new URLSearchParams(searchParams);

    if (nextPage > 1) {
      sp.set("p", String(nextPage));
    } else {
      sp.delete("p");
    }

    sessionStorage.setItem("/microDashboard:lastSearch", `?${sp.toString()}`);
    sessionStorage.setItem("lastSearch:/microDashboard", `?${sp.toString()}`);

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
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    sortBy,
    sortDir,
    perPage,
    datePreset,
    fromDate,
    toDate,
  ]);

  // const didHydrateRef = React.useRef(false);

  // useEffect(() => {
  //   if (!hydratedFromUrlRef.current) return;

  //   if (!didHydrateRef.current) {
  //     didHydrateRef.current = true;
  //     return;
  //   }

  //   setPage(1);
  // }, [
  //   formFilter,
  //   statusFilter,
  //   searchClient,
  //   searchReport,
  //   searchText,
  //   numberRangeType,
  //   formNoFrom,
  //   formNoTo,
  //   reportNoFrom,
  //   reportNoTo,
  //   perPage,
  //   datePreset,
  //   fromDate,
  //   toDate,
  // ]);

  function canUpdateThisReportLocal(r: Report, user?: any) {
    if (isTerminalStatus(r.status)) return false;

    const role = user?.role as Role | undefined;
    if (r.formType === "ENVIRONMENTAL")
      return canShowEnvironmentalUpdateButton(role, String(r.status));
    if (isId(r))
      return (
        (r.status === "UNDER_TESTING_REVIEW" &&
          ["MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(role || "")) ||
        (["UNDER_QA_REVIEW", "UNDER_QA_FINAL_REVIEW"].includes(r.status) &&
          ["QA", "ADMIN", "SYSTEMADMIN"].includes(role || "")) ||
        (r.status === "UNDER_ADMIN_REVIEW" &&
          ["ADMIN", "SYSTEMADMIN"].includes(role || ""))
      );
    if (isSys(r)) {
      if (["DRAFT", "UNDER_TESTING_REVIEW"].includes(r.status)) {
        return ["MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(role || "");
      }
      if (["UNDER_QA_REVIEW", "UNDER_QA_FINAL_REVIEW"].includes(r.status)) {
        return ["QA", "ADMIN", "SYSTEMADMIN"].includes(role || "");
      }
      if (r.status === "UNDER_ADMIN_REVIEW")
        return ["ADMIN", "SYSTEMADMIN"].includes(role || "");
      return false;
    }

    if (r.formType === "STERILITY" || r.formType === "APE") {
      const sterilityFieldsUsedOnForm =
        r.formType === "APE"
          ? [
              "testSopNo",
              "dateTested",
              "dateCompleted",
              "comments",
              "testedBy",
              "testedDate",
            ]
          : [
              "testSopNo",
              "dateTested",
              "ftm_turbidity",
              "ftm_observation",
              "ftm_result",
              "scdb_turbidity",
              "scdb_observation",
              "scdb_result",
              "comments",
            ];

      return canShowSterilityUpdateButton(
        role,
        r.status as SterilityReportStatus,
        sterilityFieldsUsedOnForm,
      );
    }

    // MICRO + MICRO_WATER
    const microFieldsUsedOnForm = [
      "testSopNo",
      "dateTested",
      "preliminaryResults",
      "preliminaryResultsDate",
      "tbc_gram",
      "tbc_result",
      "tmy_gram",
      "tmy_result",
      "pathogens",
      "comments",
      "testedBy",
      "testedDate",
    ];

    return canShowUpdateButton(
      role,
      r.status as ReportStatus,
      microFieldsUsedOnForm,
    );
  }

  useEffect(() => {
    if (!hydratedFromUrlRef.current) return;

    const sp = new URLSearchParams();

    if (formFilter !== "ALL") sp.set("form", formFilter);
    sp.set("status", String(statusFilter));

    if (searchClient.trim()) sp.set("client", searchClient.trim());
    if (searchReport.trim()) sp.set("report", searchReport.trim());
    if (searchText.trim()) sp.set("q", searchText.trim());

    sp.set("sortBy", sortBy);
    sp.set("sortDir", sortDir);
    sp.set("pp", String(perPage));
    // sp.set("p", String(pageClamped));

    if (page !== 1) {
      sp.set("p", String(page));
    } else {
      sp.delete("p");
    }
    sp.set("dp", datePreset);

    if (fromDate) sp.set("from", fromDate);
    if (toDate) sp.set("to", toDate);

    sp.set("rangeType", numberRangeType);

    if (formNoFrom.trim()) sp.set("formFrom", formNoFrom.trim());
    if (formNoTo.trim()) sp.set("formTo", formNoTo.trim());
    if (reportNoFrom.trim()) sp.set("reportFrom", reportNoFrom.trim());
    if (reportNoTo.trim()) sp.set("reportTo", reportNoTo.trim());

    if (sp.toString() !== searchParams.toString()) {
      setSearchParams(sp, { replace: true });
    }
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    searchText,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    sortBy,
    sortDir,
    perPage,
    page,
    datePreset,
    fromDate,
    toDate,
    searchParams,
    setSearchParams,
  ]);

  useEffect(() => {
    const next = getInitialMicroFilters(searchParams, FILTER_STORAGE_KEY);

    setFormFilter(next.formFilter);
    setStatusFilter(next.statusFilter);
    setSearchClient(next.searchClient);
    setSearchReport(next.searchReport);
    setSearchText(next.searchText);

    setNumberRangeType(next.numberRangeType);
    setFormNoFrom(next.formNoFrom);
    setFormNoTo(next.formNoTo);
    setReportNoFrom(next.reportNoFrom);
    setReportNoTo(next.reportNoTo);

    setSortBy(next.sortBy);
    setSortDir(next.sortDir);
    setPerPage(next.perPage);
    setPage(next.page);

    setDatePreset(next.datePreset);
    setFromDate(next.fromDate);
    setToDate(next.toDate);

    hydratedFromUrlRef.current = true;
  }, [searchParams, FILTER_STORAGE_KEY]);
  useEffect(() => {
    statusChipRefs.current = {};
  }, [formFilter]);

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
  }, [statusFilter, statusOptions, formFilter, searchParams]);

  // function goToReportEditor(r: Report) {
  //   const slug = formTypeToSlug[r.formType] || "micro-mix";
  //   const returnTo = encodeURIComponent(
  //     window.location.pathname + window.location.search,
  //   );

  //   navigate(`/reports/${slug}/${r.id}?returnTo=${returnTo}`);
  // }

  // selection
  // selection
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

  const allOnPageSelected =
    pageRows.length > 0 && pageRows.every((r) => selectedIds.includes(r.id));

  const toggleSelectPage = () => {
    if (allOnPageSelected) {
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

  const handlePrintSelected = () => {
    if (printingBulk) return; // 🚫 prevent double
    if (!selectedIds.length) return;

    // ✅ AUDIT: bulk print
    logUiEvent({
      action: "UI_PRINT_SELECTED",
      entity: "Report",
      details: `Printed selected reports (${selectedIds.length})`,
      entityId: selectedIds.join(","),
      meta: {
        reportIds: selectedIds,
        count: selectedIds.length,
      },
      formNumber: selected[0]?.formNumber || null,
      reportNumber: selected[0]?.reportNumber || null,
      formType: selected[0]?.formType || null,
      clientCode: selected[0]?.client || null,
    });

    setPrintingBulk(true);
    setIsBulkPrinting(true);
  };

  const selectedReportObjects = selectedIds
    .map((id) => selectedReportsById[id] || reports.find((r) => r.id === id))
    .filter(Boolean) as Report[];

  const selected = selectedReportObjects;

  const selectedSameKindAndStatus = useMemo(() => {
    if (!selected.length || selected.some(isInternalReport)) return false;

    const kind0 = getReportKind(selected[0]);
    const status0 = String(selected[0].status);

    return selected.every(
      (r) => getReportKind(r) === kind0 && String(r.status) === status0,
    );
  }, [selected]);

  const commonNextStatuses = useMemo(() => {
    if (!selected.length) return [];
    if (!selectedSameKindAndStatus) return [];

    return intersectAll(selected.map(getNextStatusesForReport));
  }, [selected, selectedSameKindAndStatus]);

  useEffect(() => {
    const close = () => setBulkMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  async function autoAdvanceAndOpen(r: Report, actor: string): Promise<Report> {
    if (isInternalReport(r)) return r;
    let updatedReport: Report | null = null;

    const move = async (nextStatus: string, reason: string) => {
      updatedReport = await setStatus(r, nextStatus, reason);
    };

    const isSterility =
      r.formType === "ENVIRONMENTAL" ||
      r.formType === "STERILITY" ||
      r.formType === "APE";

    if (isSterility) {
      if (r.status === "SUBMITTED_BY_CLIENT") {
        await move("UNDER_TESTING_REVIEW", "Move to sterility testing");
      } else if (r.status === "CLIENT_NEEDS_CORRECTION") {
        await move(
          "UNDER_TESTING_REVIEW",
          "Move to sterility resubmission testing",
        );
      } else if (r.status === "RESUBMISSION_BY_CLIENT") {
        await move("UNDER_TESTING_REVIEW", "Resubmitted by client");
      } else if (r.status === "QA_NEEDS_CORRECTION") {
        await move("UNDER_TESTING_REVIEW", `Set by ${actor}`);
      }
    } else {
      if (r.status === "SUBMITTED_BY_CLIENT") {
        await move(
          "UNDER_PRELIMINARY_TESTING_REVIEW",
          "Move to prelim testing",
        );
      } else if (r.status === "CLIENT_NEEDS_PRELIMINARY_CORRECTION") {
        await move("UNDER_PRELIMINARY_TESTING_REVIEW", "Move to RESUBMISSION");
      } else if (r.status === "PRELIMINARY_APPROVED") {
        await move("UNDER_FINAL_TESTING_REVIEW", "Move to final testing");
      } else if (r.status === "PRELIMINARY_RESUBMISSION_BY_CLIENT") {
        await move("UNDER_PRELIMINARY_TESTING_REVIEW", "Resubmitted by client");
      } else if (r.status === "CLIENT_NEEDS_FINAL_CORRECTION") {
        await move("UNDER_FINAL_TESTING_REVIEW", `Set by ${actor}`);
      } else if (r.status === "QA_NEEDS_PRELIMINARY_CORRECTION") {
        await move("UNDER_PRELIMINARY_TESTING_REVIEW", `Set by ${actor}`);
      } else if (r.status === "QA_NEEDS_FINAL_CORRECTION") {
        await move("UNDER_FINAL_TESTING_REVIEW", `Set by ${actor}`);
      }
    }

    if (updatedReport) {
      setReports((prev) =>
        prev.map((x) =>
          x.id === r.id
            ? {
                ...x,
                ...updatedReport!,
                status: updatedReport!.status,
                reportNumber: updatedReport!.reportNumber ?? x.reportNumber,
                version:
                  typeof updatedReport!.version === "number"
                    ? updatedReport!.version
                    : (x.version ?? 0) + 1,
              }
            : x,
        ),
      );

      return updatedReport;
    }

    return r;
  }

  async function startFinal(r: Report) {
    const reason =
      window.prompt(
        "Reason for change (21 CFR Part 11):",
        "Start final testing",
      ) || "";

    if (!reason.trim()) {
      toast.error("Reason is required.");
      return null;
    }

    const nextStatus = "UNDER_FINAL_TESTING_REVIEW";

    /*
     * 1. Change workflow status.
     * This may increment the report version in the backend.
     */
    await api(`/reports/${r.id}/change-status`, {
      method: "PATCH",
      body: JSON.stringify({
        status: nextStatus,
        reason,
      }),
    });

    /*
     * 2. IMPORTANT:
     * Reload the authoritative report after Start Final.
     *
     * Do NOT continue using `r`, because `r.version`
     * belongs to the report BEFORE the status change.
     */
    const latest = await api<Report>(`/reports/${r.id}`, {
      method: "GET",
    });

    const updated: Report = {
      ...r,
      ...latest,

      id: latest.id ?? r.id,

      status: latest.status ?? nextStatus,

      version: typeof latest.version === "number" ? latest.version : r.version,

      reportNumber: latest.reportNumber ?? r.reportNumber,
    };

    /*
     * 3. Update dashboard copy with FULL latest report,
     * not only status.
     */
    setReports((prev) =>
      prev.map((x) =>
        x.id === r.id
          ? {
              ...x,
              ...updated,
            }
          : x,
      ),
    );

    /*
     * 4. Update selected cache too.
     */
    setSelectedReportsById((prev) => {
      if (!prev[r.id]) return prev;

      return {
        ...prev,
        [r.id]: {
          ...prev[r.id],
          ...updated,
        },
      };
    });

    /*
     * 5. Open editor with CURRENT database version.
     */
    openUpdateTarget(updated);

    return updated;
  }

  // ✅ put this inside MicroDashboard(), before return
  const modalShowStartFinal =
    !!selectedReport &&
    selectedReport.formType !== "STERILITY" &&
    (selectedReport.status === "UNDER_CLIENT_PRELIMINARY_REVIEW" ||
      selectedReport.status === "PRELIMINARY_APPROVED");

  const hasActiveFilters = useMemo(() => {
    return (
      formFilter !== "ALL" ||
      statusFilter !== "ALL" ||
      searchClient.trim() !== "" ||
      searchReport.trim() !== "" ||
      searchText.trim() !== "" ||
      numberRangeType !== "FORM" ||
      formNoFrom !== "" ||
      formNoTo !== "" ||
      reportNoFrom !== "" ||
      reportNoTo !== "" ||
      sortBy !== "dateSent" ||
      sortDir !== "desc" ||
      perPage !== 10 ||
      datePreset !== "ALL" ||
      fromDate !== "" ||
      toDate !== "" ||
      selectedIds.length > 0
    );
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    searchText,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    sortBy,
    sortDir,
    perPage,
    datePreset,
    fromDate,
    toDate,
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
      case "MICRO":
        return "Micro";
      case "MICRO_WATER":
        return "Micro Water";
      case "ENVIRONMENTAL":
        return "Environmental";
      case "STERILITY":
        return "Sterility";
      case "APE":
        return "APE";
      case "ID":
        return "ID";
      case "SYS":
        return "SYS";
      default:
        return "All";
    }
  }

  function niceSortBy(value: string) {
    switch (value) {
      case "dateSent":
        return "Date Sent";
      case "reportNumber":
        return "Report #";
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

    if (formFilter !== DEFAULT_MICRO_FILTERS.formFilter) {
      chips.push({
        key: "form",
        label: `Form: ${niceFormFilter(formFilter)}`,
        onClear: () => setFormFilter(DEFAULT_MICRO_FILTERS.formFilter),
      });
    }

    if (statusFilter !== DEFAULT_MICRO_FILTERS.statusFilter) {
      chips.push({
        key: "status",
        label: `Status: ${niceStatus(String(statusFilter))}`,
        onClear: () => setStatusFilter(DEFAULT_MICRO_FILTERS.statusFilter),
      });
    }

    if (searchClient.trim()) {
      chips.push({
        key: "client",
        label: `Client: ${searchClient.trim()}`,
        onClear: () => setSearchClient(DEFAULT_MICRO_FILTERS.searchClient),
      });
    }

    if (searchReport.trim()) {
      chips.push({
        key: "report",
        label: `Report: ${searchReport.trim()}`,
        onClear: () => setSearchReport(DEFAULT_MICRO_FILTERS.searchReport),
      });
    }

    if (searchText.trim()) {
      chips.push({
        key: "search",
        label: `Search: ${searchText.trim()}`,
        onClear: () => setSearchText(DEFAULT_MICRO_FILTERS.searchText),
      });
    }

    if (datePreset !== DEFAULT_MICRO_FILTERS.datePreset || fromDate || toDate) {
      chips.push({
        key: "date",
        label:
          datePreset === "CUSTOM"
            ? `Date: ${fromDate || "Any"} → ${toDate || "Any"}`
            : `Date: ${niceStatus(datePreset)}`,
        onClear: () => {
          setDatePreset(DEFAULT_MICRO_FILTERS.datePreset);
          setFromDate(DEFAULT_MICRO_FILTERS.fromDate);
          setToDate(DEFAULT_MICRO_FILTERS.toDate);
        },
      });
    }

    const rangeFrom = numberRangeType === "FORM" ? formNoFrom : reportNoFrom;
    const rangeTo = numberRangeType === "FORM" ? formNoTo : reportNoTo;

    if (
      numberRangeType !== DEFAULT_MICRO_FILTERS.numberRangeType ||
      rangeFrom.trim() ||
      rangeTo.trim()
    ) {
      chips.push({
        key: "range",
        label: `${numberRangeType === "FORM" ? "Form" : "Report"} #: ${
          rangeFrom || "Any"
        } → ${rangeTo || "Any"}`,
        onClear: () => {
          setNumberRangeType(DEFAULT_MICRO_FILTERS.numberRangeType);
          setFormNoFrom(DEFAULT_MICRO_FILTERS.formNoFrom);
          setFormNoTo(DEFAULT_MICRO_FILTERS.formNoTo);
          setReportNoFrom(DEFAULT_MICRO_FILTERS.reportNoFrom);
          setReportNoTo(DEFAULT_MICRO_FILTERS.reportNoTo);
        },
      });
    }

    if (
      sortBy !== DEFAULT_MICRO_FILTERS.sortBy ||
      sortDir !== DEFAULT_MICRO_FILTERS.sortDir
    ) {
      chips.push({
        key: "sort",
        label: `Sort: ${niceSortBy(sortBy)} ${sortDir === "asc" ? "Asc" : "Desc"}`,
        onClear: () => {
          setSortBy(DEFAULT_MICRO_FILTERS.sortBy);
          setSortDir(DEFAULT_MICRO_FILTERS.sortDir);
        },
      });
    }

    if (perPage !== DEFAULT_MICRO_FILTERS.perPage) {
      chips.push({
        key: "perPage",
        label: `Rows: ${perPage}`,
        onClear: () => setPerPage(DEFAULT_MICRO_FILTERS.perPage),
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
    fromDate,
    toDate,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    sortBy,
    sortDir,
    perPage,
  ]);

  const clearAllFilters = () => {
    setFormFilter(DEFAULT_MICRO_FILTERS.formFilter);
    setStatusFilter(DEFAULT_MICRO_FILTERS.statusFilter);
    setSearchClient(DEFAULT_MICRO_FILTERS.searchClient);
    setSearchReport(DEFAULT_MICRO_FILTERS.searchReport);
    setSearchText(DEFAULT_MICRO_FILTERS.searchText);
    setNumberRangeType(DEFAULT_MICRO_FILTERS.numberRangeType);
    setFormNoFrom(DEFAULT_MICRO_FILTERS.formNoFrom);
    setFormNoTo(DEFAULT_MICRO_FILTERS.formNoTo);
    setReportNoFrom(DEFAULT_MICRO_FILTERS.reportNoFrom);
    setReportNoTo(DEFAULT_MICRO_FILTERS.reportNoTo);
    setSortBy(DEFAULT_MICRO_FILTERS.sortBy);
    setSortDir(DEFAULT_MICRO_FILTERS.sortDir);
    setPerPage(DEFAULT_MICRO_FILTERS.perPage);
    setPage(DEFAULT_MICRO_FILTERS.page);
    setDatePreset(DEFAULT_MICRO_FILTERS.datePreset);
    setFromDate(DEFAULT_MICRO_FILTERS.fromDate);
    setToDate(DEFAULT_MICRO_FILTERS.toDate);

    setSelectedIds([]);
    setSelectedReportsById({});

    try {
      localStorage.setItem(
        FILTER_STORAGE_KEY,
        JSON.stringify(DEFAULT_MICRO_FILTERS),
      );
    } catch {
      // ignore
    }
  };

  async function applyBulkStatusChange(toStatus: string) {
    if (selected.some(isInternalReport)) {
      toast.error("SYS and ID reports use dedicated workflows");
      return;
    }
    setBulkUpdating(true);

    try {
      await Promise.all(
        selected.map((r) => setStatus(r, toStatus, "Bulk Status Change")),
      );

      const KEEP_STATUSES = new Set<string>([
        ...MICRO_ONLY_STATUSES.filter((s) => s !== "ALL").map(String),
        ...STERILITY_ONLY_STATUSES.filter((s) => s !== "ALL").map(String),
      ]);

      setReports((prev) => {
        const updated = prev.map((x) =>
          selectedIds.includes(x.id)
            ? {
                ...x,
                status: toStatus,
                version: (x.version ?? 0) + 1,
              }
            : x,
        );

        return updated.filter((r) => KEEP_STATUSES.has(String(r.status)));
      });

      logUiEvent({
        action: "UI_BULK_STATUS_CHANGE",
        entity: "Report",
        entityId: selectedIds.join(","),
        details: `Bulk status → ${toStatus} (${selectedIds.length})`,
        meta: {
          reportIds: selectedIds,
          count: selectedIds.length,
          fromStatus: String(selected[0]?.status ?? ""),
          toStatus,
          kind: getReportKind(selected[0]),
        },
        formNumber: selected[0]?.formNumber || null,
        reportNumber: selected[0]?.reportNumber || null,
        formType: selected[0]?.formType || null,
        clientCode: selected[0]?.client || null,
      });

      setSelectedIds([]);
      setSelectedReportsById({});
    } finally {
      setBulkUpdating(false);
    }
  }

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
          numberRangeType,
          formNoFrom,
          formNoTo,
          reportNoFrom,
          reportNoTo,
          sortBy,
          sortDir,
          perPage,
          page,
          datePreset,
          fromDate,
          toDate,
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
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    sortBy,
    sortDir,
    perPage,
    page,
    datePreset,
    fromDate,
    toDate,
  ]);

  useEffect(() => {
    setSelectedIds([]);
    setSelectedReportsById({});
  }, [
    page,
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    searchText,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    datePreset,
    fromDate,
    toDate,
    perPage,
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

  function canUpdateAnyReport(r: Report, user?: any) {
    return canUpdateThisReportLocal(r, user);
  }

  function openViewTarget(clicked: Report) {
    const targets = getTargetsForAction(clicked);

    if (targets.length > 1) {
      setSelectedReport(null);
      setSelectedModalMode("VIEW");
      setWorkspaceSysSnapshots(targets.filter(isInternalReport));
      setWorkspaceIds(targets.map((r) => r.id));
      setWorkspaceMode("VIEW");
      setWorkspaceLayout("VERTICAL");
      setWorkspaceActiveId(clicked.id);
      setWorkspaceOpen(true);
      return;
    }

    setSelectedModalMode("VIEW");
    setSelectedViewPane(
      clicked.formType === "ENVIRONMENTAL" ? "FORM" : defaultViewPane(),
    );
    setSelectedReport(clicked);
  }

  function openUpdateTarget(clicked: Report) {
    const targets = getTargetsForAction(clicked).filter((r) =>
      canUpdateAnyReport(r, user),
    );

    if (!targets.length) {
      toast.error("No selected reports are available for update");
      return;
    }

    // ✅ For single APE update, do NOT open ReportWorkspaceModal.
    // Open the normal modal directly in REPORT section.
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

    setWorkspaceSysSnapshots(targets.filter(isInternalReport));
    setWorkspaceIds(targets.map((r) => r.id));
    setWorkspaceMode("UPDATE");
    setWorkspaceLayout("VERTICAL");
    setWorkspaceActiveId(clicked.id);
    setWorkspaceOpen(true);
  }

  function handleWorkspaceReportChanged(updated: any) {
    if (!updated?.id) return;
    if (isInternalReport(updated)) {
      setWorkspaceSysSnapshots((prev) =>
        prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)),
      );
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
  }

  // ✅ Load saved APE Validation Report / APE Report after page reload
  // ✅ Load saved APE Validation Report / APE Report after page reload
  useEffect(() => {
    const currentParent = selectedReport;

    if (!currentParent || currentParent.formType !== "APE") return;

    const parent: Report = currentParent;
    let cancelled = false;

    async function loadSavedApeChildReports() {
      try {
        const parentId = parent.id;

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

  if (!colsHydrated || !pinsHydrated) {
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
      const target = isId(r) ? "id-report" : "system-suitability";
      navigate(
        `/reports/${target}/${encodeURIComponent(r.id)}/edit?returnTo=${encodeURIComponent(location.pathname + location.search)}&correction=${encodeURIComponent(kinds[0])}`,
      );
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
  const selectedHasCorrectionLockedStatus = selectedReportObjects.some((r) =>
    isCorrectionFlowStatus(String(r.status)),
  );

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

        // Preserve the real parent APE identifiers.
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

    // These are forward/approval statuses. Hold/reject/correction statuses
    // should still be allowed so users can request fixes.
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

    const validationChild =
      currentChild?.reportType === "APE_VALIDATION_REPORT"
        ? { ...validationChildBase, ...currentChild }
        : validationChildBase;

    const apeChild =
      currentChild?.reportType === "APE_REPORT"
        ? { ...apeChildBase, ...currentChild }
        : apeChildBase;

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
          report={report}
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
          report={report}
          onClose={() => setSelectedReport(null)}
          showSwitcher={false}
          pane="ATTACHMENTS"
          onPaneChange={setSelectedViewPane}
        />
      );
    }

    // VIEW mode Report tab should be read-only
    return renderApeReportTabs(report, true);
  }

  function discardCorrectionPriority(reportId: string) {
    const ok = window.confirm(
      "Remove this correction from the priority section?\n\n" +
        "The correction will NOT be resolved or deleted. " +
        "The report will remain on your dashboard.",
    );

    if (!ok) return;

    setDiscardedCorrectionIds((prev) => {
      if (prev.includes(reportId)) return prev;

      return [...prev, reportId];
    });
  }

  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

  return (
    <div className="p-6">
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

      #bulk-print-root .id-bulk-page { min-height:0 !important; height:auto !important; }
      #bulk-print-root .sys-bulk-page { min-height: 0 !important; height: auto !important; }
      #bulk-print-root .sys-sheet { position: static !important; width: 100% !important; min-height: 0 !important; margin: 0 !important; padding: 0 4mm !important; box-shadow: none !important; border: none !important; }
      #bulk-print-root .sys-sheet, #bulk-print-root .sys-sheet * { visibility: visible !important; }
      #bulk-print-root .report-page.env-bulk-page { min-height:0!important; height:auto!important; break-inside:auto!important; page-break-inside:auto!important; }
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
              <BulkPrintArea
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
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-[1_0_400px] max-w-full">
          <h1 className="text-2xl font-bold tracking-tight">Micro Dashboard</h1>
          <p className="text-sm text-slate-500">
            Queue of Micro Mix, Micro Water, Sterility, APE,
            <br />
            System Suitability and ID reports for micro team.
          </p>
        </div>

        <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
          {ENABLE_BULK_STATUS && (
            <div className="relative">
              <button
                type="button"
                disabled={
                  !selectedIds.length ||
                  !selectedSameKindAndStatus ||
                  bulkUpdating ||
                  printingBulk
                }
                onClick={(e) => {
                  e.stopPropagation();
                  setBulkMenuOpen((o) => !o);
                }}
                className={classNames(
                  "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium shadow-sm transition",
                  selectedIds.length && selectedSameKindAndStatus
                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                    : "bg-slate-200 text-slate-500 cursor-not-allowed",
                )}
              >
                {bulkUpdating ? <Spinner /> : "⚡"}
                {bulkUpdating
                  ? "Applying..."
                  : `Bulk Status (${selectedIds.length})`}
              </button>

              {bulkMenuOpen && commonNextStatuses.length > 0 && (
                <div className="absolute right-0 mt-2 w-64 rounded-xl border bg-white shadow-lg ring-1 ring-black/5 z-20">
                  <div className="py-1 text-sm">
                    {commonNextStatuses.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="flex w-full items-center px-3 py-2 text-left hover:bg-slate-100"
                        onClick={async () => {
                          if (bulkUpdating) return;
                          setBulkMenuOpen(false);

                          try {
                            await applyBulkStatusChange(s);
                          } catch (e: any) {
                            toast.error(
                              e?.message || "Bulk status update failed",
                            );
                          }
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
              disabled={
                !selectedIds.length ||
                selectedHasCorrectionLockedStatus ||
                (selectedReportObjects.some(isInternalReport) &&
                  selectedReportObjects.length !== 1) ||
                printingBulk
              }
              className={classNames(
                "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium shadow-sm disabled:opacity-60 disabled:cursor-not-allowed",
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
            onClick={handlePrintSelected}
            disabled={!selectedIds.length || printingBulk}
            className={classNames(
              "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium shadow-sm disabled:opacity-60 disabled:cursor-not-allowed",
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

          {(formFilter === "SYS" || formFilter === "ID") && (
            <button
              type="button"
              className="inline-flex shrink-0 items-center whitespace-nowrap rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-blue-700"
              onClick={() =>
                navigate(
                  formFilter === "ID"
                    ? "/reports/id-report/new"
                    : `/reports/system-suitability/new?returnTo=${encodeURIComponent("/microDashboard?form=SYS")}`,
                )
              }
            >
              + Create reports
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (refreshing) return;
              setRefreshing(true);
              setRefreshKey((x) => x + 1);
            }}
            disabled={refreshing}
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3 py-2 text-sm font-medium shadow-sm hover:bg-slate-50 disabled:opacity-60"
          >
            {refreshing ? <SpinnerDark /> : "↻"}
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* Form Type filter */}
      <div className="mb-3 border-b border-slate-200">
        <nav className="-mb-px flex gap-6 text-sm">
          {(
            [
              "ALL",
              "MICRO",
              "MICRO_WATER",
              "STERILITY",
              "ENVIRONMENTAL",
              "APE",
              "SYS",
              "ID",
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
                  ? "All"
                  : ft === "MICRO"
                    ? "Micro"
                    : ft === "ENVIRONMENTAL"
                      ? "Environmental"
                      : ft === "STERILITY"
                        ? "Sterility"
                        : ft === "APE"
                          ? "APE"
                          : ft === "SYS" || ft === "ID"
                            ? ft
                            : "Micro Water"}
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
              onClick={() => setStatusFilter(String(s))}
              className={classNames(
                "whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ring-1 transition",
                statusFilter === String(s)
                  ? "bg-blue-600 text-white ring-blue-600"
                  : "bg-slate-50 text-slate-700 hover:bg-slate-100 ring-slate-200",
              )}
            >
              {niceStatus(String(s))}
            </button>
          ))}
        </div>

        {/* Row 1 */}
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={classNames(
                `w-full ${filterControlBase}`,
                activeInputClass(
                  statusFilter !== DEFAULT_MICRO_FILTERS.statusFilter,
                ),
              )}
            >
              {statusOptions.map((s) => (
                <option key={String(s)} value={String(s)}>
                  {niceStatus(String(s))}
                </option>
              ))}
            </select>
          </div>

          <div className="relative lg:col-span-8">
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search client, code, form #, report #, lot #, formula, description, status..."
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
        </div>

        {/* Row 2 */}
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-2">
            <select
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as DatePreset)}
              className={classNames(
                `w-full ${filterControlBase}`,
                activeInputClass(
                  datePreset !== DEFAULT_MICRO_FILTERS.datePreset ||
                    !!fromDate ||
                    !!toDate,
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
          </div>

          <div className="lg:col-span-2">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setDatePreset("CUSTOM");
              }}
              disabled={datePreset !== "CUSTOM"}
              className={classNames(
                `w-full ${filterControlBase}`,
                activeInputClass(!!fromDate),
                datePreset !== "CUSTOM" && "opacity-60 cursor-not-allowed",
              )}
            />
          </div>

          <div className="lg:col-span-2">
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setDatePreset("CUSTOM");
              }}
              disabled={datePreset !== "CUSTOM"}
              className={classNames(
                `w-full ${filterControlBase}`,
                activeInputClass(!!toDate),
                datePreset !== "CUSTOM" && "opacity-60 cursor-not-allowed",
              )}
            />
          </div>

          <div className="lg:col-span-2">
            <select
              value={numberRangeType}
              onChange={(e) =>
                setNumberRangeType(e.target.value as "FORM" | "REPORT")
              }
              className={classNames(
                `w-full ${filterControlBase}`,
                activeInputClass(
                  numberRangeType !== DEFAULT_MICRO_FILTERS.numberRangeType ||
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
          </div>

          <div className="lg:col-span-2">
            <input
              type="number"
              placeholder="From"
              value={numberRangeType === "FORM" ? formNoFrom : reportNoFrom}
              onChange={(e) => {
                if (numberRangeType === "FORM") setFormNoFrom(e.target.value);
                else setReportNoFrom(e.target.value);
              }}
              className={classNames(
                `w-full ${filterControlBase}`,
                activeInputClass(
                  numberRangeType === "FORM"
                    ? formNoFrom.trim() !== ""
                    : reportNoFrom.trim() !== "",
                ),
              )}
            />
          </div>

          <div className="lg:col-span-2">
            <input
              type="number"
              placeholder="To"
              value={numberRangeType === "FORM" ? formNoTo : reportNoTo}
              onChange={(e) => {
                if (numberRangeType === "FORM") setFormNoTo(e.target.value);
                else setReportNoTo(e.target.value);
              }}
              className={classNames(
                `w-full ${filterControlBase}`,
                activeInputClass(
                  numberRangeType === "FORM"
                    ? formNoTo.trim() !== ""
                    : reportNoTo.trim() !== "",
                ),
              )}
            />
          </div>
        </div>

        {/* Row 3 */}
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <select
              value={sortBy}
              onChange={(e) =>
                setSortBy(
                  e.target.value as
                    | "dateSent"
                    | "reportNumber"
                    | "dateTested"
                    | "createdAt"
                    | "updatedAt",
                )
              }
              className={classNames(
                `min-w-[190px] ${filterControlBase}`,
                activeInputClass(sortBy !== DEFAULT_MICRO_FILTERS.sortBy),
              )}
            >
              <option value="dateSent">Date Sent</option>
              <option value="reportNumber">Report #</option>
              <option value="dateTested">Date Tested</option>
              <option value="createdAt">Created At</option>
              <option value="updatedAt">Updated At</option>
            </select>

            <button
              type="button"
              onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
              className={classNames(
                "inline-flex h-10 min-w-[42px] items-center justify-center rounded-lg border px-3 text-sm transition hover:bg-slate-50",
                sortDir !== DEFAULT_MICRO_FILTERS.sortDir
                  ? "border-blue-500 bg-blue-50 text-blue-700 ring-2 ring-blue-300 shadow-sm"
                  : "bg-white ring-1 ring-inset ring-slate-200",
              )}
              title={sortDir === "asc" ? "Ascending" : "Descending"}
            >
              {sortDir === "asc" ? "↑" : "↓"}
            </button>
          </div>

          <button
            type="button"
            onClick={clearAllFilters}
            disabled={!hasActiveFilters}
            className={classNames(
              "inline-flex h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium shadow-sm transition",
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

      {/* Content card */}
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
                  <th className="bg-slate-50 px-4 py-3 font-medium w-10 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleSelectPage}
                    />
                  </th>
                  {selectedCols.map((k) => (
                    <th
                      key={k}
                      className="bg-slate-50 px-4 py-3 font-medium whitespace-nowrap"
                    >
                      {COLS.find((c) => c.key === k)?.label ?? k}
                    </th>
                  ))}
                  <th className="bg-slate-50 px-4 py-3 font-medium whitespace-nowrap">
                    Status
                  </th>
                  <th className="sticky top-0 right-0 z-40 bg-slate-50 px-4 py-3 font-medium shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.12)]">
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
                                {COLS.map((c) => {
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
                  [...Array(7)].map((_, i) => (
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
                        <div className="h-8 w-36 animate-pulse rounded bg-slate-200" />
                      </td>
                    </tr>
                  ))}

                {!loading &&
                  pageRows.map((r) => {
                    const rowBusy = updatingId === r.id;

                    const isCorrectionImportant =
                      isCorrectionPriorityStatus(r.status) &&
                      !discardedCorrectionIds.includes(r.id);

                    const showStartFinal =
                      r.formType !== "STERILITY" &&
                      (r.status === "UNDER_CLIENT_PRELIMINARY_REVIEW" ||
                        r.status === "PRELIMINARY_APPROVED");

                    const badgeClass =
                      r.formType === "ENVIRONMENTAL" ||
                      r.formType === "STERILITY" ||
                      r.formType === "APE" ||
                      isInternalReport(r)
                        ? (STERILITY_STATUS_COLORS[
                            r.status as SterilityReportStatus
                          ] ??
                          "bg-slate-100 text-slate-800 ring-1 ring-slate-200")
                        : (STATUS_COLORS[r.status as ReportStatus] ??
                          "bg-slate-100 text-slate-800 ring-1 ring-slate-200");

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
                            {/* Existing Status */}
                            <span
                              className={classNames(
                                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ring-1",
                                badgeClass,
                              )}
                            >
                              {niceStatus(String(r.status))}
                            </span>

                            {/* Correction priority */}
                            {isCorrectionImportant && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-1 text-xs font-bold text-red-700 ring-1 ring-red-200">
                                ⚠ Correction
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="sticky right-0 z-20 bg-white px-4 py-3 shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.08)]">
                          <div className="flex items-center gap-2">
                            <button
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
                              onClick={() => {
                                logUiEvent({
                                  action: "UI_VIEW",
                                  entity: "Micro Report",
                                  entityId: r.id,
                                  details: `Viewed ${r.formNumber}`,
                                  meta: {
                                    formNumber: r.formNumber,
                                    formType: r.formType,
                                    status: r.status,
                                  },
                                  formNumber: r.formNumber,
                                  reportNumber: r.reportNumber,
                                  formType: r.formType,
                                  clientCode: r.client || null,
                                });

                                // setSelectedReport(r);
                                openViewTarget(r);
                              }}
                              disabled={rowBusy}
                            >
                              View
                            </button>

                            {showStartFinal ? (
                              <button
                                disabled={rowBusy}
                                className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-purple-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                onClick={async () => {
                                  if (rowBusy) return;

                                  setUpdatingId(r.id);

                                  try {
                                    await startFinal(r);
                                  } catch (e: any) {
                                    toast.error(
                                      e?.message || "Failed to start final",
                                    );
                                  } finally {
                                    setUpdatingId(null);
                                  }
                                }}
                              >
                                {rowBusy ? <Spinner /> : null}
                                {rowBusy ? "Starting..." : "Start Final"}
                              </button>
                            ) : (
                              canUpdateThisReportLocal(r, user) && (
                                <button
                                  disabled={rowBusy}
                                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                  onClick={async () => {
                                    if (rowBusy) return;

                                    setUpdatingId(r.id);

                                    try {
                                      const updated = await autoAdvanceAndOpen(
                                        r,
                                        "micro",
                                      );

                                      openUpdateTarget(updated);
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
                              )
                            )}

                            {/* Dismiss correction priority */}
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
                      No reports found for{" "}
                      <span className="font-medium">
                        {niceStatus(String(statusFilter))}
                      </span>
                      {searchText ? (
                        <>
                          {" "}
                          matching{" "}
                          <span className="font-medium">“{searchText}”</span>.
                        </>
                      ) : (
                        "."
                      )}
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
              Showing <span className="font-medium">{start + 1}</span>–
              <span className="font-medium">{Math.min(end, total)}</span> of
              <span className="font-medium"> {total}</span>
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="perPage"
                className="text-sm text-slate-600 whitespace-nowrap"
              >
                Rows
              </label>
              <select
                id="perPage"
                value={perPage}
                onChange={(e) => setPerPage(Number(e.target.value))}
                className="w-24 rounded-lg border bg-white px-3 py-2 text-sm ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-blue-500"
              >
                {[10, 20, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <button
                className="rounded-lg border px-3 py-1.5 disabled:opacity-50"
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

      {/* Modal */}
      {selectedReport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedReport(null);
              setSelectedModalMode("VIEW");
              setSelectedViewPane("REPORT");
            }
          }}
        >
          <div className="h-[90vh] max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-2xl bg-white shadow-xl flex flex-col">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-6 py-4">
              <h2 className="text-lg font-semibold">
                Report ({displayReportNo(selectedReport)})
              </h2>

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

              <div className="flex items-center gap-2">
                {/* Print this report */}
                <button
                  disabled={
                    printingSingle ||
                    (selectedReport.formType === "ENVIRONMENTAL" &&
                      selectedViewPane !== "FORM") ||
                    (isInternalReport(selectedReport) &&
                      selectedViewPane === "ATTACHMENTS")
                  }
                  className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                  onClick={() => {
                    if (printingSingle) return;
                    if (
                      selectedReport.formType === "ENVIRONMENTAL" &&
                      selectedViewPane !== "FORM"
                    ) {
                      toast.error(
                        "Only the Environmental submission can be printed at this stage",
                      );
                      return;
                    }

                    logUiEvent({
                      action: "UI_PRINT_SINGLE",
                      entity:
                        selectedReport.formType === "APE" &&
                        selectedViewPane === "REPORT"
                          ? getApeReportTab(selectedReport.id)
                          : "MicroReport",
                      entityId: selectedReport.id,
                      details:
                        selectedReport.formType === "APE" &&
                        selectedViewPane === "REPORT"
                          ? `Printed ${getApeReportTab(selectedReport.id)} for ${selectedReport.formNumber}`
                          : `Printed ${selectedReport.formNumber}`,
                      meta: {
                        formNumber: selectedReport.formNumber,
                        formType: selectedReport.formType,
                        status: selectedReport.status,
                        pane: selectedViewPane,
                        apeReportTab:
                          selectedReport.formType === "APE"
                            ? getApeReportTab(selectedReport.id)
                            : null,
                      },
                      formNumber: selectedReport.formNumber,
                      reportNumber: selectedReport.reportNumber,
                      formType: selectedReport.formType,
                      clientCode: selectedReport.client || null,
                    });

                    // ✅ APE Report tab should print selected child report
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

                      setPrintingSingle(true);
                      setApeSinglePrintJob({
                        report: childReport,
                        reportType: activeApeTab,
                      });
                      return;
                    }

                    // ✅ Normal forms keep existing behavior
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

                {!(
                  selectedReport.formType === "APE" &&
                  selectedModalMode === "UPDATE"
                ) &&
                  (modalShowStartFinal ? (
                    <button
                      disabled={modalUpdating}
                      className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-purple-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                      onClick={async () => {
                        if (modalUpdating) return;
                        setModalUpdating(true);
                        try {
                          const r = selectedReport;
                          setSelectedReport(null);
                          await startFinal(r);
                        } catch (e: any) {
                          toast.error(e?.message || "Failed to start final");
                        } finally {
                          setModalUpdating(false);
                        }
                      }}
                    >
                      {modalUpdating ? <Spinner /> : null}
                      {modalUpdating ? "Starting..." : "Start Final"}
                    </button>
                  ) : (
                    canUpdateThisReportLocal(selectedReport, user) && (
                      <button
                        disabled={modalUpdating}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                        onClick={async () => {
                          if (modalUpdating) return;
                          setModalUpdating(true);
                          try {
                            const r = selectedReport;
                            const updated = await autoAdvanceAndOpen(
                              r,
                              "micro",
                            );
                            openUpdateTarget(updated);
                            // openUpdateTarget(r);
                          } catch (e: any) {
                            toast.error(
                              e?.message || "Failed to update status",
                            );
                          } finally {
                            setModalUpdating(false);
                          }
                        }}
                      >
                        {modalUpdating ? <Spinner /> : null}
                        {modalUpdating ? "Opening..." : "Update"}
                      </button>
                    )
                  ))}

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

            <div className="flex-1 overflow-y-auto px-6 py-4 min-h-0">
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
              ) : selectedReport.formType === "MICRO_MIX" ? (
                <MicroMixReportFormView
                  report={selectedReport}
                  onClose={() => setSelectedReport(null)}
                  showSwitcher={false}
                  pane={selectedViewPane}
                  onPaneChange={setSelectedViewPane}
                />
              ) : selectedReport.formType === "ENVIRONMENTAL" ? (
                <EnvironmentalReportFormView
                  report={selectedReport}
                  showSwitcher={false}
                  pane={selectedViewPane}
                />
              ) : selectedReport.formType === "STERILITY" ? (
                <SterilityReportFormView
                  report={selectedReport}
                  onClose={() => setSelectedReport(null)}
                  showSwitcher={false}
                  pane={selectedViewPane}
                  onPaneChange={setSelectedViewPane}
                />
              ) : selectedReport.formType === "APE" ? (
                renderSelectedApeBody(selectedReport)
              ) : selectedReport.formType === "MICRO_MIX_WATER" ? (
                <MicroMixWaterReportFormView
                  report={selectedReport}
                  onClose={() => setSelectedReport(null)}
                  showSwitcher={false}
                  pane={selectedViewPane}
                  onPaneChange={setSelectedViewPane}
                />
              ) : (
                <div className="text-sm text-slate-600">
                  This form type ({selectedReport.formType}) doesn’t have a
                  viewer yet.
                </div>
              )}
            </div>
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
          setWorkspaceSysSnapshots([]);
          setWorkspaceIds([]);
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
