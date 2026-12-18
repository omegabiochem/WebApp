import EnvironmentalReportFormView from "../Reports/EnviromentalReportFormView";
import { ClientReleasedLabReport } from "../LabReports/SystemSuitability60ReportFormView";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import MicroMixReportFormView from "../Reports/MicroMixReportFormView";
import { useAuth } from "../../context/AuthContext";
import type {
  Role,
  ReportStatus,
} from "../../utils/microMixReportFormWorkflow";
import {
  STATUS_TRANSITIONS as MICRO_STATUS_TRANSITIONS,
  canShowUpdateButton,
  STATUS_COLORS,
} from "../../utils/microMixReportFormWorkflow";
import { api } from "../../lib/api";
import toast from "react-hot-toast";
import MicroMixWaterReportFormView from "../Reports/MicroMixWaterReportFormView";
import React from "react";
import { createPortal } from "react-dom";
import ChemistryMixReportFormView from "../Reports/ChemistryMixReportFormView";
import {
  STATUS_TRANSITIONS as CHEM_STATUS_TRANSITIONS,
  canShowChemistryUpdateButton,
  CHEMISTRY_STATUS_COLORS,
  type ChemistryReportStatus,
} from "../../utils/chemistryReportFormWorkflow";
import {
  // matchesDateRange,
  // toDateOnlyISO_UTC,
  type DatePreset,
} from "../../utils/dashboardsSharedTypes";
import { logUiEvent } from "../../lib/uiAudit";
import SterilityReportFormView from "../Reports/SterilityReportFormView";

import {
  COLS,
  // getReportSearchBlob,
  parseIntSafe,
  type ColKey,
} from "../../utils/clientDashboardutils";
import COAReportFormView from "../Reports/COAReportFormView";
import {
  canShowSterilityUpdateButton,
  STERILITY_STATUS_COLORS,
  STERILITY_STATUS_TRANSITIONS,
  type SterilityReportStatus,
} from "../../utils/SterilityReportFormWorkflow";
import ReportWorkspaceModal from "../../utils/ReportWorkspaceModal";

import { Eye, EyeOff, Pin } from "lucide-react";
import { isTerminalStatus } from "../../utils/globalUtils";
import ApeReportFormView from "../Reports/ApeReportFormView";
import ApeValidationReportView from "../LabReports/ApeValidationReportView";
import ApeReportView from "../LabReports/ApeReportView";
import ApeReportForm from "../Reports/ApeReportForm";
import {
  APE_STATUS_TRANSITIONS,
  type ApeReportStatus,
} from "../../utils/apeReportFormWorkflow";
import { socket } from "../../lib/socket";
import { canShowEnvironmentalUpdateButton } from "../../utils/environmentalReportFormWorkflow";

// -----------------------------
// Types
// -----------------------------

type Report = {
  id: string;
  client: string;
  formType: string;
  sourceType?: string | null;
  dateSent: string | null;
  status: ReportStatus | ChemistryReportStatus | ApeReportStatus | string; // Some backends may still send raw string
  formNumber: string;
  reportNumber: string;
  version: number;

  createdBy?: string | null;
  createdByName?: string | null;
  clientCode?: string | null;

  // ✅ optional extra columns (if backend returns them)
  typeOfTest?: string | null;
  sampleType?: string | null;
  formulaNo?: string | null;
  description?: string | null;
  lotNo?: string | null;
  manufactureDate?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;

  actives?: unknown;
  selectedActives?: string[];
  selectedActivesText?: string | null;

  _searchBlob?: string;
};

// A status filter can be micro OR chemistry OR "ALL"
type DashboardStatus =
  | "ALL"
  | ReportStatus
  | ChemistryReportStatus
  | ApeReportStatus;

// Micro client statuses (what you already had)
const CLIENT_MICRO_STATUSES: DashboardStatus[] = [
  "ALL",
  "FINAL_APPROVED",
  "DRAFT",
  "UNDER_DRAFT_REVIEW",
  "SUBMITTED_BY_CLIENT",
  "UNDER_CLIENT_PRELIMINARY_REVIEW",
  "UNDER_CLIENT_FINAL_REVIEW",
  "UNDER_CHANGE_UPDATE",
  "CORRECTION_REQUESTED",
  "UNDER_CORRECTION_UPDATE",
  "CHANGE_REQUESTED",
  "CLIENT_NEEDS_PRELIMINARY_CORRECTION",
  "CLIENT_NEEDS_FINAL_CORRECTION",
  "UNDER_CLIENT_PRELIMINARY_CORRECTION",
  "UNDER_CLIENT_FINAL_CORRECTION",
  "PRELIMINARY_RESUBMISSION_BY_CLIENT",
  "FINAL_RESUBMISSION_BY_CLIENT",
  "LOCKED",
  "VOID",
];

// Chemistry client statuses – adjust to your real flow
const CLIENT_CHEM_STATUSES: DashboardStatus[] = [
  "ALL",
  "APPROVED",
  "DRAFT",
  "UNDER_DRAFT_REVIEW",
  "UNDER_CLIENT_REVIEW",
  "SUBMITTED_BY_CLIENT",
  "UNDER_CHANGE_UPDATE",
  "CORRECTION_REQUESTED",
  "UNDER_CORRECTION_UPDATE",
  "CHANGE_REQUESTED",
  "CLIENT_NEEDS_CORRECTION",
  "UNDER_CLIENT_CORRECTION",
  "RESUBMISSION_BY_CLIENT",
  "LOCKED",
  "VOID",
];

const CLIENT_APE_STATUSES: DashboardStatus[] = [
  "ALL",
  "APPROVED",
  "DRAFT",
  "UNDER_DRAFT_REVIEW",
  "SUBMITTED_BY_CLIENT",
  "RECEIVED_BY_FRONTDESK",
  "FRONTDESK_ON_HOLD",
  "FRONTDESK_NEEDS_CORRECTION",
  "UNDER_CLIENT_REVIEW",
  "CLIENT_NEEDS_CORRECTION",
  "UNDER_CLIENT_CORRECTION",
  "RESUBMISSION_BY_CLIENT",
  "UNDER_TESTING_REVIEW",
  "TESTING_ON_HOLD",
  "TESTING_NEEDS_CORRECTION",
  "RESUBMISSION_BY_TESTING",
  "UNDER_RESUBMISSION_TESTING_REVIEW",
  "UNDER_QA_REVIEW",
  "QA_NEEDS_CORRECTION",
  "UNDER_RESUBMISSION_QA_REVIEW",
  "UNDER_ADMIN_REVIEW",
  "ADMIN_NEEDS_CORRECTION",
  "ADMIN_REJECTED",
  "UNDER_RESUBMISSION_ADMIN_REVIEW",
  "UNDER_CHANGE_UPDATE",
  "CORRECTION_REQUESTED",
  "UNDER_CORRECTION_UPDATE",
  "CHANGE_REQUESTED",
  "LOCKED",
  "VOID",
];
type BulkWorkflowGroup = "MICRO" | "STERILITY" | "APE" | "CHEMISTRY" | "COA";

function getBulkWorkflowGroup(r: Report): BulkWorkflowGroup {
  if (r.formType === "STERILITY" || r.formType === "ENVIRONMENTAL")
    return "STERILITY";
  if (r.formType === "APE") return "APE";
  if (r.formType === "COA") return "COA";
  if (r.formType === "CHEMISTRY_MIX") return "CHEMISTRY";
  return "MICRO";
}

function getNextStatusesForReport(r: Report): string[] {
  if (r.formType === "ENVIRONMENTAL") return [];
  const s = String(r.status);

  if (r.formType === "APE") {
    return (APE_STATUS_TRANSITIONS?.[s as ApeReportStatus]?.next ??
      []) as string[];
  }

  if (r.formType === "STERILITY") {
    return (STERILITY_STATUS_TRANSITIONS?.[s as SterilityReportStatus]?.next ??
      []) as string[];
  }

  if (r.formType === "CHEMISTRY_MIX" || r.formType === "COA") {
    return (CHEM_STATUS_TRANSITIONS?.[s as ChemistryReportStatus]?.next ??
      []) as string[];
  }

  return (MICRO_STATUS_TRANSITIONS?.[s as ReportStatus]?.next ??
    []) as string[];
}

function intersectAll(lists: string[][]): string[] {
  if (!lists.length) return [];
  const set = new Set(lists[0]);

  for (let i = 1; i < lists.length; i++) {
    const current = new Set(lists[i]);
    for (const value of Array.from(set)) {
      if (!current.has(value)) set.delete(value);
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
  CHEMISTRY_MIX: "chemistry-mix",
  COA: "coa",
  // CHEMISTRY_* can be added when you wire those forms
};

const JJL_CREATED_BY_STATUSES = new Set([
  "DRAFT",
  "UNDER_DRAFT_REVIEW",
  "SUBMITTED_BY_CLIENT",
]);

const JJL_CREATED_BY_FORM_TYPES = new Set([
  "MICRO_MIX",
  "MICRO_MIX_WATER",
  "STERILITY",
  "APE",
  "CHEMISTRY_MIX",
  "COA",
]);

function isJJLSubmissionForm(report: Report) {
  const clientCode =
    String(report.clientCode || "")
      .trim()
      .toUpperCase() ||
    getFormPrefix(report.formNumber) ||
    String(report.client || "")
      .trim()
      .toUpperCase();

  return (
    JJL_CREATED_BY_FORM_TYPES.has(String(report.formType)) &&
    clientCode === "JJL" &&
    JJL_CREATED_BY_STATUSES.has(String(report.status))
  );
}

function getReportDetailsEndpoint(report: Report) {
  return report.formType === "CHEMISTRY_MIX" || report.formType === "COA"
    ? `/chemistry-reports/${report.id}`
    : `/reports/${report.id}`;
}

function looksLikeUuid(value?: string | null) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || "").trim(),
  );
}

function getSuppliedCreatedByName(report: any) {
  const value = String(
    report?.createdByName ||
      report?.creatorName ||
      report?.createdByUser?.name ||
      "",
  ).trim();

  if (!value || looksLikeUuid(value)) {
    return "";
  }

  return value;
}

// const isMicro = (ft?: string) =>
//   typeof ft === "string" && ft.startsWith("MICRO");

function getFormPrefix(formNumber?: string): string | null {
  if (!formNumber) return null;
  const m = formNumber.trim().match(/^[A-Za-z]{3}/);
  return m ? m[0].toUpperCase() : null;
}
function classNames(...xs: Array<string | false | null | undefined>) {
  return xs.filter(Boolean).join(" ");
}

function niceStatus(s: string) {
  return s.replace(/_/g, " ");
}

function formatDate(iso: string | null) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    timeZone: "UTC",
  }).format(d);
}

