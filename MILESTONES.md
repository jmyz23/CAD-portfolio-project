# CAD Portfolio Platform — Goals & Milestones

## Project Goal
Build an MVP engineering portfolio platform where students can showcase interactive 3D CAD (`.STEP`) assemblies directly in a browser without requiring logins.

## Tech Stack & Environment
- **Environment:** Linux (Ubuntu WSL2) natively at `~/cad-portfolio` (avoid Windows cross-filesystem paths in build/test commands).
- **Backend:** Python (`backend/.venv`), FastAPI, `cascadio`, `trimesh`, `numpy`, `pytest`.
- **Frontend:** Next.js (App Router, TypeScript, Tailwind CSS), `three`, `@react-three/fiber`, `@react-three/drei`, `lucide-react`.

## Milestones

### Milestone 1A: Deterministic `.STEP` to `.GLB` + Manifest Pipeline
- Create `backend/pipeline/convert_step.py` as a CLI accepting `--input`, `--glb`, and `--manifest`.
- Load `.STEP` files as a `trimesh.Scene` while keeping individual named meshes separate (never merge into a single mesh).
- Compute overall assembly bounding box and centroid, plus per-part `id`, `name`, `bounding_box` (`min` and `max` `[x, y, z]`), `centroid`, and normalized `explode_vector` (`[0, 0, 0]` when coincident).
- Write `.GLB` and JSON manifest outputs; exit non-zero with a clear error message on missing, empty, or invalid inputs.
- Add unit tests in `backend/tests/test_convert_step.py` and pass `backend/.venv/bin/pytest`.

### Milestone 1B: Interactive 3D Assembly Viewer (Frontend)
- Convert a sample `.STEP` file into `frontend/public/models/demo.glb` and `frontend/public/models/demo.json`.
- Render the multi-mesh `.GLB` in Next.js using React Three Fiber with orbit/zoom controls, lighting, part selection/inspection, and exploded-view offsets driven by manifest `explode_vector` data.
- Pass `npm run build` in `frontend/` and verify interactive rendering in the browser.

### Milestone 2+: Backend API & Portfolio Features
- Expose FastAPI endpoints for uploading/converting `.STEP` models and serving manifests/assets.
- Add project case-study metadata and multi-model browsing/sharing features on top of the 3D viewer.
