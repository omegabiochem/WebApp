import { useEffect, useMemo, useState } from "react";
import * as QRCode from "qrcode";
import { api, API_URL, getToken } from "../../lib/api";
import pjla from "../../assets/pjla.png";
import ilacmra from "../../assets/ilacmra.png";
import {
  getCorrections,
  type CorrectionItem,
} from "../../utils/microMixReportValidation";
import { getReportQrUrl } from "../../utils/reportQrUrl";

type Pane = "FORM" | "REPORT" | "ATTACHMENTS";

type MicroReportFormProps = {
  report: any;
  onClose: () => void;
  pane?: Pane; // if provided, component becomes controlled
  onPaneChange?: (p: Pane) => void; // optional callback
  showSwitcher?: boolean; // default true; hide internal switcher when false
  isBulkPrint?: boolean;
  isSingleBulk?: boolean;
};

// ---------------- Attachments panel (web-only; hidden on print) ----------------
type AttachmentItem = {
  id: string;
  filename: string;
  kind: string;
  createdAt: string;
};

// // one helper, at top of the file

const attBase = (id: string) => `/reports/micro-mix/${id}/attachments`;

const authHeaders = (): HeadersInit => {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
};

function useAttachments(reportId?: string) {
  const [items, setItems] = useState<AttachmentItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!reportId) {
      setItems([]);
      return;
    }
    setLoading(true);
    (async () => {
      try {
        const list = await api<AttachmentItem[]>(attBase(reportId));
        setItems(Array.isArray(list) ? list : []);
      } catch (e) {
        console.error(e);
        setItems([]);
      } finally {
        setLoading(false);
      }
    })();
  }, [reportId]);

  return { items, loading };
}

