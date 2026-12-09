import importlib.util
import json
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest.mock import Mock, patch

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "pipeline" / "generate_case_study.py"
SPEC = importlib.util.spec_from_file_location("generate_case_study", SCRIPT)
generator = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(generator)


def make_manifest():
    def part(part_id):
        return {
            "id": part_id,
            "name": part_id.title(),
            "bounding_box": {"min": [0, 0, 0], "max": [1, 1, 1]},
            "centroid": [0.5, 0.5, 0.5],
            "explode_vector": [0, 0, 0],
        }

    return {
        "bounding_box": {"min": [0, 0, 0], "max": [1, 1, 1]},
        "centroid": [0.5, 0.5, 0.5],
        "parts": [part("plate"), part("pin")],
    }


def make_case_study(part_ids=("plate", "pin")):
    return {
        "assemblyId": "demo",
        "title": "Demo Assembly",
        "summary": "A test assembly.",
        "designIntent": "Test design intent.",
        "manufacturingAndFit": "Test manufacturing notes.",
        "explodeNotes": "Test exploded-view notes.",
        "parts": [
            {
                "partId": part_id,
                "role": f"{part_id} role.",
                "designNotes": f"{part_id} design notes.",
                "assemblyNote": f"{part_id} assembly notes.",
            }
            for part_id in part_ids
        ],
    }


def mock_genai(client):
    genai = ModuleType("google.genai")
    genai.Client = Mock(return_value=client)
    google = ModuleType("google")
    google.genai = genai
    return {"google": google, "google.genai": genai}, genai


def test_gemini_uses_structured_case_study_schema():
    client = SimpleNamespace(
        models=SimpleNamespace(
            generate_content=Mock(return_value=SimpleNamespace(text=json.dumps(make_case_study())))
        )
    )
    modules, genai = mock_genai(client)
    with patch.dict(sys.modules, modules), patch.dict(generator.os.environ, {"GEMINI_API_KEY": "test-key"}):
        result = generator._generate_case_study("demo", make_manifest(), "", "gemini", "test-model")

    genai.Client.assert_called_once_with(api_key="test-key")
    call = client.models.generate_content.call_args.kwargs
    assert call["model"] == "test-model"
    assert call["config"] == {
        "response_mime_type": "application/json",
        "response_json_schema": generator.CaseStudy.model_json_schema(),
    }
    assert all(part["id"] in call["contents"] for part in make_manifest()["parts"])
    assert generator.CaseStudy.model_validate(result)


@pytest.mark.parametrize("first_status", [429, 503])
def test_gemini_retries_rate_limit_and_service_unavailable(first_status):
    class HttpError(Exception):
        def __init__(self, status_code):
            super().__init__(f"HTTP {status_code}")
            self.status_code = status_code

    generate_content = Mock(
        side_effect=[
            HttpError(first_status),
            HttpError(503 if first_status == 429 else 429),
            SimpleNamespace(text=json.dumps(make_case_study())),
        ]
    )
    client = SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    modules, _ = mock_genai(client)
    with (
        patch.dict(sys.modules, modules),
        patch.dict(generator.os.environ, {"GEMINI_API_KEY": "test-key"}),
        patch.object(generator.time, "sleep") as sleep,
    ):
        result = generator._generate_case_study("demo", make_manifest(), "", "gemini", "test-model")

    assert generator.CaseStudy.model_validate(result)
    assert generate_content.call_count == 3
    assert [call.args[0] for call in sleep.call_args_list] == [0.5, 1.0]


def test_gemini_failure_uses_deterministic_fallback():
    client = SimpleNamespace(models=SimpleNamespace(generate_content=Mock(side_effect=RuntimeError("offline"))))
    modules, _ = mock_genai(client)
    manifest = make_manifest()
    with patch.dict(sys.modules, modules), patch.dict(generator.os.environ, {"GEMINI_API_KEY": "test-key"}):
        result = generator._generate_case_study("demo", manifest, "", "gemini", "test-model")

    assert result == generator._deterministic_fallback("demo", manifest, "")


def test_fallback_provider_is_deterministic():
    manifest = make_manifest()
    first = generator._generate_case_study("demo", manifest, "design context", "fallback", "unused")
    second = generator._generate_case_study("demo", manifest, "design context", "fallback", "unused")

    assert first == second == generator._deterministic_fallback("demo", manifest, "design context")


def test_case_study_part_ids_match_manifest_and_are_ordered_by_manifest():
    generated = make_case_study(("pin", "plate"))

    result = generator._validate_case_study(generated, "demo", ["plate", "pin"])

    assert [part.partId for part in result.parts] == ["plate", "pin"]


@pytest.mark.parametrize(
    "part_ids",
    [
        ("plate",),
        ("plate", "plate"),
        ("plate", "unknown"),
    ],
)
def test_case_study_rejects_missing_duplicate_or_unexpected_part_ids(part_ids):
    with pytest.raises(ValueError, match="partIds do not match"):
        generator._validate_case_study(make_case_study(part_ids), "demo", ["plate", "pin"])
