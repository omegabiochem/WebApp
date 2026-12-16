import { createPortal } from "react-dom";
import { api, API_URL, getToken } from "../../lib/api";
// USP 60: read-only and printable report. Shares the layout in its corresponding form file.
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Link,
  useBlocker,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import MicroMixReportFormView from "../Reports/MicroMixReportFormView";
import MicroMixWaterReportFormView from "../Reports/MicroMixWaterReportFormView";
import SterilityReportFormView from "../Reports/SterilityReportFormView";
import ApeReportFormView from "../Reports/ApeReportFormView";
import Form60, {
  SystemSuitabilityViewer,
  SystemSuitabilityReadOnlySheet,
  type SuitabilityPane,
  type SuitabilityViewProps,
  LabElectronicAuthorization,
  labSignatureButtons,
  markLabCorrectionResolved,
  suitabilityComplete,
  SystemSuitabilityEditor,
  SystemSuitabilityPaneSwitcher,
  USP60,
  getSource,
  getSuitability,
  listSuitability,
  type SourceReport,
  type SuitabilityReport,
  type LabCorrection,
  type SuitabilitySourceForm,
  type UspChapter,
} from "./SystemSuitability60ReportForm";
import {
  IdentificationReportSheet,
  identificationFields,
  type IdentificationReport,
} from "./IdentificationReportForm";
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
    <>
      <LabReportReleaseControls
        kind="SYS"
        id={report.id}
        version={report.version}
        onChanged={() => {
          void getSuitability(report.id).then((updated) =>
            setState({ id, report: updated }),
          );
        }}
      >
        <View key={`${id}:${report.version}`} report={report} />
      </LabReportReleaseControls>
    </>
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
  const body =
    isUpdateReport && canEdit ? (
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
    ) : isUpdateReport ? (
      <SystemSuitabilityReadOnlySheet
        report={report}
        template={template}
        signatureButtons={labSignatureButtons(
          "SYS",
          report,
          suitabilityComplete(report),
          changed,
          busy || dirty,
          changeSigningBusy,
        )}
      />
    ) : (
      <View report={report} hideActions showSwitcher={false} pane={pane} />
    );
  return (
    <div>
      {error && (
        <p role="alert" className="p-2 text-red-700">
          {error}
        </p>
      )}
      {pane === "REPORT" ? (
        <LabReportReleaseControls
          kind="SYS"
          id={report.id}
          version={report.version}
          onChanged={() => {
            void getSuitability(report.id)
              .then(changed)
              .catch((e) => setError(e?.message || "Reload report"));
          }}
          enableApproval={isUpdateReport}
          initialCorrectionKind={
            isUpdateReport
              ? new URLSearchParams(window.location.search).get(
                  "correction",
                ) === "RAISE_CORRECTION"
                ? "RAISE_CORRECTION"
                : new URLSearchParams(window.location.search).get(
                      "correction",
                    ) === "REQUEST_CHANGE"
                  ? "REQUEST_CHANGE"
                  : undefined
              : undefined
          }
          blocked={dirty || busy}
          onBusyChange={changeSigningBusy}
        >
          {body}
        </LabReportReleaseControls>
      ) : (
        body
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

type Kind = "SYS" | "ID";
type CorrectionField = { key: string; label: string };
type PendingNote = { key: string; message: string };
function LabCorrectionPanel({
  fields,
  items,
  canRequest,
  canAccept = false,
  canResolve = false,
  busy,
  run,
  children,
  actions,
  initialKind,
  actionsInsideContent = false,
}: {
  fields: CorrectionField[];
  items: LabCorrection[];
  canRequest: boolean;
  canAccept?: boolean;
  canResolve?: boolean;
  busy: boolean;
  run: (
    action: string,
    reason: string,
    extra?: Record<string, unknown>,
  ) => Promise<boolean>;
  children: (selecting: boolean, actionRow?: ReactNode) => ReactNode;
  actionsInsideContent?: boolean;
  actions?: ReactNode;
  initialKind?: "RAISE_CORRECTION" | "REQUEST_CHANGE";
}) {
  const [menu, setMenu] = useState(false);
  const [kind, setKind] = useState<
    "RAISE_CORRECTION" | "REQUEST_CHANGE" | null
  >(initialKind ?? null);
  const [notes, setNotes] = useState<PendingNote[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [tray, setTray] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const selecting = !!kind && canRequest;
  const open = items.filter((c) => c.status === "OPEN");
  const label = (key: string) =>
    fields.find((f) => f.key === key)?.label || key;
  useEffect(() => {
    if (!selecting || !root.current) return;
    const elements = Array.from(
      root.current.querySelectorAll<HTMLElement>("[data-lab-field]"),
    );
    const old = elements.map((el) => ({
      el,
      tab: el.getAttribute("tabindex"),
      selected: el.getAttribute("data-lab-selected"),
    }));
    for (const el of elements) {
      const key = el.dataset.labField;
      if (!key || !fields.some((f) => f.key === key)) continue;
      el.tabIndex = 0;
      el.setAttribute(
        "data-lab-selected",
        String(notes.some((n) => n.key === key)),
      );
    }
    return () => {
      for (const { el, tab, selected } of old) {
        if (tab === null) el.removeAttribute("tabindex");
        else el.setAttribute("tabindex", tab);
        if (selected === null) el.removeAttribute("data-lab-selected");
        else el.setAttribute("data-lab-selected", selected);
      }
    };
  }, [selecting, fields, notes]);
  function pick(target: EventTarget | null) {
    if (!selecting || busy || !(target instanceof Element)) return false;
    const el = target.closest<HTMLElement>("[data-lab-field]");
    const key = el?.dataset.labField;
    if (
      !el ||
      !root.current?.contains(el) ||
      !key ||
      !fields.some((f) => f.key === key)
    )
      return false;
    setActive(key);
    setMessage(notes.find((n) => n.key === key)?.message || "");
    return true;
  }
  function cancel() {
    setKind(null);
    setNotes([]);
    setActive(null);
    setMessage("");
  }
  async function send() {
    if (!kind || !canRequest || busy || !notes.length) return;
    if (
      await run(
        kind,
        kind === "RAISE_CORRECTION"
          ? "Corrections requested"
          : "Changes requested",
        {
          fieldKeys: notes.map((n) => n.key),
          fieldMessages: Object.fromEntries(
            notes.map((n) => [n.key, n.message]),
          ),
        },
      )
    )
      cancel();
  }
  async function review(action: string, id?: string) {
    if (busy) return;
    const why = window.prompt(
      action === "ACCEPT_REQUEST"
        ? "Reason for accepting the request and returning to testing:"
        : action === "REJECT_REQUEST"
          ? "Reason for declining the request:"
          : "Resolution note (verify the saved correction):",
    );
    if (!why?.trim()) return;
    if (
      action === "ACCEPT_REQUEST" &&
      !window.confirm(
        "Return this report to testing? Existing signatures and client access to report files will be invalidated.",
      )
    )
      return;
    await run(action, why.trim(), id ? { correctionId: id } : {});
  }
  const select = (next: typeof kind) => {
    setMenu(false);
    setKind(next);
    setNotes([]);
    setTray(false);
  };
  const actionRow = !selecting && (canRequest || actions) && (
    <div className="no-print mx-auto mt-4 flex max-w-[800px] flex-wrap items-center gap-2">
      {canRequest && (
        <div className="relative">
          <button
            type="button"
            disabled={busy}
            onClick={() => setMenu((v) => !v)}
            className="px-4 py-2 rounded-md border text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
          >
            Needs Correction ▾
          </button>
          {menu && (
            <div className="absolute left-0 bottom-full z-30 mb-2 w-40 overflow-hidden rounded-lg border bg-white shadow-lg">
              <button
                type="button"
                className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-cyan-50"
                onClick={() => select("REQUEST_CHANGE")}
              >
                Request Change
              </button>
              <button
                type="button"
                className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-yellow-50"
                onClick={() => select("RAISE_CORRECTION")}
              >
                Raise Correction
              </button>
            </div>
          )}
        </div>
      )}
      {actions}
    </div>
  );
  return (
    <>
      <div
        ref={root}
        className={selecting ? "lab-selecting" : undefined}
        onClickCapture={(e) => {
          if (pick(e.target)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onKeyDownCapture={(e) => {
          if ((e.key === "Enter" || e.key === " ") && pick(e.target)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        {children(selecting, actionsInsideContent ? actionRow : undefined)}
      </div>
      {!actionsInsideContent && actionRow}
      {createPortal(
        <>
          {selecting && (
            <div className="no-print fixed bottom-4 left-1/2 z-[10030] w-[min(94vw,430px)] -translate-x-1/2 rounded-xl border bg-white/95 p-3 shadow-xl">
              <div className="text-sm font-medium">Corrections picker</div>
              <div className="text-xs text-slate-600">
                Click a field in the form to add a note.
              </div>
              <ul className="mt-2 max-h-32 overflow-auto text-xs">
                {notes.length ? (
                  notes.map((n) => (
                    <li
                      key={n.key}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="break-words">
                        <b>{label(n.key)}</b>: {n.message}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        className="text-rose-600 hover:underline"
                        onClick={() =>
                          setNotes((old) => old.filter((x) => x.key !== n.key))
                        }
                      >
                        remove
                      </button>
                    </li>
                  ))
                ) : (
                  <li className="text-slate-400">No items yet</li>
                )}
              </ul>
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-lg border px-3 py-1.5 text-sm"
                  onClick={cancel}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy || !notes.length}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                  onClick={() => void send()}
                >
                  Send corrections
                </button>
              </div>
            </div>
          )}
          {selecting && active && (
            <div className="no-print fixed inset-0 z-[10040] flex items-center justify-center bg-black/40 p-4">
              <div
                role="dialog"
                aria-modal="true"
                className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
              >
                <h3 className="text-base font-semibold mb-2">Add correction</h3>
                <p className="text-xs mb-2 text-slate-600">
                  Field: <b>{label(active)}</b>
                </p>
                <textarea
                  autoFocus
                  rows={3}
                  maxLength={500}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe what needs to be corrected"
                  className="w-full rounded-lg border px-3 py-2 text-sm ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-blue-500"
                />
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    className="rounded-lg border px-3 py-1.5 text-sm"
                    onClick={() => {
                      setActive(null);
                      setMessage("");
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!message.trim()}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                    onClick={() => {
                      setNotes((old) => [
                        ...old.filter((x) => x.key !== active),
                        { key: active, message: message.trim() },
                      ]);
                      setActive(null);
                      setMessage("");
                    }}
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          )}
          {!selecting && (canRequest || items.length > 0) && !tray && (
            <div className="no-print fixed bottom-20 right-6 z-[10030]">
              <button
                type="button"
                onClick={() => setTray(true)}
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-xl hover:bg-slate-50"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                  📝
                </span>
                Corrections
                {open.length > 0 && (
                  <span className="ml-1 inline-flex min-w-6 items-center justify-center rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">
                    {open.length}
                  </span>
                )}
              </button>
            </div>
          )}
          {!selecting && tray && (
            <div className="no-print fixed bottom-20 right-6 z-[10030] w-[min(90vw,430px)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ring-1 ring-black/5">
              <div className="border-b bg-slate-50 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">
                        Correction Review
                      </h3>
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                        {open.length} Open
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Review requested corrections and resolve after
                      verification.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700"
                    aria-label="Close corrections tray"
                    onClick={() => setTray(false)}
                  >
                    ✕
                  </button>
                </div>
              </div>
              <div className="max-h-[430px] overflow-auto bg-slate-50/60 p-3 space-y-3">
                {!open.length && (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center">
                    <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
                      ✓
                    </div>
                    <div className="text-sm font-semibold text-slate-800">
                      No open corrections
                    </div>
                  </div>
                )}
                {items.map((c, i) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-100 text-[11px] font-bold text-amber-700">
                            {i + 1}
                          </span>
                          <span className="break-words text-sm font-semibold text-slate-900">
                            {label(c.fieldKey)}
                          </span>
                        </div>
                        <div className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800 break-words">
                          <b>Reason:</b> {c.message}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${c.status === "OPEN" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}
                      >
                        {c.status}
                      </span>
                    </div>
                    <div className="mt-2 text-xs text-slate-500">
                      {c.kind} · {c.requestedByRole} ·{" "}
                      {new Date(c.createdAt).toLocaleString()}
                    </div>
                    {c.resolutionNote && (
                      <p className="text-xs break-words">
                        Resolution: {c.resolutionNote}
                      </p>
                    )}
                    {canResolve && c.status === "OPEN" && (
                      <button
                        type="button"
                        disabled={busy}
                        className="mt-3 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                        onClick={() => void review("RESOLVE_CORRECTION", c.id)}
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {canAccept && (
                <div className="flex flex-wrap gap-2 border-t p-3">
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-md bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
                    onClick={() => void review("ACCEPT_REQUEST")}
                  >
                    Accept Request / Return to Testing
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50"
                    onClick={() => void review("REJECT_REQUEST")}
                  >
                    Decline Request
                  </button>
                </div>
              )}
            </div>
          )}
        </>,
        document.body,
      )}
    </>
  );
}
type State = {
  reportNumber: string | null;
  corrections: LabCorrection[];
  requestFields: CorrectionField[];
  canRequest: boolean;
  canAccept: boolean;
  canResolve: boolean;
  released: boolean;
  hasRelease: boolean;
  eligible: boolean;
  version: number;
  status: string;
  canSubmit: boolean;
  canSubmitAdmin: boolean;
  canReturn: boolean;
  canLock: boolean;
  canVoid: boolean;
  evidence: {
    id: string;
    filename: string;
    reportVersion: number;
    createdAt: string;
  }[];
  signedAttachmentId: string | null;
};
export function LabReportReleaseControls({
  kind,
  id,
  version,
  onChanged,
  children,
  enableApproval = false,
  blocked = false,
  onBusyChange,
  initialCorrectionKind,
}: {
  kind: Kind;
  id: string;
  version: number;
  onChanged?: () => void;
  children?: ReactNode;
  enableApproval?: boolean;
  blocked?: boolean;
  onBusyChange?: (b: boolean) => void;
  initialCorrectionKind?: "RAISE_CORRECTION" | "REQUEST_CHANGE";
}) {
  const { user } = useAuth();
  const allowed = ["QA", "ADMIN", "SYSTEMADMIN", "MICRO", "MC"].includes(
    user?.role || "",
  );
  const [state, setState] = useState<State | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [reload, setReload] = useState(0),
    [approval, setApproval] = useState<
      "SUBMIT_QA" | "SUBMIT_ADMIN" | "REVIEW" | null
    >(null);
  const base = `/reports/lab-report-release/${kind}/${encodeURIComponent(id)}`;
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    setError("");
    api<State>(`${base}/state`)
      .then((r) => {
        if (live) setState(r);
      })
      .catch((e) => {
        if (live) setError(e?.message || "Unable to load workflow");
      });
    return () => {
      live = false;
    };
  }, [allowed, base, version, reload]);
  async function run(
    action: string,
    reason: string,
    extra: Record<string, unknown> = {},
  ) {
    if (!state || busy || blocked) return false;
    setBusy(true);
    setError("");
    try {
      await api(`${base}/release`, {
        method: "POST",
        body: JSON.stringify({
          action,
          reason,
          expectedVersion: state.version,
          expectedStatus: state.status,
          ...extra,
        }),
      });
      if (
        action === "RESOLVE_CORRECTION" &&
        typeof extra.correctionId === "string"
      ) {
        markLabCorrectionResolved(extra.correctionId);
      }
      setReload((x) => x + 1);
      onChanged?.();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Workflow action failed");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function other(action: string) {
    const reason = window.prompt("Enter reason:");
    if (
      reason?.trim() &&
      window.confirm(`${action.replace(/_/g, " ")} this report?`)
    )
      await run(action, reason.trim());
  }
  if (!allowed) return <>{children}</>;
  // Keep the same report subtree mounted while actions load or the modal opens.
  return (
    <>
      {error && (
        <p
          role="alert"
          className="no-print mx-auto max-w-[800px] text-sm text-red-700"
        >
          {error}
        </p>
      )}
      <LabCorrectionPanel
        fields={state?.requestFields || []}
        items={state?.corrections || []}
        canRequest={!!state?.canRequest && !blocked}
        canAccept={!!state?.canAccept && !blocked}
        canResolve={!!state?.canResolve && !blocked}
        busy={busy || blocked || !!approval}
        run={run}
        initialKind={initialCorrectionKind}
        actions={
          state && state.version === version ? (
            <>
              {enableApproval &&
                (state.canSubmit || state.canSubmitAdmin || state.eligible) && (
                  <button
                    type="button"
                    disabled={busy || blocked}
                    className="px-4 py-2 rounded-md border bg-green-600 text-white hover:bg-green-700 disabled:opacity-60"
                    onClick={() =>
                      setApproval(
                        state.canSubmit
                          ? "SUBMIT_QA"
                          : state.canSubmitAdmin
                            ? "SUBMIT_ADMIN"
                            : "REVIEW",
                      )
                    }
                  >
                    Approve
                  </button>
                )}
              {state.canReturn && (
                <button
                  type="button"
                  disabled={busy || blocked}
                  className="rounded border px-3 py-1 disabled:opacity-50"
                  onClick={() => void other("RETURN_TESTING")}
                >
                  Return to Testing
                </button>
              )}
              {state.canLock && (
                <button
                  type="button"
                  disabled={busy || blocked}
                  className="rounded border px-3 py-1 disabled:opacity-50"
                  onClick={() => void other("LOCK")}
                >
                  Lock
                </button>
              )}
              {state.canVoid && (
                <button
                  type="button"
                  disabled={busy || blocked}
                  className="px-4 py-2 rounded-md border bg-gray-500 text-white disabled:opacity-50"
                  onClick={() => void other("VOID")}
                >
                  Void
                </button>
              )}
            </>
          ) : undefined
        }
      >
        {() => children}
      </LabCorrectionPanel>
      {approval && state && (
        <LabElectronicAuthorization
          report={state}
          action={approval}
          onClose={() => setApproval(null)}
          onBusyChange={onBusyChange}
          onConfirm={async (reason, password) => {
            if (
              !(await run(approval, reason, {
                eSignPassword: password,
                confirmed: true,
              }))
            )
              throw new Error(
                "Approval failed. Check your password and reload if the report has changed.",
              );
          }}
        />
      )}
    </>
  );
}

type Attachment = { id: string; filename: string; createdAt: string };
type Source = {
  id: string;
  formType: "MICRO_MIX" | "MICRO_MIX_WATER" | "STERILITY" | "APE";
  [key: string]: unknown;
};
type Data = {
  correctionReport?: IdentificationReport;
  corrections: LabCorrection[];
  requestFields: CorrectionField[];
  canRequest: boolean;
  report:
    | SuitabilityReport
    | { id: string; reportNumber: string; status: string; version: number };
  source: Source;
  attachments: Attachment[];
  releasedAt: string;
  signedAttachmentId: string | null;
};
// Reuse the same original submission templates as internal dashboards.
// The release endpoint already resolves APE children to their parent and
// returns only client-authorized submission fields. Use that payload directly.
const CLIENT_SOURCE_FORM_VIEWS = {
  MICRO_MIX: MicroMixReportFormView,
  MICRO_MIX_WATER: MicroMixWaterReportFormView,
  STERILITY: SterilityReportFormView,
  APE: ApeReportFormView,
};
const closeClientSourceForm = () => {};
function SourceSubmission({ source }: { source: Source }) {
  if (
    !source?.id ||
    !Object.prototype.hasOwnProperty.call(
      CLIENT_SOURCE_FORM_VIEWS,
      source.formType,
    )
  ) {
    return (
      <p role="alert" className="p-4 text-red-700">
        The linked submission form is unavailable.
      </p>
    );
  }
  const View = CLIENT_SOURCE_FORM_VIEWS[source.formType];
  return (
    <div className="client-linked-source-form min-w-0">
      <View
        report={source as SuitabilitySourceForm}
        onClose={closeClientSourceForm}
        pane="FORM"
        showSwitcher={false}
      />
    </div>
  );
}
function ReleasedFile({ base, item }: { base: string; item: Attachment }) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    let object = "";
    setUrl("");
    setError("");
    const token = getToken();
    fetch(`${API_URL}${base}/attachments/${encodeURIComponent(item.id)}/file`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      cache: "no-store",
    })
      .then((r) => {
        if (!r.ok) throw new Error("Released file unavailable");
        return r.blob();
      })
      .then((b) => {
        if (live) {
          object = URL.createObjectURL(b);
          setUrl(object);
        }
      })
      .catch((e) => {
        if (live) setError(e?.message || "Unable to load file");
      });
    return () => {
      live = false;
      if (object) URL.revokeObjectURL(object);
    };
  }, [base, item.id]);
  if (error)
    return (
      <p role="alert" className="p-4 text-red-700">
        {error}
      </p>
    );
  if (!url) return <p className="p-4">Loading released file…</p>;
  return (
    <div className="mx-auto max-w-[800px] bg-white p-3">
      <div className="no-print mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold break-all">{item.filename}</span>
        <a
          href={url}
          download={item.filename}
          className="rounded border px-3 py-1 text-sm"
        >
          Download / print file
        </a>
      </div>
      {/\.pdf$/i.test(item.filename) ? (
        <iframe
          title={item.filename}
          sandbox=""
          src={url}
          className="h-[68vh] w-full border"
        />
      ) : /\.(png|jpe?g)$/i.test(item.filename) ? (
        <img
          className="mx-auto max-w-full object-contain"
          src={url}
          alt={item.filename}
        />
      ) : (
        <p>Download this attachment to view it.</p>
      )}
    </div>
  );
}
export function ClientReleasedLabReport({
  kind,
  id,
  onClose,
  mode = "VIEW",
  initialCorrectionKind,
}: {
  kind: Kind;
  id: string;
  onClose: () => void;
  mode?: "VIEW" | "UPDATE";
  initialCorrectionKind?: "RAISE_CORRECTION" | "REQUEST_CHANGE";
}) {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [pane, setPane] = useState<"FORM" | "REPORT" | "ATTACHMENTS">("REPORT"),
    [chosen, setChosen] = useState<string>("");
  const base = `/reports/lab-report-release/${kind}/${encodeURIComponent(id)}`;
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setPane("REPORT");
    setChosen("");
    api<Data>(base)
      .then((r) => {
        if (live) setData(r);
      })
      .catch((e) => {
        if (live) setError(e?.message || "Released report unavailable");
      });
    return () => {
      live = false;
    };
  }, [base]);
  const [approvalBusy, setApprovalBusy] = useState(false);
  async function approve() {
    if (!data || approvalBusy || data.report.status !== "UNDER_CLIENT_REVIEW")
      return;
    const reason = window.prompt("Enter reason for client approval:");
    if (!reason?.trim() || !window.confirm("Approve this report?")) return;
    setApprovalBusy(true);
    setError("");
    try {
      await api(`${base}/release`, {
        method: "POST",
        body: JSON.stringify({
          action: "APPROVE",
          expectedVersion: data.report.version,
          expectedStatus: data.report.status,
          reason: reason.trim(),
        }),
      });
      setData(await api<Data>(base));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Approval failed");
    } finally {
      setApprovalBusy(false);
    }
  }
  async function correctionAction(
    action: string,
    why: string,
    extra: Record<string, unknown> = {},
  ) {
    if (!data || approvalBusy) return false;
    setApprovalBusy(true);
    setError("");
    try {
      await api(`${base}/release`, {
        method: "POST",
        body: JSON.stringify({
          action,
          reason: why,
          expectedVersion: data.report.version,
          expectedStatus: data.report.status,
          ...extra,
        }),
      });
      setData(await api<Data>(base));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Correction request failed");
      return false;
    } finally {
      setApprovalBusy(false);
    }
  }
  const pending =
    !!data &&
    ["CORRECTION_REQUESTED", "CHANGE_REQUESTED"].includes(data.report.status);
  const file = data?.attachments.find(
    (a) => a.id === (pane === "REPORT" ? data.signedAttachmentId : chosen),
  );
  return createPortal(
    <div
      className="client-released-modal fixed inset-0 z-[10010] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Released lab report"
    >
      <style>{`
        .client-released-dialog > div:has(> .client-released-header) {
          display:flex; flex-direction:column; flex:1; min-height:0;
        }
        /* The SYS/ID correction tray belongs to the released report, not its source. */
        .client-linked-source-form .no-print.fixed { display:none; }
        @media print {
          @page { size:A4 portrait; margin:6mm 10mm 12mm 10mm; }
          html:has(#client-released-print), body:has(#client-released-print) {
            margin:0!important; padding:0!important; height:auto!important;
            min-height:0!important; overflow:visible!important;
          }
          body:has(#client-released-print) > :not(.client-released-modal) {
            display:none!important;
          }
          body:has(#client-released-print) .client-released-modal,
          .client-released-modal :has(#client-released-print) {
            display:block!important; position:static!important; inset:auto!important;
            height:auto!important; min-height:0!important; max-height:none!important;
            width:100%!important; max-width:none!important; overflow:visible!important;
            margin:0!important; padding:0!important; border:0!important;
            background:white!important; box-shadow:none!important; transform:none!important;
          }
          .client-released-modal:has(#client-released-print) .no-print,
          .client-released-modal:has(#client-released-print) .lab-id-select-only {
            display:none!important;
          }
          body:has(#client-released-print) #client-released-print {
            position:static!important; display:block!important; width:100%!important;
            margin:0!important; padding:0!important; overflow:visible!important;
          }
          body:has(#client-released-print) #client-released-print,
          body:has(#client-released-print) #client-released-print * {
            visibility:visible!important;
          }
          body:has(#client-released-print) #client-released-print .client-linked-source-form .sheet {
            position:static!important; inset:auto!important; box-sizing:border-box!important;
            width:100%!important; max-width:none!important; height:auto!important;
            min-height:0!important; max-height:none!important; margin:0!important; padding:0!important;
            border:0!important; box-shadow:none!important; overflow:visible!important;
            break-after:auto!important; page-break-after:auto!important;
          }
          body:has(#client-released-print) #client-released-print :is(.sys-sheet,.id-sheet) {
            position:static!important; inset:auto!important; box-sizing:border-box!important;
            width:100%!important; max-width:none!important; height:auto!important;
            min-height:276mm!important; margin:0!important; padding:0!important;
            border:0!important; box-shadow:none!important; break-after:auto!important;
          }
        }
      `}</style>
      <div className="client-released-dialog h-[90vh] max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-2xl bg-white shadow-xl flex flex-col">
        {error && (
          <p
            role="alert"
            className="no-print mx-auto max-w-[800px] text-red-700"
          >
            {error}
          </p>
        )}
        {!data ? (
          <div className="no-print mx-auto max-w-[800px] p-3">
            <button
              type="button"
              className="rounded-md border px-3 py-1 text-sm"
              onClick={onClose}
            >
              Close
            </button>
            {!error && <p>Loading released report…</p>}
          </div>
        ) : (
          <LabCorrectionPanel
            key={`${id}:${data.report.version}:${data.report.status}`}
            fields={data.requestFields || []}
            items={data.corrections || []}
            canRequest={
              mode === "UPDATE" &&
              data.canRequest &&
              (kind !== "ID" || !!data.correctionReport)
            }
            initialKind={initialCorrectionKind}
            actionsInsideContent
            busy={approvalBusy}
            run={correctionAction}
            actions={
              mode === "UPDATE" &&
              data.report.status === "UNDER_CLIENT_REVIEW" ? (
                <button
                  type="button"
                  disabled={approvalBusy}
                  className="px-4 py-2 rounded-md border bg-green-600 text-white disabled:opacity-60"
                  onClick={() => void approve()}
                >
                  {approvalBusy ? "Approving…" : "Approve"}
                </button>
              ) : undefined
            }
          >
            {(selecting, actionRow) => (
              <>
                <div className="client-released-header no-print sticky top-0 z-10 flex shrink-0 items-center justify-between border-b bg-white px-6 py-4">
                  <h2 className="text-lg font-semibold">
                    Report ({data.report.reportNumber || "-"})
                  </h2>
                  <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 no-print">
                    <div className="inline-flex items-center rounded-full border border-slate-300 bg-white p-1 shadow-sm">
                      {(["FORM", "REPORT", "ATTACHMENTS"] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          disabled={selecting}
                          onClick={() => setPane(p)}
                          className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-200 ${p === (selecting ? "REPORT" : pane) ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-blue-600"}`}
                        >
                          {p[0] + p.slice(1).toLowerCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!selecting &&
                      ((pane === "FORM" &&
                        !!data.source?.id &&
                        Object.prototype.hasOwnProperty.call(
                          CLIENT_SOURCE_FORM_VIEWS,
                          data.source.formType,
                        )) ||
                        (pane === "REPORT" &&
                          (kind === "SYS" || !data.signedAttachmentId) &&
                          data.report.status !== "VOID" &&
                          !pending)) && (
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 inline-flex items-center gap-2"
                        >
                          🖨️ Print
                        </button>
                      )}
                    <button
                      type="button"
                      disabled={approvalBusy}
                      onClick={() => {
                        if (
                          !selecting ||
                          window.confirm(
                            "Discard unsent corrections and close?",
                          )
                        )
                          onClose();
                      }}
                      className="rounded-lg border px-3 py-1.5 text-sm hover:bg-slate-50"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto px-6 py-4 min-h-0">
                  {selecting && kind === "ID" && data.correctionReport ? (
                    <div className="lab-id-select-only no-print">
                      <IdentificationReportSheet
                        report={{
                          ...data.correctionReport,
                          corrections:
                            data.corrections ??
                            data.correctionReport.corrections,
                        }}
                        fields={identificationFields(data.correctionReport)}
                      />
                    </div>
                  ) : !selecting && pane === "FORM" ? (
                    <div id="client-released-print">
                      <SourceSubmission source={data.source} />
                    </div>
                  ) : selecting || pane === "REPORT" ? (
                    pending ? (
                      <p className="mx-auto max-w-[800px] p-4 text-red-700">
                        Correction or change requested — report files are
                        unavailable until QA reviews the revised version.
                      </p>
                    ) : data.report.status === "VOID" ? (
                      <p className="mx-auto max-w-[800px] p-4 font-semibold text-red-700">
                        VOID — NOT VALID. Report downloads disabled.
                      </p>
                    ) : kind === "SYS" ? (
                      <div id="client-released-print">
                        <SystemSuitabilityDashboardSheet
                          report={{
                            ...(data.report as SuitabilityReport),
                            corrections:
                              data.corrections ??
                              (data.report as SuitabilityReport).corrections,
                          }}
                          pane="REPORT"
                        />
                      </div>
                    ) : file ? (
                      <ReleasedFile base={base} item={file} />
                    ) : (
                      <div id="client-released-print">
                        <IdentificationReportSheet
                          report={{
                            ...(data.report as IdentificationReport),
                            corrections:
                              data.corrections ??
                              (data.report as IdentificationReport).corrections,
                          }}
                          fields={identificationFields(
                            data.report as IdentificationReport,
                          )}
                        />
                      </div>
                    )
                  ) : (
                    <div className="mx-auto max-w-[800px] rounded border bg-white p-3">
                      {data.attachments.length ? (
                        data.attachments.map((a) => (
                          <button
                            type="button"
                            key={a.id}
                            onClick={() => setChosen(a.id)}
                            className={`mb-2 block w-full rounded border p-2 text-left text-sm ${chosen === a.id ? "bg-blue-50" : ""}`}
                          >
                            {a.filename}
                          </button>
                        ))
                      ) : (
                        <p>No client-visible attachments.</p>
                      )}
                      {file && <ReleasedFile base={base} item={file} />}
                    </div>
                  )}
                  {actionRow}
                </div>
              </>
            )}
          </LabCorrectionPanel>
        )}
      </div>
    </div>,
    document.body,
  );
}