function canUpdateThisReport(r: Report, user?: any) {
  if (isTerminalStatus(String(r.status))) return false;
  // const isMicro =
  //   r.formType === "MICRO_MIX" ||
  //   r.formType === "MICRO_MIX_WATER" ||
  //   r.formType === "STERILITY";
  // if (!isMicro) return false;
  if (user?.role !== "CLIENT") return false;
  if (getFormPrefix(r.formNumber) !== user?.clientCode) return false;

  if (r.formType === "ENVIRONMENTAL")
    return canShowEnvironmentalUpdateButton(user?.role, String(r.status));
  if (r.formType === "STERILITY") {
    const sterilityFieldsUsedOnForm = [
      "client",
      "dateSent",
      "typeOfTest",
      "sampleType",
      "formulaNo",
      "description",
      "lotNo",
      "manufactureDate",
      "comments",
    ];

    return canShowSterilityUpdateButton(
      user?.role,
      r.status as SterilityReportStatus,
      sterilityFieldsUsedOnForm,
    );
  }

  if (r.formType === "APE") {
    const apeFieldsUsedOnForm = [
      "client",
      "dateSent",
      "typeOfTest",
      "sampleType",
      "formulaNo",
      "description",
      "lotNo",
      "manufactureDate",
      "organisms",
      "comments",
    ];

    return canShowSterilityUpdateButton(
      user?.role,
      r.status as SterilityReportStatus,
      apeFieldsUsedOnForm,
    );
  }

  const isMicro =
    r.formType === "MICRO_MIX" || r.formType === "MICRO_MIX_WATER";

  if (!isMicro) return false;

  const fieldsUsedOnForm = [
    "client",
    "dateSent",
    "typeOfTest",
    "sampleType",
    "formulaNo",
    "idNo",
    "description",
    "lotNo",
    "manufactureDate",
    "samplingDate",
    "pathogens",
  ];

  return canShowUpdateButton(
    user?.role as Role,
    r.status as ReportStatus,
    fieldsUsedOnForm,
  );
}

function canUpdateThisChemistryReport(r: Report, user?: any) {
  if (isTerminalStatus(String(r.status))) return false;
  const isChemistry = r.formType === "CHEMISTRY_MIX" || r.formType === "COA";

  if (!isChemistry) return false;
  if (user?.role !== "CLIENT") return false;
  if (getFormPrefix(r.formNumber) !== user?.clientCode) return false;

  const chemistryFieldsUsedOnForm = [
    "client",
    "dateSent",
    "sampleDescription",
    "testTypes",
    "sampleCollected",
    "lotBatchNo",
    "manufactureDate",
    "formulaId",
    "sampleSize",
    "numberOfActives",
    "sampleTypes",
    "comments",
    "activeToBeTested",
    "formulaContent",
    "coaRows",
  ];

  return canShowChemistryUpdateButton(
    user?.role,
    r.status as ChemistryReportStatus,
    chemistryFieldsUsedOnForm,
  );
}

// const paneFor = (status: string): "FORM" | "ATTACHMENTS" =>
//   status === "UNDER_CLIENT_FINAL_REVIEW" ||
//   status === "FINAL_APPROVED" ||
//   status === "UNDER_CLIENT_REVIEW"
//     ? "ATTACHMENTS"
//     : "FORM";

type ViewPane = "FORM" | "REPORT" | "ATTACHMENTS";

type ApeReportTab = "APE_VALIDATION_REPORT" | "APE_REPORT";

/*
 * Statuses where the submission form should be the default view.
 */
const FORM_DEFAULT_STATUSES = new Set([
  "DRAFT",
  "UNDER_DRAFT_REVIEW",
  "SUBMITTED_BY_CLIENT",

  // Micro client correction flow
  "CLIENT_NEEDS_PRELIMINARY_CORRECTION",
  "CLIENT_NEEDS_FINAL_CORRECTION",
  "UNDER_CLIENT_PRELIMINARY_CORRECTION",
  "UNDER_CLIENT_FINAL_CORRECTION",
  "PRELIMINARY_RESUBMISSION_BY_CLIENT",
  "FINAL_RESUBMISSION_BY_CLIENT",

  // Sterility / APE / Chemistry / COA client correction flow
  "CLIENT_NEEDS_CORRECTION",
  "UNDER_CLIENT_CORRECTION",
  "RESUBMISSION_BY_CLIENT",

  // Central change / correction flow
  "CHANGE_REQUESTED",
  "CORRECTION_REQUESTED",
  "UNDER_CHANGE_UPDATE",
  "UNDER_CORRECTION_UPDATE",
]);

/*
 * Report is not generated yet for these statuses.
 */
const REPORT_NOT_GENERATED_STATUSES = new Set([
  "DRAFT",
  "SUBMITTED_BY_CLIENT",
  "UNDER_DRAFT_REVIEW",
]);

function defaultViewPane(report: Report): ViewPane {
  const status = String(report.status || "").toUpperCase();
  const formType = String(report.formType || "").toUpperCase();
  if (formType === "ENVIRONMENTAL") return "FORM";

  // -------------------------------------------------
  // 1. Draft / correction / change stages → FORM
  // -------------------------------------------------
  if (FORM_DEFAULT_STATUSES.has(status)) {
    return "FORM";
  }

  // -------------------------------------------------
  // 2. MICRO / MICRO WATER
  // -------------------------------------------------
  if (formType === "MICRO_MIX" || formType === "MICRO_MIX_WATER") {
    if (status === "UNDER_CLIENT_FINAL_REVIEW" || status === "FINAL_APPROVED") {
      return "ATTACHMENTS";
    }

    return "REPORT";
  }

  // -------------------------------------------------
  // 3. APE
  //
  // UNDER_CLIENT_REVIEW / APPROVED
  // → ATTACHMENTS
  //
  // Other post-submission workflow statuses
  // → REPORT
  // -------------------------------------------------
  if (formType === "APE") {
    if (status === "UNDER_CLIENT_REVIEW" || status === "APPROVED") {
      return "ATTACHMENTS";
    }

    return "REPORT";
  }

  // -------------------------------------------------
  // 4. Sterility / Chemistry / COA
  // -------------------------------------------------
  if (
    formType === "STERILITY" ||
    formType === "CHEMISTRY_MIX" ||
    formType === "COA"
  ) {
    if (status === "UNDER_CLIENT_REVIEW" || status === "APPROVED") {
      return "ATTACHMENTS";
    }

    return "REPORT";
  }

  return "REPORT";
}

function shouldShowReportNotGenerated(status?: string | null) {
  return REPORT_NOT_GENERATED_STATUSES.has(String(status || ""));
}

function ReportNotGeneratedMessage({ report }: { report: Report }) {
  return (
    <div className="flex min-h-[45vh] items-center justify-center">
      <div className="max-w-md rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-8 py-10 text-center shadow-sm">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-200 text-2xl">
          📄
        </div>

        <h3 className="text-lg font-semibold text-slate-800">
          Report not generated
        </h3>

        <p className="mt-2 text-sm text-slate-600">
          This report is not available yet because the form is currently in{" "}
          <span className="font-semibold">
            {niceStatus(String(report.status))}
          </span>
          .
        </p>

        <p className="mt-3 text-xs text-slate-500">
          Form #{report.formNumber || "-"}
        </p>
      </div>
    </div>
  );
}

