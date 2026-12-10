// USP 61: editable report, local types, template and printable layout.
import { api } from "../../lib/api";
import { SystemSuitabilityEditor } from "./SystemSuitability60ReportForm";
export { SystemSuitabilitySheet } from "./SystemSuitability60ReportForm";
export type { SheetHeader, SheetProps } from "./SystemSuitability60ReportForm";

export type UspChapter = "USP_60" | "USP_61" | "USP_62";
export type SuitabilityResult = "PASS" | "FAIL";
export type OrganismRow = {
  key: string;
  microorganism: string;
  sampleDilution: string;
  inoculumLevel: string;
  positiveControl: string;
  negativeControl: string;
  result: string;
};
export type SourceReport = {
  id: string;
  formNumber: string;
  reportNumber: string | null;
  formType: string;
  reportType: string | null;
  status: string;
  clientCode: string | null;
  client: string | null;
  description: string | null;
  lotNo: string | null;
};
export type SuitabilityFields = {
  testReference: string;
  testSopNo: string;
  dateTested: string | null;
  dateCompleted: string | null;
  result: SuitabilityResult | null;
  organisms: OrganismRow[];
  comments: string;
};
export type SuitabilityReport = SuitabilityFields & {
  id: string;
  formNumber: string;
  reportNumber: string | null;
  parentReportId: string;
  sourceFormNumber: string;
  sourceReportNumber: string | null;
  chapter: UspChapter;
  client: string | null;
  clientCode: string | null;
  description: string | null;
  lotNo: string | null;
  status: string;
  version: number;
  lockedAt?: string | null;
  testedBy: string | null;
  testedDate: string | null;
  reviewedBy: string | null;
  reviewedDate: string | null;
};
export type ChapterTemplate = {
  chapter: UspChapter;
  title: string;
  testReference: string;
  sop: string;
  organisms: readonly {
    key: string;
    microorganism: string;
    inhibitoryControl?: boolean;
  }[];
};
export const blankRows = (template: ChapterTemplate): OrganismRow[] =>
  template.organisms.map(({ key, microorganism }) => ({
    key,
    microorganism,
    sampleDilution: "1:10",
    inoculumLevel: "≤100 CFU",
    positiveControl: "",
    negativeControl: "",
    result: "",
  }));
export const chapterNumber = (c: UspChapter) => c.slice(4);
export const inputDate = (value: string | null | undefined) =>
  value?.slice(0, 10) ?? "";
export function displayDate(value: string | null | undefined) {
  const d = inputDate(value);
  return d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : "";
}

export const USP61: ChapterTemplate = {
  chapter: "USP_61",
  title: "System Suitability Report <61>",
  testReference: "USP <61> / <62>",
  sop: "OM 22E",
  organisms: [
    { key: "S_AUR", microorganism: "Staphylococcus aureus" },
    { key: "P_AER", microorganism: "Pseudomonas aeruginosa" },
    { key: "B_SUB", microorganism: "Bacillus subtilis" },
    { key: "A_NIG", microorganism: "Aspergillus niger" },
    { key: "C_ALB", microorganism: "Candida albicans" },
  ],
};

const BASE = "/reports/system-suitability";
export const createSuitability = (
  sourceReportId: string,
  chapter: UspChapter,
  requestId: string,
  fields: SuitabilityFields,
) =>
  api<SuitabilityReport>(BASE, {
    method: "POST",
    body: JSON.stringify({ sourceReportId, chapter, requestId, ...fields }),
  });
export const updateSuitability = (
  id: string,
  expectedVersion: number,
  fields: SuitabilityFields,
) =>
  api<SuitabilityReport>(`${BASE}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ expectedVersion, ...fields }),
  });

export type ReportFormProps = {
  source?: SourceReport;
  report?: SuitabilityReport;
};
export default function SystemSuitability61ReportForm(props: ReportFormProps) {
  return <SystemSuitabilityEditor {...props} template={USP61} />;
}
