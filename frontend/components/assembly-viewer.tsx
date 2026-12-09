"use client";

import { Canvas, ThreeEvent, useThree } from "@react-three/fiber";
import { Center, OrbitControls, useGLTF } from "@react-three/drei";
import { Suspense, useEffect, useMemo, useState } from "react";
import * as THREE from "three";

type Vector3 = [number, number, number];
type Bounds3 = { min: Vector3; max: Vector3 };
type Part = { id: string; name: string; bounding_box: Bounds3; centroid: Vector3; explode_vector: Vector3 };
type Manifest = { part_count: number; bounding_box: Bounds3; centroid: Vector3; parts: Part[] };

function CameraSetup({ bounds }: { bounds: Bounds3 }) {
  const { camera } = useThree();
  useEffect(() => {
    const extents = bounds.max.map((v, i) => v - bounds.min[i]);
    const diagonal = Math.hypot(...extents);
    const span = Math.max(diagonal, 0.001);
    camera.position.set(span * 1.7, span * 1.3, span * 1.8);
    // Three.js camera clipping is configured imperatively after the manifest loads.
    // eslint-disable-next-line react-hooks/immutability
    camera.near = Math.max(span / 1000, 0.00001);
    camera.far = span * 100;
    camera.updateProjectionMatrix();
  }, [bounds, camera]);
  return null;
}

function Model({ manifest, selected, explode, onSelect }: { manifest: Manifest; selected: string | null; explode: number; onSelect: (id: string) => void }) {
  const { scene } = useGLTF("/models/demo.glb");
  const clone = useMemo(() => scene.clone(true), [scene]);
  const diagonal = Math.hypot(...manifest.bounding_box.max.map((v, i) => v - manifest.bounding_box.min[i]));
  const distance = Math.max(diagonal * 0.32, 0.001);
  const idByNode = useMemo(() => {
    const map = new Map<string, string>();
    clone.traverse((node) => { if (manifest.parts.some((part) => part.id === node.name)) map.set(node.name, node.name); });
    return map;
  }, [clone, manifest.parts]);
  useEffect(() => {
    clone.traverse((node) => {
      const id = idByNode.get(node.name);
      if (!id || !(node instanceof THREE.Mesh)) return;
      const part = manifest.parts.find((entry) => entry.id === id)!;
      node.position.set(...part.explode_vector.map((v) => v * distance * explode) as Vector3);
      node.material = (node.material as THREE.Material).clone();
      const material = node.material as THREE.MeshStandardMaterial;
      if (material.color) material.color.set(id === selected ? "#ff8a4c" : "#8ba9b7");
      material.emissive?.set(id === selected ? "#6b2308" : "#000000");
      material.roughness = 0.42;
    });
  }, [clone, distance, explode, idByNode, manifest.parts, selected]);
  return <primitive object={clone} onClick={(event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    let node: THREE.Object3D | null = event.object;
    while (node && !idByNode.has(node.name)) node = node.parent;
    if (node) onSelect(node.name);
  }} />;
}

export default function AssemblyViewer() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [explode, setExplode] = useState(0);
  useEffect(() => {
    fetch("/models/demo.json").then((response) => { if (!response.ok) throw new Error("Could not load assembly manifest"); return response.json(); })
      .then((data: Manifest) => { setManifest(data); setSelected(data.parts[0]?.id ?? null); })
      .catch((reason: Error) => setError(reason.message));
  }, []);
  const part = manifest?.parts.find((entry) => entry.id === selected);
  return <main className="viewer-shell">
    <header className="topbar"><a className="wordmark" href="#">FORM<span>/</span>FACTOR</a><span className="topbar-note">ENGINEERING PORTFOLIO · ASSEMBLY 001</span><span className="live-indicator">INTERACTIVE MODEL</span></header>
    <section className="workspace">
      <div className="stage">
        <div className="stage-heading"><div><p className="eyebrow">MECHANICAL ASSEMBLY / 01</p><h1>Mounting assembly</h1></div><span className="part-count">{manifest?.part_count ?? "—"} PARTS</span></div>
        <div className="canvas-wrap">
          {error ? <div className="load-message">{error}</div> : !manifest ? <div className="load-message">Loading assembly…</div> : <Canvas camera={{ position: [1, 1, 1], fov: 38 }} dpr={[1, 2]}>
            <CameraSetup bounds={manifest.bounding_box} />
            <color attach="background" args={["#f0f2ef"]} />
            <ambientLight intensity={1.15} /><directionalLight position={[4, 6, 5]} intensity={2.1} castShadow />
            <Suspense fallback={null}><Center><Model manifest={manifest} selected={selected} explode={explode} onSelect={setSelected} /></Center></Suspense>
            <OrbitControls makeDefault enableDamping dampingFactor={0.08} minDistance={Math.max(Math.hypot(...manifest.bounding_box.max.map((v, i) => v - manifest.bounding_box.min[i])) * 0.35, 0.001)} maxDistance={Math.max(Math.hypot(...manifest.bounding_box.max.map((v, i) => v - manifest.bounding_box.min[i])) * 12, 0.1)} />
          </Canvas>}
          <div className="axis-tag">X <i /> Y <i /> Z</div><div className="canvas-hint">DRAG TO ORBIT <span>·</span> SCROLL TO ZOOM</div>
        </div>
        <div className="explosion-control"><div className="control-label"><span>EXPLODED VIEW</span><span>{Math.round(explode * 100)}%</span></div><input aria-label="Exploded view amount" type="range" min="0" max="1" step="0.01" value={explode} onChange={(event) => setExplode(Number(event.target.value))} /><div className="range-labels"><span>ASSEMBLED</span><span>EXPLODED</span></div><button className="reset-button" onClick={() => setExplode(explode === 0 ? 1 : 0)}>{explode === 0 ? "EXPLODE ASSEMBLY ↗" : "RESET ASSEMBLY ↺"}</button></div>
      </div>
      <aside className="inspector">
        <div className="panel-title"><span>ASSEMBLY INDEX</span><span className="panel-index">01 / 01</span></div>
        <p className="section-label">COMPONENTS <span>{manifest?.parts.length ?? "—"}</span></p>
        <div className="part-list">{manifest?.parts.map((item, index) => <button key={item.id} className={`part-row ${selected === item.id ? "is-selected" : ""}`} onClick={() => setSelected(item.id)}><span className="part-number">0{index + 1}</span><span className="part-row-name">{item.name}<small>{item.id}</small></span><span className="row-arrow">↗</span></button>)}</div>
        <div className="details"><p className="section-label">PART INSPECTOR</p>{part ? <><h2>{part.name}</h2><div className="detail-id">ID <span>{part.id}</span></div><div className="data-group"><span className="data-label">CENTROID</span><code>{part.centroid.map((v) => v.toFixed(4)).join(" / ")}</code></div><div className="data-group"><span className="data-label">BOUNDING BOX · MIN</span><code>{part.bounding_box.min.map((v) => v.toFixed(4)).join(" / ")}</code></div><div className="data-group"><span className="data-label">BOUNDING BOX · MAX</span><code>{part.bounding_box.max.map((v) => v.toFixed(4)).join(" / ")}</code></div></> : <p className="empty-selection">Select a component to inspect its dimensions.</p>}</div>
        <div className="panel-footer"><span>STEP → GLB</span><span>MM · MODEL SPACE</span></div>
      </aside>
    </section>
    <footer className="page-footer"><span>DESIGNED FOR DETAIL.</span><span>SELECT A PART TO INSPECT</span><span>CAD PORTFOLIO / 2026</span></footer>
  </main>;
}
