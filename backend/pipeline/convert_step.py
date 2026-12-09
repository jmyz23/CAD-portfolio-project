"""Convert a STEP assembly into a GLB scene and a compact JSON manifest."""

import argparse
import json
import sys
from pathlib import Path

import cascadio  # noqa: F401 -- registers STEP loading support with trimesh
import numpy as np
import trimesh


def _identifier(name: str, used: set[str]) -> str:
    base = name.strip() or "part"
    candidate, suffix = base, 2
    while candidate in used:
        candidate = f"{base}_{suffix}"
        suffix += 1
    used.add(candidate)
    return candidate


def convert(input_path: Path, glb_path: Path, manifest_path: Path) -> dict:
    if not input_path.exists():
        raise ValueError(f"Input file does not exist: {input_path}")
    if not input_path.is_file() or input_path.stat().st_size == 0:
        raise ValueError(f"Input file is empty or not a regular file: {input_path}")
    try:
        loaded = trimesh.load(str(input_path), force="scene")
    except Exception as exc:
        raise ValueError(f"Could not load STEP input {input_path}: {exc}") from exc
    if isinstance(loaded, trimesh.Trimesh):
        scene = trimesh.Scene()
        scene.add_geometry(loaded, geom_name="part", node_name="part")
    elif isinstance(loaded, trimesh.Scene):
        scene = loaded
    else:
        raise ValueError(f"Input did not produce a mesh scene: {input_path}")
    if not scene.geometry:
        raise ValueError(f"Input contains no mesh geometry: {input_path}")

    parts, used, transformed = [], set(), []
    for node_name in sorted(scene.graph.nodes_geometry):
        transform, geometry_name = scene.graph[node_name]
        mesh = scene.geometry[geometry_name]
        if not isinstance(mesh, trimesh.Trimesh) or len(mesh.vertices) == 0:
            continue
        identifier = _identifier(str(node_name), used)
        vertices = trimesh.transform_points(mesh.vertices, transform)
        bounds = np.vstack((vertices.min(axis=0), vertices.max(axis=0)))
        centroid = vertices.mean(axis=0)
        transformed.append(vertices)
        parts.append({"id": identifier, "name": str(node_name), "bounding_box": {"min": bounds[0].tolist(), "max": bounds[1].tolist()}, "centroid": centroid.tolist(), "_vertices": vertices})
    if not parts:
        raise ValueError(f"Input contains no usable mesh geometry: {input_path}")

    all_vertices = np.concatenate(transformed)
    assembly_centroid = all_vertices.mean(axis=0)
    manifest_parts = []
    for part in parts:
        delta = np.asarray(part["centroid"]) - assembly_centroid
        magnitude = np.linalg.norm(delta)
        part["explode_vector"] = (delta / magnitude).tolist() if magnitude >= 1e-8 else [0.0, 0.0, 0.0]
        part.pop("_vertices")
        manifest_parts.append(part)
    # Rename graph nodes to deterministic manifest IDs while preserving separate geometry.
    for part, node_name in zip(manifest_parts, sorted(scene.graph.nodes_geometry)):
        transform, geometry_name = scene.graph[node_name]
        if part["id"] != node_name:
            scene.graph.update(frame_from=scene.graph.base_frame, frame_to=part["id"], matrix=transform, geometry=geometry_name)
            scene.graph.transforms.remove_node(node_name)

    glb_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    scene.export(str(glb_path), file_type="glb")
    result = {"part_count": len(manifest_parts), "bounding_box": {"min": all_vertices.min(axis=0).tolist(), "max": all_vertices.max(axis=0).tolist()}, "centroid": assembly_centroid.tolist(), "parts": manifest_parts}
    manifest_path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--glb", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    args = parser.parse_args()
    try:
        convert(args.input, args.glb, args.manifest)
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
