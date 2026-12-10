// USP 62: shared read-only Form / Report / Attachments viewer.
import {
  SystemSuitabilityViewer,
  type SuitabilityViewProps,
} from "./SystemSuitability60ReportForm";
import { USP62 } from "./SystemSuitability62ReportForm";
export type ReportViewProps = SuitabilityViewProps;
export default function SystemSuitability62ReportFormView(
  props: ReportViewProps,
) {
  return <SystemSuitabilityViewer {...props} template={USP62} />;
}
