import { useEffect, useState } from "react";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import EnvironmentalReportForm from "./EnvironmentalReportForm";
import EnvironmentalReportFormView from "./EnviromentalReportFormView";
export default function EnvironmentalReportFormWrapper() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [report, setReport] = useState<any>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (!id) {
      setError("Missing report ID");
      return;
    }
    setReport(null);
    setError("");
    api<any>(`/reports/${encodeURIComponent(id)}`)
      .then((r) => {
        if (active) {
          if (r.formType !== "ENVIRONMENTAL")
            setError("Not an Environmental submission");
          else setReport(r);
        }
      })
      .catch((e) => active && setError(e.message || "Unable to load report"));
    return () => {
      active = false;
    };
  }, [id]);
  if (error) return <p className="p-4 text-red-600">{error}</p>;
  if (!report) return <p className="p-4">Loading submission…</p>;
  if (params.get("qr") === "1" || params.get("mode") === "view")
    return (
      <main className="mx-auto max-w-6xl p-4">
        <div className="no-print mb-4 flex justify-between">
          <span>OMEGA LIMS · Read-only submission</span>
          <button
            className="rounded border px-3 py-1"
            onClick={() => navigate(-1)}
          >
            Close
          </button>
        </div>
        <EnvironmentalReportFormView
          report={report}
          showSwitcher={params.get("qr") !== "1"}
          pane={params.get("qr") === "1" ? "FORM" : undefined}
        />
      </main>
    );
  return <EnvironmentalReportForm report={report} />;
}
