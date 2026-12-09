"use client";

import { Canvas, ThreeEvent, useThree } from "@react-three/fiber";
import { Grid, OrbitControls, useGLTF } from "@react-three/drei";
import { Suspense, useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { parseCaseStudy, type CaseStudy } from "@/types/case-study";

type Vector3 = [number, number, number];
type Bounds3 = { min: Vector3; max: Vector3 };
type Part = { id: string; name: string; bounding_box: Bounds3; centroid: Vector3; explode_vector: Vector3 };
type Manifest = { part_count: number; bounding_box: Bounds3; centroid: Vector3; parts: Part[] };
type Assembly = { id: string; name: string; glb: string; manifest: string };
type AssemblyRegistry = { defaultId: string; assemblies: Assembly[] };
type GalleryEntry = { assembly: Assembly; manifest: Manifest | null; caseStudy: CaseStudy | null; caseStudyError: string | null };

type ViewPreset = "iso" | "front" | "top" | "side";

function parseCaseStudyResult(value: unknown, assemblyId: string, partIds: string[]) {
  try {
    return { caseStudy: parseCaseStudy(value, assemblyId, partIds), error: null };
  } catch (reason) {
    return { caseStudy: null, error: reason instanceof Error ? reason.message : String(reason) };
  }
}

function CameraSetup({ bounds, centroid, preset }: { bounds: Bounds3; centroid: Vector3; preset: ViewPreset }) {
  const { camera } = useThree();
  const controls = useThree((state) => state.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  useEffect(() => {
    const extents = bounds.max.map((v, i) => v - bounds.min[i]);
    const diagonal = Math.hypot(...extents);
    const span = Math.max(diagonal, 0.001);
    const directions: Record<ViewPreset, Vector3> = {
      iso: [0.6, 0.5, 0.6],
      front: [0, 0, 1],
      top: [0, 1, 0],
      side: [1, 0, 0],
    };
    const target = controls?.target.clone() ?? new THREE.Vector3(...centroid);
    const currentDistance = camera.position.distanceTo(target);
    const distance = Number.isFinite(currentDistance) && currentDistance > 1e-6 ? currentDistance : span * 1.1;
    const direction = new THREE.Vector3(...directions[preset]).normalize();
    camera.up.set(0, 1, 0);
    if (preset === "top") camera.up.set(0, 0, -1);
    camera.position.copy(target).addScaledVector(direction, distance);
    // Three.js camera clipping is configured imperatively after the manifest loads.
    // eslint-disable-next-line react-hooks/immutability
    camera.near = Math.max(span / 1000, 0.00001);
    camera.far = span * 100;
    camera.updateProjectionMatrix();
    if (controls) controls.update();
  }, [bounds, camera, centroid, controls, preset]);
  return null;
}

function InitialControlsTarget({ centroid }: { centroid: Vector3 }) {
  const controls = useThree((state) => state.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  useEffect(() => {
    if (!controls) return;
    controls.target.set(...centroid);
    controls.update();
  }, [centroid, controls]);
  return null;
}

function Model({ assembly, manifest, selected, explode, hiddenPartIds, isolatedPartId, onSelect }: { assembly: Assembly; manifest: Manifest; selected: string | null; explode: number; hiddenPartIds: Set<string>; isolatedPartId: string | null; onSelect: (id: string) => void }) {
  const { scene } = useGLTF(assembly.glb);
  const clone = useMemo(() => {
    const copy = scene.clone(true);
    copy.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        const lines = new THREE.LineSegments(new THREE.EdgesGeometry(node.geometry, 24), new THREE.LineBasicMaterial({ color: "#46515f", transparent: true, opacity: 0.88 }));
        lines.name = "__cad_edges";
        lines.raycast = () => undefined;
        node.add(lines);
      }
    });
    return copy;
  }, [scene]);
  const diagonal = Math.hypot(...manifest.bounding_box.max.map((v, i) => v - manifest.bounding_box.min[i]));
  const explodeDistance = diagonal * 0.8;
  const idByNode = useMemo(() => {
    const map = new Map<string, string>();
    const nodes: THREE.Object3D[] = [];
    clone.traverse((node) => nodes.push(node));
    const normalized = (value: string) => value.replace(/\s+/g, "_").toLowerCase();
    for (const part of manifest.parts) {
      const exact = nodes.find((node) => node.name === part.id);
      const match = exact ?? nodes.find((node) => normalized(node.name) === normalized(part.id));
      if (match) map.set(match.name, part.id);
    }
    return map;
  }, [clone, manifest.parts]);
  useEffect(() => {
    clone.traverse((node) => {
      const id = idByNode.get(node.name);
      if (!id || !(node instanceof THREE.Mesh)) return;
      node.visible = !hiddenPartIds.has(id) && (!isolatedPartId || isolatedPartId === id);
      const part = manifest.parts.find((entry) => entry.id === id)!;
      const basePosition = node.userData.baseAssemblyPosition as Vector3 | undefined;
      if (!basePosition) node.userData.baseAssemblyPosition = node.position.toArray() as Vector3;
      const origin = (node.userData.baseAssemblyPosition ?? node.position.toArray()) as Vector3;
      node.position.set(...part.explode_vector.map((v, axis) => origin[axis] + v * explode * explodeDistance) as Vector3);
      node.material = (node.material as THREE.Material).clone();
      const material = node.material as THREE.MeshStandardMaterial;
      if (material.color) material.color.set(id === selected ? "#e6a52b" : "#c4ceda");
      material.emissive?.set(id === selected ? "#806020" : "#141b25");
      material.roughness = 0.68;
      const edge = node.children.find((child) => child.name === "__cad_edges");
      if (edge instanceof THREE.LineSegments) (edge.material as THREE.LineBasicMaterial).color.set(id === selected ? "#a96500" : "#46515f");
    });
  }, [clone, explodeDistance, explode, hiddenPartIds, idByNode, isolatedPartId, manifest.parts, selected]);
  return <primitive object={clone} onClick={(event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    let node: THREE.Object3D | null = event.object;
    while (node && !idByNode.has(node.name)) node = node.parent;
    if (node) onSelect(idByNode.get(node.name)!);
  }} />;
}

