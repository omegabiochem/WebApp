export interface EnvironmentalSampleDTO {
  id: string;
  sampleIdentification: string;
  sampleType: string;
  sampleSiteDescription: string;
}
export interface EnvironmentalReportDTO {
  id: string;
  formType: "ENVIRONMENTAL";
  formNumber: string;
  reportNumber?: string | null;
  clientCode?: string | null;
  client?: string | null;
  dateSent?: string | null;
  dateTested?: string | null;
  samples: EnvironmentalSampleDTO[];
  comments?: string | null;
  status: string;
  version: number;
}
