import { useEffect, useRef, useState } from "react";
import { useBlocker, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { api } from "../../lib/api";
import EnvironmentalSubmissionSheet, {
  EnvironmentalPrintButton,
} from "./EnvironmentalSubmissionSheet";

import type { Role } from "../../utils/SterilityReportFormWorkflow";
import {
  canEditEnvironmentalField,
  ENVIRONMENTAL_STATUS_TRANSITIONS,
  environmentalValue,
  localToday,
  newSample,
  toEnvironmentalValues,
  type EnvironmentalCorrection,
  type EnvironmentalReportStatus,
  type EnvironmentalValues,
  type SampleField,
} from "../../utils/environmentalReportFormWorkflow";
import { validateEnvironmentalSubmission } from "../../utils/environmentalReportValidation";

type Kind = "REQUEST_CHANGE" | "RAISE_CORRECTION";
type Props = {
  report?: any;
  embedded?: boolean;
  pageMode?: "VIEW" | "UPDATE";
  forcePageReadOnly?: boolean;
  hideTopActions?: boolean;
  hideBottomActions?: boolean;
  onClose?: () => void;
  onSaved?: (r: any) => void;
  onStatusChanged?: (r: any) => void;
  correctionLaunch?: boolean;
  correctionKinds?: Kind[];
  isWorkspaceActive?: boolean;
};
export default function EnvironmentalReportForm({
  report,
  embedded = false,
  pageMode = "UPDATE",
  forcePageReadOnly = false,
  hideTopActions = false,
  hideBottomActions = false,
  onClose,
  onSaved,
  onStatusChanged,
  correctionLaunch = false,
  correctionKinds = [],
  isWorkspaceActive = true,
}: Props) {
  const { user } = useAuth();
  const role = user?.role as Role | undefined;
  const nav = useNavigate();
  const loc = useLocation();
  const params = new URLSearchParams(loc.search);
  const createForClientCode = params.get("createForClient") ?? "";
  const templateMode = params.get("mode") === "template";
  const templateView = params.get("mode") === "templateView";
  const template = templateMode || templateView;
  const [current, setCurrent] = useState<any>(report ?? null);
  const [values, setValues] = useState<EnvironmentalValues>(() =>
    report
      ? toEnvironmentalValues(report)
      : {
          client:
            params.get("clientName") ||
            createForClientCode ||
            user?.clientCode ||
            "",
          dateSent: localToday(),
          dateTested: "",
          samples: [],
          comments: "",
        },
  );
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [loading, setLoading] = useState(
    !!report?.id || !!params.get("templateId"),
  );
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [corrections, setCorrections] = useState<EnvironmentalCorrection[]>([]);
  const [flash, setFlash] = useState<string[]>([]);
  const flashTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [showTray, setShowTray] = useState(false);
  const [kind, setKind] = useState<Kind | null>(null);
  const [selectField, setSelectField] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<
    { fieldKey: string; message: string }[]
  >([]);
  const [drop, setDrop] = useState(false);
  const [templateId, setTemplateId] = useState(params.get("templateId") ?? "");
  const [templateName, setTemplateName] = useState("");
  const [templateVersion, setTemplateVersion] = useState(0);
  const id = current?.id as string | undefined;
  const status = String(current?.status ?? "DRAFT");
  const isInternalDraft =
    (role === "ADMIN" || role === "SYSTEMADMIN") &&
    !!createForClientCode &&
    ["DRAFT", "UNDER_DRAFT_REVIEW"].includes(status);
  const effectiveRole: Role | undefined = isInternalDraft ? "CLIENT" : role;
  const readOnly =
    forcePageReadOnly || pageMode === "VIEW" || templateView || !!error;
  const blocker = useBlocker(!embedded && dirty);
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (window.confirm("You have unsaved changes. Leave anyway?"))
        blocker.proceed();
      else blocker.reset();
    }
  }, [blocker]);
  useEffect(() => {
    const fn = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", fn);
    return () => window.removeEventListener("beforeunload", fn);
  }, [dirty]);
  useEffect(() => () => flashTimers.current.forEach(clearTimeout), []);
  const hydrate = (r: any) => {
    setCurrent(r);
    setValues(toEnvironmentalValues(r));
    setCorrections(Array.isArray(r.corrections) ? r.corrections : []);
    setDirty(false);
  };
  useEffect(() => {
    let live = true;
    setError("");
    if (template && templateId) {
      setLoading(true);
      api<any>(`/templates/${encodeURIComponent(templateId)}`)
        .then((t) => {
          if (live) {
            setTemplateName(t.name ?? "");
            setTemplateVersion(t.version ?? 0);
            setValues({ ...toEnvironmentalValues(t.data), dateTested: "" });
            setDirty(false);
          }
        })
        .catch((e) => live && setError(e.message || "Unable to load template"))
        .finally(() => live && setLoading(false));
    } else if (report?.id) {
      setLoading(true);
      api<any>(`/reports/${encodeURIComponent(report.id)}`)
        .then((r) => {
          if (live) hydrate(r);
        })
        .catch(
          (e) =>
            live && setError(e.message || "Unable to load Environmental form"),
        )
        .finally(() => live && setLoading(false));
    }
    return () => {
      live = false;
    };
  }, [report?.id, template, templateId]);
  const canRequest =
    !!id &&
    !template &&
    ["SUBMITTED_BY_CLIENT", "UNDER_TESTING_REVIEW"].includes(status) &&
    [
      "CLIENT",
      "MICRO",
      "MC",
      "ADMIN",
      "SYSTEMADMIN",
      "QA",
      "FRONTDESK",
    ].includes(role ?? "");
  useEffect(() => {
    if (correctionLaunch && canRequest && isWorkspaceActive && !readOnly)
      setKind(
        correctionKinds.includes("RAISE_CORRECTION")
          ? "RAISE_CORRECTION"
          : "REQUEST_CHANGE",
      );
  }, [correctionLaunch, canRequest, isWorkspaceActive, readOnly]);
  const canEdit = (key: string) =>
    !readOnly &&
    !busy &&
    !kind &&
    (templateMode
      ? key !== "dateTested"
      : canEditEnvironmentalField(effectiveRole, status, key, corrections));
  const dash = (k: string) =>
    corrections.some(
      (c) =>
        c.status === "OPEN" &&
        (c.fieldKey === k || k.startsWith(c.fieldKey + ":")),
    )
      ? "env-dash env-red"
      : flash.some((f) => f === k || k.startsWith(f + ":"))
        ? "env-dash env-green"
        : "";
  const mutate = (k: string, v: string) => {
    if (!canEdit(k)) return;
    setValues((old) => ({ ...old, [k]: v }));
    setDirty(true);
    setErrors((e) => ({ ...e, [k]: "" }));
  };
  const rowChange = (id: string, f: SampleField, v: string) => {
    const k = `samples:${id}:${f}`;
    if (!canEdit(k)) return;
    setValues((old) => ({
      ...old,
      samples: old.samples.map((r) => (r.id === id ? { ...r, [f]: v } : r)),
    }));
    setDirty(true);
    setErrors((e) => ({ ...e, [k]: "" }));
  };
  const run = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      alert(
        e?.body?.message ??
          e?.message ??
          "Action failed. Reload before retrying if a version conflict occurred.",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const permission = (k: string) =>
    templateMode
      ? k !== "dateTested"
      : canEditEnvironmentalField(effectiveRole, status, k, corrections);
  const save = async () => {
    if (readOnly) return;
    const payload: Record<string, unknown> = {};
    for (const k of ["client", "dateSent", "dateTested", "comments"] as const)
      if (permission(k)) payload[k] = values[k];
    if (
      permission("samples") ||
      values.samples.some((r) =>
        Object.keys(r).some(
          (f) => f !== "id" && permission(`samples:${r.id}:${f}`),
        ),
      )
    )
      payload.samples = values.samples;
    if (templateMode) {
      if (!templateName.trim()) throw new Error("Enter a template name");
      const saved = await api<any>(
        templateId ? `/templates/${templateId}` : "/templates",
        {
          method: templateId ? "PATCH" : "POST",
          body: JSON.stringify({
            name: templateName.trim(),
            formType: "ENVIRONMENTAL",
            data: payload,
            ...(templateId ? { expectedVersion: templateVersion } : {}),
          }),
        },
      );
      setTemplateId(saved.id);
      setTemplateVersion(saved.version ?? templateVersion + 1);
      setDirty(false);
      alert("Template saved");
      return;
    }
    if (!Object.keys(payload).length)
      throw new Error("No editable fields in this status");
    const r = await api<any>(id ? `/reports/${id}` : "/reports/environmental", {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify({
        ...payload,
        ...(id
          ? {
              expectedVersion: current.version,
              reason: "Saving Environmental submission",
            }
          : { ...(createForClientCode ? { createForClientCode } : {}) }),
      }),
    });
    hydrate(r);
    onSaved?.(r);
    alert("Submission saved");
  };
  const statusChange = (target: string) =>
    run(async () => {
      if (!id) throw new Error("Save the submission first");
      if (dirty) throw new Error("Save changes before changing status");
      if (target === "SUBMITTED_BY_CLIENT" || target === "UNDER_DRAFT_REVIEW") {
        const e = validateEnvironmentalSubmission(values);
        setErrors(e);
        if (Object.keys(e).length)
          throw new Error("Complete the highlighted fields");
      }
      const r = await api<any>(`/reports/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          status: target,
          expectedVersion: current.version,
          reason: "Changing status",
        }),
      });
      hydrate(r);
      onStatusChanged?.(r);
    });
  const resolve = (c: EnvironmentalCorrection) =>
    run(async () => {
      if (dirty) throw new Error("Save changes first");
      if (!id) return;
      const reason =
        role === "SYSTEMADMIN"
          ? window.prompt("Reason for resolving correction")
          : "Fixed";
      if (!reason?.trim()) return;
      await api(`/reports/${id}/corrections/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ resolutionNote: reason }),
      });
      const r = await api<any>(`/reports/${id}`);
      hydrate(r);
      setFlash((old) => [...old.filter((k) => k !== c.fieldKey), c.fieldKey]);
      flashTimers.current.push(
        setTimeout(
          () => setFlash((old) => old.filter((k) => k !== c.fieldKey)),
          2500,
        ),
      );
      onStatusChanged?.(r);
    });
  const send = () =>
    run(async () => {
      if (!id || !kind || !pending.length) return;
      if (dirty) throw new Error("Save changes first");
      await api(`/reports/${id}/corrections`, {
        method: "POST",
        body: JSON.stringify({
          items: pending.map((c) => ({
            ...c,
            oldValue: environmentalValue(values, c.fieldKey),
          })),
          targetStatus:
            kind === "REQUEST_CHANGE"
              ? "CHANGE_REQUESTED"
              : "CORRECTION_REQUESTED",
          reason: "Corrections requested",
          expectedVersion: current.version,
          workflowReturnStatus: status,
        }),
      });
      const r = await api<any>(`/reports/${id}`);
      hydrate(r);
      setPending([]);
      setKind(null);
      onStatusChanged?.(r);
    });
  const close = () => {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    if (onClose) onClose();
    else {
      const routes: Partial<Record<Role, string>> = {
        CLIENT: "/clientDashboard",
        MICRO: "/microDashboard",
        MC: "/mcDashboard",
        QA: "/qaDashboard",
        ADMIN: "/adminDashboard",
        SYSTEMADMIN: "/systemAdminDashboard",
        FRONTDESK: "/frontdeskDashboard",
      };
      nav(role ? (routes[role] ?? "/home") : "/home");
    }
  };
  const rule =
    ENVIRONMENTAL_STATUS_TRANSITIONS[status as EnvironmentalReportStatus];
  const allowed = [
    "DRAFT",
    "UNDER_DRAFT_REVIEW",
    "SUBMITTED_BY_CLIENT",
    "UNDER_TESTING_REVIEW",
    "UNDER_CHANGE_UPDATE",
    "UNDER_CORRECTION_UPDATE",
  ];
  const next = (rule?.canSet.includes(effectiveRole!) ? rule.next : []).filter(
    (s) => allowed.includes(s),
  );
  const labels: Record<string, string> = {
    DRAFT: "Draft",
    UNDER_DRAFT_REVIEW: "Review",
    SUBMITTED_BY_CLIENT: "Submit",
    UNDER_TESTING_REVIEW: "Assign Report Number",
    UNDER_CHANGE_UPDATE: "Approve",
    UNDER_CORRECTION_UPDATE: "Approve",
  };
  if (loading) return <div>Loading Environmental submission…</div>;
  if (error) return <div className="p-4 text-red-600">{error}</div>;
  return (
    <>
      <div className="mx-auto max-w-[800px] no-print">
        {!hideTopActions && (
          <div className="mb-4 flex justify-end gap-2">
            {template && (
              <input
                className="mr-auto border rounded px-2"
                placeholder="Template name"
                readOnly={readOnly}
                value={templateName}
                onChange={(e) => {
                  setTemplateName(e.target.value);
                  setDirty(true);
                }}
              />
            )}
            {!embedded && !template && id && !dirty && (
              <EnvironmentalPrintButton
                values={values}
                formNumber={current?.formNumber}
              />
            )}
            {!embedded && (
              <button
                className="rounded border bg-gray-600 px-3 py-1 text-white"
                onClick={close}
              >
                Close
              </button>
            )}
            {!readOnly &&
              (permission("client") ||
                permission("dateTested") ||
                permission("comments") ||
                permission("samples") ||
                values.samples.some((r) =>
                  Object.keys(r).some((k) =>
                    permission(`samples:${r.id}:${k}`),
                  ),
                )) && (
                <button
                  disabled={busy || !!kind}
                  className="rounded border bg-blue-600 px-3 py-1 text-white disabled:opacity-50"
                  onClick={() => run(save)}
                >
                  {busy
                    ? "Working…"
                    : templateMode
                      ? templateId
                        ? "Update Template"
                        : "Save Template"
                      : id
                        ? "Update Report"
                        : "Save Report"}
                </button>
              )}
          </div>
        )}
        {kind && (
          <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-2 text-sm">
            Correction selection is active. Click fields in the form to add
            notes.
          </div>
        )}
      </div>
      <EnvironmentalSubmissionSheet
        values={values}
        formNumber={current?.formNumber}
        canEdit={canEdit}
        onChange={mutate}
        onRowChange={rowChange}
        onAdd={() => {
          if (canEdit("samples")) {
            setValues((v) => ({ ...v, samples: [...v.samples, newSample()] }));
            setDirty(true);
          }
        }}
        onDelete={(rowId) => {
          if (canEdit("samples") && window.confirm("Delete this sample?")) {
            setValues((v) => ({
              ...v,
              samples: v.samples.filter((r) => r.id !== rowId),
            }));
            setDirty(true);
          }
        }}
        errors={errors}
        dash={dash}
        selecting={!!kind}
        onPick={(k) => {
          setSelectField(k);
          setMessage("");
        }}
        creatorName={
          current?.clientCode === "JJL" &&
          ["DRAFT", "UNDER_DRAFT_REVIEW", "SUBMITTED_BY_CLIENT"].includes(
            status,
          )
            ? current?.createdByName
            : undefined
        }
      />
      {!hideBottomActions && !readOnly && !template && !kind && (
        <div className="no-print mt-4 flex flex-wrap gap-2">
          {canRequest && (
            <div className="relative">
              <button
                className="rounded-md bg-amber-700 px-4 py-2 text-white"
                onClick={() => setDrop((v) => !v)}
                disabled={busy}
              >
                Needs Correction ▾
              </button>
              {drop && (
                <div className="absolute z-30 top-full left-0 mt-2 w-40 rounded-lg border bg-white shadow-lg">
                  {(["REQUEST_CHANGE", "RAISE_CORRECTION"] as Kind[]).map(
                    (k) => (
                      <button
                        key={k}
                        className="block w-full px-4 py-2 text-left text-sm hover:bg-slate-50"
                        onClick={() => {
                          setDrop(false);
                          if (dirty) {
                            alert("Save changes first");
                            return;
                          }
                          setKind(k);
                        }}
                      >
                        {k === "REQUEST_CHANGE"
                          ? "Request Change"
                          : "Raise Correction"}
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>
          )}
          {next.map((s) => (
            <button
              key={s}
              disabled={busy || !id}
              onClick={() => statusChange(s)}
              className={`rounded-md px-4 py-2 text-white disabled:opacity-50 ${s === "UNDER_TESTING_REVIEW" ? "bg-purple-600" : "bg-green-600"}`}
            >
              {labels[s] ?? s}
            </button>
          ))}
        </div>
      )}
      {!readOnly && isWorkspaceActive && kind && (
        <div className="no-print fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-xl border bg-white p-3 shadow-xl w-[360px]">
          <div className="font-medium">Corrections picker</div>
          {pending.map((p, i) => (
            <div key={i} className="text-xs flex justify-between gap-2">
              <span>
                {p.fieldKey}: {p.message}
              </span>
              <button
                className="text-rose-600"
                onClick={() => setPending((a) => a.filter((_, j) => j !== i))}
              >
                remove
              </button>
            </div>
          ))}
          <div className="flex justify-end gap-2 mt-2">
            <button
              className="border rounded px-2"
              onClick={() => {
                setKind(null);
                setPending([]);
              }}
            >
              Cancel
            </button>
            <button
              disabled={!pending.length || busy}
              className="rounded bg-rose-600 text-white px-3 py-1 disabled:opacity-50"
              onClick={send}
            >
              Send corrections
            </button>
          </div>
        </div>
      )}
      {selectField && kind && (
        <div className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <div className="rounded-2xl bg-white p-6 w-full max-w-md">
            <h3 className="font-semibold">Add correction</h3>
            <p className="text-xs">{selectField}</p>
            <textarea
              className="mt-2 w-full border rounded p-2"
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setSelectField(null)}>Cancel</button>
              <button
                disabled={!message.trim()}
                className="rounded bg-rose-600 px-3 py-1 text-white disabled:opacity-50"
                onClick={() => {
                  setPending((p) => [
                    ...p,
                    { fieldKey: selectField, message: message.trim() },
                  ]);
                  setSelectField(null);
                }}
              >
                Add
              </button>
            </div>
          </div>
        </div>
      )}
      {id &&
        !template &&
        isWorkspaceActive &&
        corrections.some((c) => c.status === "OPEN") && (
          <div className="no-print fixed right-6 bottom-20 z-40">
            <button
              className="rounded-full border bg-white px-4 py-2 shadow-xl"
              onClick={() => setShowTray((v) => !v)}
            >
              📝 Corrections (
              {corrections.filter((c) => c.status === "OPEN").length})
            </button>
            {showTray && (
              <div className="absolute right-0 bottom-12 w-[380px] max-h-[60vh] overflow-auto rounded-xl border bg-white p-3 shadow-xl">
                <div className="font-semibold">Correction Review</div>
                {corrections
                  .filter((c) => c.status === "OPEN")
                  .map((c) => (
                    <div className="my-2 rounded border p-2" key={c.id}>
                      <b className="text-xs">{c.fieldKey}</b>
                      <p className="text-sm">{c.message}</p>
                      <p className="text-xs">
                        Old value:{" "}
                        {typeof c.oldValue === "string"
                          ? c.oldValue
                          : JSON.stringify(c.oldValue ?? "")}
                      </p>
                      {!readOnly &&
                        permission(c.fieldKey) &&
                        [
                          "UNDER_CHANGE_UPDATE",
                          "UNDER_CORRECTION_UPDATE",
                        ].includes(status) && (
                          <button
                            className="mt-1 rounded bg-emerald-600 px-3 py-1 text-white disabled:opacity-50"
                            disabled={busy || dirty}
                            onClick={() => resolve(c)}
                          >
                            ✓ Mark Resolved
                          </button>
                        )}
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
    </>
  );
}
