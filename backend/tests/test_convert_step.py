import json
import importlib.util
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import numpy as np
import trimesh

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "backend/pipeline/convert_step.py"
SPEC = importlib.util.spec_from_file_location("convert_step", SCRIPT)
convert_step = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(convert_step)
convert = convert_step.convert


def make_scene():
    scene = trimesh.Scene()
    # Two equal boxes on opposite sides make the center box coincide with the
    # assembly centroid. Each mesh stays independently addressable in GLB.
    for name, x in (("left", -4.0), ("center", 0.0), ("right", 4.0)):
        mesh = trimesh.creation.box(extents=[2, 2, 2])
        transform = trimesh.transformations.translation_matrix([x, 0, 0])
        scene.add_geometry(mesh, geom_name=f"{name}_mesh", node_name=name, transform=transform)
    return scene


def test_multimesh_scene_exports_glb_and_manifest(tmp_path):
    source = tmp_path / "assembly.step"
    source.write_text("mock STEP", encoding="utf-8")
    glb = tmp_path / "nested" / "models" / "assembly.glb"
    manifest_file = tmp_path / "nested" / "data" / "assembly.json"

    with patch.object(convert_step.trimesh, "load", return_value=make_scene()):
        manifest = convert(source, glb, manifest_file)

    assert glb.is_file() and manifest_file.is_file()
    exported = trimesh.load(glb, force="scene")
    assert isinstance(exported, trimesh.Scene)
    assert len(exported.geometry) == 3
    assert len(exported.graph.nodes_geometry) == 3

    data = json.loads(manifest_file.read_text(encoding="utf-8"))
    assert data == manifest
    assert set(data) == {"part_count", "bounding_box", "centroid", "parts"}
    assert data["part_count"] == 3
    assert data["bounding_box"] == {"min": [-5.0, -1.0, -1.0], "max": [5.0, 1.0, 1.0]}
    np.testing.assert_allclose(data["centroid"], [0, 0, 0], atol=1e-8)
    assert len(data["parts"]) == 3

    by_name = {part["name"]: part for part in data["parts"]}
    for name in ("left", "center", "right"):
        part = by_name[name]
        assert set(part) == {"id", "name", "bounding_box", "centroid", "explode_vector"}
        assert part["id"] in exported.graph.nodes_geometry
        assert set(part["bounding_box"]) == {"min", "max"}
        assert len(part["bounding_box"]["min"]) == len(part["bounding_box"]["max"]) == 3
        assert len(part["centroid"]) == len(part["explode_vector"]) == 3

    np.testing.assert_allclose(by_name["left"]["centroid"], [-4, 0, 0])
    np.testing.assert_allclose(by_name["left"]["bounding_box"]["min"], [-5, -1, -1])
    np.testing.assert_allclose(by_name["right"]["bounding_box"]["max"], [5, 1, 1])
    for name, expected in (("left", [-1, 0, 0]), ("right", [1, 0, 0])):
        vector = np.asarray(by_name[name]["explode_vector"])
        assert np.dot(vector, np.asarray(by_name[name]["centroid"]) - data["centroid"]) > 0
        np.testing.assert_allclose(np.linalg.norm(vector), 1.0)
        np.testing.assert_allclose(vector, expected)
    assert by_name["center"]["explode_vector"] == [0.0, 0.0, 0.0]


def run_cli(tmp_path, input_path):
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--input", str(input_path),
         "--glb", str(tmp_path / "out.glb"), "--manifest", str(tmp_path / "out.json")],
        cwd=REPO, capture_output=True, text=True, check=False,
    )


def test_missing_input_fails(tmp_path):
    result = run_cli(tmp_path, tmp_path / "missing.step")
    assert result.returncode != 0
    assert "error" in result.stderr.lower()


def test_empty_input_fails(tmp_path):
    source = tmp_path / "empty.step"
    source.touch()
    result = run_cli(tmp_path, source)
    assert result.returncode != 0
    assert "error" in result.stderr.lower()


def test_invalid_input_fails(tmp_path):
    source = tmp_path / "invalid.step"
    source.write_text("not a valid STEP model", encoding="utf-8")
    result = run_cli(tmp_path, source)
    assert result.returncode != 0
    assert "error" in result.stderr.lower()
