import {
  ENVIRONMENTAL_SAMPLE_FIELDS,
  type EnvironmentalValues,
} from "./environmentalReportFormWorkflow";
export function validateEnvironmentalSubmission(
  values: EnvironmentalValues,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!values.client.trim()) errors.client = "Required";
  if (!values.dateSent) errors.dateSent = "Required";
  if (!values.samples.length) errors.samples = "Add at least one sample";
  for (const row of values.samples)
    for (const field of ENVIRONMENTAL_SAMPLE_FIELDS)
      if (!row[field].trim()) errors[`samples:${row.id}:${field}`] = "Required";
  return errors;
}
