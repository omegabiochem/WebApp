import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ENVIRONMENTAL_SAMPLE_FIELDS,
  type EnvironmentalValues,
  type SampleField,
} from "../../utils/environmentalReportFormWorkflow";

const HEADINGS = [
  "SAMPLE IDENTIFICATION",
  "SAMPLE TYPE",
  "DESCRIPTION OF SAMPLE SITE",
];
export const EnvironmentalPrintStyles = () => (
  <style>{`
.env-sheet{box-sizing:border-box;margin:0 auto 16px;width:100%;max-width:800px;background:#fff;color:#000;border:1px solid #000;padding:16px;box-shadow:0 1px 5px #0002;font:12px Arial,sans-serif}
.env-table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:12px}.env-table th,.env-table td{border:1px solid #000;padding:4px;vertical-align:top;overflow-wrap:anywhere}.env-table th{text-align:center;font-size:11px}.env-table td{position:relative;white-space:pre-wrap;min-height:26px}.env-letterhead{text-align:center}.env-cell{position:relative;min-height:20px;white-space:pre-wrap;overflow-wrap:anywhere}.env-input{display:block;box-sizing:border-box;width:100%;min-width:0;border:0;outline:none;background:transparent;color:#000;font:inherit;resize:none;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere}.env-meta{display:grid;grid-template-columns:67% 33%;border:1px solid #000;margin-bottom:8px}.env-meta>div{display:flex;align-items:center;gap:4px;padding:4px;min-width:0}.env-meta>div:first-child{border-right:1px solid #000}.env-meta>div:last-child{grid-column:1/-1;border-top:1px solid #000}.env-meta label{white-space:nowrap;font-weight:500}.env-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:4px}.env-error{font-size:10px;color:#dc2626}.env-dash{position:relative;isolation:isolate}.env-dash:after{content:'';position:absolute;inset:-2px;pointer-events:none;z-index:2;background:linear-gradient(90deg,var(--env-dash) 0 8px,transparent 8px 16px) 0 0/16px 2px repeat-x,linear-gradient(90deg,var(--env-dash) 0 8px,transparent 8px 16px) 0 100%/16px 2px repeat-x,linear-gradient(0deg,var(--env-dash) 0 8px,transparent 8px 16px) 0 0/2px 16px repeat-y,linear-gradient(0deg,var(--env-dash) 0 8px,transparent 8px 16px) 100% 0/2px 16px repeat-y;animation:env-dash-move 1.05s linear infinite}.env-red{--env-dash:#dc2626}.env-green{--env-dash:#16a34a}.env-green:after{animation:env-dash-move 1.05s linear infinite,env-dash-expire 2.5s steps(1,end) forwards}@keyframes env-dash-move{to{background-position:16px 0,-16px 100%,0 16px,100% -16px}}@keyframes env-dash-expire{to{visibility:hidden}}@media(prefers-reduced-motion:reduce){.env-red:after{animation:none}.env-green:after{animation:env-dash-expire 2.5s steps(1,end) forwards}}
@media print{@page{size:A4 portrait;margin:10mm}.env-sheet{width:100%!important;max-width:none!important;min-height:0!important;box-shadow:none!important;border:0!important;padding:0!important;margin:0!important;overflow:visible!important;display:block!important;break-inside:auto!important}.env-sheet+.env-sheet{break-before:page}.env-table{display:table!important;break-inside:auto!important}.env-table thead{display:table-header-group!important}.env-table tr{break-inside:avoid;page-break-inside:avoid}.env-sheet .no-print,.env-dash:after{display:none!important}.env-comments{break-inside:avoid}.env-print-only{display:block!important}body:has(>#environmental-print-root)>:not(#environmental-print-root){display:none!important}body:has(>#environmental-print-root),html:has(#environmental-print-root){height:auto!important;overflow:visible!important;margin:0!important;padding:0!important}#environmental-print-root{display:block!important;position:static!important;width:100%;height:auto!important;overflow:visible!important} .env-bulk-page{min-height:0!important;height:auto!important;overflow:visible!important;break-inside:auto!important}}
`}</style>
);
function AutoText({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const e = ref.current;
    if (e) {
      e.style.height = "0px";
      e.style.height = `${e.scrollHeight}px`;
    }
  }, [value]);
  return (
    <textarea
      ref={ref}
      aria-label={label}
      className="env-input no-print"
      rows={1}
      maxLength={4000}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
type Props = {
  values: EnvironmentalValues;
  formNumber?: string;
  canEdit?: (key: string) => boolean;
  onChange?: (key: string, value: string) => void;
  onRowChange?: (id: string, field: SampleField, value: string) => void;
  onAdd?: () => void;
  onDelete?: (id: string) => void;
  errors?: Record<string, string>;
  dash?: (key: string) => string;
  onPick?: (key: string) => void;
  selecting?: boolean;
  creatorName?: string;
  printOnly?: boolean;
};
export default function EnvironmentalSubmissionSheet({
  values,
  formNumber = "",
  canEdit = () => false,
  onChange,
  onRowChange,
  onAdd,
  onDelete,
  errors = {},
  dash = () => "",
  onPick,
  selecting = false,
  creatorName,
  printOnly = false,
}: Props) {
  // Separate screen sheets; actual browser pagination repeats the table's complete header
  // if multiline rows need more space. Never truncate a sample cell.
  const capacity = 18;
  const pages = Array.from(
    { length: Math.max(1, Math.ceil(values.samples.length / capacity)) },
    (_, i) => values.samples.slice(i * capacity, (i + 1) * capacity),
  );
  const field = (key: string, value: string, editor: ReactNode) => (
    <div
      className={`env-cell ${dash(key)}`}
      onClick={selecting ? () => onPick?.(key) : undefined}
      title={selecting ? "Click to add correction" : undefined}
    >
      {!printOnly && !selecting && canEdit(key) ? (
        <>
          {editor}
          <div className="env-print-only hidden">{value}</div>
        </>
      ) : (
        value
      )}
      {errors[key] && <span className="env-error no-print">{errors[key]}</span>}
    </div>
  );
  const metadata = (
    key: "client" | "dateSent" | "dateTested",
    label: string,
  ) => (
    <div>
      <label>{label} :</label>
      <div className="min-w-0 flex-1">
        {field(
          key,
          values[key],
          <input
            aria-label={label}
            className="env-input no-print"
            type={key === "client" ? "text" : "date"}
            value={values[key]}
            onChange={(e) => onChange?.(key, e.target.value)}
          />,
        )}
      </div>
    </div>
  );
  return (
    <>
      <EnvironmentalPrintStyles />
      {pages.map((rows, i) => (
        <section key={i} className="env-sheet">
          <table className="env-table">
            <colgroup>
              <col style={{ width: "28%" }} />
              <col style={{ width: "24%" }} />
              <col style={{ width: "48%" }} />
            </colgroup>
            <thead>
              <tr>
                <td colSpan={3} style={{ border: 0, padding: 0 }}>
                  <div className="env-letterhead mb-2">
                    <div
                      className="font-bold tracking-wide text-[22px]"
                      style={{ color: "blue" }}
                    >
                      OMEGA / BIOCHEM LABORATORIES, INC.
                    </div>
                    <div className="text-[16px]" style={{ color: "blue" }}>
                      (FDA REG.)
                    </div>
                    <div className="text-[12px]">
                      56 PARK AVENUE, LYNDHURST, NJ 07071
                      <br />
                      Tel: (201) 883 1222 • Fax: (201) 883 0449
                    </div>
                    <div>
                      Email:{" "}
                      <span style={{ color: "blue" }}>
                        lab@omegabiochem.com
                      </span>
                    </div>
                    <div className="mt-1 grid grid-cols-[1fr_auto_1fr] items-center">
                      <div className="text-left font-bold">{formNumber}</div>
                      <div className="text-[18px] font-bold underline">
                        ENVIRONMENTAL SUBMISSION FORM
                      </div>
                      <div />
                    </div>
                  </div>
                  <div className="env-meta">
                    {metadata("client", "CLIENT")}
                    {metadata("dateSent", "DATE SENT")}
                    {metadata("dateTested", "DATE TESTED")}
                  </div>
                </td>
              </tr>
              <tr>
                {HEADINGS.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {ENVIRONMENTAL_SAMPLE_FIELDS.map((f, j) => {
                    const key = `samples:${r.id}:${f}`;
                    return (
                      <td key={f}>
                        {field(
                          key,
                          r[f],
                          <AutoText
                            label={HEADINGS[j]}
                            value={r[f]}
                            onChange={(v) => onRowChange?.(r.id, f, v)}
                          />,
                        )}
                        {j === 2 &&
                          !printOnly &&
                          !selecting &&
                          canEdit("samples") && (
                            <div className="env-actions no-print">
                              <button
                                type="button"
                                className="text-[11px] text-rose-700 hover:underline"
                                onClick={() => onDelete?.(r.id)}
                              >
                                Delete
                              </button>
                            </div>
                          )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td>&nbsp;</td>
                  <td />
                  <td />
                </tr>
              )}
            </tbody>
          </table>
          {i === pages.length - 1 && (
            <>
              {!printOnly && (canEdit("samples") || selecting) && (
                <div className="no-print mt-2 flex items-center gap-2">
                  {selecting ? (
                    <button
                      type="button"
                      className="rounded border px-2 py-1"
                      onClick={() => onPick?.("samples")}
                    >
                      Select sample table
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="rounded-md border bg-blue-600 px-3 py-1 text-white"
                      onClick={onAdd}
                    >
                      + Add Sample
                    </button>
                  )}
                  {errors.samples && (
                    <span className="text-red-600">{errors.samples}</span>
                  )}
                </div>
              )}
              <div className="env-comments mt-3">
                <div className="font-medium">Comments :</div>
                <div className="border border-black p-1 min-h-[52px]">
                  {field(
                    "comments",
                    values.comments,
                    <AutoText
                      label="Comments"
                      value={values.comments}
                      onChange={(v) => onChange?.("comments", v)}
                    />,
                  )}
                </div>
              </div>
              {creatorName && (
                <div className="text-right mt-1">Created by: {creatorName}</div>
              )}
            </>
          )}
          <div className="text-right text-[10px] mt-2 no-print">
            Page {i + 1} of {pages.length}
          </div>
        </section>
      ))}
    </>
  );
}

export function EnvironmentalPrintButton({
  values,
  formNumber,
}: {
  values: EnvironmentalValues;
  formNumber?: string;
}) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const done = () => setActive(false);
    window.addEventListener("afterprint", done);
    frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => window.print()),
    );
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", done);
    };
  }, [active]);
  return (
    <>
      <button
        type="button"
        className="no-print rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-60"
        disabled={active}
        onClick={() => setActive(true)}
      >
        🖨️ Print
      </button>
      {active &&
        createPortal(
          <div id="environmental-print-root" className="hidden">
            <EnvironmentalSubmissionSheet
              values={values}
              formNumber={formNumber}
              printOnly
            />
          </div>,
          document.body,
        )}
    </>
  );
}
