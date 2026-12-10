// USP 61: shared read-only Form / Report / Attachments viewer.
import {
  SystemSuitabilityViewer,
  type SuitabilityViewProps,
} from "./SystemSuitability60ReportForm";
import { USP61 } from "./SystemSuitability61ReportForm";
export type ReportViewProps = SuitabilityViewProps;
export default function SystemSuitability61ReportFormView(
  props: ReportViewProps,
) {
  return <SystemSuitabilityViewer {...props} template={USP61} />;
}
