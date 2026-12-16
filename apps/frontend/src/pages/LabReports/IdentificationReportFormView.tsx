import { labSignatureButtons } from "./SystemSuitability60ReportForm";
import { identificationComplete } from "./IdentificationReportForm";
import { LabReportReleaseControls } from "./SystemSuitability60ReportFormView";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useBlocker, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { api, API_URL, getToken } from "../../lib/api";
import MicroMixReportFormView from "../Reports/MicroMixReportFormView";
import MicroMixWaterReportFormView from "../Reports/MicroMixWaterReportFormView";
import SterilityReportFormView from "../Reports/SterilityReportFormView";
import ApeReportFormView from "../Reports/ApeReportFormView";
import {
  loadSuitabilitySourceForm,
  type SuitabilitySourceForm,
} from "./SystemSuitability60ReportForm";
import IdentificationReportForm, {
  ID_BASE,
  getIdentification,
  identificationFields,
  IdentificationReportSheet,
  type IdentificationReport,
  type IdentificationSource,
} from "./IdentificationReportForm";

const ROUTE = "/reports/id-report";
type Pane = "FORM" | "REPORT" | "ATTACHMENTS";
const EDIT_ROLES = ["MICRO", "MC", "ADMIN", "SYSTEMADMIN"];
const VIEWS = {
  MICRO_MIX: MicroMixReportFormView,
  MICRO_MIX_WATER: MicroMixWaterReportFormView,
  STERILITY: SterilityReportFormView,
  APE: ApeReportFormView,
};
const noop = () => {};
const btn =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const blue =
  "rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50";
