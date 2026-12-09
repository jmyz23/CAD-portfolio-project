"""Generate a schema-validated, local-first assembly case study from a manifest."""

import argparse
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class CaseStudyPart(BaseModel):
    model_config = ConfigDict(extra="forbid")
    partId: str = Field(min_length=1)
    role: str = Field(min_length=1)
    designNotes: str = Field(min_length=1)
    assemblyNote: str = Field(min_length=1)


class CaseStudy(BaseModel):
    model_config = ConfigDict(extra="forbid")
    assemblyId: str = Field(min_length=1)
    title: str = Field(min_length=1)
    summary: str = Field(min_length=1)
    designIntent: str = Field(min_length=1)
    manufacturingAndFit: str = Field(min_length=1)
    explodeNotes: str = Field(min_length=1)
    parts: list[CaseStudyPart]


def _deterministic_fallback(assembly_id: str, manifest: dict[str, Any], context_notes: str) -> dict[str, Any]:
    parts = manifest.get("parts", [])
    names = [str(part.get("name") or part["id"]) for part in parts]
    title = assembly_id.replace("_", " ").replace("-", " ").title()
    context = f" Context: {context_notes.strip()}" if context_notes.strip() else ""
    return {
        "assemblyId": assembly_id,
        "title": title,
        "summary": f"A {len(parts)}-part assembly comprising {', '.join(names)}.{context}",
        "designIntent": "The component layout organizes the assembly around its shared envelope while keeping each part independently identifiable for inspection and iteration.",
        "manufacturingAndFit": "Use the manifest bounding boxes and centroids as a first-pass packaging reference. Confirm interfaces, clearances, tolerances, and material choices against the authoritative CAD model before manufacture.",
        "explodeNotes": "The exploded view separates components along their manifest-derived outward vectors to clarify the assembly relationship; the directions are visualization aids, not assembly trajectories.",
        "parts": [
            {
                "partId": str(part["id"]),
                "role": f"Assembly component: {part.get('name') or part['id']}.",
                "designNotes": f"Bounding box {part['bounding_box']['min']} to {part['bounding_box']['max']}; centroid {part['centroid']}; outward explode vector {part['explode_vector']}.",
                "assemblyNote": "Review this component's mating faces and clearance with adjacent parts in the source CAD assembly.",
            }
            for part in parts
        ],
    }


def _generate_case_study(assembly_id: str, manifest: dict[str, Any], context_notes: str) -> dict[str, Any]:
    """Single swappable provider adapter; deterministic local generation is the default."""
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return _deterministic_fallback(assembly_id, manifest, context_notes)
    try:
        from google import genai
    except ImportError:
        return _deterministic_fallback(assembly_id, manifest, context_notes)

    try:
        client = genai.Client(api_key=api_key)
        prompt = (
            "Write a concise engineering case study. Use only the supplied manifest and notes; "
            "do not invent materials, tolerances, or manufacturing facts. Return every part exactly once, "
            "using its manifest id as partId.\n"
            f"Assembly id: {assembly_id}\nContext notes: {context_notes or '(none)'}\n"
            f"Manifest: {json.dumps(manifest, separators=(',', ':'))}"
        )
        response = client.models.generate_content(
            model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
            contents=prompt,
            config={"response_mime_type": "application/json", "response_schema": CaseStudy},
        )
        if not response.text:
            raise ValueError("Gemini returned an empty case study")
        return json.loads(response.text)
    except Exception:
        return _deterministic_fallback(assembly_id, manifest, context_notes)


def generate(manifest_path: Path, context_notes: str = "") -> Path:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or not isinstance(manifest.get("parts"), list):
        raise ValueError("Manifest must be an object containing a parts array")
    for part in manifest["parts"]:
        for key in ("id", "name", "bounding_box", "centroid", "explode_vector"):
            if key not in part:
                raise ValueError(f"Manifest part is missing required field: {key}")
    assembly_id = re.sub(r"[^A-Za-z0-9_-]+", "_", manifest_path.stem).strip("_")
    generated = _generate_case_study(assembly_id, manifest, context_notes)
    case_study = CaseStudy.model_validate(generated)
    expected_ids = [str(part["id"]) for part in manifest["parts"]]
    actual_ids = [part.partId for part in case_study.parts]
    if actual_ids != expected_ids:
        raise ValueError("Case study partIds must match manifest part IDs in order, exactly once")

    repo_root = Path(__file__).resolve().parents[2]
    output = repo_root / "frontend" / "public" / "models" / f"{case_study.assemblyId}.case-study.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(case_study.model_dump_json(indent=2) + "\n", encoding="utf-8")
    return output


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="Path to the assembly manifest JSON")
    parser.add_argument("--context-notes", default="", help="Optional design or project context")
    args = parser.parse_args()
    try:
        print(generate(args.manifest, args.context_notes))
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
