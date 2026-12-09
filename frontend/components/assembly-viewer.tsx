"use client";

import { Canvas, ThreeEvent, useThree } from "@react-three/fiber";
import { Grid, OrbitControls, useGLTF } from "@react-three/drei";
import { Suspense, useEffect, useMemo, useState } from "react";
import * as THREE from "three";

type Vector3 = [number, number, number];
type Bounds3 = { min: Vector3; max: Vector3 };
type Part = { id: string; name: string; bounding_box: Bounds3; centroid: Vector3; explode_vector: Vector3 };
type Manifest = { part_count: number; bounding_box: Bounds3; centroid: Vector3; parts: Part[] };

function CameraSetup({ bounds, centroid }: { bounds: Bounds3; centroid: Vector3 }) {
  const { camera } = useThree();
  useEffect(() => {
    const extents = bounds.max.map((v, i) => v - bounds.min[i]);
    const diagonal = Math.hypot(...extents);
    const span = Math.max(diagonal, 0.001);
    camera.position.set(centroid[0] + span * 1.7, centroid[1] + span * 1.3, centroid[2] + span * 1.8);
    // Three.js camera clipping is configured imperatively after the manifest loads.
    // eslint-disable-next-line react-hooks/immutability
    camera.near = Math.max(span / 1000, 0.00001);
    camera.far = span * 100;
    camera.updateProjectionMatrix();
  }, [bounds, camera, centroid]);
  return null;
}

function Model({ manifest, selected, explode, onSelect }: { manifest: Manifest; selected: string | null; explode: number; onSelect: (id: string) => void }) {
  const { scene } = useGLTF("/models/demo.glb");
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
  }, [clone, explodeDistance, explode, idByNode, manifest.parts, selected]);
  return <primitive object={clone} onClick={(event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    let node: THREE.Object3D | null = event.object;
    while (node && !idByNode.has(node.name)) node = node.parent;
    if (node) onSelect(idByNode.get(node.name)!);
  }} />;
}

