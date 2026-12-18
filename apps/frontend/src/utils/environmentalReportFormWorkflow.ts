import {
  STERILITY_STATUS_TRANSITIONS,
  STERILITY_STATUS_COLORS,
  type SterilityReportStatus,
  type Role,
} from "./SterilityReportFormWorkflow";
export type EnvironmentalReportStatus = SterilityReportStatus;
export const ENVIRONMENTAL_STATUS_TRANSITIONS = STERILITY_STATUS_TRANSITIONS;
export const ENVIRONMENTAL_STATUS_COLORS = STERILITY_STATUS_COLORS;
export const ENVIRONMENTAL_SAMPLE_FIELDS = [
  "sampleIdentification",
  "sampleType",
  "sampleSiteDescription",
] as const;
export type SampleField = (typeof ENVIRONMENTAL_SAMPLE_FIELDS)[number];
export type EnvironmentalSample = { id: string } & Record<SampleField, string>;
export type EnvironmentalValues = {
  client: string;
  dateSent: string;
  dateTested: string;
  samples: EnvironmentalSample[];
  comments: string;
};
export type EnvironmentalCorrection = {
  id: string;
  fieldKey: string;
  message: string;
  status: "OPEN" | "RESOLVED";
  oldValue?: unknown;
  resolvedAt?: string;
  recipientSide?: string;
};
export function canEditEnvironmentalField(
  role: Role | undefined,
  status: string,
  key: string,
  corrections: EnvironmentalCorrection[] = [],
) {
  if (
    !role ||
    !ENVIRONMENTAL_STATUS_TRANSITIONS[
      status as EnvironmentalReportStatus
    ]?.canEdit.includes(role)
  )
    return false;
  const base = key.split(":")[0];
  const fields =
    role === "CLIENT"
      ? ["client", "dateSent", "samples", "comments"]
      : role === "MICRO" || role === "MC"
        ? ["dateTested"]
        : role === "ADMIN" || role === "SYSTEMADMIN"
          ? ["client", "dateSent", "dateTested", "samples", "comments"]
          : [];
  return (
    fields.includes(base) &&
    (!["UNDER_CHANGE_UPDATE", "UNDER_CORRECTION_UPDATE"].includes(status) ||
      corrections.some(
        (c) =>
          c.status === "OPEN" &&
          (c.fieldKey === key || key.startsWith(c.fieldKey + ":")),
      ))
  );
}
export function canShowEnvironmentalUpdateButton(
  role: Role | undefined,
  status: string,
) {
  if (!role) return false;
  const rule =
    ENVIRONMENTAL_STATUS_TRANSITIONS[status as EnvironmentalReportStatus];
  if (!rule) return false;
  if (status === "SUBMITTED_BY_CLIENT")
    return ["MICRO", "MC", "SYSTEMADMIN"].includes(role);
  if (["CHANGE_REQUESTED", "CORRECTION_REQUESTED"].includes(status))
    return ["ADMIN", "QA", "SYSTEMADMIN"].includes(role);
  if (["UNDER_CHANGE_UPDATE", "UNDER_CORRECTION_UPDATE"].includes(status))
    return ["CLIENT", "MICRO", "MC", "ADMIN", "SYSTEMADMIN"].includes(role);
  return (
    rule.canEdit.includes(role) &&
    ["DRAFT", "UNDER_DRAFT_REVIEW", "UNDER_TESTING_REVIEW"].includes(status)
  );
}
export function newSample(): EnvironmentalSample {
  return {
    id: crypto.randomUUID(),
    sampleIdentification: "",
    sampleType: "",
    sampleSiteDescription: "",
  };
}
export function dateValue(v: unknown) {
  const s = String(v ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "";
}
export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function toEnvironmentalValues(r: any): EnvironmentalValues {
  return {
    client: String(r?.client ?? ""),
    dateSent: dateValue(r?.dateSent),
    dateTested: dateValue(r?.dateTested),
    samples: Array.isArray(r?.samples)
      ? r.samples
      : Array.isArray(r?.environmentalSamples)
        ? r.environmentalSamples
        : [],
    comments: String(r?.comments ?? ""),
  };
}
export function environmentalValue(
  v: EnvironmentalValues,
  key: string,
): unknown {
  if (key === "samples") return v.samples;
  if (key.startsWith("samples:")) {
    const [, id, f] = key.split(":");
    const row = v.samples.find((r) => r.id === id);
    return f ? row?.[f as SampleField] : row;
  }
  return v[key as keyof EnvironmentalValues];
}