export default function AssemblyViewer() {
  const [registry, setRegistry] = useState<AssemblyRegistry | null>(null);
  const [galleryEntries, setGalleryEntries] = useState<GalleryEntry[]>([]);
  const [view, setView] = useState<"gallery" | "workstation">("gallery");
  const [activeAssemblyId, setActiveAssemblyId] = useState<string | null>(null);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [caseStudy, setCaseStudy] = useState<CaseStudy | null>(null);
  const [caseStudyError, setCaseStudyError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [explode, setExplode] = useState(0);
  const [treeOpen, setTreeOpen] = useState(true);
  const [viewRevision, setViewRevision] = useState(0);
  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [hiddenPartIds, setHiddenPartIds] = useState<Set<string>>(() => new Set());
  const [isolatedPartId, setIsolatedPartId] = useState<string | null>(null);
  useEffect(() => {
    fetch("/models/assemblies.json")
      .then((response) => { if (!response.ok) throw new Error("Could not load assembly registry"); return response.json(); })
      .then((data: AssemblyRegistry) => {
        setRegistry(data);
      })
      .catch((reason: Error) => setError(reason.message));
  }, []);
  useEffect(() => {
    if (!registry) return;
    let cancelled = false;
    Promise.all(registry.assemblies.map(async (assembly): Promise<GalleryEntry> => {
      const [manifest, caseStudy] = await Promise.all([
        fetch(assembly.manifest).then((response) => response.ok ? response.json() as Promise<Manifest> : null).catch(() => null),
        fetch(`/models/${encodeURIComponent(assembly.id)}.case-study.json`).then((response) => response.ok ? response.json() as Promise<unknown> : null).catch(() => null),
      ]);
      const parsed = manifest && caseStudy !== null
        ? parseCaseStudyResult(caseStudy, assembly.id, manifest.parts.map((part) => part.id))
        : { caseStudy: null, error: null };
      return { assembly, manifest, caseStudy: parsed.caseStudy, caseStudyError: parsed.error };
    })).then((entries) => { if (!cancelled) setGalleryEntries(entries); });
    return () => { cancelled = true; };
  }, [registry]);
  const activeAssembly = registry?.assemblies.find((item) => item.id === activeAssemblyId) ?? null;
  useEffect(() => {
    if (!activeAssembly || view !== "workstation") return;
    let cancelled = false;
    Promise.all([
      fetch(activeAssembly.manifest)
        .then((response) => { if (!response.ok) throw new Error(`Could not load ${activeAssembly.name} manifest`); return response.json() as Promise<Manifest>; }),
      fetch(`/models/${encodeURIComponent(activeAssembly.id)}.case-study.json`)
        .then((response) => response.ok ? response.json() as Promise<unknown> : null)
        .catch(() => null),
    ])
      .then(([data, rawCaseStudy]) => {
        if (cancelled) return;
        setManifest(data);
        if (rawCaseStudy === null) {
          setCaseStudy(null);
          setCaseStudyError(null);
          return;
        }
        const parsed = parseCaseStudyResult(rawCaseStudy, activeAssembly.id, data.parts.map((part) => part.id));
        setCaseStudy(parsed.caseStudy);
        setCaseStudyError(parsed.error);
      })
      .catch((reason: Error) => { if (!cancelled) setError(reason.message); });
    return () => { cancelled = true; };
  }, [activeAssembly, view]);
  const part = manifest?.parts.find((entry) => entry.id === selected);
  const selectedCasePart = part ? caseStudy?.parts.find((entry) => entry.partId === part.id) : undefined;
  const diagonal = useMemo(() => manifest ? Math.max(Math.hypot(...manifest.bounding_box.max.map((v, i) => v - manifest.bounding_box.min[i])), 0.001) : 1, [manifest]);
  return <main className="viewer-shell">
    <header className="topbar"><button className="wordmark home-link" onClick={() => setView("gallery")}>Assembly Viewer</button><span className="topbar-note">{view === "gallery" ? "ENGINEERING PORTFOLIO" : `ASSEMBLY · ${activeAssembly?.name ?? "Loading"}`}</span>{view === "workstation" && <><label className="assembly-picker-label" htmlFor="assembly-picker">MODEL</label><select id="assembly-picker" className="assembly-picker" value={activeAssemblyId ?? ""} onChange={(event) => { setManifest(null); setCaseStudy(null); setCaseStudyError(null); setSelected(null); setExplode(0); setHiddenPartIds(new Set()); setIsolatedPartId(null); setViewPreset("iso"); setError(null); setActiveAssemblyId(event.target.value); }} disabled={!registry}>{registry?.assemblies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button className="assembly-picker home-link" onClick={() => setView("gallery")}>Assemblies</button><span className="live-indicator">3D WORKSTATION</span></>}</header>
    {view === "gallery" ? <section className="assemblies-gallery">
      <div className="gallery-heading"><p className="eyebrow">ENGINEERING PORTFOLIO</p><h1>Assemblies</h1><p>Browse interactive CAD assemblies and their engineering notes. Models are exported for browser-based inspection; no CAD software is required.</p></div>
      {!registry ? <p className="gallery-status">Loading assemblies…</p> : <div className="assembly-cards">{galleryEntries.map(({ assembly, manifest: cardManifest, caseStudy: cardStudy, caseStudyError: cardStudyError }) => <article className="assembly-card" key={assembly.id}><div className="card-viewport"><span className="card-mark">3D</span><span className="card-part-count">{cardManifest ? `${cardManifest.part_count} COMPONENTS` : "ASSEMBLY"}</span></div><div className="card-body"><div className="card-kicker">ENGINEERING ASSEMBLY</div><h2>{cardStudy?.title ?? assembly.name}</h2><p>{cardStudy?.summary ?? "Interactive multi-part assembly with component inspection and exploded view."}</p>{cardStudy && <div className="card-notes"><strong>DESIGN INTENT</strong><p>{cardStudy.designIntent}</p></div>}{cardStudyError && <p className="case-study-error">Case-study data was ignored: {cardStudyError}</p>}<button className="open-assembly-button" onClick={() => { setManifest(null); setCaseStudy(null); setCaseStudyError(null); setSelected(null); setExplode(0); setHiddenPartIds(new Set()); setIsolatedPartId(null); setViewPreset("iso"); setError(null); setActiveAssemblyId(assembly.id); setView("workstation"); }}>Open 3D Workstation <span>↗</span></button></div></article>)}</div>}
    </section> : <>
    <section className="heads-up">
      <div className="quick-views"><button onClick={() => { setExplode(0); setViewPreset("iso"); setViewRevision((value) => value + 1); }}>Reset / Iso</button><button onClick={() => setViewPreset("front")}>Front</button><button onClick={() => setViewPreset("top")}>Top</button><button onClick={() => setViewPreset("side")}>Side</button><button onClick={() => setExplode(explode === 0 ? 1 : 0)}>Explode Toggle</button><button onClick={() => setExplode(0)}>Reset Explode</button></div>
      <div className="hud-explode"><div className="explode-header"><span>EXPLODE ASSEMBLY</span><span className="explode-value">{Math.round(explode * 100)}%</span></div><input aria-label="Exploded view amount" type="range" min="0" max="1" step="0.01" value={explode} onChange={(event) => setExplode(Number(event.target.value))} /></div>
    </section>
    <section className="workspace">
      <aside className="feature-tree" style={{ minWidth: 0, minHeight: 0, overflowY: "auto", overflowX: "hidden" }}>
        <div className="tree-title">FeatureManager Design Tree</div>
        <div className="tree-content">
          <div className="tree-root">▾ <span className="tree-icon">▱</span> {activeAssembly?.name ?? "Assembly"}</div>
          <div className="component-branch" style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <button className="tree-branch" style={{ flex: 1, width: "auto" }} onClick={() => setTreeOpen(!treeOpen)}>{treeOpen ? "▾" : "▸"} <span>Components</span> <small>{manifest?.parts.length ?? 0}</small></button>
            <button style={{ border: "1px solid #9aa7b8", background: "linear-gradient(#f5f7fa,#d3dae4)", color: "#1a202c", padding: "4px 6px", fontSize: 10, whiteSpace: "nowrap", cursor: "pointer" }} onClick={() => { setHiddenPartIds(new Set()); setIsolatedPartId(null); }}>Show All</button>
          </div>
          {treeOpen && manifest?.parts.map((item, index) => {
            const hidden = hiddenPartIds.has(item.id);
            const isolated = isolatedPartId === item.id;
            const isSelected = selected === item.id;
            return <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 3, height: 38, minHeight: 38, padding: "0 3px", border: `1px solid ${isSelected ? "#668db7" : "transparent"}`, borderLeft: `3px solid ${isSelected ? "#3678bd" : "transparent"}`, background: isSelected ? "linear-gradient(90deg, #dbeafe, #edf4fc)" : "transparent", color: hidden ? "#8793a1" : "#1a202c", opacity: hidden ? 0.68 : 1 }}>
              <button className="tree-part" style={{ flex: 1, width: "auto", minWidth: 0, height: 34, color: "inherit", fontWeight: isSelected ? 600 : 400 }} onClick={() => setSelected(item.id)}><span className="tree-indent" />{isSelected ? "◈" : "◇"}<span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{item.name}</span><small>0{index + 1}</small></button>
              <button aria-label={hidden ? `Show ${item.name}` : `Hide ${item.name}`} title={hidden ? "Show part" : "Hide part"} style={{ border: "1px solid #a5b0be", background: hidden ? "#e4e9f0" : "#f5f7fa", color: "#1a202c", padding: "3px 5px", fontSize: 10, whiteSpace: "nowrap", cursor: "pointer" }} onClick={() => setHiddenPartIds((previous) => { const next = new Set(previous); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; })}>{hidden ? "Show" : "Hide"}</button>
              <button aria-pressed={isolated} style={{ border: `1px solid ${isolated ? "#5683b3" : "#a5b0be"}`, background: isolated ? "#dbeafe" : "linear-gradient(#f5f7fa,#d3dae4)", color: "#1a202c", padding: "3px 5px", fontSize: 9, whiteSpace: "nowrap", cursor: "pointer" }} onClick={() => setIsolatedPartId(isolated ? null : item.id)}>{isolated ? "Unisolate" : "Isolate"}</button>
            </div>;
          })}
        </div>
      </aside>
      <div className="stage">
        <div className="stage-heading"><div><p className="eyebrow">GRAPHICS AREA</p><h1>{activeAssembly?.name ?? "Assembly"}</h1></div><span className="part-count">{manifest?.part_count ?? "—"} COMPONENTS</span></div>
        <div className="canvas-wrap">
          {error ? <div className="load-message">{error}</div> : !manifest || !activeAssembly ? <div className="load-message">Loading assembly…</div> : <Canvas className="touch-none select-none" key={`${activeAssembly.id}-${viewRevision}`} gl={{ alpha: true }} camera={{ position: [manifest.centroid[0] + diagonal * 0.375, manifest.centroid[1] + diagonal * 0.3, manifest.centroid[2] + diagonal * 0.375], fov: 35 }} dpr={[1, 2]}>
            <CameraSetup bounds={manifest.bounding_box} centroid={manifest.centroid} preset={viewPreset} />
            <hemisphereLight args={["#ffffff", "#b8c4d4", 1.8]} />
            <ambientLight intensity={0.75} />
            <directionalLight position={[4, 6, 5]} intensity={2.0} castShadow shadow-normalBias={0.02} />
            <directionalLight position={[-4, 2, -5]} intensity={0.9} />
            <Grid position={[manifest.centroid[0], manifest.bounding_box.min[1], manifest.centroid[2]]} args={[diagonal * 5, diagonal * 5]} cellSize={diagonal / 32} cellThickness={0.7} sectionSize={diagonal / 8} sectionThickness={1.35} cellColor="#aeb9c7" sectionColor="#8795a6" infiniteGrid fadeDistance={6} fadeStrength={0.4} />
            <Suspense fallback={null}><Model key={activeAssembly.id} assembly={activeAssembly} manifest={manifest} selected={selected} explode={explode} hiddenPartIds={hiddenPartIds} isolatedPartId={isolatedPartId} onSelect={setSelected} /></Suspense>
            <OrbitControls makeDefault target={manifest.centroid} enableRotate={true} enableZoom={true} enablePan={true} enableDamping={true} dampingFactor={0.07} minPolarAngle={0.05} maxPolarAngle={Math.PI - 0.05} minDistance={Math.max(diagonal * 0.2, 0.001)} maxDistance={Math.max(diagonal * 100, diagonal * 2)} />
            <InitialControlsTarget centroid={manifest.centroid} />
          </Canvas>}
          <div className="axis-tag">X <i /> Y <i /> Z</div><div className="canvas-hint">DRAG TO ORBIT <span>·</span> SCROLL TO ZOOM</div>
        </div>
      </div>
      <aside className="inspector" style={{ minWidth: 0, minHeight: 0, overflow: "hidden" }}>
        <div className="panel-title"><span>PropertyManager</span><span className="panel-index">{part ? "SELECTED" : "READY"}</span></div>
        <div className="details" style={{ minWidth: 0, minHeight: 0, flex: "1 1 auto", overflowY: "auto", overflowX: "hidden", overflowWrap: "anywhere" }}><p className="section-label">SELECTED COMPONENT</p>{part ? <><h2>{part.name}</h2><div className="detail-id">ID <span>{part.id}</span></div><div className="data-group"><span className="data-label">CENTROID · X / Y / Z</span><code>{part.centroid.map((v) => v.toFixed(4)).join(" / ")}</code></div><div className="data-group"><span className="data-label">BOUNDING BOX · MIN</span><code>{part.bounding_box.min.map((v) => v.toFixed(4)).join(" / ")}</code></div><div className="data-group"><span className="data-label">BOUNDING BOX · MAX</span><code>{part.bounding_box.max.map((v) => v.toFixed(4)).join(" / ")}</code></div><div className="data-group"><span className="data-label">DIMENSIONS · X / Y / Z</span><code>{part.bounding_box.max.map((v, i) => (v - part.bounding_box.min[i]).toFixed(4)).join(" / ")}</code></div></> : <p className="empty-selection">Select a component to inspect its dimensions.</p>}
          {caseStudyError && <p className="case-study-error">Case-study data was ignored: {caseStudyError}</p>}
          {caseStudy && <section className="case-study-panel"><p className="section-label">DESIGN CASE STUDY</p><h3>{caseStudy.title}</h3><p>{caseStudy.summary}</p><div className="case-study-section"><strong>DESIGN INTENT</strong><p>{caseStudy.designIntent}</p></div><div className="case-study-section"><strong>MANUFACTURING &amp; FIT</strong><p>{caseStudy.manufacturingAndFit}</p></div><div className="case-study-section"><strong>EXPLODED VIEW</strong><p>{caseStudy.explodeNotes}</p></div>{part && selectedCasePart && <div className="selected-case-part"><strong>PART NOTES · {part.name}</strong><p>{selectedCasePart.role}</p><p>{selectedCasePart.designNotes}</p><p>{selectedCasePart.assemblyNote}</p></div>}</section>}
        </div>
        <div className="panel-footer"><span>STEP → GLB</span><span>MM · MODEL SPACE</span></div>
      </aside>
    </section>
    <footer className="page-footer"><span>DESIGNED FOR DETAIL.</span><span>SELECT A PART TO INSPECT</span><span>CAD PORTFOLIO / 2026</span></footer>
    </>}
  </main>;
}