function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="my-3 text-sm text-red-700">
      {children}
    </p>
  );
}
function Frame({ children }: { children: ReactNode }) {
  return <main className="mx-auto max-w-6xl p-4 sm:p-6">{children}</main>;
}
function usePaged<T>(path: string) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<T[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setBusy(true);
    setError("");
    setItems([]);
    setMore(false);
    const timer = window.setTimeout(() => {
      api<{ items: T[]; hasMore: boolean }>(
        `${path}?${new URLSearchParams({ q, page: String(page) })}`,
      )
        .then((r) => {
          if (live) {
            setItems(r.items);
            setMore(r.hasMore);
          }
        })
        .catch((e) => {
          if (live) setError(e?.message || "Unable to load reports");
        })
        .finally(() => {
          if (live) setBusy(false);
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [path, q, page]);
  return {
    q,
    setQ: (v: string) => {
      setQ(v);
      setPage(1);
    },
    page,
    setPage,
    items,
    more,
    busy,
    error,
  };
}
function Pager({
  page,
  more,
  busy,
  setPage,
}: {
  page: number;
  more: boolean;
  busy: boolean;
  setPage: (p: number) => void;
}) {
  return (
    <div className="mt-4 flex items-center gap-3 text-sm">
      <button
        className={btn}
        disabled={page === 1 || busy}
        onClick={() => setPage(page - 1)}
      >
        Previous
      </button>
      <span>Page {page}</span>
      <button
        className={btn}
        disabled={!more || busy}
        onClick={() => setPage(page + 1)}
      >
        Next
      </button>
    </div>
  );
}
export function IdentificationReportSourcePicker() {
  const navigate = useNavigate();
  const list = usePaged<IdentificationSource>(`${ID_BASE}/sources`);
  const [selected, setSelected] = useState<IdentificationSource | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  async function create() {
    if (!selected || creating) return;
    setCreating(true);
    setError("");
    try {
      const r = await api<IdentificationReport>(ID_BASE, {
        method: "POST",
        body: JSON.stringify({ sourceReportId: selected.id, requestId }),
      });
      navigate(`${ROUTE}/${encodeURIComponent(r.id)}/edit`, { replace: true });
    } catch (e: any) {
      setError(e?.message || "Unable to create ID report");
    } finally {
      setCreating(false);
    }
  }
  return (
    <Frame>
      <section className="rounded-lg border bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold">Create Identification Report</h1>
          <Link className={btn} to="/microDashboard?form=ID">
            ID Reports
          </Link>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          Select the original report to copy client, description, lot and
          formula.
        </p>
        <input
          className="my-4 w-full rounded-lg border px-3 py-2 text-sm"
          aria-label="Search source reports"
          placeholder="Search client, OM #, form #, description, lot or formula"
          value={list.q}
          onChange={(e) => list.setQ(e.target.value)}
        />
        {list.error && <ErrorText>{list.error}</ErrorText>}
        {error && <ErrorText>{error}</ErrorText>}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50">
              <tr>
                {[
                  "Select",
                  "OM #",
                  "Form #",
                  "Type",
                  "Client",
                  "Description",
                  "Lot #",
                  "Formula #",
                ].map((h) => (
                  <th key={h} className="p-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.busy ? (
                <tr>
                  <td colSpan={8} className="p-4">
                    Loading…
                  </td>
                </tr>
              ) : list.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-4">
                    No matching reports.
                  </td>
                </tr>
              ) : (
                list.items.map((r) => (
                  <tr
                    key={r.id}
                    className={`border-t ${selected?.id === r.id ? "bg-blue-50" : ""}`}
                  >
                    <td className="p-2">
                      <input
                        type="radio"
                        name="source"
                        aria-label={`Select ${r.reportNumber || r.formNumber}`}
                        checked={selected?.id === r.id}
                        disabled={creating}
                        onChange={() => {
                          setSelected(r);
                          setRequestId(crypto.randomUUID());
                        }}
                      />
                    </td>
                    <td className="p-2">{r.reportNumber || "—"}</td>
                    <td className="p-2">{r.formNumber}</td>
                    <td className="p-2">{r.reportType || r.formType}</td>
                    <td className="p-2">{r.client}</td>
                    <td className="p-2">{r.description}</td>
                    <td className="p-2">{r.lotNo}</td>
                    <td className="p-2">{r.formulaNo}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pager {...list} />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm">
            {selected
              ? `Selected: ${selected.reportNumber || selected.formNumber} — ${selected.client || ""}`
              : "No source selected"}
          </span>
          <button
            className={blue}
            disabled={!selected || creating}
            onClick={create}
          >
            {creating ? "Creating…" : "+ Create ID Report"}
          </button>
        </div>
      </section>
    </Frame>
  );
}
export function IdentificationReportListPage() {
  const { user } = useAuth();
  const list = usePaged<IdentificationReport>(ID_BASE);
  return (
    <Frame>
      <section className="rounded-lg border bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-bold">Identification Reports</h1>
          {EDIT_ROLES.includes(user?.role || "") && (
            <Link className={blue} to={`${ROUTE}/new`}>
              + Create ID Report
            </Link>
          )}
        </div>
        <input
          className="my-4 w-full rounded-lg border px-3 py-2 text-sm"
          aria-label="Search ID reports"
          placeholder="Search ID #, OM #, client, description, lot or formula"
          value={list.q}
          onChange={(e) => list.setQ(e.target.value)}
        />
        {list.error && <ErrorText>{list.error}</ErrorText>}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50">
              <tr>
                {[
                  "ID #",
                  "OM #",
                  "Client",
                  "Description",
                  "Lot #",
                  "Formula #",
                  "Status",
                  "Actions",
                ].map((h) => (
                  <th key={h} className="p-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.busy ? (
                <tr>
                  <td colSpan={8} className="p-4">
                    Loading…
                  </td>
                </tr>
              ) : list.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-4">
                    No reports found.
                  </td>
                </tr>
              ) : (
                list.items.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="p-2 font-semibold">{r.reportNumber}</td>
                    <td className="p-2">{r.sourceReportNumber}</td>
                    <td className="p-2">{r.client}</td>
                    <td className="p-2">{r.description}</td>
                    <td className="p-2">{r.lotNo}</td>
                    <td className="p-2">{r.formulaNo}</td>
                    <td className="p-2">{r.status.replace(/_/g, " ")}</td>
                    <td className="p-2">
                      <div className="flex gap-2 whitespace-nowrap">
                        <Link
                          className="rounded bg-emerald-600 px-2 py-1 text-white"
                          to={`${ROUTE}/${r.id}`}
                        >
                          View
                        </Link>
                        {EDIT_ROLES.includes(user?.role || "") &&
                          !r.lockedAt &&
                          r.status === "UNDER_TESTING_REVIEW" && (
                            <Link
                              className="rounded bg-blue-600 px-2 py-1 text-white"
                              to={`${ROUTE}/${r.id}/edit`}
                            >
                              Update
                            </Link>
                          )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pager {...list} />
      </section>
    </Frame>
  );
}
function SourceForm({
  id,
  onReady,
}: {
  id: string;
  onReady: (b: boolean) => void;
}) {
  const [source, setSource] = useState<SuitabilitySourceForm | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setSource(null);
    setError("");
    onReady(false);
    loadSuitabilitySourceForm(id)
      .then((r) => {
        if (live) {
          setSource(r);
          onReady(true);
        }
      })
      .catch((e) => {
        if (live) setError(e?.message || "Unable to load source form");
      });
    return () => {
      live = false;
    };
  }, [id, onReady]);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!source) return <p>Loading selected form…</p>;
  const View = VIEWS[source.formType];
  return (
    <View
      report={source as any}
      onClose={noop}
      pane="FORM"
      showSwitcher={false}
    />
  );
}
function IdentificationPaneSwitcher({
  pane,
  onChange,
  disabled = false,
  actions,
}: {
  pane: Pane;
  onChange: (pane: Pane) => void;
  disabled?: boolean;
  actions?: ReactNode;
}) {
  return (
    <div className="no-print id-no-print sticky top-0 z-40 mx-auto mb-3 flex max-w-[800px] flex-wrap items-center justify-between gap-2 border-b border-black/20 bg-white/95 px-4 backdrop-blur">
      <div className="flex items-center gap-2 py-2">
        {(["FORM", "REPORT", "ATTACHMENTS"] as Pane[]).map((p) => (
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
      {actions}
    </div>
  );
}
export default function IdentificationReportFormView({
  report,
}: {
  report: IdentificationReport;
}) {
  const [pane, setPane] = useState<Pane>("REPORT");
  const [sourceReady, setSourceReady] = useState(false);
  return (
    <div>
      <IdentificationPaneSwitcher
        pane={pane}
        onChange={setPane}
        actions={
          <button
            type="button"
            className="rounded-md border px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-60"
            disabled={
              pane === "ATTACHMENTS" || (pane === "FORM" && !sourceReady)
            }
            onClick={() => window.print()}
          >
            Print
          </button>
        }
      />
      {pane === "FORM" ? (
        <SourceForm id={report.sourceReportId} onReady={setSourceReady} />
      ) : pane === "ATTACHMENTS" ? (
        <IdentificationAttachments report={report} />
      ) : (
        <IdentificationReportSheet
          report={report}
          fields={identificationFields(report)}
        />
      )}
    </div>
  );
}
export function IdentificationReportDetailsPage({
  edit = false,
}: {
  edit?: boolean;
}) {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const [state, setState] = useState<{
    id: string;
    report?: IdentificationReport;
    error?: string;
  }>({ id: "" });
  useEffect(() => {
    let live = true;
    getIdentification(id)
      .then((report) => {
        if (live) setState({ id, report });
      })
      .catch((e) => {
        if (live)
          setState({ id, error: e?.message || "Unable to load report" });
      });
    return () => {
      live = false;
    };
  }, [id]);
  if (state.id !== id) return <Frame>Loading report…</Frame>;
  if (!state.report)
    return (
      <Frame>
        <ErrorText>{state.error || "Report not found"}</ErrorText>
      </Frame>
    );
  const r = state.report;
  const editable =
    EDIT_ROLES.includes(user?.role || "") &&
    !r.lockedAt &&
    r.status === "UNDER_TESTING_REVIEW";
  const correctionLaunch = new URLSearchParams(window.location.search).get(
    "correction",
  );
  const canUpdate =
    (!!correctionLaunch &&
      ["MICRO", "MC", "ADMIN", "SYSTEMADMIN", "QA"].includes(
        user?.role || "",
      )) ||
    editable ||
    (!r.lockedAt &&
      ((["UNDER_QA_REVIEW", "UNDER_QA_FINAL_REVIEW"].includes(r.status) &&
        ["QA", "ADMIN", "SYSTEMADMIN"].includes(user?.role || "")) ||
        (r.status === "UNDER_ADMIN_REVIEW" &&
          ["ADMIN", "SYSTEMADMIN"].includes(user?.role || ""))));
  return (
    <Frame>
      <div className="no-print id-no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link className={btn} to="/microDashboard?form=ID">
          Back to ID Reports
        </Link>
        <div className="flex gap-2">
          <span className="self-center text-xs text-slate-600">
            {r.reportNumber} · {r.status.replace(/_/g, " ")}
          </span>
          {canUpdate && (
            <Link className={btn} to={`${ROUTE}/${id}${edit ? "" : "/edit"}`}>
              {edit ? "View / Print" : "Update"}
            </Link>
          )}
        </div>
      </div>
      {edit && canUpdate ? (
        <IdentificationStandaloneEditor
          key={r.id}
          report={r}
          onSaved={(report) => setState({ id, report })}
        />
      ) : (
        <>
          <LabReportReleaseControls
            kind="ID"
            id={r.id}
            version={r.version}
            onChanged={() => {
              void getIdentification(r.id)
                .then((report) => setState({ id, report }))
                .catch((e) =>
                  setState({ id, error: e?.message || "Reload report" }),
                );
            }}
          >
            <IdentificationReportFormView key={r.id} report={r} />
          </LabReportReleaseControls>
        </>
      )}
    </Frame>
  );
}

type Evidence = {
  id: string;
  filename: string;
  reportVersion: number;
  createdAt: string;
};
function fileUrl(id: string, att: string) {
  return `${ID_BASE}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(att)}/file`;
}
async function blobFor(id: string, att: string) {
  const token = getToken();
  const res = await fetch(`${API_URL}${fileUrl(id, att)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`Attachment request failed (${res.status})`);
  return res.blob();
}
function EvidenceThumb({ id, item }: { id: string; item: Evidence }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let live = true;
    let object = "";
    blobFor(id, item.id)
      .then((b) => {
        if (live) {
          object = URL.createObjectURL(b);
          setUrl(object);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (object) URL.revokeObjectURL(object);
    };
  }, [id, item.id]);
  return url ? (
    <img
      src={url}
      alt={item.filename}
      className="max-h-full max-w-full object-contain"
    />
  ) : (
    <span className="text-xs text-slate-600">Image • click to preview</span>
  );
}
function IdentificationAttachments({
  report,
  canUpload = false,
  onBusyChange,
}: {
  report: IdentificationReport;
  canUpload?: boolean;
  onBusyChange?: (b: boolean) => void;
}) {
  const [items, setItems] = useState<Evidence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Evidence | null>(null);
  const [url, setUrl] = useState("");
  const [previewError, setPreviewError] = useState("");
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    api<Evidence[]>(`${ID_BASE}/${report.id}/attachments`)
      .then((r) => {
        if (live) setItems(r);
      })
      .catch((e) => {
        if (live) setError(e?.message || "Unable to load attachments");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [report.id, reload]);
  useEffect(() => {
    let live = true;
    let object = "";
    setUrl("");
    setPreviewError("");
    if (open)
      blobFor(report.id, open.id)
        .then((b) => {
          if (live) {
            object = URL.createObjectURL(b);
            setUrl(object);
          }
        })
        .catch((e) => {
          if (live) setPreviewError(e?.message || "Preview failed");
        });
    return () => {
      live = false;
      if (object) URL.revokeObjectURL(object);
    };
  }, [report.id, open]);
  async function upload(file: File) {
    if (busy) return;
    if (file.size > 15 * 1024 * 1024 || !file.size) {
      setError("Choose a non-empty file up to 15 MB.");
      return;
    }
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("expectedVersion", String(report.version));
      const token = getToken();
      const res = await fetch(`${API_URL}${ID_BASE}/${report.id}/attachments`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body,
      });
      if (!res.ok) {
        const e = await res.json().catch(() => null);
        throw new Error(String(e?.message || `Upload failed (${res.status})`));
      }
      setReload((x) => x + 1);
    } catch (e: any) {
      setError(e?.message || "Upload failed");
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  return (
    <section className="no-print id-no-print relative mx-auto max-w-[800px] border border-black bg-white p-4 text-black shadow">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold">Attachments</div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="rounded-md border px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-60"
            disabled={loading || busy}
            onClick={() => setReload((x) => x + 1)}
          >
            Refresh
          </button>
          {canUpload && (
            <label
              className={`cursor-pointer rounded-md border bg-blue-600 px-3 py-1 text-sm text-white ${busy ? "cursor-not-allowed opacity-60" : ""}`}
            >
              {busy ? "Uploading…" : "Upload signed copy / evidence"}
              <input
                className="sr-only"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void upload(f);
                }}
              />
            </label>
          )}
        </div>
      </div>
      <p className="mb-3 text-xs text-slate-500">
        Attachments are linked to the saved report version. Uploading does not
        approve or release the report. Upload the signed copy before submitting
        to QA.
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      {loading ? (
        <p className="mt-4 text-sm text-slate-500">Loading attachments…</p>
      ) : !items.length ? (
        <p className="mt-4 text-sm text-slate-500">No attachments</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setOpen(a)}
              className="group rounded-lg border bg-white p-3 text-left transition hover:shadow-sm"
              title="Click to preview"
            >
              <div className="flex h-28 w-full items-center justify-center overflow-hidden rounded border bg-slate-50">
                {/\.pdf$/i.test(a.filename) ? (
                  <span className="text-xs text-slate-600">
                    PDF • click to preview
                  </span>
                ) : (
                  <EvidenceThumb id={report.id} item={a} />
                )}
              </div>
              <div
                className="mt-2 truncate text-sm font-medium"
                title={a.filename}
              >
                {a.filename}
              </div>
              <div className="text-xs text-slate-500">
                Version {a.reportVersion} •{" "}
                {new Date(a.createdAt).toLocaleString()}
              </div>
              {a.reportVersion !== report.version && (
                <span className="text-xs text-amber-700">
                  Earlier report version
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {open &&
        createPortal(
          <div
            className="no-print id-no-print fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
            onClick={() => setOpen(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Attachment preview"
              className="flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg bg-white shadow"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b p-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">Preview</div>
                  <div
                    className="truncate text-xs text-slate-600"
                    title={open.filename}
                  >
                    {open.filename}
                  </div>
                </div>
                {url && (
                  <a
                    className="rounded border px-2 py-1 text-sm hover:bg-slate-50"
                    href={url}
                    download={open.filename}
                  >
                    Download
                  </a>
                )}
                <button
                  type="button"
                  className="rounded border px-2 py-1 text-sm hover:bg-slate-50"
                  onClick={() => setOpen(null)}
                >
                  Close
                </button>
              </div>
              <div className="min-h-0 flex-1">
                {previewError ? (
                  <ErrorText>{previewError}</ErrorText>
                ) : !url ? (
                  <p className="p-4 text-sm text-slate-500">Loading file…</p>
                ) : /\.pdf$/i.test(open.filename) ? (
                  <iframe
                    title={open.filename}
                    src={url}
                    className="h-full w-full"
                  />
                ) : (
                  <img
                    alt={open.filename}
                    src={url}
                    className="h-full w-full object-contain"
                  />
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}
export function IdentificationDashboardSheet({
  report,
  sourceForm,
  pane = "REPORT",
}: {
  report: IdentificationReport;
  sourceForm?: SuitabilitySourceForm;
  pane?: "FORM" | "REPORT";
}) {
  if (pane === "FORM") {
    if (!sourceForm) return null;
    const View = VIEWS[sourceForm.formType];
    return (
      <View
        report={sourceForm as any}
        onClose={noop}
        pane="FORM"
        showSwitcher={false}
        isBulkPrint
      />
    );
  }
  return (
    <IdentificationReportSheet
      report={report}
      fields={identificationFields(report)}
    />
  );
}
export function IdentificationWorkspaceReport({
  id,
  version,
  pane = "REPORT",
  mode = "VIEW",
  onChanged,
  onDirtyChange,
  onBusyChange,
}: {
  id: string;
  version?: number;
  pane?: Pane;
  mode?: "VIEW" | "UPDATE";
  onChanged?: (r: any) => void;
  onDirtyChange?: (b: boolean) => void;
  onBusyChange?: (b: boolean) => void;
}) {
  const { user } = useAuth();
  const [editingDirty, setEditingDirty] = useState(false),
    [editingBusy, setEditingBusy] = useState(false);
  const [report, setReport] = useState<IdentificationReport | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setError("");
    getIdentification(id)
      .then((r) => {
        if (live) setReport(r);
      })
      .catch((e) => {
        if (live) setError(e?.message || "Unable to load ID report");
      });
    return () => {
      live = false;
    };
  }, [id, version]);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!report || report.id !== id)
    return <p className="p-4 text-sm text-slate-500">Loading report…</p>;
  const editable =
    mode === "UPDATE" &&
    EDIT_ROLES.includes(user?.role || "") &&
    !report.lockedAt &&
    !report.testedBy &&
    !report.reviewedBy &&
    report.status === "UNDER_TESTING_REVIEW";
  const changed = (r: IdentificationReport) => {
    setReport(r);
    onChanged?.({
      ...r,
      formType: "ID_REPORT",
      formNumber: r.sourceFormNumber,
      typeOfTest: "Identification",
    });
  };
  if (pane === "FORM")
    return <SourceForm id={report.sourceReportId} onReady={noop} />;
  if (pane === "ATTACHMENTS")
    return (
      <IdentificationAttachments
        report={report}
        canUpload={editable}
        onBusyChange={onBusyChange}
      />
    );
  return (
    <LabReportReleaseControls
      kind="ID"
      id={report.id}
      version={report.version}
      onChanged={() => {
        void getIdentification(report.id)
          .then(changed)
          .catch((e) => setError(e?.message || "Reload report"));
      }}
      enableApproval={mode === "UPDATE"}
      initialCorrectionKind={
        mode === "UPDATE"
          ? new URLSearchParams(window.location.search).get("correction") ===
            "RAISE_CORRECTION"
            ? "RAISE_CORRECTION"
            : new URLSearchParams(window.location.search).get("correction") ===
                "REQUEST_CHANGE"
              ? "REQUEST_CHANGE"
              : undefined
          : undefined
      }
      onBusyChange={onBusyChange}
      blocked={editingDirty || editingBusy}
    >
      {editable ? (
        <IdentificationReportForm
          key={`${id}:${report.version}`}
          report={report}
          embedded
          onDirtyChange={(b) => {
            setEditingDirty(b);
            onDirtyChange?.(b);
          }}
          onBusyChange={(b) => {
            setEditingBusy(b);
            onBusyChange?.(b);
          }}
          onSaved={changed}
        />
      ) : (
        <IdentificationReportSheet
          report={report}
          fields={identificationFields(report)}
          signatureButtons={
            mode === "UPDATE"
              ? labSignatureButtons(
                  "ID",
                  report,
                  identificationComplete(report),
                  changed,
                  false,
                  onBusyChange,
                )
              : undefined
          }
        />
      )}
    </LabReportReleaseControls>
  );
}

// Direct edit route (after creation) uses the same three panes as dashboard Update.
function IdentificationStandaloneEditor({
  report,
  onSaved,
}: {
  report: IdentificationReport;
  onSaved: (r: IdentificationReport) => void;
}) {
  const [pane, setPane] = useState<Pane>("REPORT");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const blocker = useBlocker(dirty || busy);
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (!busy && window.confirm("You have unsaved changes. Leave anyway?"))
        blocker.proceed();
      else blocker.reset();
    }
  }, [blocker, busy]);
  function changePane(next: Pane) {
    if (next === pane || busy) return;
    if (
      dirty &&
      !window.confirm("You have unsaved changes. Discard and switch tabs?")
    )
      return;
    setDirty(false);
    setPane(next);
  }
  return (
    <div>
      <IdentificationPaneSwitcher
        pane={pane}
        onChange={changePane}
        disabled={busy}
      />
      <IdentificationWorkspaceReport
        id={report.id}
        version={report.version}
        pane={pane}
        mode="UPDATE"
        onChanged={onSaved}
        onDirtyChange={setDirty}
        onBusyChange={setBusy}
      />
    </div>
  );
}
