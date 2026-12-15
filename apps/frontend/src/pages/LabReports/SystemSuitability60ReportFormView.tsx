// USP 60: read-only and printable report. Shares the layout in its corresponding form file.
import { useEffect, useRef, useState } from "react";
import {
  Link,
  useBlocker,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import Form60, {
  SystemSuitabilityViewer,
  SystemSuitabilityReadOnlySheet,
  type SuitabilityPane,
  type SuitabilityViewProps,
  SystemSuitabilitySigning,
  SystemSuitabilityEditor,
  SystemSuitabilityPaneSwitcher,
  USP60,
  getSource,
  getSuitability,
  listSuitability,
  type SourceReport,
  type SuitabilityReport,
  type SuitabilitySourceForm,
  type UspChapter,
} from "./SystemSuitability60ReportForm";
import Form61, { USP61 } from "./SystemSuitability61ReportForm";
import View61 from "./SystemSuitability61ReportFormView";
import Form62, { USP62 } from "./SystemSuitability62ReportForm";
import View62 from "./SystemSuitability62ReportFormView";

export type ReportViewProps = SuitabilityViewProps;
export default function SystemSuitability60ReportFormView(
  props: ReportViewProps,
) {
  return <SystemSuitabilityViewer {...props} template={USP60} />;
}

// Route components kept here to avoid separate page and route utility files.
const FORMS = { USP_60: Form60, USP_61: Form61, USP_62: Form62 };
const VIEWS = {
  USP_60: SystemSuitability60ReportFormView,
  USP_61: View61,
  USP_62: View62,
};
function Message({ error }: { error?: string }) {
  return (
    <div className="p-6 text-sm">
      {error ? (
        <>
          <p role="alert" className="text-red-700">
            {error}
          </p>
          <Link className="underline" to="/reports/system-suitability/new">
            Back to selection
          </Link>
        </>
      ) : (
        <p>Loading…</p>
      )}
    </div>
  );
}
export function SystemSuitabilityNewPage() {
  const { chapter } = useParams();
  const [params] = useSearchParams();
  const sourceId = params.get("sourceReportId") || "";
  const [state, setState] = useState<{
    id: string;
    data?: SourceReport;
    error?: string;
  }>({ id: "" });
  useEffect(() => {
    if (!sourceId) return;
    let active = true;
    getSource(sourceId)
      .then((data) => {
        if (active) setState({ id: sourceId, data });
      })
      .catch((e) => {
        if (active)
          setState({
            id: sourceId,
            error: e instanceof Error ? e.message : "Unable to load source",
          });
      });
    return () => {
      active = false;
    };
  }, [sourceId]);
  if (!sourceId || !["60", "61", "62"].includes(chapter || ""))
    return <Message error="Select a source report and a valid USP chapter." />;
  if (state.id !== sourceId || !state.data)
    return <Message error={state.id === sourceId ? state.error : undefined} />;
  const Form = FORMS[`USP_${chapter}` as UspChapter];
  return <Form key={`${sourceId}:${chapter}`} source={state.data} />;
}
export function SystemSuitabilityDetailsPage({
  edit = false,
}: {
  edit?: boolean;
}) {
  const { id = "" } = useParams();
  const [state, setState] = useState<{
    id: string;
    report?: SuitabilityReport;
    error?: string;
  }>({ id: "" });
  useEffect(() => {
    let active = true;
    getSuitability(id)
      .then((report) => {
        if (active) setState({ id, report });
      })
      .catch((e) => {
        if (active)
          setState({
            id,
            error: e instanceof Error ? e.message : "Unable to load report",
          });
      });
    return () => {
      active = false;
    };
  }, [id, edit]);
  if (state.id !== id || !state.report)
    return <Message error={state.id === id ? state.error : undefined} />;
  const report = state.report;
  const Form = FORMS[report.chapter];
  const View = VIEWS[report.chapter];
  if (!Form || !View) return <Message error="Unknown chapter." />;
  return edit ? (
    <SystemSuitabilityStandaloneEditor
      key={id}
      report={report}
      onSaved={(updated) => setState({ id, report: updated })}
    />
  ) : (
    <View key={`${id}:${report.version}`} report={report} />
  );
}
export function SystemSuitabilityListPage() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<SuitabilityReport[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      listSuitability(q, page)
        .then((r) => {
          if (active) {
            setItems(r.items);
            setMore(r.hasMore);
          }
        })
        .catch((e) => {
          if (active) {
            setError(e instanceof Error ? e.message : "Unable to load reports");
            setItems([]);
            setMore(false);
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
  return (
    <main className="min-h-screen bg-slate-100 p-6">
      <section className="mx-auto max-w-6xl rounded-xl bg-white p-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold">System Suitability Reports</h1>
          <Link
            to="/reports/system-suitability/new"
            className="rounded-lg bg-blue-700 px-4 py-2 text-white"
          >
            New report
          </Link>
        </div>
        <input
          aria-label="Search suitability reports"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder="Search login, source form, client or lot"
          className="my-4 w-full rounded border p-2"
        />
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {[
                  "Login #",
                  "USP",
                  "Source",
                  "Client",
                  "Description",
                  "Lot",
                  "Status",
                  "Action",
                ].map((t) => (
                  <th key={t} className="bg-slate-50 p-2">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="p-3">
                    Loading…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-3">
                    No reports found.
                  </td>
                </tr>
              ) : (
                items.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="p-2 font-semibold">{r.reportNumber}</td>
                    <td className="p-2">{r.chapter.slice(4)}</td>
                    <td className="p-2">
                      {r.sourceReportNumber || r.sourceFormNumber}
                    </td>
                    <td className="p-2">{r.client}</td>
                    <td className="p-2">{r.description}</td>
                    <td className="p-2">{r.lotNo}</td>
                    <td className="p-2">{r.status}</td>
                    <td className="p-2">
                      <Link
                        className="text-blue-700 underline"
                        to={`/reports/system-suitability/${r.id}`}
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex gap-3 text-sm">
          <button
            disabled={page === 1 || loading}
            onClick={() => setPage((p) => p - 1)}
            className="rounded border px-3 py-1 disabled:opacity-40"
          >
            Previous
          </button>
          <span>Page {page}</span>
          <button
            disabled={!more || loading}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border px-3 py-1 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </section>
    </main>
  );
}

// Dashboard sheet uses the existing templates and signature warning on all chapters.
export function SystemSuitabilityDashboardSheet({
  report,
  bulkPrint = false,
  pane = "REPORT",
  sourceForm,
}: {
  report: SuitabilityReport;
  bulkPrint?: boolean;
  pane?: "FORM" | "REPORT";
  sourceForm?: SuitabilitySourceForm;
}) {
  const template = { USP_60: USP60, USP_61: USP61, USP_62: USP62 }[
    report.chapter
  ];
  return (
    <SystemSuitabilityReadOnlySheet
      report={report}
      template={template}
      bulkPrint={bulkPrint}
      pane={pane}
      sourceForm={sourceForm}
    />
  );
}

export function SystemSuitabilityWorkspaceReport({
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
  pane?: SuitabilityPane;
  mode?: "VIEW" | "UPDATE";
  onChanged?: (updated: any) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { user } = useAuth();
  const [report, setReport] = useState<SuitabilityReport | null>(null);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [signingBusy, setSigningBusy] = useState(false);
  const signingBusyRef = useRef(false);
  const changeDirty = (next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
    onDirtyChange?.(next);
  };
  const changeBusy = (next: boolean) => {
    busyRef.current = next;
    setBusy(next);
    onBusyChange?.(next);
  };
  const changeSigningBusy = (next: boolean) => {
    signingBusyRef.current = next;
    setSigningBusy(next);
    onBusyChange?.(next);
  };
  useEffect(() => {
    let active = true;
    if (dirtyRef.current || busyRef.current || signingBusyRef.current) return;
    setError("");
    getSuitability(id)
      .then((r) => {
        if (
          active &&
          !dirtyRef.current &&
          !busyRef.current &&
          !signingBusyRef.current
        )
          setReport((prev) =>
            prev?.id === r.id && prev.version > r.version ? prev : r,
          );
      })
      .catch((e) => {
        if (active) setError(e?.message || "Unable to load report");
      });
    return () => {
      active = false;
    };
  }, [id, version, pane]);
  // A confirmed pane change discards the embedded editor. Refresh on returning.
  useEffect(() => {
    if (pane !== "REPORT" && dirtyRef.current) changeDirty(false);
  }, [pane]);
  if (!report || report.id !== id)
    return error ? (
      <p role="alert" className="p-4 text-red-700">
        {error}
      </p>
    ) : (
      <p className="p-4 text-slate-500">Loading report…</p>
    );
  const template = { USP_60: USP60, USP_61: USP61, USP_62: USP62 }[
    report.chapter
  ];
  const View = VIEWS[report.chapter];
  if (!template || !View) return <p role="alert">Unknown SYS chapter.</p>;
  const canEdit =
    ["MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(user?.role || "") &&
    ["DRAFT", "UNDER_TESTING_REVIEW"].includes(report.status) &&
    !report.lockedAt &&
    !report.testedBy &&
    !report.reviewedBy;
  const changed = (updated: SuitabilityReport) => {
    setReport(updated);
    onChanged?.({
      ...updated,
      formNumber: updated.sourceFormNumber,
      formType: "SYSTEM_SUITABILITY",
      typeOfTest: updated.chapter.replace("_", " "),
    });
  };
  const isUpdateReport = mode === "UPDATE" && pane === "REPORT";
  return (
    <div>
      {error && (
        <p role="alert" className="p-2 text-red-700">
          {error}
        </p>
      )}
      {isUpdateReport && canEdit ? (
        <fieldset disabled={signingBusy} className="min-w-0 border-0 p-0 m-0">
          <SystemSuitabilityEditor
            key={`${id}:${report.version}`}
            template={template}
            report={report}
            embedded
            onSaved={changed}
            onDirtyChange={changeDirty}
            onBusyChange={changeBusy}
          />
        </fieldset>
      ) : (
        <View report={report} hideActions showSwitcher={false} pane={pane} />
      )}
      {isUpdateReport && !dirty && !busy && (
        <SystemSuitabilitySigning
          key={`${id}:${report.version}`}
          report={report}
          onSigned={changed}
          onBusyChange={changeSigningBusy}
        />
      )}
    </div>
  );
}

// Standalone Update uses the same Form / Report / Attachment panes as ID.
// Reuse the existing workspace to keep version checks, editing and signing rules.
function SystemSuitabilityStandaloneEditor({
  report,
  onSaved,
}: {
  report: SuitabilityReport;
  onSaved: (report: SuitabilityReport) => void;
}) {
  const [pane, setPane] = useState<SuitabilityPane>("REPORT");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const requestedReturn = params.get("returnTo");
  const returnTo =
    requestedReturn && /^\/microDashboard(?:\?|$)/.test(requestedReturn)
      ? requestedReturn
      : null;
  const blocker = useBlocker(dirty || busy);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (!busy && window.confirm("You have unsaved changes. Leave anyway?"))
      blocker.proceed();
    else blocker.reset();
  }, [blocker, busy]);
  function changePane(next: SuitabilityPane) {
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
    <div className="min-w-0 p-4">
      <SystemSuitabilityPaneSwitcher
        pane={pane}
        onChange={changePane}
        disabled={busy}
        actions={
          <button
            type="button"
            disabled={busy}
            className="rounded-md border px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-60"
            onClick={() =>
              navigate(
                returnTo ||
                  `/reports/system-suitability/${encodeURIComponent(report.id)}`,
              )
            }
          >
            Close
          </button>
        }
      />
      <SystemSuitabilityWorkspaceReport
        id={report.id}
        version={report.version}
        pane={pane}
        mode="UPDATE"
        onChanged={(updated: SuitabilityReport) =>
          onSaved({ ...updated, formNumber: report.formNumber })
        }
        onDirtyChange={setDirty}
        onBusyChange={setBusy}
      />
    </div>
  );
}
