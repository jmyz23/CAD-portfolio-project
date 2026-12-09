export type CaseStudyPart = {
  partId: string;
  role: string;
  designNotes: string;
  assemblyNote: string;
};

export type CaseStudy = {
  assemblyId: string;
  title: string;
  summary: string;
  designIntent: string;
  manufacturingAndFit: string;
  explodeNotes: string;
  parts: CaseStudyPart[];
};
