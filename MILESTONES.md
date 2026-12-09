## Milestones

### Milestone 1A: Deterministic `.STEP` to `.GLB` + Manifest Pipeline
- Provide `backend/pipeline/convert_step.py` as a CLI accepting `--input`, `--glb`, and `--manifest`.
- Load `.STEP` files into a scene representation while keeping individual named meshes separate rather than merging into a single mesh.
- Compute overall assembly bounding box and centroid, plus per-part `id`, `name`, `bounding_box` (`min` and `max` `[x, y, z]`), `centroid`, and normalized `explode_vector` (`[0, 0, 0]` when coincident).
- Write `.GLB` and JSON manifest outputs, and exit non-zero with a clear error message on missing, empty, or invalid inputs.
- Support unit tests in `backend/tests/test_convert_step.py` runnable via `backend/.venv/bin/pytest`.

### Milestone 1B: Interactive 3D Assembly Viewer & System-Metallic UI
- Convert `.STEP` files into `.GLB` assets and JSON manifests (such as `frontend/public/models/demo.glb` and `demo.json`).
- Render multi-mesh `.GLB` assemblies in Next.js using React Three Fiber with orbit, pan, and zoom controls, lighting, part selection/inspection, and exploded-view offsets driven by manifest `explode_vector` data.
- Present a SolidWorks-style system-metallic interface with a feature tree, property inspector, and buildable Next.js frontend.

### Milestone 2: Multi-Assembly Support & Camera/Grid Framing
- Support multiple assemblies via `frontend/public/models/assemblies.json` and paired `.glb` / `.json` assets across different part counts, scales, and layouts.
- Switch active assemblies cleanly in the viewer while resetting selection and explode state and recomputing camera framing, clipping planes, and `OrbitControls` target around each assembly's `centroid` and `bounding_box`.
- Keep the reference grid horizontal on the `XZ` plane with smooth over-the-top vertical rotation without pole locking.

### Milestone 3: Schema-Enforced LLM Case Studies
- Define a single canonical `CaseStudy` schema (`assemblyId`, `title`, `summary`, `designIntent`, `manufacturingAndFit`, `explodeNotes`, and per-part entries keyed by `partId` with `role`, `designNotes`, and `assemblyNote`).
- Generate static `frontend/public/models/<id>.case-study.json` files ahead of time through a single model-agnostic generator adapter so providers or model tiers can be swapped without changing the schema or viewer.
- Display case-study content in the inspector and highlight or link part-specific notes when a part is selected, with safe fallbacks when a case study is absent.

### Milestone 4: CAD Navigation & Portfolio Polish
- Provide standard CAD camera view presets (*Isometric*, *Front*, *Top*, *Side*) around the active assembly target while preserving zoom distance on view switches and keeping selection/visibility changes decoupled from layout shifts and camera resets.
- Provide clear, legible per-part visibility toggles and isolate / show-all controls in the feature tree, resetting visibility/isolation state when switching assemblies.
- Pass TypeScript type-checking (`./node_modules/.bin/tsc --noEmit`), linting (`npm run lint`), and production builds (`npm run build`), with clear setup and usage documentation.

### Milestone 5: Assemblies Home & Zero-SolidWorks Gallery
- Provide an Assemblies Home / gallery view so visitors or SolidWorks users can browse assemblies, read static manifest and case-study summaries, and open any assembly in the 3D workstation without SolidWorks installed or running.
- Render lightweight assembly cards from existing static manifest and `.case-study.json` metadata without mounting multiple concurrent WebGL canvases, and allow switching smoothly between the home view and the single-screen 3D workstation.