function AttachmentGallery({ reportId }: { reportId?: string }) {
  const { items, loading } = useAttachments(reportId);
  const [openId, setOpenId] = useState<string | null>(null);

  if (loading)
    return (
      <div className="no-print mt-4 text-sm text-slate-500">
        Loading attachments…
      </div>
    );
  if (!items.length)
    return (
      <div className="no-print mt-4 text-sm text-slate-500">No attachments</div>
    );

  return (
    <div className="no-print mt-4">
      <div className="mb-2 text-sm font-semibold">Attachments</div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {items.map((a) => {
          const filePath = `${attBase(reportId ?? "")}/${a.id}/file`;
          const ext = a.filename.split(".").pop()?.toLowerCase() || "";
          const isImage = ["png", "jpg", "jpeg", "gif", "webp"].includes(ext);
          const isPdf = ext === "pdf";

          return (
            <button
              key={a.id}
              type="button"
              onClick={() =>
                isImage || isPdf
                  ? setOpenId(a.id)
                  : window.open(filePath, "_blank")
              }
              className="group text-left border rounded-lg p-3 hover:shadow-sm transition bg-white"
              title="Click to preview"
            >
              <div className="h-28 w-full border rounded flex items-center justify-center overflow-hidden bg-slate-50">
                {isImage ? (
                  <Thumb path={filePath} alt={a.filename} />
                ) : isPdf ? (
                  <div className="text-xs text-slate-600">
                    PDF • click to preview
                  </div>
                ) : (
                  <div className="text-xs text-slate-600 uppercase">
                    {ext || "file"}
                  </div>
                )}
              </div>
              <div
                className="mt-2 text-sm font-medium truncate"
                title={a.filename}
              >
                {a.filename}
              </div>
              <div className="text-xs text-slate-500">
                {a.kind} • {new Date(a.createdAt).toLocaleString()}
              </div>
            </button>
          );
        })}
      </div>

      {/* simple modal */}
      {openId && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setOpenId(null)}
        >
          <div
            className="bg-white rounded-lg shadow max-w-5xl w-full h-[80vh] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-2 border-b">
              <div className="text-sm font-semibold">Preview</div>
              <button
                className="px-2 py-1 text-sm border rounded hover:bg-slate-50"
                onClick={() => setOpenId(null)}
              >
                Close
              </button>
            </div>
            <div className="w-full h-full">
              <AttachmentPreview reportId={reportId!} attId={openId} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

async function apiBlob(path: string): Promise<Blob> {
  const res = await fetch(`${API_URL}${path}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Blob fetch failed ${res.status}`);
  return await res.blob();
}

function Thumb({ path, alt }: { path: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoke: string | null = null;
    (async () => {
      try {
        const b = await apiBlob(path);
        const u = URL.createObjectURL(b);
        revoke = u;
        setUrl(u);
      } catch {
        setUrl(null);
      }
    })();
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [path]);
  return url ? (
    <img src={url} alt={alt} className="max-h-full max-w-full object-contain" />
  ) : (
    <div className="text-xs text-slate-600">Image • click to preview</div>
  );
}

function AttachmentPreview({
  reportId,
  attId,
}: {
  reportId: string;
  attId: string;
}) {
  const [meta, setMeta] = useState<AttachmentItem | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  // const [loadingFile, setLoadingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let revoke: string | null = null;
    (async () => {
      try {
        const metaResp = await api<AttachmentItem>(
          `${attBase(reportId)}/${attId}`,
        );
        setMeta(metaResp);
        const blob = await apiBlob(`${attBase(reportId)}/${attId}/file`);
        const url = URL.createObjectURL(blob);
        revoke = url;
        setObjectUrl(url);
      } catch (e: any) {
        setError(e?.message || "Preview failed");
      }
    })();

    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [reportId, attId]);

  if (!meta) return <div className="p-4 text-sm text-slate-500">Loading…</div>;
  if (error)
    return (
      <div className="p-4 text-sm text-rose-600">Preview failed: {error}</div>
    );
  if (!objectUrl)
    return <div className="p-4 text-sm text-slate-500">Loading file…</div>;

  const ext = meta.filename.split(".").pop()?.toLowerCase() || "";
  const isImage = ["png", "jpg", "jpeg", "gif", "webp"].includes(ext);
  const isPdf = ext === "pdf";

  return isImage ? (
    <img
      src={objectUrl}
      alt={meta.filename}
      className="w-full h-full object-contain"
    />
  ) : isPdf ? (
    <iframe src={objectUrl} title={meta.filename} className="w-full h-full" />
  ) : (
    <div className="h-full w-full flex items-center justify-center p-6 text-sm">
      Preview not available.{" "}
      <a className="ml-2 underline" href={objectUrl} download={meta.filename}>
        Download
      </a>
    </div>
  );
}

const DashStyles = () => (
  <style>{`
    .dash {
      position: relative;
      z-index: 0;
    }

    .dash::after {
      content: "";
      position: absolute;
      inset: -4px;
      border-radius: 6px;
      pointer-events: none;
      z-index: 10;

      background:
        linear-gradient(90deg, var(--dash-color) 0 8px, transparent 8px 16px) 0 0 /16px 2px repeat-x,
        linear-gradient(90deg, var(--dash-color) 0 8px, transparent 8px 16px) 0 100% /16px 2px repeat-x,
        linear-gradient(0deg, var(--dash-color) 0 8px, transparent 8px 16px) 0 0 /2px 16px repeat-y,
        linear-gradient(0deg, var(--dash-color) 0 8px, transparent 8px 16px) 100% 0 /2px 16px repeat-y;

      opacity: 1;
      animation: dash-move 1.05s linear infinite;
    }

    .dash-red::after {
      --dash-color: #dc2626;
    }

    @keyframes dash-move {
      to {
        background-position:
          16px 0,
          -16px 100%,
          0 16px,
          100% -16px;
      }
    }

    @media print {
      .dash::after {
        display: none;
      }
    }
  `}</style>
);

const JJL_CREATED_BY_STATUSES = new Set([
  "DRAFT",
  "UNDER_DRAFT_REVIEW",
  "SUBMITTED_BY_CLIENT",
]);

function getJJLClientCode(report: any) {
  const explicitCode = String(report?.clientCode || "")
    .trim()
    .toUpperCase();
  if (explicitCode) return explicitCode;

  const formNumber = String(report?.formNumber || "").trim();
  const prefix = formNumber.match(/^([A-Za-z]{3})-/)?.[1]?.toUpperCase();
  if (prefix) return prefix;

  return String(report?.client || "")
    .trim()
    .toUpperCase();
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

function useCreatedByName(report: any, detailsPath: string) {
  const [createdByName, setCreatedByName] = useState<string>(() =>
    getSuppliedCreatedByName(report),
  );

  useEffect(() => {
    let cancelled = false;

    async function loadCreatedByName() {
      const suppliedName = getSuppliedCreatedByName(report);

      if (suppliedName) {
        if (!cancelled) {
          setCreatedByName(suppliedName);
        }
        return;
      }

      if (report?.id && detailsPath) {
        try {
          const fullReport = await api<any>(detailsPath, {
            method: "GET",
          });

          const resolvedName = getSuppliedCreatedByName(fullReport);

          if (resolvedName) {
            if (!cancelled) {
              setCreatedByName(resolvedName);
            }
            return;
          }
        } catch (error) {
          console.error("Failed to resolve report creator:", error);
        }
      }

      if (!cancelled) {
        setCreatedByName("");
      }
    }

    loadCreatedByName();

    return () => {
      cancelled = true;
    };
  }, [
    report?.id,
    report?.createdBy,
    report?.createdByName,
    report?.creatorName,
    detailsPath,
  ]);

  return createdByName;
}

const PrintStyles = () => (
  <style>{`
    @media print {
      @page { size: A4 portrait; margin: 6mm 10mm 12mm 10mm; }

      html, body { margin: 0 !important; padding: 0 !important; }
      .no-print { display: none !important; }

      .sheet {
        width: 100% !important;
        box-shadow: none !important;
        border: none !important;
        padding: 0 !important;
        max-height: none !important;
        overflow: visible !important;
      }

      .letterhead { margin-top: 0 !important; margin-bottom: 4px !important; }
      .print-footer { break-inside: avoid; page-break-inside: avoid; margin-top: 6px !important; }

      .sheet .input-editable {
        min-width: 0 !important;
        max-width: 100% !important;
        background: transparent !important;
        box-shadow: none !important;
      }

      .tight-row { line-height: 1.1 !important; }
      .device-spec-table { break-inside: avoid; page-break-inside: avoid; }

      img, svg {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }

      /* If we ever render QR as <img>, keep it crisp */
      img { image-rendering: pixelated; image-rendering: crisp-edges; }
    }
  `}</style>
);

const BlurStyles = () => (
  <style>{`
    .blur-field {
      filter: blur(4px);
      pointer-events: none;
      user-select: none;
    }

    @media print {
      .blur-field {
        filter: blur(3px);
      }
    }
  `}</style>
);

export default function MicroMixReportFormView(props: MicroReportFormProps) {
  const {
    report,
    onClose,
    pane,
    onPaneChange,
    showSwitcher = true,
    isBulkPrint = false,
    isSingleBulk = false,
  } = props;

  type PathRow = {
    checked: boolean;
    key: string;
    label: string;
    grams?: string;
    result: "Absent" | "Present" | "";
    spec: "Absent" | "";
  };

  const isBulk = isBulkPrint === true;

  const pathogenDefaults: PathRow[] = [
    {
      checked: false,
      key: "E_COLI",
      label: "E.coli",
      grams: "11g",
      result: "",
      spec: "Absent",
    },
    {
      checked: false,
      key: "P_AER",
      label: "P.aeruginosa",
      grams: "11g",
      result: "",
      spec: "Absent",
    },
    {
      checked: false,
      key: "S_AUR",
      label: "S.aureus",
      grams: "11g",
      result: "",
      spec: "Absent",
    },
    {
      checked: false,
      key: "SALM",
      label: "Salmonella",
      grams: "11g",
      result: "",
      spec: "Absent",
    },
    {
      checked: false,
      key: "CLOSTRIDIA",
      label: "Clostridia species",
      grams: " 3g",
      result: "",
      spec: "Absent",
    },
    {
      checked: false,
      key: "C_ALB",
      label: "C.albicans",
      grams: "11g",
      result: "",
      spec: "Absent",
    },
    {
      checked: false,
      key: "B_CEP",
      label: "B.cepacia",
      grams: "11g",
      result: "",
      spec: "Absent",
    },
    {
      checked: false,
      key: "OTHER",
      label: "Other",
      grams: "__g",
      result: "",
      spec: "Absent",
    },
  ];

  const gramsFor = (p: PathRow) => p.grams ?? "11g";

  function formatDateForInput(value: string | null | undefined) {
    if (!value) return "";
    if (value === "NA") return "";

    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);

    return d.toISOString().split("T")[0];
  }

  // const appBase =
  //   typeof window !== "undefined"
  //     ? window.location.origin
  //     : "http://localhost:5173";

  // const qrValue = report?.id
  //   ? JSON.stringify({
  //       t: "report",
  //       id: report.id, // ← the only thing the watcher needs
  //       // url: `${appBase}/reports/micro-mix/${report.id}`, // nice-to-have for humans
  //     })
  //   : "";

  const qrValue = getReportQrUrl("MICRO_MIX", report?.id);

  // const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrSvg, setQrSvg] = useState<string>("");

  useEffect(() => {
    let alive = true;
    if (!qrValue) {
      setQrSvg("");
      return;
    }

    QRCode.toString(qrValue, {
      type: "svg",
      errorCorrectionLevel: "H", // stronger ECC helps with print/scan damage
      margin: 4, // 4-module quiet zone is the standard
      // version: 7,                // optional: fix version to keep modules coarse (see note below)
      color: { dark: "#000000", light: "#FFFFFF" },
    })
      .then((svg) => {
        if (alive) setQrSvg(svg);
      })
      .catch(() => {
        if (alive) setQrSvg("");
      });
    return () => {
      alive = false;
    };
  }, [qrValue]);

  // ...
  useEffect(() => {
    if (isBulkPrint) return;
    const onAfterPrint = () => onClose?.();
    window.addEventListener("afterprint", onAfterPrint);
    return () => window.removeEventListener("afterprint", onAfterPrint);
  }, [onClose, isBulkPrint]);

  const isControlled = typeof pane !== "undefined";
  const [internalPane, setInternalPane] = useState<Pane>("REPORT");

  const activePane: Pane = isControlled ? (pane as Pane) : internalPane;

  const setActivePane = (p: Pane) => {
    if (!isControlled) setInternalPane(p);
    onPaneChange?.(p);
  };

  const FOOTER_IMAGES = [
    { src: pjla, alt: "FDA Registered" },
    { src: ilacmra, alt: "ISO Certified" },
  ];

  // const FOOTER_NOTE = "Rev-02 [Date Effective : 06/03/2026]";

  const footerRevNo = report?.footerRevNo || "Rev-02";

  const footerDateEffective = report?.footerDateEffective
    ? new Date(report.footerDateEffective).toLocaleDateString("en-US", {
        timeZone: "UTC",
      })
    : "06/03/2026";

  const FOOTER_NOTE = `${footerRevNo} [Date Effective : ${footerDateEffective}]`;

  const BLUR_SIGNATURE_STATUSES = new Set([
    "DRAFT",
    "SUBMITTED_BY_CLIENT",
    "CLIENT_NEEDS_PRELIMINARY_CORRECTION",
    "CLIENT_NEEDS_FINAL_CORRECTION",
    "UNDER_CLIENT_PRELIMINARY_CORRECTION",
    "UNDER_CLIENT_FINAL_CORRECTION",
    "PRELIMINARY_RESUBMISSION_BY_CLIENT",
    "FINAL_RESUBMISSION_BY_CLIENT",
    "UNDER_CLIENT_PRELIMINARY_REVIEW",
    "UNDER_CLIENT_FINAL_REVIEW",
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
    "FINAL_RESUBMISSION_BY_TESTING",
    "UNDER_FINAL_RESUBMISSION_TESTING_REVIEW",
  ]);

  const shouldBlurSignatures = BLUR_SIGNATURE_STATUSES.has(report?.status);

  const HIDE_SIGNATURES_FOR = new Set(["DRAFT", "SUBMITTED_BY_CLIENT"]);
  const showSignatures = !HIDE_SIGNATURES_FOR.has(report?.status);

  const [corrections, setCorrections] = useState<CorrectionItem[]>([]);
  const [showCorrTray, setShowCorrTray] = useState(false);

  const openCorrections = useMemo(
    () => corrections.filter((c) => c.status === "OPEN"),
    [corrections],
  );

  useEffect(() => {
    if (!report?.id) return;

    getCorrections(report.id)
      .then(setCorrections)
      .catch(() => setCorrections([]));
  }, [report?.id]);

  const hasOpenCorrection = (keyOrPrefix: string) =>
    openCorrections.some(
      (c) =>
        c.fieldKey === keyOrPrefix || c.fieldKey.startsWith(`${keyOrPrefix}:`),
    );

  const dashClass = (keyOrPrefix: string) =>
    hasOpenCorrection(keyOrPrefix) ? "dash dash-red" : "";

  const isSubmissionFormPane = activePane === "FORM";
  const blankIfForm = (value: any) => {
    if (isSubmissionFormPane) return "";
    return value ?? "";
  };
  const isReportPane = isBulk || activePane === "REPORT";
  const isFormPane = activePane === "FORM";

  const createdByName = useCreatedByName(
    report,
    report?.id ? `/reports/${report?.id}` : "",
  );

  const showJJLCreatedBy =
    isSubmissionFormPane &&
    getJJLClientCode(report) === "JJL" &&
    JJL_CREATED_BY_STATUSES.has(String(report?.status || "")) &&
    createdByName.trim().length > 0;

  const getSpecValue = (v: any) =>
    String(v ?? "")
      .replace(/\s*CFU.*$/i, "")
      .trim();

  // const getSpecUnit = (v: any) => {
  //   const s = String(v ?? "");
  //   if (/CFU\s*\/\s*g/i.test(s)) return "CFU/g";
  //   if (/CFU\s*\/\s*mL/i.test(s)) return "CFU/mL";
  //   return "CFU/mL";
  // };

  const getSpecUnit = (v: any) => {
    const s = String(v ?? "").trim();

    if (!s) return "CFU/mL/g";
    if (/CFU\s*\/?\s*device/i.test(s)) return "CFU / device";
    if (/CFU\s*\/\s*g/i.test(s)) return "CFU/g";
    if (/CFU\s*\/\s*mL/i.test(s)) return "CFU/mL";

    return "CFU/mL/g";
  };

  const rawTbcUnit = getSpecUnit(report?.tbc_spec);
  const rawTmyUnit = getSpecUnit(report?.tmy_spec);

  const hasTbcSpec = String(report?.tbc_spec ?? "").trim().length > 0;

  const hasTmySpec = String(report?.tmy_spec ?? "").trim().length > 0;

  // One shared unit for both rows
  const sharedUnit =
    rawTbcUnit === "CFU / device" || rawTmyUnit === "CFU / device"
      ? "CFU / device"
      : hasTbcSpec
        ? rawTbcUnit
        : hasTmySpec
          ? rawTmyUnit
          : rawTbcUnit;

  const isDeviceSpecification = sharedUnit === "CFU / device";

  const tbcUnit = sharedUnit;
  const tmyUnit = sharedUnit;

  const sharedDeviceSpecValue =
    getSpecValue(report?.tbc_spec) || getSpecValue(report?.tmy_spec);

  return (
    <div
      className={
        isBulk
          ? "sheet bg-white text-black p-0 m-0"
          : "sheet relative mx-auto max-w-[800px] bg-white text-black border border-black shadow print:shadow-none p-4"
      }
    >
      {/* only inject styles when NOT bulk-printing from dashboard */}
      {!isBulk && <PrintStyles />}
      {!isBulk && <BlurStyles />}
      {!isBulk && <DashStyles />}

      {!isBulk &&
        // any floating / sticky UI
        null}

      {/* View switcher */}

      {/* {!isBulk && showSwitcher !== false && (
        <div className="no-print sticky top-0 z-40 -mx-4 px-4 bg-white/95 backdrop-blur border-b">
          <div className="flex items-center gap-2 py-2">
            <button
              type="button"
              onClick={() => setActivePane("FORM")}
              className={`px-3 py-1 rounded-full text-sm transition ${
                activePane === "FORM"
                  ? "bg-blue-600 text-white"
                  : "hover:bg-slate-100 text-slate-700"
              }`}
              aria-pressed={activePane === "FORM"}
            >
              Main form
            </button>
            <button
              type="button"
              onClick={() => setActivePane("ATTACHMENTS")}
              className={`px-3 py-1 rounded-full text-sm transition ${
                activePane === "ATTACHMENTS"
                  ? "bg-blue-600 text-white"
                  : "hover:bg-slate-100 text-slate-700"
              }`}
              aria-pressed={activePane === "ATTACHMENTS"}
            >
              Attachments
            </button>
          </div>
        </div>
      )} */}

      {!isBulk && showSwitcher !== false && (
        <div className="no-print sticky top-0 z-40 -mx-4 mb-3 border-b bg-white/95 px-4 backdrop-blur">
          <div className="flex items-center gap-2 py-2">
            {(["FORM", "REPORT", "ATTACHMENTS"] as Pane[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setActivePane(p)}
                className={`px-3 py-1 rounded-full text-sm transition ${
                  activePane === p
                    ? "bg-blue-600 text-white"
                    : "hover:bg-slate-100 text-slate-700"
                }`}
              >
                {p === "ATTACHMENTS"
                  ? "Attachment"
                  : p[0] + p.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Controls (hidden on print) */}

      {isReportPane || isSubmissionFormPane ? (
        <>
          {/* Letterhead */}
          <div className="mb-2 text-center">
            <div
              className="font-bold tracking-wide text-[22px]"
              style={{ color: "blue" }}
            >
              OMEGA / BIOCHEM LABORATORIES, INC.
            </div>
            <div className="text-[16px]" style={{ color: "blue" }}>
              (FDA REG. | ISO 17025 ACC)
            </div>
            <div className="text-[12px]">
              56 PARK AVENUE, LYNDHURST, NJ 07071 <br></br>
              Tel: (201) 883 1222 • Fax: (201) 883 0449
            </div>
            <div>
              <div className="text-[12px]">
                Email:{" "}
                <span style={{ color: "blue" }}>lab@omegabiochem.com</span>
              </div>
              {/* <div className="font-medium">Report No: {report.fullNumber}</div> */}
            </div>
            <div className="mt-1 grid grid-cols-[1fr_auto_1fr] items-center">
              {/* Left: Form Number */}
              <div className="text-left text-[12px] font-bold">
                {report.formNumber && report.formNumber}
              </div>

              {/* Center: Title */}
              <div className="text-center text-[18px] font-bold underline">
                {isSubmissionFormPane
                  ? "MICRO SUBMISSION FORM"
                  : "MICRO REPORT"}
              </div>

              {/* Right: Report Number */}
              <div className="text-right text-[12px] font-bold">
                {!isFormPane && report.reportNumber}
              </div>
            </div>
          </div>

          {/* Top meta block */}
          <div className="w-full border border-black text-[15px]">
            {/* CLIENT / DATE SENT */}
            <div className="grid grid-cols-[67%_33%] border-b border-black text-[12px] leading-snug">
              <div
                className={`min-w-0 px-2 border-r border-black flex items-center gap-1 relative ${dashClass("client")}`}
              >
                <div className="whitespace-nowrap font-medium">CLIENT:</div>

                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={report?.client || ""}
                  readOnly
                  disabled
                />
              </div>
              <div
                className={`min-w-0 px-2 flex items-center gap-1 relative ${dashClass("dateSent")}`}
              >
                <div className="whitespace-nowrap font-medium">DATE SENT:</div>
                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={formatDateForInput(report?.dateSent) || ""}
                  readOnly
                  disabled
                />
              </div>
            </div>

            {/* TYPE OF TEST / SAMPLE TYPE / FORMULA # */}
            <div className="grid grid-cols-[33%_33%_34%] border-b border-black text-[12px] leading-snug">
              <div
                className={`min-w-0 px-2 border-r border-black flex items-center gap-1 relative ${dashClass("typeOfTest")}`}
              >
                <div className="font-medium whitespace-nowrap">
                  TYPE OF TEST:
                </div>

                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={report?.typeOfTest || ""}
                  readOnly
                  disabled
                />
              </div>
              <div
                className={`min-w-0 px-2 border-r border-black flex items-center gap-1 relative ${dashClass("sampleType")}`}
              >
                <div className="font-medium whitespace-nowrap">
                  SAMPLE TYPE:
                </div>

                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={report?.sampleType || ""}
                  readOnly
                  disabled
                />
              </div>
              <div
                className={`min-w-0 px-2 flex items-center gap-1 relative ${dashClass("formulaNo")}`}
              >
                <div className="font-medium whitespace-nowrap">FORMULA #:</div>
                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={report?.formulaNo || ""}
                  readOnly
                  disabled
                />
              </div>
            </div>

            {/* DESCRIPTION (full row) */}
            <div
              className={`border-b border-black min-w-0 flex items-center gap-2 px-2 text-[12px] leading-snug relative ${dashClass("description")}`}
            >
              <div className="w-28 font-medium">DESCRIPTION:</div>

              <input
                className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                value={report?.description || ""}
                readOnly
                disabled
              />
            </div>

            {/* LOT # / MANUFACTURE DATE */}
            <div className="grid grid-cols-[55%_45%] border-b border-black text-[12px] leading-snug">
              <div
                className={`min-w-0 px-2 border-r border-black flex items-center gap-1 relative ${dashClass("lotNo")}`}
              >
                <div className="font-medium whitespace-nowrap">LOT #:</div>
                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={report?.lotNo || ""}
                  readOnly
                  disabled
                />
              </div>
              <div
                className={`min-w-0 px-2 flex items-center gap-1 relative ${dashClass("manufactureDate")}`}
              >
                <div className="font-medium whitespace-nowrap">
                  MANUFACTURE DATE:
                </div>
                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={formatDateForInput(report?.manufactureDate) || ""}
                  readOnly
                  disabled
                />
              </div>
            </div>

            {/* TEST SOP # / DATE TESTED */}

            <div className="grid grid-cols-[55%_45%] border-b border-black text-[12px] leading-snug">
              <div
                className={`min-w-0 px-2 border-r border-black flex items-center gap-1 relative ${dashClass("testSopNo")}`}
              >
                <div className="font-medium whitespace-nowrap">
                  TEST SOP # :
                </div>
                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={blankIfForm(report?.testSopNo)}
                  readOnly
                  disabled
                />
              </div>
              <div
                className={`min-w-0 px-2 flex items-center gap-1 relative ${dashClass("dateTested")}`}
              >
                <div className="font-medium whitespace-nowrap">
                  DATE TESTED:
                </div>
                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={blankIfForm(formatDateForInput(report?.dateTested))}
                  readOnly
                  disabled
                />
              </div>
            </div>

            {/* PRELIMINARY RESULTS / PRELIMINARY RESULTS DATE */}

            <div className="grid grid-cols-[45%_55%] border-b border-black text-[12px] leading-snug">
              <div
                className={`min-w-0 px-2 border-r border-black flex items-center gap-1 relative ${dashClass("preliminaryResults")}`}
              >
                <div className="font-medium">PRELIMINARY RESULTS:</div>
                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={blankIfForm(report?.preliminaryResults)}
                  readOnly
                  disabled
                />
              </div>
              <div
                className={`min-w-0 px-2 flex items-center gap-1 relative ${dashClass("preliminaryResultsDate")}`}
              >
                <div className="font-medium">PRELIMINARY RESULTS DATE:</div>
                <input
                  className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                  value={
                    blankIfForm(
                      formatDateForInput(report?.preliminaryResultsDate),
                    ) || ""
                  }
                  readOnly
                  disabled
                />
              </div>
            </div>

            {/* DATE COMPLETED (full row, label + input) */}

            <div
              className={` flex items-center gap-2 px-2 text-[12px] leading-snug relative ${dashClass("dateCompleted")}`}
            >
              <div className="font-medium whitespace-nowrap">
                DATE COMPLETED:
              </div>
              <input
                className="flex-1 min-w-0 max-w-full print:bg-transparent input-editable py-[2px] text-[12px] leading-snug"
                value={blankIfForm(formatDateForInput(report?.dateCompleted))}
                readOnly
                disabled
              />
            </div>
          </div>

          <div className="p-1 font-bold">TBC / TFC RESULTS:</div>

          {/* TBC/TFC table */}
          <div className="mt-1 border border-black">
            <div className="grid grid-cols-[27%_10%_17%_18%_28%] text-[12px] text-center items-center font-semibold border-b border-black">
              <div className="p-2  border-r border-black">TYPE OF TEST</div>
              <div className="p-2 border-r border-black">DILUTION</div>
              <div className="p-2 border-r border-black">GRAM STAIN</div>
              <div className="p-2 border-r border-black">RESULT</div>
              <div className="p-2">SPECIFICATION</div>
            </div>
            {isDeviceSpecification ? (
              <div className="device-spec-table grid grid-cols-[27%_10%_17%_18%_28%] grid-rows-[28px_28px] text-[11px] leading-none">
                {/* Row 1: Total Bacterial Count */}
                <div className="contents">
                  <div className="px-1 py-0 font-bold leading-tight border-r border-b border-black flex items-center">
                    Total Bacterial Count:
                  </div>
                  <div className="px-1 py-0 border-r border-b border-black flex items-center justify-center">
                    <div className="px-0 py-0 text-center whitespace-nowrap">
                      x 10^1
                    </div>
                  </div>
                  <div
                    className={`px-1 py-0 border-r border-b border-black flex items-center relative ${dashClass("tbc_gram")}`}
                  >
                    <input
                      className="h-5 w-full min-w-0 input-editable px-1 text-[11px] leading-none"
                      value={blankIfForm(report?.tbc_gram) || ""}
                      readOnly
                      disabled
                    />
                  </div>
                  <div
                    className={`px-1 py-0 border-r border-b border-black flex items-center gap-1 relative ${dashClass("tbc_result")}`}
                  >
                    <input
                      className="h-5 w-[42%] min-w-0 input-editable px-1 text-[11px] leading-none"
                      value={blankIfForm(report?.tbc_result) || ""}
                      readOnly
                      disabled
                    />
                    <div className="min-w-0 flex-1 whitespace-nowrap px-0 py-0 text-center text-[9px] leading-none">
                      {tbcUnit}
                    </div>
                  </div>

                  <div
                    className={`row-span-2 min-h-0 px-1 py-0 flex items-center justify-center whitespace-nowrap text-center text-[10px] leading-none relative ${
                      hasOpenCorrection("tbc_spec") ||
                      hasOpenCorrection("tmy_spec")
                        ? "dash dash-red"
                        : ""
                    }`}
                  >
                    <div className="whitespace-nowrap leading-none">
                      {sharedDeviceSpecValue} CFU / device
                    </div>
                  </div>
                </div>

                {/* Row 2: Total Mold & Yeast Count */}
                <div className="contents">
                  <div className="px-1 py-0 font-bold leading-tight border-r border-black flex items-center">
                    Total Mold & Yeast Count:
                  </div>
                  <div className="px-1 py-0 border-r border-black flex items-center justify-center">
                    <div className="px-0 py-0 text-center whitespace-nowrap">
                      x 10^1
                    </div>
                  </div>
                  <div
                    className={`px-1 py-0 border-r border-black flex items-center relative ${dashClass("tmy_gram")}`}
                  >
                    <input
                      className="h-5 w-full min-w-0 input-editable px-1 text-[11px] leading-none"
                      value={blankIfForm(report?.tmy_gram) || ""}
                      readOnly
                      disabled
                    />
                  </div>
                  <div
                    className={`px-1 py-0 border-r border-black flex items-center gap-1 relative ${dashClass("tmy_result")}`}
                  >
                    <input
                      className="h-5 w-[42%] min-w-0 input-editable px-1 text-[11px] leading-none"
                      value={blankIfForm(report?.tmy_result) || ""}
                      readOnly
                      disabled
                    />
                    <div className="min-w-0 flex-1 whitespace-nowrap px-0 py-0 text-center text-[9px] leading-none">
                      {tmyUnit}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* Row 1: Total Bacterial Count */}
                <div className="grid grid-cols-[27%_10%_17%_18%_28%] text-[12px] border-b border-black">
                  <div className="py-1 px-2 font-bold border-r border-black">
                    Total Bacterial Count:
                  </div>
                  <div className="py-1 px-2 border-r border-black">
                    <div className="py-1 px-2 text-center">x 10^1</div>
                  </div>
                  <div
                    className={`py-1 px-2 border-r border-black flex relative ${dashClass("tbc_gram")}`}
                  >
                    <input
                      className="w-full input-editable px-1"
                      value={blankIfForm(report?.tbc_gram) || ""}
                      readOnly
                      disabled
                    />
                  </div>
                  <div
                    className={`py-1 px-2 border-r border-black flex relative ${dashClass("tbc_result")}`}
                  >
                    <input
                      className="w-1/2 input-editable px-1"
                      value={blankIfForm(report?.tbc_result) || ""}
                      readOnly
                      disabled
                    />
                    <div className="py-1 px-2 text-center">{tbcUnit}</div>
                  </div>
                  <div
                    className={`py-1 px-2 flex items-center justify-center text-center relative ${dashClass("tbc_spec")}`}
                  >
                    <div className="whitespace-nowrap">
                      {getSpecValue(report?.tbc_spec)} {tbcUnit}
                    </div>
                  </div>
                </div>

                {/* Row 2: Total Mold & Yeast Count */}
                <div className="grid grid-cols-[27%_10%_17%_18%_28%] text-[12px]">
                  <div className="py-1 px-2 font-bold border-r border-black">
                    Total Mold & Yeast Count:
                  </div>
                  <div className="py-1 px-2 border-r border-black">
                    <div className="py-1 px-2 text-center">x 10^1</div>
                  </div>
                  <div
                    className={`py-1 px-2 border-r border-black flex relative ${dashClass("tmy_gram")}`}
                  >
                    <input
                      className="w-full input-editable px-1"
                      value={blankIfForm(report?.tmy_gram) || ""}
                      readOnly
                      disabled
                    />
                  </div>
                  <div
                    className={`py-1 px-2 border-r border-black flex relative ${dashClass("tmy_result")}`}
                  >
                    <input
                      className="w-1/2 input-editable px-1"
                      value={blankIfForm(report?.tmy_result) || ""}
                      readOnly
                      disabled
                    />
                    <div className="py-1 px-2 text-center">{tmyUnit}</div>
                  </div>
                  <div
                    className={`py-1 px-2 flex items-center justify-center text-center relative ${dashClass("tmy_spec")}`}
                  >
                    <div className="whitespace-nowrap">
                      {getSpecValue(report?.tmy_spec)} {tmyUnit}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="p-2 font-bold">
            PATHOGEN SCREENING (Please check the organism to be tested)
          </div>

          {/* Pathogen screening */}
          <div className="border border-black">
            <div className="grid grid-cols-[25%_55%_20%] text-center font-semibold border-b border-black">
              <div className="p-2 border-r border-black">ORGANISM</div>
              <div className="p-2 border-r border-black">RESULT</div>
              <div className="p-2">SPECIFICATION</div>
            </div>
            {(report?.pathogens || pathogenDefaults).map((p: any) => (
              <div
                key={p.key}
                className="grid grid-cols-[25%_55%_20%] border-b border-black text-[11px]"
              >
                <div
                  className={`py-[2px] px-2 border-r border-black flex gap-2 items-center text-center relative ${dashClass(`pathogens:${p.key}:checked`)}`}
                >
                  {/* Organism checkbox */}
                  <input
                    type="checkbox"
                    className="thick-box"
                    checked={p.checked || false}
                    readOnly
                    disabled
                  />
                  <span>{p.label}</span>
                </div>
                <div
                  className={`py-[2px] px-2 border-r border-black text-[11px] relative ${dashClass(`pathogens:${p.key}:result`)}`}
                >
                  <div className="grid grid-cols-[auto_auto_1fr] items-center gap-x-4">
                    <label className="inline-flex items-center gap-2 whitespace-nowrap">
                      <input
                        type="radio"
                        className="thick-box"
                        checked={!isSubmissionFormPane && p.result === "Absent"}
                        readOnly
                        disabled
                      />
                      Absent
                    </label>

                    <label className="inline-flex items-center gap-2 whitespace-nowrap">
                      <input
                        type="radio"
                        className="thick-box"
                        checked={
                          !isSubmissionFormPane && p.result === "Present"
                        }
                        readOnly
                        disabled
                      />
                      Present
                    </label>

                    <span className="justify-self-start whitespace-nowrap">
                      in {gramsFor(p)} of sample
                    </span>
                  </div>
                </div>

                <div
                  className={`py-[2px] px-2 text-center relative ${dashClass(`pathogens:${p.key}:spec`)}`}
                >
                  {p.spec}
                </div>
              </div>
            ))}
          </div>

          {/* Legends / Comments */}
          <div className=" text-[11px]">
            <div
              className=" font-bold border-black p-2"
              style={{ textDecoration: "underline" }}
            >
              DENOTES: NA (Not Applicable) / N.G. (No Growth) / GM.(+)B Gram (+)
              Bacilli / GM.(+)C Gram (+) Cocci / GM.NEG Gram Negative / NT (Not
              Tested) / TNTC (Too Numerous To Count)
            </div>
          </div>

          {/* Comments + Signatures */}
          <div className="mt-1 grid grid-cols-2 gap-2 text-[12px]">
            <div className={`col-span-2 relative ${dashClass("comments")}`}>
              <div className="flex items-start gap-2">
                <div className="font-medium pt-[2px] whitespace-nowrap">
                  Comments :
                </div>

                <div className="relative flex-1 h-[48px]">
                  {/* printable lines */}
                  <div className="pointer-events-none absolute inset-0">
                    <div className="absolute left-0 right-0 top-[23px] border-b border-black/70" />
                    <div className="absolute left-0 right-0 top-[47px] border-b border-black/70" />
                  </div>

                  <textarea
                    rows={2}
                    className="relative z-10 w-full h-[48px] resize-none bg-transparent text-[12px] leading-[24px] border-0 outline-none focus:ring-0 pl-2 pt-0 pb-0 overflow-hidden"
                    value={report?.comments || ""}
                    readOnly
                  />
                </div>
              </div>
            </div>

            {showSignatures && !isSubmissionFormPane && (
              <>
                {/* TESTED BY */}

                <div className="p-2">
                  <div
                    className={`font-medium mb-2 flex items-center gap-2 relative ${dashClass("testedBy")}`}
                  >
                    TESTED BY:
                    <input
                      className={`flex-1 border-0 border-b border-black/70 focus:border-blue-500 focus:ring-0 text-[12px] outline-none ${
                        shouldBlurSignatures ? "blur-field" : ""
                      }`}
                      value={report?.testedBy || ""}
                      readOnly
                      disabled
                    />
                  </div>

                  <div
                    className={`font-medium mt-2 flex items-center gap-2 relative ${dashClass("testedDate")}`}
                  >
                    DATE:
                    <input
                      className={`flex-1 border-0 border-b border-black/70 focus:border-blue-500 focus:ring-0 text-[12px] outline-none ${
                        shouldBlurSignatures ? "blur-field" : ""
                      }`}
                      value={formatDateForInput(report?.testedDate) || ""}
                      readOnly
                      disabled
                    />
                  </div>
                </div>

                {/* REVIEWED BY */}
                <div className="p-2">
                  <div
                    className={`font-medium mb-2 flex items-center gap-2 relative ${dashClass("reviewedBy")}`}
                  >
                    REVIEWED BY:
                    <input
                      className={`flex-1 border-0 border-b border-black/70 focus:border-blue-500 focus:ring-0 text-[12px] outline-none ${
                        shouldBlurSignatures ? "blur-field" : ""
                      }`}
                      value={report?.reviewedBy || ""}
                      readOnly
                      disabled
                    />
                  </div>

                  <div
                    className={`font-medium mt-2 flex items-center gap-2 relative ${dashClass("reviewedDate")}`}
                  >
                    DATE:
                    <input
                      className={`flex-1 border-0 border-b border-black/70 focus:border-blue-500 focus:ring-0 text-[12px] outline-none ${
                        shouldBlurSignatures ? "blur-field" : ""
                      }`}
                      value={formatDateForInput(report?.reviewedDate) || ""}
                      readOnly
                      disabled
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Footer: Report ID + QR */}
          {/* Footer: Logos + Confidential text + Report ID + QR */}
          <div
            className={
              isBulk
                ? "mt-2 flex items-end justify-between print-footer"
                : "mt-2 flex items-end justify-between print-footer"
            }
            style={
              !isBulk
                ? { pageBreakInside: "avoid", breakInside: "avoid" }
                : !isSingleBulk
                  ? { pageBreakInside: "avoid", breakInside: "avoid" }
                  : undefined
            }
          >
            {/* LEFT: logos on top, then confidential text */}
            {/* LEFT: logos + centered accreditation + confidential + footer note */}
            <div className="flex flex-col gap-2">
              {/* ✅ Logos row stays unchanged (no centering wrapper that can shift it) */}
              <div className="flex items-center gap-2">
                {FOOTER_IMAGES.map((img, idx) => (
                  <img
                    key={idx}
                    src={img.src}
                    alt={img.alt}
                    className="w-[64px] h-[64px] object-contain border border-black/10 rounded bg-white"
                  />
                ))}
              </div>

              {/* ✅ Center text WITHOUT moving logos:
      width = exact width of two logos + gap */}
              <div className="text-[8px] leading-tight text-slate-700 font-bold text-center w-[136px]">
                Accreditation No: <span className="font-bold">109344</span>
              </div>

              <div className="text-[10px] text-slate-600">
                This report is confidential and intended only for the recipient.
              </div>

              <div className="text-[10px] text-slate-600">{FOOTER_NOTE}</div>

              {showJJLCreatedBy && (
                <div className="text-left text-[10px] text-black">
                  <span className="font-semibold">Created by:</span>{" "}
                  <span>{createdByName}</span>
                </div>
              )}
            </div>

            {/* RIGHT: Report ID + QR */}
            <div className="flex items-end gap-3">
              <div className="text-right leading-tight">
                <div className="text-[11px] font-semibold">Report ID</div>
                <div className="mono text-[11px]">{report?.id}</div>
                {!isFormPane && report?.reportNumber && (
                  <div className="text-[11px]">
                    Report # {report.reportNumber}
                  </div>
                )}
                <div className="mt-1 text-[10px] text-slate-600">
                  Scan to open in LIMS
                </div>
              </div>

              {qrSvg ? (
                <div className="p-1 bg-white shrink-0" aria-label="Report QR">
                  <div
                    style={{ width: "36mm", height: "36mm" }}
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                </div>
              ) : (
                <div
                  style={{ width: 96, height: 96 }}
                  className="flex items-center justify-center border border-black/30 text-[10px] text-slate-500"
                >
                  QR
                </div>
              )}
            </div>
          </div>

          {/* </div> */}
        </>
      ) : (
        // ATTACHMENTS PANE
        <div className="no-print">
          <AttachmentGallery reportId={report?.id} />
        </div>
      )}

      {!isBulk && openCorrections.length > 0 && (
        <div className="no-print fixed bottom-20 right-6 z-40">
          <button
            onClick={() => setShowCorrTray((s) => !s)}
            className="rounded-full border bg-white/95 px-4 py-2 text-sm shadow-lg hover:bg-white"
          >
            📝 Corrections
            <span className="ml-2 inline-flex items-center justify-center rounded-full bg-rose-600 px-2 py-[1px] text-[11px] font-semibold text-white">
              {openCorrections.length}
            </span>
          </button>
        </div>
      )}

      {!isBulk && showCorrTray && (
        <div className="no-print fixed bottom-20 right-6 z-40 w-[380px] overflow-hidden rounded-xl border bg-white/95 shadow-2xl">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <div className="text-sm font-semibold">Open corrections</div>
            <button
              className="rounded px-2 py-1 text-xs hover:bg-slate-100"
              onClick={() => setShowCorrTray(false)}
            >
              ✕
            </button>
          </div>

          <div className="max-h-72 overflow-auto divide-y">
            {openCorrections.map((c) => (
              <div key={c.id} className="p-3 text-sm">
                <div className="text-[11px] font-medium text-slate-500">
                  {c.fieldKey}
                </div>

                <div className="mt-1">Reason: {c.message}</div>
                {c.recipientSide && (
                  <div className="mt-1 text-xs text-blue-700">
                    <span className="font-medium">To:</span> {c.recipientSide}
                  </div>
                )}

                {c.oldValue != null && String(c.oldValue).trim() !== "" && (
                  <div className="mt-1 text-xs text-slate-600">
                    <span className="font-medium">Old Value:</span>{" "}
                    <span className="break-words">
                      {typeof c.oldValue === "string"
                        ? c.oldValue
                        : JSON.stringify(c.oldValue)}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