function BulkPrintArea({
  reports,
  onAfterPrint,
  printPane,
}: {
  reports: Report[];
  onAfterPrint: () => void;
  printPane?: "FORM" | "REPORT";
}) {
  if (!reports.length) return null;

  const isSingle = reports.length === 1;
  React.useEffect(() => {
    const tid = setTimeout(() => {
      window.print();
    }, 200);

    const handleAfterPrint = () => {
      onAfterPrint();
    };
    window.addEventListener("afterprint", handleAfterPrint);
    return () => {
      clearTimeout(tid);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, [reports, onAfterPrint]);

  return (
    <div
      id="bulk-print-root"
      className={
        isSingle ? "hidden print:block" : "hidden print:block multi-print"
      }
    >
      {reports.map((r) => {
        // ⬇️ only add page break when we have multiple
        // const pageStyle: React.CSSProperties = {
        //   pageBreakAfter: "always",
        //   breakAfter: "page",
        // };
        const paneToPrint =
          printPane ??
          (["DRAFT", "UNDER_DRAFT_REVIEW", "SUBMITTED_BY_CLIENT"].includes(
            String(r.status),
          )
            ? "FORM"
            : "REPORT");

        if (r.formType === "MICRO_MIX") {
          return (
            <div key={r.id} className="report-page">
              <MicroMixReportFormView
                report={r}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        } else if (r.formType === "MICRO_MIX_WATER") {
          return (
            <div key={r.id} className="report-page">
              <MicroMixWaterReportFormView
                report={r}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        } else if (r.formType === "ENVIRONMENTAL") {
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
        } else if (r.formType === "STERILITY") {
          return (
            <div key={r.id} className="report-page">
              <SterilityReportFormView
                report={r}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        } else if (r.formType === "APE") {
          return (
            <div key={r.id} className="report-page">
              <ApeReportFormView
                report={r}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        } else if (r.formType === "CHEMISTRY_MIX") {
          return (
            <div key={r.id} className="report-page">
              <ChemistryMixReportFormView
                report={r}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        } else if (r.formType === "COA") {
          return (
            <div key={r.id} className="report-page">
              <COAReportFormView
                report={r}
                onClose={() => {}}
                showSwitcher={false}
                isBulkPrint={true}
                isSingleBulk={isSingle}
                pane={paneToPrint}
              />
            </div>
          );
        } else {
          return (
            <div key={r.id} className="report-page">
              <h1>{r.formNumber}</h1>
              <p>Unknown form type: {r.formType}</p>
            </div>
          );
        }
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

const CLIENT_FORM_FILTERS = [
  "ALL",
  "MICRO",
  "MICROWATER",
  "STERILITY",
  "ENVIRONMENTAL",
  "APE",
  "SYS",
  "ID",
  "CHEMISTRY",
  "COA",
] as const;
type ClientFormFilter = (typeof CLIENT_FORM_FILTERS)[number];

function normalizeClientFormFilter(value: unknown): ClientFormFilter {
  const filter = String(value ?? "ALL")
    .trim()
    .toUpperCase();
  if (filter === "MICRO_WATER") return "MICROWATER";
  if (filter === "SYSTEM_SUITABILITY") return "SYS";
  if (filter === "ID_REPORT") return "ID";
  return CLIENT_FORM_FILTERS.find((item) => item === filter) ?? "ALL";
}

// Defense in depth: do not render internal or unsupported report families.
// Authorization is enforced by the backend; this is only a UI safeguard.
function isReleasedLabReport(report: Report): boolean {
  return (
    report.sourceType === "CLIENT_LAB_RELEASE" &&
    ["SYSTEM_SUITABILITY", "ID_REPORT"].includes(report.formType) &&
    [
      "UNDER_CLIENT_REVIEW",
      "APPROVED",
      "VOID",
      "LOCKED",
      "CORRECTION_REQUESTED",
      "CHANGE_REQUESTED",
    ].includes(report.status)
  );
}

function isClientDashboardReport(report: Report): boolean {
  if (isReleasedLabReport(report)) return true;
  const sourceType = report.sourceType;
  if (
    [
      "MICRO_MIX",
      "MICRO_MIX_WATER",
      "STERILITY",
      "APE",
      "ENVIRONMENTAL",
    ].includes(report.formType)
  ) {
    return !sourceType || sourceType === "MICRO_REPORT";
  }
  if (["CHEMISTRY_MIX", "COA"].includes(report.formType)) {
    return !sourceType || sourceType === "CHEMISTRY_REPORT";
  }
  return false;
}

const DEFAULT_CLIENT_FILTERS = {
  formFilter: "ALL" as ClientFormFilter,
  statusFilter: "ALL" as DashboardStatus,
  searchClient: "",
  searchReport: "",
  searchText: "",
  numberRangeType: "FORM" as "FORM" | "REPORT",
  formNoFrom: "",
  formNoTo: "",
  reportNoFrom: "",
  reportNoTo: "",
  sortBy: "formNumber" as "dateSent" | "formNumber" | "createdAt" | "updatedAt",
  sortDir: "desc" as "asc" | "desc",
  perPage: 10,
  page: 1,
  datePreset: "TODAY" as DatePreset,
  fromDate: "",
  toDate: "",
};

// -----------------------------
// Component
// -----------------------------

export default function ClientDashboard() {
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [serverTotal, setServerTotal] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);

  const liveRefreshTimerRef = React.useRef<number | null>(null);
  const silentRefreshNextRef = React.useRef(false);

  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, token } = useAuth();

  const creatorNamesCacheRef = React.useRef<Map<string, string>>(new Map());
  const creatorInFlightRef = React.useRef<Map<string, Promise<string>>>(
    new Map(),
  );

  async function enrichJJLCreatedByNames(rows: Report[]): Promise<Report[]> {
    const enrichedRows = await Promise.all(
      rows.map(async (row) => {
        if (!isJJLSubmissionForm(row)) {
          return row;
        }

        const suppliedName = getSuppliedCreatedByName(row);

        if (suppliedName) {
          return {
            ...row,
            createdByName: suppliedName,
          };
        }

        try {
          const cached = creatorNamesCacheRef.current.get(row.id);
          if (cached) return { ...row, createdByName: cached };

          let pending = creatorInFlightRef.current.get(row.id);
          if (!pending) {
            pending = api<any>(getReportDetailsEndpoint(row), { method: "GET" })
              .then((fullReport) => {
                const resolvedName = getSuppliedCreatedByName(fullReport);
                if (resolvedName)
                  creatorNamesCacheRef.current.set(row.id, resolvedName);
                return resolvedName;
              })
              .finally(() => creatorInFlightRef.current.delete(row.id));
            creatorInFlightRef.current.set(row.id, pending);
          }
          const resolvedName = await pending;

          return {
            ...row,
            createdByName: resolvedName || null,
          };
        } catch (error) {
          console.error(
            `Failed to resolve creator for report ${row.id}:`,
            error,
          );

          return {
            ...row,
            createdByName: null,
          };
        }
      }),
    );

    return enrichedRows;
  }

  const userKey =
    (user as any)?.id ||
    (user as any)?.userId ||
    (user as any)?.sub ||
    (user as any)?.uid;
  const FILTER_STORAGE_KEY = userKey
    ? `clientDashboardFilters:user:${userKey}`
    : null;

  const initialFilters = getInitialClientFilters(
    searchParams,
    FILTER_STORAGE_KEY,
  );

  function getInitialClientFilters(
    searchParams: URLSearchParams,
    storageKey: string | null,
  ) {
    try {
      const spForm = searchParams.get("form");
      const spStatus = searchParams.get("status");
      const spClient = searchParams.get("client");
      const spReport = searchParams.get("report");
      const spQ = searchParams.get("q");

      const spSortBy = searchParams.get("sortBy");
      const spSortDir = searchParams.get("sortDir");

      const spP = searchParams.get("p");
      const spPp = searchParams.get("pp");

      const spDp = searchParams.get("dp");
      const spFrom = searchParams.get("from");
      const spTo = searchParams.get("to");

      const spRangeType = searchParams.get("rangeType");
      const spFormFrom = searchParams.get("formFrom");
      const spFormTo = searchParams.get("formTo");
      const spReportFrom = searchParams.get("reportFrom");
      const spReportTo = searchParams.get("reportTo");

      const hasUrlFilters =
        spForm ||
        spStatus ||
        spClient ||
        spReport ||
        spQ ||
        spSortBy ||
        spSortDir ||
        spP ||
        spPp ||
        spDp ||
        spFrom ||
        spRangeType ||
        spFormFrom ||
        spFormTo ||
        spReportFrom ||
        spReportTo ||
        spTo;

      if (hasUrlFilters) {
        return {
          formFilter: normalizeClientFormFilter(spForm),
          statusFilter:
            (spStatus as DashboardStatus) ||
            DEFAULT_CLIENT_FILTERS.statusFilter,
          searchClient: spClient || DEFAULT_CLIENT_FILTERS.searchClient,
          searchReport: spReport || DEFAULT_CLIENT_FILTERS.searchReport,
          searchText: spQ || DEFAULT_CLIENT_FILTERS.searchText,
          sortBy:
            (spSortBy as
              | "dateSent"
              | "formNumber"
              | "createdAt"
              | "updatedAt") || DEFAULT_CLIENT_FILTERS.sortBy,
          sortDir:
            (spSortDir as "asc" | "desc") || DEFAULT_CLIENT_FILTERS.sortDir,
          perPage: parseIntSafe(spPp, DEFAULT_CLIENT_FILTERS.perPage),
          page: parseIntSafe(spP, DEFAULT_CLIENT_FILTERS.page),
          datePreset: (spDp as DatePreset) || DEFAULT_CLIENT_FILTERS.datePreset,
          fromDate:
            (spDp as DatePreset) === "CUSTOM"
              ? spFrom || DEFAULT_CLIENT_FILTERS.fromDate
              : DEFAULT_CLIENT_FILTERS.fromDate,
          toDate:
            (spDp as DatePreset) === "CUSTOM"
              ? spTo || DEFAULT_CLIENT_FILTERS.toDate
              : DEFAULT_CLIENT_FILTERS.toDate,
          numberRangeType:
            (spRangeType as "FORM" | "REPORT") ||
            DEFAULT_CLIENT_FILTERS.numberRangeType,
          formNoFrom: spFormFrom || DEFAULT_CLIENT_FILTERS.formNoFrom,
          formNoTo: spFormTo || DEFAULT_CLIENT_FILTERS.formNoTo,
          reportNoFrom: spReportFrom || DEFAULT_CLIENT_FILTERS.reportNoFrom,
          reportNoTo: spReportTo || DEFAULT_CLIENT_FILTERS.reportNoTo,
        };
      }
      if (storageKey) {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const saved = JSON.parse(raw);
          return {
            ...DEFAULT_CLIENT_FILTERS,
            ...saved,
            formFilter: normalizeClientFormFilter(saved?.formFilter),
          };
        }
      }
    } catch {
      // ignore
    }

    return DEFAULT_CLIENT_FILTERS;
  }
  // const initialFilters = getInitialClientFilters(
  //   searchParams,
  //   FILTER_STORAGE_KEY,
  // );

  const [searchClient, setSearchClient] = useState(initialFilters.searchClient);

  const [searchReport, setSearchReport] = useState(initialFilters.searchReport);

  const [search, setSearch] = useState(initialFilters.searchText);

  const [sortBy, setSortBy] = useState<
    "dateSent" | "formNumber" | "createdAt" | "updatedAt"
  >(initialFilters.sortBy);

  const [sortDir, setSortDir] = useState<"asc" | "desc">(
    initialFilters.sortDir,
  );

  const [page, setPage] = useState(initialFilters.page);
  const [perPage, setPerPage] = useState(initialFilters.perPage);

  const [formFilter, setFormFilter] = useState<ClientFormFilter>(
    initialFilters.formFilter,
  );

  const [statusFilter, setStatusFilter] = useState<DashboardStatus>(
    initialFilters.statusFilter,
  );

  const [filtersHydrated, setFiltersHydrated] = useState(false);

  const [datePreset, setDatePreset] = useState<DatePreset>(
    initialFilters.datePreset,
  );

  const [fromDate, setFromDate] = useState(initialFilters.fromDate);
  const [toDate, setToDate] = useState(initialFilters.toDate);

  const [numberRangeType, setNumberRangeType] = useState<"FORM" | "REPORT">(
    initialFilters.numberRangeType,
  );

  const [formNoFrom, setFormNoFrom] = useState(initialFilters.formNoFrom);
  const [formNoTo, setFormNoTo] = useState(initialFilters.formNoTo);
  const [reportNoFrom, setReportNoFrom] = useState(initialFilters.reportNoFrom);
  const [reportNoTo, setReportNoTo] = useState(initialFilters.reportNoTo);

  // Only the server fetch is debounced; filter controls remain responsive.
  const [debouncedFilters, setDebouncedFilters] = useState([
    searchClient,
    searchReport,
    search,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
  ]);
  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        setDebouncedFilters([
          searchClient,
          searchReport,
          search,
          formNoFrom,
          formNoTo,
          reportNoFrom,
          reportNoTo,
        ]),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [
    searchClient,
    searchReport,
    search,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
  ]);
  const [
    dbClient,
    dbReport,
    dbSearch,
    dbFormFrom,
    dbFormTo,
    dbReportFrom,
    dbReportTo,
  ] = debouncedFilters;

  const [releasedLab, setReleasedLab] = useState<Report | null>(null);
  const [releasedMode, setReleasedMode] = useState<"VIEW" | "UPDATE">("VIEW");
  const [releasedCorrection, setReleasedCorrection] = useState<
    "RAISE_CORRECTION" | "REQUEST_CHANGE" | undefined
  >(undefined);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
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

  // ✅ multiple selection & bulk print
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedReportsById, setSelectedReportsById] = useState<
    Record<string, Report>
  >({});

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

      console.log("📣 Client dashboard live status:", {
        id,
        status,
      });

      /*
       * Immediate table update.
       */
      setReports((prev) =>
        prev.map((report) =>
          report.id === id && !isReleasedLabReport(report)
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

        if (!existing) return prev;

        return {
          ...prev,
          [id]: {
            ...existing,
            status,
          },
        };
      });

      /*
       * Keep currently-open modal synchronized.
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
       * APE children follow the parent workflow status.
       */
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

      /*
       * Client Dashboard is server filtered/paginated.
       * Re-fetch authoritative DashboardReport data.
       */
      scheduleLiveDashboardRefresh();
    };

    const onReportUpdated = () => {
      scheduleLiveDashboardRefresh();
    };

    const onReportCreated = () => {
      scheduleLiveDashboardRefresh();
    };

    const onSocketConnect = () => {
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

  const [isBulkPrinting, setIsBulkPrinting] = useState(false);

  // ✅ NEW: single-report print from modal
  const [singlePrintJob, setSinglePrintJob] = useState<{
    report: Report;
    pane: "FORM" | "REPORT";
  } | null>(null);

  const [apeSinglePrintJob, setApeSinglePrintJob] = useState<{
    report: any;
    reportType: ApeReportTab;
  } | null>(null);

  const statusOptions: DashboardStatus[] =
    formFilter === "SYS" || formFilter === "ID"
      ? [
          "ALL",
          "UNDER_CLIENT_REVIEW",
          "APPROVED",
          "VOID",
          "LOCKED",
          "CORRECTION_REQUESTED",
          "CHANGE_REQUESTED",
        ]
      : formFilter === "ALL"
        ? Array.from(
            new Set<DashboardStatus>([
              ...CLIENT_MICRO_STATUSES,
              "UNDER_CLIENT_REVIEW",
              "APPROVED",
            ]),
          )
        : formFilter === "APE"
          ? CLIENT_APE_STATUSES
          : formFilter === "CHEMISTRY" || formFilter === "COA"
            ? CLIENT_CHEM_STATUSES
            : formFilter === "STERILITY" || formFilter === "ENVIRONMENTAL"
              ? CLIENT_APE_STATUSES
              : CLIENT_MICRO_STATUSES;

  // // status filter now uses combined type
  // const [statusFilter, setStatusFilter] = useState<DashboardStatus>("ALL");

  // per-row update loading (table buttons)
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // modal update loading
  const [modalUpdating, setModalUpdating] = useState(false);

  // print loading (bulk + single)
  const [printingBulk, setPrintingBulk] = useState(false);
  const [printingSingle, setPrintingSingle] = useState(false);

  // optional: refresh loading
  const [refreshing, setRefreshing] = useState(false);

  const colBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const [colPos, setColPos] = useState<{ top: number; left: number } | null>(
    null,
  );

  const COL_STORAGE_KEY = userKey
    ? `clientDashboardCols:user:${userKey}`
    : null;
  const [colOpen, setColOpen] = useState(false);

  const DEFAULT_COLS: ColKey[] = [
    "formNumber",
    "client",
    "formType",
    "dateSent",
  ];

  const [selectedCols, setSelectedCols] = useState<ColKey[]>(DEFAULT_COLS);
  const [colsHydrated, setColsHydrated] = useState(false);

  const PIN_STORAGE_KEY = userKey
    ? `clientDashboardPinned:user:${userKey}`
    : null;

  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pinsHydrated, setPinsHydrated] = useState(false);

  const CORRECTION_DISCARD_STORAGE_KEY = userKey
    ? `clientDashboardCorrectionDiscarded:user:${userKey}`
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

  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);

  const [showVoidPassword, setShowVoidPassword] = useState(false);

  useEffect(() => {
    if (!FILTER_STORAGE_KEY) return;
    if (!filtersHydrated) return;

    try {
      localStorage.setItem(
        FILTER_STORAGE_KEY,
        JSON.stringify({
          formFilter,
          statusFilter,
          searchClient,
          searchReport,
          searchText: search,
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
    filtersHydrated,
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    search,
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
    if (hydratedFromUrlRef.current) return;
    const next = getInitialClientFilters(searchParams, FILTER_STORAGE_KEY);

    setFormFilter(next.formFilter);
    setStatusFilter(next.statusFilter);
    setSearchClient(next.searchClient);
    setSearchReport(next.searchReport);
    setSearch(next.searchText);
    setSortBy(next.sortBy);
    setSortDir(next.sortDir);
    setPerPage(next.perPage);
    setPage(next.page);
    setDatePreset(next.datePreset);
    setFromDate(next.fromDate);
    setToDate(next.toDate);
    setNumberRangeType(next.numberRangeType);
    setFormNoFrom(next.formNoFrom);
    setFormNoTo(next.formNoTo);
    setReportNoFrom(next.reportNoFrom);
    setReportNoTo(next.reportNoTo);

    hydratedFromUrlRef.current = true;
    setFiltersHydrated(true);
  }, [searchParams, FILTER_STORAGE_KEY]);

  useEffect(() => {
    // ✅ IMPORTANT: don't get stuck if key isn't ready yet
    if (!COL_STORAGE_KEY) {
      setColsHydrated(true);
      return;
    }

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
    if (!COL_STORAGE_KEY) return;
    if (!colsHydrated) return; // ✅ don't overwrite before loading
    localStorage.setItem(COL_STORAGE_KEY, JSON.stringify(selectedCols));
  }, [COL_STORAGE_KEY, colsHydrated, selectedCols]);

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

  const fetchClientDashboardReports = async () => {
    const params = new URLSearchParams();

    params.set("page", String(page));
    params.set("perPage", String(perPage));
    params.set("form", formFilter);
    params.set("status", String(statusFilter));

    params.set("sortBy", sortBy);
    params.set("sortDir", sortDir);

    const dateField =
      sortBy === "createdAt"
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

    if (dbClient.trim()) params.set("client", dbClient.trim());
    if (dbReport.trim()) params.set("report", dbReport.trim());
    if (dbSearch.trim()) params.set("q", dbSearch.trim());

    const dateRange = getPresetRange(datePreset, fromDate, toDate);

    if (dateRange.from) params.set("from", dateRange.from);
    if (dateRange.to) params.set("to", dateRange.to);

    if (dbFormFrom.trim()) params.set("formFrom", dbFormFrom.trim());
    if (dbFormTo.trim()) params.set("formTo", dbFormTo.trim());

    if (dbReportFrom.trim()) params.set("reportFrom", dbReportFrom.trim());
    if (dbReportTo.trim()) params.set("reportTo", dbReportTo.trim());

    const result = await api<{
      rows: Report[];
      total: number;
      page: number;
      perPage: number;
      totalPages: number;
    }>(`/client-dashboard/reports?${params.toString()}`);

    return {
      ...result,
      rows: await enrichJJLCreatedByNames(
        result.rows.filter(isClientDashboardReport),
      ),
    };
  };

  useEffect(() => {
    if (!filtersHydrated || !pinsHydrated || !correctionDiscardHydrated) return;
    let abort = false;

    const silentRefresh = silentRefreshNextRef.current;
    silentRefreshNextRef.current = false;

    async function loadClientDashboardReports() {
      if (!user?.clientCode) return;

      try {
        if (!silentRefresh) {
          setLoading(true);
        }

        setError(null);

        const startedAt = performance.now();
        const res = await fetchClientDashboardReports();
        const apiFinishedAt = performance.now();

        console.log("Client dashboard API load time:", {
          totalMs: Math.round(apiFinishedAt - startedAt),
          totalCount: res.total,
          pageCount: res.rows.length,
          silentRefresh,
        });

        if (abort) return;

        setReports(res.rows);
        setServerTotal(res.total);
        setServerTotalPages(res.totalPages);

        /*
         * Keep selected report copies synchronized with
         * authoritative server data.
         */
        setSelectedReportsById((prev) => {
          if (!Object.keys(prev).length) {
            return prev;
          }

          const freshMap = new Map(
            res.rows.map((report) => [report.id, report]),
          );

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
         * Keep open View / Update modal synchronized.
         */
        setSelectedReport((prev) => {
          if (!prev) return prev;

          const fresh = res.rows.find((report) => report.id === prev.id);

          return fresh
            ? {
                ...prev,
                ...fresh,
              }
            : prev;
        });
      } catch (e: any) {
        if (!abort) {
          setError(e?.message ?? "Failed to fetch reports");
        }
      } finally {
        if (!abort) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    loadClientDashboardReports();

    return () => {
      abort = true;
    };
  }, [
    user?.clientCode,
    page,
    perPage,
    formFilter,
    statusFilter,
    dbClient,
    dbReport,
    dbSearch,
    sortBy,
    sortDir,
    datePreset,
    fromDate,
    toDate,
    numberRangeType,
    dbFormFrom,
    dbFormTo,
    dbReportFrom,
    dbReportTo,
    refreshKey,
    pinnedIds,
    discardedCorrectionIds,
    filtersHydrated,
    pinsHydrated,
    correctionDiscardHydrated,
  ]);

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
    search,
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

    sessionStorage.setItem("/clientDashboard:lastSearch", `?${sp.toString()}`);

    sessionStorage.setItem("lastSearch:/clientDashboard", `?${sp.toString()}`);

    setSearchParams(sp, { replace: true });
    setPage(nextPage);
  }

  // Reset to page 1 when the core filters change
  const skipInitialPageReset = React.useRef(true);
  useEffect(() => {
    if (skipInitialPageReset.current) {
      skipInitialPageReset.current = false;
      return;
    }
    setPage(1);
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    search,
    sortBy,
    sortDir,
    perPage,
    datePreset,
    fromDate,
    toDate,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
  ]);

  useEffect(() => {
    if (!colOpen) return;

    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      // close if click is outside the dropdown container
      if (!t.closest("[data-col-dropdown]")) setColOpen(false);
    };

    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [colOpen]);

  useEffect(() => {
    setSelectedIds([]);
    setSelectedReportsById({});
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    search,
    sortBy,
    sortDir,
    perPage,
    datePreset,
    fromDate,
    toDate,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
  ]);

  useEffect(() => {
    if (!hydratedFromUrlRef.current) return;

    const sp = new URLSearchParams();

    if (formFilter !== "ALL") sp.set("form", formFilter);
    if (statusFilter !== "ALL") sp.set("status", String(statusFilter));

    if (searchClient.trim()) sp.set("client", searchClient.trim());
    if (searchReport.trim()) sp.set("report", searchReport.trim());
    if (search.trim()) sp.set("q", search.trim());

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
    if (datePreset === "CUSTOM") {
      if (fromDate) sp.set("from", fromDate);
      if (toDate) sp.set("to", toDate);
    }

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
    search,
    sortBy,
    sortDir,
    perPage,
    page,
    datePreset,
    fromDate,
    toDate,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    searchParams,
    setSearchParams,
  ]);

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

  async function setStatus(
    r: Report,
    newStatus: string,
    reason = "Client correction update",
    eSignPassword?: string,
  ): Promise<Report> {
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

    return merged;
  }

  // selection
  // selection
  const isRowSelected = (id: string) => selectedIds.includes(id);

  const toggleRow = (report: Report) => {
    if (
      isReleasedLabReport(report) &&
      !["UNDER_CLIENT_REVIEW", "APPROVED", "FINAL_APPROVED"].includes(
        String(report.status),
      )
    )
      return;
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

  const selectablePageRows = pageRows.filter(
    (r) =>
      !isReleasedLabReport(r) ||
      ["UNDER_CLIENT_REVIEW", "APPROVED", "FINAL_APPROVED"].includes(
        String(r.status),
      ),
  );
  const allOnPageSelected =
    selectablePageRows.length > 0 &&
    selectablePageRows.every((r) => selectedIds.includes(r.id));

  const toggleSelectPage = () => {
    if (allOnPageSelected) {
      setSelectedIds((prev) =>
        prev.filter((id) => !selectablePageRows.some((r) => r.id === id)),
      );

      setSelectedReportsById((old) => {
        const next = { ...old };

        selectablePageRows.forEach((r) => {
          delete next[r.id];
        });

        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const set = new Set(prev);
        selectablePageRows.forEach((r) => set.add(r.id));
        return Array.from(set);
      });

      setSelectedReportsById((old) => {
        const next = { ...old };

        selectablePageRows.forEach((r) => {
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
    if (printingBulk || selectedLabReports.length) return; // SYS/ID use their dedicated viewer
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
      formNumber: selectedReportObjects.map((r) => r.formNumber).join(","),
      reportNumber: selectedReportObjects.map((r) => r.reportNumber).join(","),
      formType: selectedReportObjects.map((r) => r.formType).join(","),
      clientCode: user?.clientCode || null,
    });

    setPrintingBulk(true);
    setIsBulkPrinting(true);
  };

  const selectedReportObjects = selectedIds
    .map((id) => selectedReportsById[id] || reports.find((r) => r.id === id))
    .filter(
      (r): r is Report =>
        !!r && isClientDashboardReport(r) && !isReleasedLabReport(r),
    );
  const selectedLabReports = selectedIds
    .map((id) => selectedReportsById[id] || reports.find((r) => r.id === id))
    .filter((r): r is Report => !!r && isReleasedLabReport(r));
  const selectedBulkReports = selectedLabReports.length
    ? []
    : selectedReportObjects;

  const selectedSameGroupAndStatus = useMemo(() => {
    if (!selectedBulkReports.length) return false;

    const group0 = getBulkWorkflowGroup(selectedBulkReports[0]);
    const status0 = String(selectedBulkReports[0].status);

    return selectedBulkReports.every(
      (r) => getBulkWorkflowGroup(r) === group0 && String(r.status) === status0,
    );
  }, [selectedBulkReports]);

  const commonNextStatuses = useMemo(() => {
    if (!selectedBulkReports.length) return [];
    if (!selectedSameGroupAndStatus) return [];

    return intersectAll(selectedBulkReports.map(getNextStatusesForReport));
  }, [selectedBulkReports, selectedSameGroupAndStatus]);

  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("VIEW");
  const [workspaceLayout, setWorkspaceLayout] =
    useState<WorkspaceLayout>("VERTICAL");
  const [workspaceIds, setWorkspaceIds] = useState<string[]>([]);
  const [workspaceActiveId, setWorkspaceActiveId] = useState<string | null>(
    null,
  );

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

  const workspaceReports = useMemo(() => {
    const map = new Map<string, Report>();

    Object.values(selectedReportsById).forEach((r) => map.set(r.id, r));
    reports.forEach((r) => map.set(r.id, r));

    return workspaceIds
      .map((id) => map.get(id))
      .filter(
        (r): r is Report =>
          !!r && isClientDashboardReport(r) && !isReleasedLabReport(r),
      );
  }, [workspaceIds, reports, selectedReportsById]);

  useEffect(() => {
    const close = () => setBulkMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  const hasActiveFilters = useMemo(() => {
    let dateActive = false;

    if (datePreset === "CUSTOM") {
      dateActive = fromDate !== "" || toDate !== "";
    } else {
      dateActive = datePreset !== "TODAY";
    }

    return (
      formFilter !== "ALL" ||
      statusFilter !== "ALL" ||
      searchClient.trim() !== "" ||
      searchReport.trim() !== "" ||
      search.trim() !== "" ||
      sortBy !== "formNumber" ||
      sortDir !== "desc" ||
      perPage !== 10 ||
      numberRangeType !== "FORM" ||
      formNoFrom !== "" ||
      formNoTo !== "" ||
      reportNoFrom !== "" ||
      reportNoTo !== "" ||
      dateActive ||
      selectedIds.length > 0
    );
  }, [
    formFilter,
    statusFilter,
    searchClient,
    searchReport,
    search,
    sortBy,
    sortDir,
    perPage,
    numberRangeType,
    formNoFrom,
    formNoTo,
    reportNoFrom,
    reportNoTo,
    datePreset,
    fromDate,
    toDate,
    selectedIds,
  ]);

  const filterControlBase =
    "h-10 rounded-lg border border-slate-300 px-3 text-sm transition focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100";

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
      case "ENVIRONMENTAL":
        return "Environmental";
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

  function niceSortBy(value: string) {
    switch (value) {
      case "dateSent":
        return "Date Sent";
      case "formNumber":
        return "Form #";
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

    if (formFilter !== DEFAULT_CLIENT_FILTERS.formFilter) {
      chips.push({
        key: "form",
        label: `Form: ${niceFormFilter(formFilter)}`,
        onClear: () => setFormFilter(DEFAULT_CLIENT_FILTERS.formFilter),
      });
    }

    if (statusFilter !== DEFAULT_CLIENT_FILTERS.statusFilter) {
      chips.push({
        key: "status",
        label: `Status: ${niceStatus(String(statusFilter))}`,
        onClear: () => setStatusFilter(DEFAULT_CLIENT_FILTERS.statusFilter),
      });
    }

    if (search.trim()) {
      chips.push({
        key: "search",
        label: `Search: ${search.trim()}`,
        onClear: () => setSearch(DEFAULT_CLIENT_FILTERS.searchText),
      });
    }

    if (
      datePreset !== DEFAULT_CLIENT_FILTERS.datePreset ||
      fromDate ||
      toDate
    ) {
      chips.push({
        key: "date",
        label:
          datePreset === "CUSTOM"
            ? `Date: ${fromDate || "Any"} → ${toDate || "Any"}`
            : datePreset === "ALL"
              ? "Date: All dates"
              : `Date: ${niceStatus(datePreset)}`,
        onClear: () => {
          setDatePreset(DEFAULT_CLIENT_FILTERS.datePreset);
          setFromDate(DEFAULT_CLIENT_FILTERS.fromDate);
          setToDate(DEFAULT_CLIENT_FILTERS.toDate);
        },
      });
    }

    const rangeFrom = numberRangeType === "FORM" ? formNoFrom : reportNoFrom;
    const rangeTo = numberRangeType === "FORM" ? formNoTo : reportNoTo;

    if (
      numberRangeType !== DEFAULT_CLIENT_FILTERS.numberRangeType ||
      rangeFrom.trim() ||
      rangeTo.trim()
    ) {
      chips.push({
        key: "range",
        label: `${numberRangeType === "FORM" ? "Form" : "Report"} #: ${
          rangeFrom || "Any"
        } → ${rangeTo || "Any"}`,
        onClear: () => {
          setNumberRangeType(DEFAULT_CLIENT_FILTERS.numberRangeType);
          setFormNoFrom(DEFAULT_CLIENT_FILTERS.formNoFrom);
          setFormNoTo(DEFAULT_CLIENT_FILTERS.formNoTo);
          setReportNoFrom(DEFAULT_CLIENT_FILTERS.reportNoFrom);
          setReportNoTo(DEFAULT_CLIENT_FILTERS.reportNoTo);
        },
      });
    }

    if (
      sortBy !== DEFAULT_CLIENT_FILTERS.sortBy ||
      sortDir !== DEFAULT_CLIENT_FILTERS.sortDir
    ) {
      chips.push({
        key: "sort",
        label: `Sort: ${niceSortBy(sortBy)} ${sortDir === "asc" ? "Asc" : "Desc"}`,
        onClear: () => {
          setSortBy(DEFAULT_CLIENT_FILTERS.sortBy);
          setSortDir(DEFAULT_CLIENT_FILTERS.sortDir);
        },
      });
    }

    if (perPage !== DEFAULT_CLIENT_FILTERS.perPage) {
      chips.push({
        key: "perPage",
        label: `Rows: ${perPage}`,
        onClear: () => setPerPage(DEFAULT_CLIENT_FILTERS.perPage),
      });
    }

    return chips;
  }, [
    formFilter,
    statusFilter,
    search,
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
    setFormFilter(DEFAULT_CLIENT_FILTERS.formFilter);
    setStatusFilter(DEFAULT_CLIENT_FILTERS.statusFilter);
    setSearchClient(DEFAULT_CLIENT_FILTERS.searchClient);
    setSearchReport(DEFAULT_CLIENT_FILTERS.searchReport);
    setSearch(DEFAULT_CLIENT_FILTERS.searchText);
    setSortBy(DEFAULT_CLIENT_FILTERS.sortBy);
    setSortDir(DEFAULT_CLIENT_FILTERS.sortDir);
    setPerPage(DEFAULT_CLIENT_FILTERS.perPage);
    setDatePreset(DEFAULT_CLIENT_FILTERS.datePreset);
    setFromDate(DEFAULT_CLIENT_FILTERS.fromDate);
    setToDate(DEFAULT_CLIENT_FILTERS.toDate);
    setPage(DEFAULT_CLIENT_FILTERS.page);
    setNumberRangeType(DEFAULT_CLIENT_FILTERS.numberRangeType);
    setFormNoFrom(DEFAULT_CLIENT_FILTERS.formNoFrom);
    setFormNoTo(DEFAULT_CLIENT_FILTERS.formNoTo);
    setReportNoFrom(DEFAULT_CLIENT_FILTERS.reportNoFrom);
    setReportNoTo(DEFAULT_CLIENT_FILTERS.reportNoTo);

    setSelectedIds([]);
    setSelectedReportsById({});
    setBulkMenuOpen(false);
  };

  useEffect(() => {
    const allowed =
      formFilter === "SYS" || formFilter === "ID"
        ? [
            "ALL",
            "UNDER_CLIENT_REVIEW",
            "APPROVED",
            "VOID",
            "LOCKED",
            "CORRECTION_REQUESTED",
            "CHANGE_REQUESTED",
          ]
        : formFilter === "ALL"
          ? [
              ...CLIENT_MICRO_STATUSES.map(String),
              "UNDER_CLIENT_REVIEW",
              "APPROVED",
            ]
          : formFilter === "APE"
            ? CLIENT_APE_STATUSES.map(String)
            : formFilter === "CHEMISTRY" || formFilter === "COA"
              ? CLIENT_CHEM_STATUSES.map(String)
              : formFilter === "STERILITY" || formFilter === "ENVIRONMENTAL"
                ? CLIENT_APE_STATUSES.map(String)
                : CLIENT_MICRO_STATUSES.map(String);

    if (statusFilter !== "ALL" && !allowed.includes(String(statusFilter))) {
      setStatusFilter("ALL");
    }
  }, [formFilter]); // (statusFilter optional, but this is ok)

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
      case "APE":
        return "APE";
      case "CHEMISTRY_MIX":
        return "CHEMISTRY";
      default:
        return ft || "-";
    }
  }

  function getSelectedActivesList(r: Report): string[] {
    if (r.selectedActivesText?.trim()) {
      return r.selectedActivesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }

    if (Array.isArray(r.selectedActives) && r.selectedActives.length) {
      return r.selectedActives.map((s) => String(s).trim()).filter(Boolean);
    }

    const getName = (x: any): string => {
      if (!x || typeof x !== "object") return "";

      return String(
        x?.name ?? x?.active ?? x?.label ?? x?.title ?? x?.ingredient ?? "",
      ).trim();
    };

    const isSelected = (x: any): boolean => {
      if (!x || typeof x !== "object") return false;

      return (
        x.selected === true ||
        x.checked === true ||
        x.enabled === true ||
        x.isSelected === true ||
        x.isChecked === true ||
        x.include === true ||
        x.included === true ||
        x.selected === "true" ||
        x.checked === "true" ||
        x.enabled === "true" ||
        x.isSelected === "true" ||
        x.isChecked === "true" ||
        x.include === "true" ||
        x.included === "true"
      );
    };

    if (Array.isArray(r.actives)) {
      return r.actives
        .filter((x: any) => isSelected(x))
        .map((x: any) => getName(x))
        .filter(Boolean);
    }

    if (r.actives && typeof r.actives === "object") {
      return Object.values(r.actives as any)
        .filter((x: any) => isSelected(x))
        .map((x: any) => getName(x))
        .filter(Boolean);
    }

    return [];
  }

  function ActivesCell({ report }: { report: Report }) {
    const list = React.useMemo(() => getSelectedActivesList(report), [report]);

    const first = list[0];
    const rest = list.slice(1);
    const moreCount = rest.length;

    const [open, setOpen] = React.useState(false);
    const btnRef = React.useRef<HTMLButtonElement | null>(null);
    const popRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
      if (!open) return;

      const onDown = (e: MouseEvent) => {
        const t = e.target as Node;
        if (popRef.current?.contains(t)) return;
        if (btnRef.current?.contains(t)) return;
        setOpen(false);
      };

      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setOpen(false);
      };

      document.addEventListener("mousedown", onDown);
      document.addEventListener("keydown", onKey);

      return () => {
        document.removeEventListener("mousedown", onDown);
        document.removeEventListener("keydown", onKey);
      };
    }, [open]);

    if (!list.length) return <span className="text-slate-500">-</span>;

    return (
      <div className="relative inline-flex items-center gap-2">
        <span className="truncate max-w-[220px]">{first}</span>

        {moreCount > 0 && (
          <>
            <button
              ref={btnRef}
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="rounded-full border bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              title={rest.join(", ")}
            >
              +{moreCount}
            </button>

            {open && (
              <div
                ref={popRef}
                className="absolute left-0 top-full z-50 mt-2 w-64 rounded-xl border bg-white p-2 shadow-lg"
              >
                <div className="px-2 pb-1 text-xs font-semibold text-slate-600">
                  Other actives
                </div>

                <div className="max-h-44 overflow-auto">
                  {rest.map((a, i) => (
                    <div
                      key={`${a}-${i}`}
                      className="rounded-lg px-2 py-1 text-sm text-slate-800 hover:bg-slate-50"
                    >
                      {a}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  function getCellValue(r: Report, key: ColKey) {
    switch (key) {
      case "formNumber":
        return r.formNumber || "-";
      case "client":
        return r.client || "-";
      case "formType":
        return isReleasedLabReport(r) && r.formType === "SYSTEM_SUITABILITY"
          ? `SYS · ${r.typeOfTest || ""}`
          : niceFormType(r.formType);
      case "dateSent":
        return formatDate(r.dateSent);

      case "manufactureDate":
        return formatDate(r.manufactureDate ?? null);

      case "createdAt":
        return formatDate(r.createdAt ?? null);

      case "updatedAt":
        return formatDate(r.updatedAt ?? null);
      case "actives": {
        const list = getSelectedActivesList(r);
        return list.length ? list.join(", ") : "-";
      }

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

      return [...prev, key]; // ✅ no limit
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
        (parent as any).clientCode ||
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
      dateTested: (parent as any).dateTested ?? "",
      dateCompleted: (parent as any).dateCompleted ?? "",
    };
  }

  function isBlankApeValue(value: unknown) {
    return value === null || value === undefined || String(value).trim() === "";
  }

  function addApeMissing(missing: string[], label: string, value: unknown) {
    if (isBlankApeValue(value)) missing.push(label);
  }

  function requiresBothApeChildReports(targetStatus: string) {
    const s = String(targetStatus).toUpperCase();

    // Forward / approval statuses require both child reports to be complete.
    // Hold, correction, reject, void, and draft-style statuses stay allowed.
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
              (parent as any).clientCode ||
              user?.clientCode ||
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
              (parent as any).clientCode ||
              user?.clientCode ||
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

  function renderApeReportTabs(parent: Report) {
    const activeTab = getApeReportTab(parent.id);

    const validationChild = makeApeChildReport(parent, "APE_VALIDATION_REPORT");

    const apeChild = makeApeChildReport(parent, "APE_REPORT");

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

        {activeTab === "APE_VALIDATION_REPORT" && (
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
        )}

        {activeTab === "APE_REPORT" && (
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
        )}
      </div>
    );
  }

  function renderSelectedApeBody(report: Report) {
    // ✅ Client APE Update should open editable parent APE form
    if (selectedModalMode === "UPDATE") {
      return (
        <ApeReportForm
          report={report}
          embedded={true}
          pageMode="UPDATE"
          forcePageReadOnly={false}
          hideTopActions={false}
          hideBottomActions={false}
          correctionLaunch={false}
          correctionKinds={[]}
          isWorkspaceActive={true}
          onClose={() => {
            setSelectedReport(null);
            setSelectedModalMode("VIEW");
            setSelectedViewPane("REPORT");
          }}
          onSaved={handleWorkspaceReportChanged}
          onStatusChanged={handleWorkspaceReportChanged}
        />
      );
    }

    if (selectedViewPane === "FORM") {
      return (
        <ApeReportFormView
          report={report}
          onClose={() => setSelectedReport(null)}
          showSwitcher={false}
          pane="FORM"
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
        />
      );
    }

    return renderApeReportTabs(report);
  }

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
                (parent as any).clientCode ||
                user?.clientCode ||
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
                (parent as any).clientCode ||
                user?.clientCode ||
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
  }, [selectedReport?.id, selectedReport?.formType, user?.clientCode]);

  if (token && !user) {
    return <div className="p-6 text-slate-500">Loading dashboard…</div>;
  }

  if (
    !filtersHydrated ||
    !colsHydrated ||
    !pinsHydrated ||
    !correctionDiscardHydrated
  ) {
    return <div className="p-6 text-slate-500">Loading dashboard…</div>;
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
      formNumber: voidableSelected[0]?.formNumber || null,
      reportNumber: null,
      formType: voidableSelected[0]?.formType || null,
      clientCode: user?.clientCode || null,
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

    // ✅ reload final state from backend
    setRefreshKey((x) => x + 1);
  };

  const voidableSelected = (
    selectedLabReports.length ? [] : selectedReportObjects
  ).filter((r) => String(r.status) !== "VOID");

  const voidableCount = voidableSelected.length;
  const allSelectedAreVoid =
    selectedReportObjects.length > 0 && voidableCount === 0;

  const handleBulkStatusChange = async (toStatus: string) => {
    if (!selectedBulkReports.length) return;

    const apeTargets = selectedBulkReports.filter((r) => r.formType === "APE");

    for (const apeTarget of apeTargets) {
      const canChange = await validateBothApeChildReportsBeforeStatusChange(
        apeTarget,
        toStatus,
      );

      if (!canChange) return;
    }

    setBulkUpdating(true);

    try {
      const updatedReports: Report[] = [];

      const BATCH_SIZE = 2;

      for (let i = 0; i < selectedBulkReports.length; i += BATCH_SIZE) {
        const batch = selectedBulkReports.slice(i, i + BATCH_SIZE);

        const batchResults = await Promise.all(
          batch.map((r) => setStatus(r, toStatus, "Bulk Status Change")),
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

      logUiEvent({
        action: "UI_BULK_STATUS_CHANGE",
        entity: "Report",
        entityId: selectedIds.join(","),
        details: `Bulk status → ${toStatus} (${selectedBulkReports.length})`,
        meta: {
          reportIds: selectedIds,
          count: selectedBulkReports.length,
          fromStatus: String(selectedBulkReports[0]?.status ?? ""),
          toStatus,
          workflowGroup: selectedBulkReports[0]
            ? getBulkWorkflowGroup(selectedBulkReports[0])
            : "",
        },
        formNumber: selectedBulkReports[0]?.formNumber || null,
        reportNumber: selectedBulkReports[0]?.reportNumber || null,
        formType: selectedBulkReports[0]?.formType || null,
        clientCode: user?.clientCode || null,
      });

      toast.success(`Updated ${updatedReports.length} report(s)`);

      setSelectedIds([]);
      setSelectedReportsById({});

      // ✅ refresh from backend
      setRefreshKey((x) => x + 1);
    } catch (e: any) {
      console.error("Client bulk status update failed:", e);

      setRefreshKey((x) => x + 1);

      toast.error(e?.message || "Bulk update failed");
    } finally {
      setBulkUpdating(false);
    }
  };

  const ENABLE_BULK_STATUS = false;

  type WorkspaceMode = "VIEW" | "UPDATE";

  type CorrectionLaunchKind = "REQUEST_CHANGE" | "RAISE_CORRECTION";

  type WorkspaceLayout = "VERTICAL" | "HORIZONTAL";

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
    if (r.formType === "CHEMISTRY_MIX" || r.formType === "COA") {
      return canUpdateThisChemistryReport(r, user);
    }
    return canUpdateThisReport(r, user);
  }

  function openViewTarget(clicked: Report) {
    if (isReleasedLabReport(clicked)) {
      setReleasedMode("VIEW");
      setReleasedCorrection(undefined);
      setReleasedLab(clicked);
      return;
    }
    const targets = getTargetsForAction(clicked);

    if (targets.length <= 1) {
      setSelectedModalMode("VIEW");

      // ✅ Choose Form / Report / Attachments from report status
      setSelectedViewPane(defaultViewPane(clicked));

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

    // ✅ Client APE Update should open parent APE FORM only
    if (targets.length === 1 && targets[0].formType === "APE") {
      const target = targets[0];

      setWorkspaceOpen(false);
      setWorkspaceIds([]);
      setWorkspaceActiveId(null);
      setWorkspaceCorrectionKinds([]);

      setSelectedModalMode("UPDATE");
      setSelectedViewPane("FORM");
      setSelectedReport(target);
      return;
    }

    setSelectedReport(null);
    setSelectedModalMode("UPDATE");
    setSelectedViewPane("REPORT");

    setWorkspaceIds(targets.map((r) => r.id));
    setWorkspaceMode("UPDATE");
    setWorkspaceLayout("VERTICAL");
    setWorkspaceActiveId(clicked.id);
    setWorkspaceOpen(true);
  }

  function handleWorkspaceReportChanged(updated: any) {
    if (!updated?.id) return;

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
      if (!prev || prev.id !== updated.id) return prev;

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

  function openSelectedForCorrection(kinds: CorrectionLaunchKind[]) {
    if (selectedLabReports.length) {
      if (selectedIds.length !== 1) {
        toast.error("Select one SYS or ID report for correction.");
        return;
      }
      const r = selectedLabReports[0];
      if (
        !["UNDER_CLIENT_REVIEW", "APPROVED", "FINAL_APPROVED"].includes(
          String(r.status),
        )
      )
        return;
      setReleasedMode("UPDATE");
      setReleasedCorrection(kinds[0]);
      setReleasedLab(r);
      return;
    }
    const selected = selectedReportObjects;

    const hasBlockedStatus = selected.some((r) =>
      isCorrectionFlowStatus(String(r.status)),
    );

    if (hasBlockedStatus) {
      toast.error(
        "Correction is not allowed for reports already in correction/change workflow",
      );
      return;
    }

    if (!selected.length) return;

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

  const selectedHasCorrectionLockedStatus = selectedLabReports.length
    ? selectedIds.length !== 1 ||
      !["UNDER_CLIENT_REVIEW", "APPROVED", "FINAL_APPROVED"].includes(
        String(selectedLabReports[0].status),
      )
    : selectedReportObjects.some((r) =>
        isCorrectionFlowStatus(String(r.status)),
      );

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
        from.setDate(now.getDate() - 6); // includes today + previous 6 days
        return range(from, now);
      }

      case "LAST_30_DAYS": {
        const from = new Date(now);
        from.setDate(now.getDate() - 29); // includes today + previous 29 days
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
        <div className="min-w-0 flex-[1_0_240px] max-w-full">
          <h1 className="text-2xl font-bold tracking-tight">
            {user?.role === "CLIENT" && user?.clientCode?.trim()
              ? `${user.clientCode.trim().toUpperCase()} Dashboard`
              : "Client Dashboard"}
          </h1>

          <p className="text-sm text-slate-500">
            View and manage your lab reports
          </p>
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 whitespace-nowrap lg:flex-nowrap">
          {ENABLE_BULK_STATUS && (
            <div className="relative">
              <button
                type="button"
                disabled={
                  !selectedIds.length ||
                  !selectedSameGroupAndStatus ||
                  bulkUpdating ||
                  printingBulk
                }
                onClick={(e) => {
                  e.stopPropagation();
                  setBulkMenuOpen((o) => !o);
                }}
                className={classNames(
                  "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium shadow-sm transition",
                  selectedIds.length && selectedSameGroupAndStatus
                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                    : "bg-slate-200 text-slate-500 cursor-not-allowed",
                )}
                title={
                  !selectedIds.length
                    ? "Select reports first"
                    : !selectedSameGroupAndStatus
                      ? "Select reports with same workflow and same status"
                      : "Bulk status change"
                }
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
                          await handleBulkStatusChange(s);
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
              if (selectedIds.length && !selectedHasCorrectionLockedStatus)
                openCorrectionMenu();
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
                printingBulk ||
                selectedHasCorrectionLockedStatus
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
              "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium shadow-sm disabled:opacity-60 disabled:cursor-not-allowed",
              voidableCount
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "bg-slate-200 text-slate-500", // ✅ not red anymore
            )}
            title={
              allSelectedAreVoid
                ? "All selected reports are already VOID"
                : "Void selected reports"
            }
          >
            ⛔ Void ({voidableCount})
          </button>
          <button
            type="button"
            onClick={handlePrintSelected}
            disabled={
              !selectedIds.length ||
              printingBulk ||
              selectedLabReports.length > 0
            }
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

          <button
            type="button"
            // onClick={() => {
            //   if (refreshing) return;
            //   setRefreshing(true);
            //   window.location.reload();
            // }}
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

      {/* Form type tabs */}
      <div className="mb-4 border-b border-slate-200">
        <nav className="-mb-px flex gap-6 overflow-x-auto whitespace-nowrap text-sm">
          {CLIENT_FORM_FILTERS.map((ft) => {
            const isActive = formFilter === ft;
            return (
              <button
                key={ft}
                type="button"
                onClick={() => setFormFilter(ft)}
                className={classNames(
                  "shrink-0 pb-2 border-b-2 text-sm font-medium",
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
                      : ft === "ENVIRONMENTAL"
                        ? "Environmental"
                        : ft === "STERILITY"
                          ? "Sterility"
                          : ft === "COA"
                            ? "Coa"
                            : ft === "APE"
                              ? "APE"
                              : ft === "SYS" || ft === "ID"
                                ? ft
                                : "Chemistry"}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Controls Card */}
      <div className="mb-4 rounded-2xl border bg-white p-4 shadow-sm overflow-hidden">
        {/* Status chips */}
        <div className="mb-4">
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
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200 ring-slate-200",
                )}
                aria-pressed={statusFilter === s}
              >
                {niceStatus(String(s))}
              </button>
            ))}
          </div>
        </div>

        {/* Row 1 */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as DashboardStatus)
              }
              className={classNames(
                `w-full ${filterControlBase}`,
                activeInputClass(statusFilter !== "ALL"),
              )}
            >
              {statusOptions.map((s) => (
                <option key={s} value={s}>
                  {niceStatus(String(s))}
                </option>
              ))}
            </select>
          </div>

          <div className="relative lg:col-span-8">
            <input
              placeholder="Search form #, report #, lot #, formula, description, client, status..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={classNames(
                `w-full pr-9 ${filterControlBase}`,
                activeInputClass(search.trim() !== ""),
              )}
            />

            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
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
                  datePreset !== DEFAULT_CLIENT_FILTERS.datePreset ||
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
                  numberRangeType !== DEFAULT_CLIENT_FILTERS.numberRangeType ||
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
              placeholder={`${numberRangeType === "FORM" ? "Form" : "Report"} # from`}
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
              placeholder={`${numberRangeType === "FORM" ? "Form" : "Report"} # to`}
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
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <select
              id="sortBy"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className={classNames(
                `min-w-[180px] ${filterControlBase}`,
                activeInputClass(sortBy !== DEFAULT_CLIENT_FILTERS.sortBy),
              )}
            >
              <option value="dateSent">Date Sent</option>
              <option value="formNumber">Form #</option>
              <option value="createdAt">Created At</option>
              <option value="updatedAt">Updated At</option>
            </select>

            <button
              type="button"
              onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
              className={classNames(
                "inline-flex h-10 w-10 items-center justify-center rounded-lg border text-sm transition hover:bg-slate-50",
                sortDir !== DEFAULT_CLIENT_FILTERS.sortDir
                  ? "border-blue-500 bg-blue-50 text-blue-700 ring-2 ring-blue-300 shadow-sm"
                  : "bg-white ring-1 ring-inset ring-slate-200",
              )}
              aria-label="Toggle sort direction"
              title="Toggle sort direction"
            >
              {sortDir === "asc" ? "↑" : "↓"}
            </button>
          </div>

          <button
            type="button"
            onClick={clearAllFilters}
            disabled={!hasActiveFilters}
            className={classNames(
              "inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm transition",
              hasActiveFilters
                ? "bg-rose-600 text-white hover:bg-rose-700 ring-2 ring-rose-300"
                : "bg-slate-100 text-slate-400 cursor-not-allowed border",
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
        {/* States */}
        {error && (
          <div className="border-b bg-rose-50 p-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        {/* Table */}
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
                        {/* <button
                        type="button"
                        onClick={() => setColOpen((v) => !v)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border text-slate-600 hover:bg-slate-100"
                        title="Choose columns"
                        aria-label="Choose columns"
                      >
                        ▾
                      </button> */}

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
                                }); // 288 = w-72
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
                                  const disabled = false; // or remove variable

                                  return (
                                    <label
                                      key={c.key}
                                      className={classNames(
                                        "flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm",
                                        disabled
                                          ? "cursor-not-allowed opacity-50"
                                          : "cursor-pointer hover:bg-slate-50",
                                      )}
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
                      <td className="px-3 py-3">
                        <div className="mx-auto h-6 w-6 animate-pulse rounded bg-slate-200" />
                      </td>
                      <td className="px-4 py-3">
                        <div className="h-4 w-4 animate-pulse rounded bg-slate-200" />
                      </td>
                      <td className="px-4 py-3">
                        <div className="h-4 w-32 animate-pulse rounded bg-slate-200" />
                      </td>
                      <td className="px-4 py-3">
                        <div className="h-4 w-20 animate-pulse rounded bg-slate-200" />
                      </td>
                      <td className="px-4 py-3">
                        <div className="h-5 w-56 animate-pulse rounded bg-slate-200" />
                      </td>
                      <td className="px-4 py-3">
                        <div className="h-8 w-28 animate-pulse rounded bg-slate-200" />
                      </td>
                    </tr>
                  ))}

                {!loading &&
                  pageRows.map((r) => {
                    const isMicro =
                      r.formType === "MICRO_MIX" ||
                      r.formType === "MICRO_MIX_WATER" ||
                      r.formType === "STERILITY" ||
                      r.formType === "ENVIRONMENTAL" ||
                      r.formType === "APE";

                    const isChemistry =
                      r.formType === "CHEMISTRY_MIX" || r.formType === "COA";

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
                            className="inline-flex items-center justify-center transition transform hover:scale-110"
                            aria-label={
                              isPinned(r.id) ? "Unpin report" : "Pin report"
                            }
                            title={isPinned(r.id) ? "Unpin" : "Pin"}
                          >
                            <Pin
                              className={classNames(
                                "h-3 w-3 transition rotate-45",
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
                            disabled={
                              isReleasedLabReport(r) &&
                              ![
                                "UNDER_CLIENT_REVIEW",
                                "APPROVED",
                                "FINAL_APPROVED",
                              ].includes(String(r.status))
                            }
                            title={
                              isReleasedLabReport(r)
                                ? "Select for Corrections; use View to print"
                                : undefined
                            }
                            onChange={() => toggleRow(r)}
                          />
                        </td>
                        {selectedCols.map((k) => (
                          <td key={k} className="px-4 py-3 whitespace-nowrap">
                            {k === "formNumber" ? (
                              <span className="font-medium">
                                {getCellValue(r, k)}
                                {isReleasedLabReport(r) && (
                                  <span className="block text-xs font-normal text-slate-600">
                                    {r.reportNumber}
                                  </span>
                                )}
                              </span>
                            ) : k === "actives" ? (
                              <ActivesCell report={r} />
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
                                (r.formType === "ENVIRONMENTAL" ||
                                r.formType === "STERILITY" ||
                                r.formType === "APE"
                                  ? STERILITY_STATUS_COLORS[
                                      r.status as SterilityReportStatus
                                    ]
                                  : isChemistry
                                    ? CHEMISTRY_STATUS_COLORS[
                                        r.status as ChemistryReportStatus
                                      ]
                                    : STATUS_COLORS[
                                        r.status as ReportStatus
                                      ]) ||
                                  "bg-slate-100 text-slate-800 ring-1 ring-slate-200",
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
                        <td className="sticky right-0 z-20 px-4 py-3 bg-white shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.08)]">
                          <div className="flex items-center gap-2">
                            <button
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
                              onClick={() => {
                                logUiEvent({
                                  action: "UI_VIEW",
                                  entity:
                                    r.formType === "CHEMISTRY_MIX"
                                      ? "ChemistryReport"
                                      : "Micro Report",
                                  entityId: r.id,
                                  details: `Viewed ${r.formNumber}`,
                                  meta: {
                                    formNumber: r.formNumber,
                                    formType: r.formType,
                                    status: r.status,
                                  },
                                  formNumber: r.formNumber || null,
                                  reportNumber: r.reportNumber || null,
                                  formType: r.formType || null,
                                  clientCode: user?.clientCode || null,
                                });

                                // setSelectedReport(r);
                                openViewTarget(r);
                              }}
                            >
                              View
                            </button>
                            {isReleasedLabReport(r) &&
                              r.status === "UNDER_CLIENT_REVIEW" && (
                                <button
                                  type="button"
                                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
                                  onClick={() => {
                                    setReleasedMode("UPDATE");
                                    setReleasedCorrection(undefined);
                                    setReleasedLab(r);
                                  }}
                                >
                                  Update
                                </button>
                              )}
                            {isMicro && canUpdateThisReport(r, user) && (
                              <button
                                disabled={updatingId === r.id}
                                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                onClick={async () => {
                                  if (updatingId === r.id) return;

                                  setUpdatingId(r.id);

                                  try {
                                    let target = r;

                                    if (
                                      r.status ===
                                      "PRELIMINARY_TESTING_NEEDS_CORRECTION"
                                    ) {
                                      target = await setStatus(
                                        r,
                                        "UNDER_CLIENT_PRELIMINARY_CORRECTION",
                                        "Sent back to client for correction",
                                      );

                                      toast.success("Report status updated");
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
                                {updatingId === r.id ? <Spinner /> : null}
                                {updatingId === r.id ? "Updating..." : "Update"}
                              </button>
                            )}

                            {isChemistry &&
                              canUpdateThisChemistryReport(r, user) && (
                                <button
                                  disabled={updatingId === r.id}
                                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                                  onClick={async () => {
                                    if (updatingId === r.id) return;

                                    setUpdatingId(r.id);

                                    try {
                                      let target = r;

                                      if (
                                        r.status === "TESTING_NEEDS_CORRECTION"
                                      ) {
                                        target = await setStatus(
                                          r,
                                          "UNDER_CLIENT_CORRECTION",
                                          "Sent back to client for correction",
                                        );
                                      } else if (
                                        r.status === "RESUBMISSION_BY_TESTING"
                                      ) {
                                        target = await setStatus(
                                          r,
                                          "UNDER_CLIENT_REVIEW",
                                          "Resubmission under Review",
                                        );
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
                                  {updatingId === r.id ? <Spinner /> : null}
                                  {updatingId === r.id
                                    ? "Updating..."
                                    : "Update"}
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
                      colSpan={2 + selectedCols.length + 2} // checkbox + dynamic cols + status + actions
                      className="px-4 py-12 text-center text-slate-500"
                    >
                      No reports found for{" "}
                      <span className="font-medium">
                        {niceStatus(String(statusFilter))}
                      </span>
                      {search ? (
                        <>
                          {" "}
                          matching{" "}
                          <span className="font-medium">“{search}”</span>.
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

          {/* Pagination */}
          {!loading && total > 0 && (
            <div className="sticky bottom-0 z-20 flex flex-col items-center justify-between gap-3 border-t bg-white px-4 py-3 text-sm md:flex-row">
              <div className="text-slate-600">
                Showing <span className="font-medium">{start + 1}</span>–
                <span className="font-medium">{Math.min(end, total)}</span> of
                <span className="font-medium"> {total}</span>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="perPage" className="text-sm text-slate-600">
                  Rows:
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
                  onClick={() =>
                    saveDashboardPage(Math.max(1, pageClamped - 1))
                  }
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
            <div className="sticky top-0 z-10 border-b bg-white px-6 py-4">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
                {/* Left: title */}
                <h2 className="text-lg font-semibold">
                  {selectedViewPane === "FORM"
                    ? "Form"
                    : selectedViewPane === "ATTACHMENTS"
                      ? "Attachments"
                      : "Report"}{" "}
                  ({selectedReport.formNumber})
                </h2>

                {/* Center: separate tab section */}
                <div className="flex justify-center">
                  {!(
                    selectedReport.formType === "APE" &&
                    selectedModalMode === "UPDATE"
                  ) && (
                    <div className="inline-flex items-center rounded-full border border-slate-300 bg-white p-1 shadow-sm">
                      {(["FORM", "REPORT", "ATTACHMENTS"] as ViewPane[]).map(
                        (p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setSelectedViewPane(p)}
                            className={classNames(
                              "rounded-full px-4 py-1.5 text-xs font-semibold transition",
                              selectedViewPane === p
                                ? "bg-blue-600 text-white"
                                : "text-white-600 hover:bg-slate-100 hover:text-blue-600",
                            )}
                          >
                            {p === "ATTACHMENTS"
                              ? "Attachments"
                              : p[0] + p.slice(1).toLowerCase()}
                          </button>
                        ),
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                    disabled={
                      printingSingle ||
                      (selectedReport.formType === "ENVIRONMENTAL" &&
                        selectedViewPane !== "FORM") ||
                      (selectedViewPane === "REPORT" &&
                        shouldShowReportNotGenerated(
                          String(selectedReport.status),
                        ))
                    }
                    title={
                      selectedViewPane === "REPORT" &&
                      shouldShowReportNotGenerated(
                        String(selectedReport.status),
                      )
                        ? "Report is not generated yet"
                        : "Print"
                    }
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

                      if (
                        selectedViewPane === "REPORT" &&
                        shouldShowReportNotGenerated(
                          String(selectedReport.status),
                        )
                      ) {
                        toast.error("Report is not generated yet");
                        return;
                      }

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
                    canUpdateThisReport(selectedReport, user) && (
                      <button
                        disabled={modalUpdating}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                        onClick={async () => {
                          if (modalUpdating) return;

                          setModalUpdating(true);

                          try {
                            let target = selectedReport!;

                            if (
                              target.status ===
                              "PRELIMINARY_TESTING_NEEDS_CORRECTION"
                            ) {
                              target = await setStatus(
                                target,
                                "UNDER_CLIENT_PRELIMINARY_CORRECTION",
                                "Sent back to client for correction",
                              );
                            } else if (
                              target.status ===
                              "PRELIMINARY_RESUBMISSION_BY_TESTING"
                            ) {
                              target = await setStatus(
                                target,
                                "UNDER_CLIENT_PRELIMINARY_REVIEW",
                                "Resubmission under Review",
                              );
                            }

                            setSelectedReport(null);
                            openUpdateTarget(target);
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
                        {modalUpdating ? "Updating..." : "Update"}
                      </button>
                    )}

                  {canUpdateThisChemistryReport(selectedReport, user) && (
                    <button
                      disabled={modalUpdating}
                      className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
                      onClick={async () => {
                        if (modalUpdating) return;

                        setModalUpdating(true);

                        try {
                          let target = selectedReport!;

                          if (target.status === "TESTING_NEEDS_CORRECTION") {
                            target = await setStatus(
                              target,
                              "UNDER_CLIENT_CORRECTION",
                              "Sent back to client for correction",
                            );
                          } else if (
                            target.status === "RESUBMISSION_BY_TESTING"
                          ) {
                            target = await setStatus(
                              target,
                              "UNDER_CLIENT_REVIEW",
                              "Resubmission under Review",
                            );
                          }

                          setSelectedReport(null);
                          openUpdateTarget(target);
                        } catch (e: any) {
                          toast.error(e?.message || "Failed to update status");
                        } finally {
                          setModalUpdating(false);
                        }
                      }}
                    >
                      {modalUpdating ? <Spinner /> : null}
                      {modalUpdating ? "Updating..." : "Update"}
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
            </div>
            <div className="modal-body flex-1 min-h-0 overflow-auto px-6 py-4 max-h-[calc(90vh-72px)]">
              {selectedViewPane === "REPORT" &&
              !(
                selectedReport.formType === "APE" &&
                selectedModalMode === "UPDATE"
              ) &&
              shouldShowReportNotGenerated(String(selectedReport.status)) ? (
                <ReportNotGeneratedMessage report={selectedReport} />
              ) : selectedReport?.formType === "MICRO_MIX" ? (
                <>
                  <MicroMixReportFormView
                    report={selectedReport}
                    onClose={() => setSelectedReport(null)}
                    showSwitcher={false}
                    // pane={paneFor(String(selectedReport.status))}
                    pane={selectedViewPane}
                  />
                </>
              ) : selectedReport?.formType === "MICRO_MIX_WATER" ? (
                <>
                  <MicroMixWaterReportFormView
                    report={selectedReport}
                    onClose={() => setSelectedReport(null)}
                    showSwitcher={false}
                    pane={selectedViewPane}
                  />
                </>
              ) : selectedReport?.formType === "ENVIRONMENTAL" ? (
                <EnvironmentalReportFormView
                  report={selectedReport}
                  showSwitcher={false}
                  pane={selectedViewPane}
                />
              ) : selectedReport?.formType === "STERILITY" ? (
                <>
                  <SterilityReportFormView
                    report={selectedReport}
                    onClose={() => setSelectedReport(null)}
                    showSwitcher={false}
                    pane={selectedViewPane}
                  />
                </>
              ) : selectedReport?.formType === "APE" ? (
                <>{renderSelectedApeBody(selectedReport)}</>
              ) : selectedReport?.formType === "CHEMISTRY_MIX" ? (
                <>
                  <ChemistryMixReportFormView
                    report={selectedReport}
                    onClose={() => setSelectedReport(null)}
                    showSwitcher={false}
                    pane={selectedViewPane}
                  />
                </>
              ) : selectedReport?.formType === "COA" ? (
                <>
                  <COAReportFormView
                    report={selectedReport}
                    onClose={() => setSelectedReport(null)}
                    showSwitcher={false}
                    pane={selectedViewPane}
                  />
                </>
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
                onSubmit={(e) => e.preventDefault()}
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
                                  (r.formType === "ENVIRONMENTAL" ||
                                  r.formType === "STERILITY" ||
                                  r.formType === "APE"
                                    ? STERILITY_STATUS_COLORS[
                                        r.status as SterilityReportStatus
                                      ]
                                    : r.formType === "CHEMISTRY_MIX" ||
                                        r.formType === "COA"
                                      ? CHEMISTRY_STATUS_COLORS[
                                          r.status as ChemistryReportStatus
                                        ]
                                      : STATUS_COLORS[
                                          r.status as ReportStatus
                                        ]) ||
                                    "bg-slate-100 text-slate-800 ring-1 ring-slate-200",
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
      {releasedLab && (
        <ClientReleasedLabReport
          kind={releasedLab.formType === "SYSTEM_SUITABILITY" ? "SYS" : "ID"}
          id={releasedLab.id}
          mode={releasedMode}
          initialCorrectionKind={releasedCorrection}
          onClose={() => {
            setReleasedLab(null);
            setRefreshKey((x) => x + 1);
          }}
        />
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