export default function AssemblyViewer() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [explode, setExplode] = useState(0);
  const [treeOpen, setTreeOpen] = useState(true);
  const [viewRevision, setViewRevision] = useState(0);
  useEffect(() => {
    fetch("/models/demo.json").then((response) => { if (!response.ok) throw new Error("Could not load assembly manifest"); return response.json(); })
      .then((data: Manifest) => { setManifest(data); setSelected(data.parts[0]?.id ?? null); })
      .catch((reason: Error) => setError(reason.message));
  }, []);
  const part = manifest?.parts.find((entry) => entry.id === selected);
  const diagonal = manifest ? Math.max(Math.hypot(...manifest.bounding_box.max.map((v, i) => v - manifest.bounding_box.min[i])), 0.001) : 1;
  return <main className="viewer-shell">
    <header className="topbar"><a className="wordmark" href="#">Assembly Viewer</a><span className="topbar-note">ASSEMBLY · Mounting assembly</span><span className="live-indicator">EDIT ASSEMBLY</span></header>
    <section className="heads-up">
      <div className="quick-views"><button onClick={() => { setExplode(0); setViewRevision((value) => value + 1); }}>Reset / Iso</button><button onClick={() => setExplode(explode === 0 ? 1 : 0)}>Explode Toggle</button><button onClick={() => setExplode(0)}>Reset Explode</button></div>
      <div className="hud-explode"><div className="explode-header"><span>EXPLODE ASSEMBLY</span><span className="explode-value">{Math.round(explode * 100)}%</span></div><input aria-label="Exploded view amount" type="range" min="0" max="1" step="0.01" value={explode} onChange={(event) => setExplode(Number(event.target.value))} /></div>
    </section>
    <section className="workspace">
      <aside className="feature-tree"><div className="tree-title">FeatureManager Design Tree</div><div className="tree-content"><div className="tree-root">▾ <span className="tree-icon">▱</span> Mounting assembly (Default&lt;As Machined&gt;)</div><button className="tree-branch" onClick={() => setTreeOpen(!treeOpen)}>{treeOpen ? "▾" : "▸"} <span>Components</span> <small>{manifest?.parts.length ?? 0}</small></button>{treeOpen && manifest?.parts.map((item, index) => <button key={item.id} className={`tree-part ${selected === item.id ? "active" : ""}`} onClick={() => setSelected(item.id)}><span className="tree-indent" />{selected === item.id ? "◈" : "◇"}<span>{item.name}</span><small>0{index + 1}</small></button>)}</div></aside>
      <div className="stage">
        <div className="stage-heading"><div><p className="eyebrow">GRAPHICS AREA</p><h1>Mounting assembly</h1></div><span className="part-count">{manifest?.part_count ?? "—"} COMPONENTS</span></div>
        <div className="canvas-wrap">
          {error ? <div className="load-message">{error}</div> : !manifest ? <div className="load-message">Loading assembly…</div> : <Canvas className="touch-none select-none" key={viewRevision} gl={{ alpha: true }} camera={{ position: [manifest.centroid[0] + diagonal * 1.7, manifest.centroid[1] + diagonal * 1.3, manifest.centroid[2] + diagonal * 1.8], fov: 38 }} dpr={[1, 2]}>
            <CameraSetup bounds={manifest.bounding_box} centroid={manifest.centroid} />
            <hemisphereLight args={["#ffffff", "#b8c4d4", 1.8]} />
            <ambientLight intensity={0.75} />
            <directionalLight position={[4, 6, 5]} intensity={2.0} castShadow shadow-normalBias={0.02} />
            <directionalLight position={[-4, 2, -5]} intensity={0.9} />
            <Grid position={[manifest.centroid[0], manifest.centroid[1], manifest.bounding_box.min[2]]} rotation={[Math.PI / 2, 0, 0]} args={[diagonal * 5, diagonal * 5]} cellSize={diagonal / 32} cellThickness={0.7} sectionSize={diagonal / 8} sectionThickness={1.35} cellColor="#aeb9c7" sectionColor="#8795a6" infiniteGrid fadeDistance={5} fadeStrength={0.5} />
            <Suspense fallback={null}><Model manifest={manifest} selected={selected} explode={explode} onSelect={setSelected} /></Suspense>
            <OrbitControls makeDefault target={manifest.centroid} enableRotate={true} enableZoom={true} enablePan={true} enableDamping={true} dampingFactor={0.08} minPolarAngle={0.02} maxPolarAngle={Math.PI - 0.02} minDistance={Math.max(diagonal * 0.2, 0.001)} maxDistance={Math.max(diagonal * 100, diagonal * 2)} />
          </Canvas>}
          <div className="axis-tag">X <i /> Y <i /> Z</div><div className="canvas-hint">DRAG TO ORBIT <span>·</span> SCROLL TO ZOOM</div>
        </div>
      </div>
      <aside className="inspector">
        <div className="panel-title"><span>PropertyManager</span><span className="panel-index">{part ? "SELECTED" : "READY"}</span></div>
        <div className="details"><p className="section-label">SELECTED COMPONENT</p>{part ? <><h2>{part.name}</h2><div className="detail-id">ID <span>{part.id}</span></div><div className="data-group"><span className="data-label">CENTROID · X / Y / Z</span><code>{part.centroid.map((v) => v.toFixed(4)).join(" / ")}</code></div><div className="data-group"><span className="data-label">BOUNDING BOX · MIN</span><code>{part.bounding_box.min.map((v) => v.toFixed(4)).join(" / ")}</code></div><div className="data-group"><span className="data-label">BOUNDING BOX · MAX</span><code>{part.bounding_box.max.map((v) => v.toFixed(4)).join(" / ")}</code></div><div className="data-group"><span className="data-label">DIMENSIONS · X / Y / Z</span><code>{part.bounding_box.max.map((v, i) => (v - part.bounding_box.min[i]).toFixed(4)).join(" / ")}</code></div></> : <p className="empty-selection">Select a component to inspect its dimensions.</p>}</div>
        <div className="panel-footer"><span>STEP → GLB</span><span>MM · MODEL SPACE</span></div>
      </aside>
    </section>
    <footer className="page-footer"><span>DESIGNED FOR DETAIL.</span><span>SELECT A PART TO INSPECT</span><span>CAD PORTFOLIO / 2026</span></footer>
  </main>;
}
