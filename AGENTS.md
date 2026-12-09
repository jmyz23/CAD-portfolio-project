# Project: Interactive CAD Engineering Portfolio Builder

## Stack & Commands
- Backend: Python venv at `backend/.venv` (run commands via `backend/.venv/bin/python` and `backend/.venv/bin/pytest`).
- Frontend: Next.js (App Router, TypeScript, Tailwind CSS) + React Three Fiber (`@react-three/fiber`, `@react-three/drei`) in `frontend/`.
- Samples: Local `.STEP` test files live in `samples/` (ignored by Git and Codex).

## Rules
- Keep individual parts/sub-assemblies as separate named meshes when converting `.STEP` to `.GLB` (do not merge into one mesh).
- Keep public showcase routes (`/p/[slug]`) accessible without login.
- Match backend Pydantic models and frontend TypeScript interfaces.

## Project Roadmap & Milestones
- Always check `MILESTONES.md` for project goals, architecture constraints, and current milestone requirements before making changes.
- Keep work scoped to the active milestone unless explicitly asked to expand scope.
