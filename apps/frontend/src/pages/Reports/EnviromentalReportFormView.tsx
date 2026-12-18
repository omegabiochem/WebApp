import { useEffect, useState } from "react";
import { api, API_URL, getToken } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import EnvironmentalSubmissionSheet, {
  EnvironmentalPrintButton,
} from "./EnvironmentalSubmissionSheet";
import {
  toEnvironmentalValues,
  type EnvironmentalCorrection,
} from "../../utils/environmentalReportFormWorkflow";
type Pane = "FORM" | "REPORT" | "ATTACHMENTS";
type Props = {
  report: any;
  onClose?: () => void;
  pane?: Pane;
  onPaneChange?: (p: Pane) => void;
  showSwitcher?: boolean;
  isBulkPrint?: boolean;
  isSingleBulk?: boolean;
};
export default function EnvironmentalReportFormView({
  report,
  pane,
  onPaneChange,
  showSwitcher = true,
  isBulkPrint = false,
}: Props) {
  const { user } = useAuth();
  const [local, setLocal] = useState<Pane>("FORM");
  const [data, setData] = useState(report);
  const [loading, setLoading] = useState(!isBulkPrint && !!report?.id);
  const [error, setError] = useState("");
  const [tray, setTray] = useState(false);
  const active = pane ?? local;
  useEffect(() => {
    let live = true;
    if (isBulkPrint || !report?.id) {
      setData(report);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    api<any>(`/reports/${encodeURIComponent(report.id)}`)
      .then((r) => {
        if (live) setData(r);
      })
      .catch((e) => live && setError(e?.message || "Unable to load submission"))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [report?.id, report?.version, isBulkPrint]);
  const corrections: EnvironmentalCorrection[] = Array.isArray(
    data?.corrections,
  )
    ? data.corrections
    : [];
  const open = corrections.filter((c) => c.status === "OPEN");
  const download = async (a: any) => {
    try {
      const token = getToken();
      const res = await fetch(
        `${API_URL}/reports/micro-mix/${encodeURIComponent(data.id)}/attachments/${encodeURIComponent(a.id)}/file`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      );
      if (!res.ok) throw new Error("File unavailable");
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = a.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) {
      alert(e.message);
    }
  };
  if (loading) return <p>Loading Environmental submission…</p>;
  if (error) return <p className="text-red-600">{error}</p>;
  const form = (
    <EnvironmentalSubmissionSheet
      values={toEnvironmentalValues(isBulkPrint ? report : data)}
      formNumber={data?.formNumber}
      printOnly={isBulkPrint}
      dash={(k) =>
        !isBulkPrint &&
        open.some((c) => c.fieldKey === k || k.startsWith(c.fieldKey + ":"))
          ? "env-dash env-red"
          : ""
      }
      creatorName={
        data?.clientCode === "JJL" &&
        ["DRAFT", "UNDER_DRAFT_REVIEW", "SUBMITTED_BY_CLIENT"].includes(
          data.status,
        )
          ? data.createdByName
          : undefined
      }
    />
  );
  if (isBulkPrint) return form;
  return (
    <>
      {showSwitcher && (
        <div className="no-print mb-3 flex justify-center">
          <div className="inline-flex items-center rounded-full border border-slate-300 bg-white p-1 shadow-sm">
            {(["FORM", "REPORT", "ATTACHMENTS"] as Pane[]).map((p) => (
              <button
                key={p}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold ${p === active ? "bg-blue-600 text-white" : "hover:bg-slate-100"}`}
                onClick={() => {
                  setLocal(p);
                  onPaneChange?.(p);
                }}
              >
                {p === "FORM"
                  ? "Form"
                  : p === "REPORT"
                    ? "Report"
                    : "Attachments"}
              </button>
            ))}
          </div>
          {active === "FORM" && (
            <EnvironmentalPrintButton
              values={toEnvironmentalValues(data)}
              formNumber={data?.formNumber}
            />
          )}
        </div>
      )}
      {active === "FORM" ? (
        form
      ) : active === "REPORT" ? (
        <div className="rounded-lg border bg-slate-50 p-4 text-sm">
          Environmental report has not been generated yet.
        </div>
      ) : (
        <div className="no-print rounded-lg border bg-white p-4">
          {(data?.attachments ?? []).filter(
            (a: any) =>
              !a.deletedAt &&
              (user?.role === "CLIENT"
                ? ["ALL", "CLIENT_ONLY"].includes(a.visibility)
                : a.visibility !== "CLIENT_ONLY"),
          ).length === 0 ? (
            <p className="text-sm text-slate-500">No attachments</p>
          ) : (
            (data.attachments ?? [])
              .filter(
                (a: any) =>
                  !a.deletedAt &&
                  (user?.role === "CLIENT"
                    ? ["ALL", "CLIENT_ONLY"].includes(a.visibility)
                    : a.visibility !== "CLIENT_ONLY"),
              )
              .map((a: any) => (
                <button
                  key={a.id}
                  onClick={() => download(a)}
                  className="block text-left text-blue-700 hover:underline p-2"
                >
                  {a.filename}
                </button>
              ))
          )}
        </div>
      )}
      {open.length > 0 && (
        <div className="fixed bottom-20 right-6 no-print z-40">
          <button
            className="rounded-full border bg-white px-4 py-2 shadow-lg"
            onClick={() => setTray((v) => !v)}
          >
            📝 Corrections ({open.length})
          </button>
          {tray && (
            <div className="absolute bottom-12 right-0 w-[380px] max-h-[60vh] overflow-auto bg-white border rounded-xl shadow-xl p-3">
              {open.map((c) => (
                <div key={c.id} className="border-b p-2 text-sm">
                  <b>{c.fieldKey}</b>
                  <div>{c.message}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
