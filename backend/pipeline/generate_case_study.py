"""Generate a schema-validated, local-first assembly case study from a manifest."""

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


GEMINI_RETRY_ATTEMPTS = 3
GEMINI_RETRY_BASE_DELAY_SECONDS = 0.5


def _http_status(exc: Exception) -> int | None:
    """Extract common status-code forms used by google-genai API exceptions."""
    for value in (
        getattr(exc, "code", None),
        getattr(exc, "status_code", None),
        getattr(getattr(exc, "response", None), "status_code", None),
    ):
        try:
            if value is not None:
                return int(value)
        except (TypeError, ValueError):
            continue
    message = str(exc)
    for code in (429, 503):
        if str(code) in message:
            return code
    return None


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
    parts: list[CaseStudyPart] = Field(min_length=1)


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


def _generate_case_study(
    assembly_id: str,
    manifest: dict[str, Any],
    context_notes: str,
    provider: str,
    model: str,
) -> dict[str, Any]:
    """Single swappable provider adapter; local deterministic output remains default."""
    if provider == "fallback":
        return _deterministic_fallback(assembly_id, manifest, context_notes)
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        print("Warning: GEMINI_API_KEY is missing; using deterministic case-study fallback.", file=sys.stderr)
        return _deterministic_fallback(assembly_id, manifest, context_notes)
    try:
        from google import genai
    except ImportError:
        print("Warning: google-genai is not installed; using deterministic case-study fallback.", file=sys.stderr)
        return _deterministic_fallback(assembly_id, manifest, context_notes)

    try:
        client = genai.Client(api_key=api_key)
        dimensions = [
            manifest["bounding_box"]["max"][axis] - manifest["bounding_box"]["min"][axis]
            for axis in range(3)
        ]
        assembly_name = str(manifest.get("assembly_name") or manifest.get("name") or assembly_id)
        prompt = (
            "Write a concise, evidence-based engineering case study using only the supplied metadata and notes. "
            "Do not infer materials, tolerances, loads, or manufacturing processes that are not stated. "
            "Include every listed part exactly once and copy each part id exactly into partId.\n"
            f"Assembly id: {assembly_id}\nAssembly name: {assembly_name}\n"
            f"Overall dimensions: {dimensions}\nOverall centroid: {manifest['centroid']}\n"
            f"Overall bounding box: {manifest['bounding_box']}\nContext notes: {context_notes or '(none)'}\n"
            f"Parts: {json.dumps([{key: part[key] for key in ('id', 'name', 'bounding_box', 'centroid', 'explode_vector')} for part in manifest['parts']], separators=(',', ':'))}"
        )
        for attempt in range(GEMINI_RETRY_ATTEMPTS):
            try:
                response = client.models.generate_content(
                    model=model,
                    contents=prompt,
                    config={
                        "response_mime_type": "application/json",
                        "response_json_schema": CaseStudy.model_json_schema(),
                    },
                )
                break
            except Exception as exc:
                if _http_status(exc) not in {429, 503} or attempt + 1 >= GEMINI_RETRY_ATTEMPTS:
                    raise
                delay = GEMINI_RETRY_BASE_DELAY_SECONDS * (2**attempt)
                print(
                    f"Warning: Gemini returned HTTP {_http_status(exc)}; retrying in {delay:.1f}s "
                    f"(attempt {attempt + 2}/{GEMINI_RETRY_ATTEMPTS}).",
                    file=sys.stderr,
                )
                time.sleep(delay)
        if not response.text:
            raise ValueError("Gemini returned an empty case study")
        return json.loads(response.text)
    except Exception as exc:
        print(f"Warning: Gemini generation failed ({exc}); using deterministic case-study fallback.", file=sys.stderr)
        return _deterministic_fallback(assembly_id, manifest, context_notes)


def _validate_case_study(
    generated: dict[str, Any],
    assembly_id: str,
    expected_ids: list[str],
) -> CaseStudy:
    case_study = CaseStudy.model_validate(generated)
    if case_study.assemblyId != assembly_id:
        raise ValueError(f"Generated assemblyId {case_study.assemblyId!r} does not match {assembly_id!r}")

    actual_ids = [part.partId for part in case_study.parts]
    duplicates = sorted({part_id for part_id in actual_ids if actual_ids.count(part_id) > 1})
    expected_set, actual_set = set(expected_ids), set(actual_ids)
    missing = sorted(expected_set - actual_set)
    unexpected = sorted(actual_set - expected_set)
    if duplicates or missing or unexpected or len(actual_ids) != len(expected_ids):
        raise ValueError(
            "Generated partIds do not match the manifest "
            f"(missing={missing}, unexpected={unexpected}, duplicates={duplicates})"
        )

    parts_by_id = {part.partId: part for part in case_study.parts}
    return case_study.model_copy(update={"parts": [parts_by_id[part_id] for part_id in expected_ids]})


def generate(
    manifest_path: Path,
    context_notes: str = "",
    provider: str | None = None,
    model: str | None = None,
) -> Path:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or not isinstance(manifest.get("parts"), list):
        raise ValueError("Manifest must be an object containing a parts array")
    for index, part in enumerate(manifest["parts"]):
        if not isinstance(part, dict):
            raise ValueError(f"Manifest part at index {index} must be an object")
        for key in ("id", "name", "bounding_box", "centroid", "explode_vector"):
            if key not in part:
                raise ValueError(f"Manifest part is missing required field: {key}")
        if not isinstance(part["id"], str) or not part["id"]:
            raise ValueError(f"Manifest part at index {index} must have a non-empty string id")
    assembly_id = re.sub(r"[^A-Za-z0-9_-]+", "_", manifest_path.stem).strip("_")
    selected_provider = (provider or os.getenv("CASE_STUDY_PROVIDER", "fallback")).lower()
    if selected_provider not in {"fallback", "gemini"}:
        raise ValueError("Provider must be 'fallback' or 'gemini'")
    selected_model = model or os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
    expected_ids = [part["id"] for part in manifest["parts"]]
    if len(set(expected_ids)) != len(expected_ids):
        raise ValueError("Manifest part IDs must be unique")
    generated = _generate_case_study(assembly_id, manifest, context_notes, selected_provider, selected_model)
    try:
        case_study = _validate_case_study(generated, assembly_id, expected_ids)
    except Exception as exc:
        if selected_provider != "gemini":
            raise
        print(f"Warning: Gemini response failed schema/manifest validation ({exc}); using deterministic fallback.", file=sys.stderr)
        case_study = _validate_case_study(
            _deterministic_fallback(assembly_id, manifest, context_notes),
            assembly_id,
            expected_ids,
        )

    repo_root = Path(__file__).resolve().parents[2]
    output = repo_root / "frontend" / "public" / "models" / f"{case_study.assemblyId}.case-study.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(case_study.model_dump_json(indent=2) + "\n", encoding="utf-8")
    return output


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="Path to the assembly manifest JSON")
    parser.add_argument("--context-notes", default="", help="Optional design or project context")
    parser.add_argument("--provider", choices=("fallback", "gemini"), default=os.getenv("CASE_STUDY_PROVIDER", "fallback"), help="Generation provider (default: fallback; Gemini requires GEMINI_API_KEY)")
    parser.add_argument("--model", default=os.getenv("GEMINI_MODEL", "gemini-3.8-flash"), help="Gemini model id (default: gemini-3.8-flash)")
    args = parser.parse_args()
    try:
        print(generate(args.manifest, args.context_notes, args.provider, args.model))
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
