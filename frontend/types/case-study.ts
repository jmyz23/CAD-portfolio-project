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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => key in value);
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Case study field "${field}" must be a non-empty string`);
  }
  return value;
}

export function parseCaseStudy(
  value: unknown,
  expectedAssemblyId: string,
  expectedPartIds: string[],
): CaseStudy {
  if (!isRecord(value)) {
    throw new Error("Case study must be an object");
  }
  const fields = ["assemblyId", "title", "summary", "designIntent", "manufacturingAndFit", "explodeNotes", "parts"];
  if (!hasExactKeys(value, fields)) {
    throw new Error("Case study fields do not match the supported schema");
  }

  const assemblyId = requiredText(value.assemblyId, "assemblyId");
  if (assemblyId !== expectedAssemblyId) {
    throw new Error(`Case study assemblyId "${assemblyId}" does not match "${expectedAssemblyId}"`);
  }
  const title = requiredText(value.title, "title");
  const summary = requiredText(value.summary, "summary");
  const designIntent = requiredText(value.designIntent, "designIntent");
  const manufacturingAndFit = requiredText(value.manufacturingAndFit, "manufacturingAndFit");
  const explodeNotes = requiredText(value.explodeNotes, "explodeNotes");
  if (!Array.isArray(value.parts) || value.parts.length === 0) {
    throw new Error("Case study must include at least one part");
  }
  if (expectedPartIds.some((id) => !id) || new Set(expectedPartIds).size !== expectedPartIds.length) {
    throw new Error("Manifest part IDs must be unique non-empty strings");
  }

  const partsById = new Map<string, CaseStudyPart>();
  for (const rawPart of value.parts) {
    if (!isRecord(rawPart) || !hasExactKeys(rawPart, ["partId", "role", "designNotes", "assemblyNote"])) {
      throw new Error("Case study part fields do not match the supported schema");
    }
    const partId = requiredText(rawPart.partId, "partId");
    if (partsById.has(partId)) {
      throw new Error(`Case study contains duplicate partId "${partId}"`);
    }
    partsById.set(partId, {
      partId,
      role: requiredText(rawPart.role, "role"),
      designNotes: requiredText(rawPart.designNotes, "designNotes"),
      assemblyNote: requiredText(rawPart.assemblyNote, "assemblyNote"),
    });
  }

  const expectedIds = new Set(expectedPartIds);
  const actualIds = new Set(partsById.keys());
  const missing = expectedPartIds.filter((id) => !actualIds.has(id));
  const unexpected = [...actualIds].filter((id) => !expectedIds.has(id));
  if (missing.length || unexpected.length || actualIds.size !== expectedIds.size) {
    throw new Error(`Case study partIds do not match manifest (missing: ${missing.join(", ") || "none"}; unexpected: ${unexpected.join(", ") || "none"})`);
  }

  const orderedParts = expectedPartIds.map((id) => {
    const part = partsById.get(id);
    if (!part) {
      throw new Error(`Case study is missing manifest partId "${id}"`);
    }
    return part;
  });

  return {
    assemblyId,
    title,
    summary,
    designIntent,
    manufacturingAndFit,
    explodeNotes,
    parts: orderedParts,
  };
}
