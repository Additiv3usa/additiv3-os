import React, { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { ThreeMFLoader } from "three/examples/jsm/loaders/3MFLoader.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import type { GcodeToolpathPayload } from "../types";

export interface PlatePartItem {
  id: string;
  name: string;
  modelId: string;
  fileUrl: string;
  ext: string;
  /** Position offset from build plate center in mm (Orca X, Y) */
  posX: number;
  posY: number;
  /** Rotation in degrees (Orca X, Y, Z) */
  rotX: number;
  rotY: number;
  rotZ: number;
  /** Uniform scale percentage (100 = 1.0x) */
  scalePct: number;
  /** Base bounding box at 100% scale (mm) */
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  isBuiltinCube?: boolean;
}

export interface SlicerViewportHandle {
  exportPlateAsStlBlob: () => Blob | null;
  resetCamera: () => void;
}

interface Props {
  mode: "prepare" | "preview";
  bedX: number;
  bedY: number;
  bedZ: number;
  parts: PlatePartItem[];
  selectedPartId: string | null;
  onSelectPart: (id: string | null) => void;
  onPartMeasured?: (id: string, sizeX: number, sizeY: number, sizeZ: number) => void;
  filamentColorHex: string;
  toolpath: GcodeToolpathPayload | null;
  visibleMaxLayer: number;
  showTravel: boolean;
}

// Color palette matching OrcaSlicer's Line Type preview legend
const FEATURE_COLORS: Record<number, number> = {
  0: 0x3b82f6, // Travel
  1: 0xf97316, // Outer Wall (Orange)
  2: 0xfacc15, // Inner Wall (Yellow)
  3: 0xef4444, // Sparse Infill (Red)
  4: 0xa855f7, // Solid Infill (Purple)
  5: 0x13c2c2, // Top/Bottom/Bridge (Cyan)
  6: 0x22c55e, // Support (Green)
  7: 0x38bdf8, // Brim/Skirt (Sky)
};

export const TOOLPATH_LEGEND: Array<{ id: number; label: string; color: string }> = [
  { id: 1, label: "Outer Wall", color: "#F97316" },
  { id: 2, label: "Inner Wall", color: "#FACC15" },
  { id: 3, label: "Sparse Infill", color: "#EF4444" },
  { id: 4, label: "Solid Infill", color: "#A855F7" },
  { id: 5, label: "Top / Bottom", color: "#13C2C2" },
  { id: 6, label: "Support", color: "#22C55E" },
  { id: 7, label: "Brim / Skirt", color: "#38BDF8" },
  { id: 0, label: "Travel", color: "#3B82F6" },
];

function extractNormalizedGeometry(obj: THREE.Object3D): THREE.BufferGeometry {
  const geometries: THREE.BufferGeometry[] = [];
  obj.updateMatrixWorld(true);
  obj.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) {
        const g = mesh.geometry.clone();
        g.applyMatrix4(mesh.matrixWorld);
        const nonIdx = g.index ? g.toNonIndexed() : g;
        geometries.push(nonIdx);
      }
    }
  });
  if (geometries.length === 0) {
    return new THREE.BoxGeometry(20, 20, 20);
  }

  let totalVerts = 0;
  for (const g of geometries) {
    totalVerts += g.attributes.position.count;
  }
  const mergedPos = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const g of geometries) {
    const arr = g.attributes.position.array as Float32Array;
    mergedPos.set(arr, offset);
    offset += arr.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(mergedPos, 3));
  // Convert Z-up CAD models (STL/3MF) into Three.js Y-up space (-90° around X)
  out.rotateX(-Math.PI / 2);
  out.computeBoundingBox();
  const bb = out.boundingBox!;
  const cx = (bb.min.x + bb.max.x) / 2;
  const cz = (bb.min.z + bb.max.z) / 2;
  // Center on X/Z and place bottom flush at Y = 0
  out.translate(-cx, -bb.min.y, -cz);
  out.computeVertexNormals();
  return out;
}

export const SlicerViewport3D = forwardRef<SlicerViewportHandle, Props>(
  (
    {
      mode,
      bedX,
      bedY,
      bedZ,
      parts,
      selectedPartId,
      onSelectPart,
      onPartMeasured,
      filamentColorHex,
      toolpath,
      visibleMaxLayer,
      showTravel,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const sceneRef = useRef<THREE.Scene | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const bedGroupRef = useRef<THREE.Group | null>(null);
    const partsGroupRef = useRef<THREE.Group | null>(null);
    const toolpathGroupRef = useRef<THREE.Group | null>(null);
    const meshMapRef = useRef<Map<string, THREE.Mesh>>(new Map());
    const geomCacheRef = useRef<Map<string, THREE.BufferGeometry>>(new Map());
    const bedDimsRef = useRef({ bedX, bedY, bedZ });
    const onSelectRef = useRef(onSelectPart);
    const onMeasuredRef = useRef(onPartMeasured);

    useEffect(() => {
      bedDimsRef.current = { bedX, bedY, bedZ };
    }, [bedX, bedY, bedZ]);
    useEffect(() => {
      onSelectRef.current = onSelectPart;
    }, [onSelectPart]);
    useEffect(() => {
      onMeasuredRef.current = onPartMeasured;
    }, [onPartMeasured]);

    const positionDefaultCamera = () => {
      const cam = cameraRef.current;
      const ctrl = controlsRef.current;
      if (!cam || !ctrl) return;
      const span = Math.max(bedDimsRef.current.bedX, bedDimsRef.current.bedY, 220);
      cam.position.set(span * 0.92, span * 0.78, span * 1.05);
      ctrl.target.set(0, 20, 0);
      ctrl.update();
    };

    useImperativeHandle(ref, () => ({
      resetCamera: () => positionDefaultCamera(),
      exportPlateAsStlBlob: () => {
        const partsGroup = partsGroupRef.current;
        if (!partsGroup || partsGroup.children.length === 0) return null;

        const { bedX: bx, bedY: by } = bedDimsRef.current;
        const exportGroup = new THREE.Group();
        partsGroup.updateMatrixWorld(true);

        // Clone every mesh in world coordinates and map Three.js Y-up back to OrcaSlicer Z-up
        // Mapping: ox = tx + bx/2, oy = -tz + by/2, oz = ty (right-handed, det = +1)
        let minZ = Number.POSITIVE_INFINITY;
        const transformedGeoms: THREE.BufferGeometry[] = [];

        for (const child of partsGroup.children) {
          if (!(child as THREE.Mesh).isMesh) continue;
          const m = child as THREE.Mesh;
          const g = m.geometry.clone();
          g.applyMatrix4(m.matrixWorld);
          const pos = g.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            const tx = pos.getX(i);
            const ty = pos.getY(i);
            const tz = pos.getZ(i);
            const ox = tx + bx / 2;
            const oy = -tz + by / 2;
            const oz = ty;
            if (oz < minZ) minZ = oz;
            pos.setXYZ(i, ox, oy, oz);
          }
          pos.needsUpdate = true;
          transformedGeoms.push(g);
        }

        if (transformedGeoms.length === 0) return null;
        const zShift = Number.isFinite(minZ) ? -minZ : 0;
        for (const g of transformedGeoms) {
          if (Math.abs(zShift) > 0.001) g.translate(0, 0, zShift);
          g.computeVertexNormals();
          exportGroup.add(new THREE.Mesh(g));
        }

        const exporter = new STLExporter();
        const dataView = exporter.parse(exportGroup, { binary: true }) as DataView;
        for (const g of transformedGeoms) g.dispose();
        const copy = new Uint8Array(dataView.byteLength);
        copy.set(new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength));
        return new Blob([copy], { type: "application/octet-stream" });
      },
    }));

    // Initialize WebGL scene once
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0f1116);
      sceneRef.current = scene;

      const camera = new THREE.PerspectiveCamera(42, el.clientWidth / Math.max(1, el.clientHeight), 1, 4000);
      cameraRef.current = camera;

      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(el.clientWidth, el.clientHeight);
      el.appendChild(renderer.domElement);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.maxPolarAngle = Math.PI / 2 - 0.02;
      controls.minDistance = 40;
      controls.maxDistance = 1400;
      controlsRef.current = controls;

      // Studio lighting
      scene.add(new THREE.AmbientLight(0xffffff, 0.72));
      const keyLight = new THREE.DirectionalLight(0xffffff, 0.95);
      keyLight.position.set(240, 380, 260);
      scene.add(keyLight);
      const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
      fillLight.position.set(-220, 180, -200);
      scene.add(fillLight);

      const bedGroup = new THREE.Group();
      const partsGroup = new THREE.Group();
      const toolpathGroup = new THREE.Group();
      scene.add(bedGroup, partsGroup, toolpathGroup);
      bedGroupRef.current = bedGroup;
      partsGroupRef.current = partsGroup;
      toolpathGroupRef.current = toolpathGroup;

      positionDefaultCamera();

      // Click-to-select part raycaster
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      let downPos = { x: 0, y: 0 };

      const onPointerDown = (e: PointerEvent) => {
        downPos = { x: e.clientX, y: e.clientY };
      };
      const onPointerUp = (e: PointerEvent) => {
        const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
        if (moved > 5 || !partsGroup.visible) return;
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(partsGroup.children, false);
        if (hits.length > 0) {
          const hitId = hits[0].object.userData?.partId as string | undefined;
          onSelectRef.current(hitId || null);
        } else {
          onSelectRef.current(null);
        }
      };

      renderer.domElement.addEventListener("pointerdown", onPointerDown);
      renderer.domElement.addEventListener("pointerup", onPointerUp);

      const ro = new ResizeObserver(() => {
        if (!el) return;
        const w = el.clientWidth;
        const h = Math.max(1, el.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      ro.observe(el);

      let rafId = 0;
      const tick = () => {
        rafId = requestAnimationFrame(tick);
        controls.update();
        renderer.render(scene, camera);
      };
      tick();

      return () => {
        cancelAnimationFrame(rafId);
        ro.disconnect();
        renderer.domElement.removeEventListener("pointerdown", onPointerDown);
        renderer.domElement.removeEventListener("pointerup", onPointerUp);
        controls.dispose();
        for (const g of geomCacheRef.current.values()) g.dispose();
        geomCacheRef.current.clear();
        renderer.dispose();
        if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
      };
    }, []);

    // Rebuild build plate & volume cage whenever target printer bed dimensions change
    useEffect(() => {
      const bedGroup = bedGroupRef.current;
      if (!bedGroup) return;
      while (bedGroup.children.length > 0) {
        const c = bedGroup.children.pop()!;
        if ((c as THREE.Mesh).geometry) (c as THREE.Mesh).geometry.dispose();
      }

      // Dark textured PEI bed plate
      const plateGeo = new THREE.BoxGeometry(bedX, 3, bedY);
      const plateMat = new THREE.MeshStandardMaterial({
        color: 0x1b2029,
        roughness: 0.78,
        metalness: 0.2,
      });
      const plate = new THREE.Mesh(plateGeo, plateMat);
      plate.position.set(0, -1.6, 0);
      bedGroup.add(plate);

      // Subtle 10mm & 50mm grid lines on plate top
      const gridVerts: number[] = [];
      const majorVerts: number[] = [];
      const hx = bedX / 2;
      const hy = bedY / 2;
      for (let x = 0; x <= bedX; x += 10) {
        const tx = x - hx;
        const target = x % 50 === 0 ? majorVerts : gridVerts;
        target.push(tx, 0.06, -hy, tx, 0.06, hy);
      }
      for (let y = 0; y <= bedY; y += 10) {
        const tz = -(y - hy);
        const target = y % 50 === 0 ? majorVerts : gridVerts;
        target.push(-hx, 0.06, tz, hx, 0.06, tz);
      }
      const minorGeo = new THREE.BufferGeometry();
      minorGeo.setAttribute("position", new THREE.Float32BufferAttribute(gridVerts, 3));
      bedGroup.add(new THREE.LineSegments(minorGeo, new THREE.LineBasicMaterial({ color: 0x2a3140 })));

      const majorGeo = new THREE.BufferGeometry();
      majorGeo.setAttribute("position", new THREE.Float32BufferAttribute(majorVerts, 3));
      bedGroup.add(new THREE.LineSegments(majorGeo, new THREE.LineBasicMaterial({ color: 0x3f4c63 })));

      // Cyan front edge indicator bar so operator always knows front of bed
      const frontGeo = new THREE.BoxGeometry(bedX, 1.5, 2.5);
      const frontBar = new THREE.Mesh(frontGeo, new THREE.MeshBasicMaterial({ color: 0x13c2c2 }));
      frontBar.position.set(0, 0.2, hy + 1.2);
      bedGroup.add(frontBar);

      // Build volume wireframe box
      const volEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(bedX, bedZ, bedY));
      const volCage = new THREE.LineSegments(
        volEdges,
        new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.35 })
      );
      volCage.position.set(0, bedZ / 2, 0);
      bedGroup.add(volCage);
    }, [bedX, bedY, bedZ]);

    // Sync loaded 3D parts & their transforms on the build plate
    useEffect(() => {
      const partsGroup = partsGroupRef.current;
      if (!partsGroup) return;

      const activeIds = new Set(parts.map((p) => p.id));
      for (const [id, mesh] of meshMapRef.current.entries()) {
        if (!activeIds.has(id)) {
          partsGroup.remove(mesh);
          (mesh.material as THREE.Material).dispose();
          meshMapRef.current.delete(id);
        }
      }

      const loadGeom = async (part: PlatePartItem): Promise<THREE.BufferGeometry> => {
        const cacheKey = part.isBuiltinCube ? "__builtin_cube_20__" : part.fileUrl;
        const cached = geomCacheRef.current.get(cacheKey);
        if (cached) return cached;

        let geom: THREE.BufferGeometry;
        if (part.isBuiltinCube) {
          geom = new THREE.BoxGeometry(20, 20, 20);
          geom.translate(0, 10, 0);
        } else {
          const resp = await fetch(part.fileUrl);
          if (!resp.ok) throw new Error(`Failed to fetch model (${resp.status})`);
          const ext = part.ext.toLowerCase();
          if (ext === ".stl") {
            const buf = await resp.arrayBuffer();
            const raw = new STLLoader().parse(buf);
            raw.rotateX(-Math.PI / 2);
            raw.computeBoundingBox();
            const bb = raw.boundingBox!;
            raw.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
            raw.computeVertexNormals();
            geom = raw;
          } else if (ext === ".obj") {
            const text = await resp.text();
            const obj = new OBJLoader().parse(text);
            geom = extractNormalizedGeometry(obj);
          } else if (ext === ".3mf") {
            const buf = await resp.arrayBuffer();
            const obj = new ThreeMFLoader().parse(buf);
            geom = extractNormalizedGeometry(obj);
          } else {
            throw new Error(`Unsupported format: ${ext}`);
          }
        }
        geomCacheRef.current.set(cacheKey, geom);
        return geom;
      };

      let cancelled = false;
      for (const part of parts) {
        const existing = meshMapRef.current.get(part.id);
        const applyTransform = (mesh: THREE.Mesh) => {
          const isSel = part.id === selectedPartId;
          const baseCol = new THREE.Color(filamentColorHex || "#1677FF");
          const mat = mesh.material as THREE.MeshStandardMaterial;
          mat.color.copy(baseCol);
          mat.emissive.setHex(isSel ? 0x1677ff : 0x000000);
          mat.emissiveIntensity = isSel ? 0.25 : 0;

          const s = Math.max(0.05, part.scalePct / 100);
          mesh.scale.set(s, s, s);
          mesh.rotation.set(
            THREE.MathUtils.degToRad(part.rotX),
            THREE.MathUtils.degToRad(part.rotZ),
            THREE.MathUtils.degToRad(part.rotY)
          );
          mesh.position.set(part.posX, 0, -part.posY);
          // Re-drop bottom flush to build plate Y = 0 after rotation/scaling
          mesh.updateMatrixWorld(true);
          const worldBox = new THREE.Box3().setFromObject(mesh);
          if (Number.isFinite(worldBox.min.y)) {
            mesh.position.y -= worldBox.min.y;
          }
        };

        if (existing) {
          applyTransform(existing);
        } else {
          loadGeom(part)
            .then((geom) => {
              if (cancelled || !partsGroupRef.current) return;
              geom.computeBoundingBox();
              const bb = geom.boundingBox!;
              const sx = Math.round((bb.max.x - bb.min.x) * 10) / 10;
              const sy = Math.round((bb.max.z - bb.min.z) * 10) / 10;
              const sz = Math.round((bb.max.y - bb.min.y) * 10) / 10;
              if (part.sizeX === 0 && onMeasuredRef.current) {
                onMeasuredRef.current(part.id, sx, sy, sz);
              }
              const mat = new THREE.MeshStandardMaterial({
                color: new THREE.Color(filamentColorHex || "#1677FF"),
                roughness: 0.42,
                metalness: 0.08,
              });
              const mesh = new THREE.Mesh(geom, mat);
              mesh.userData = { partId: part.id };
              applyTransform(mesh);
              partsGroupRef.current.add(mesh);
              meshMapRef.current.set(part.id, mesh);
            })
            .catch(() => {});
        }
      }

      return () => {
        cancelled = true;
      };
    }, [parts, selectedPartId, filamentColorHex]);

    // Toggle Prepare vs G-Code Preview visibility
    useEffect(() => {
      if (partsGroupRef.current) partsGroupRef.current.visible = mode === "prepare";
      if (toolpathGroupRef.current) toolpathGroupRef.current.visible = mode === "preview";
    }, [mode]);

    // Rebuild 3D Layer-by-Layer G-Code Toolpath lines when toolpath / layer slider changes
    useEffect(() => {
      const grp = toolpathGroupRef.current;
      if (!grp) return;
      while (grp.children.length > 0) {
        const c = grp.children.pop()!;
        if ((c as THREE.LineSegments).geometry) (c as THREE.LineSegments).geometry.dispose();
        if ((c as THREE.LineSegments).material) ((c as THREE.LineSegments).material as THREE.Material).dispose();
      }
      if (!toolpath || toolpath.layers.length === 0) return;

      const limit = Math.max(1, Math.min(visibleMaxLayer, toolpath.layers.length));
      const hx = bedX / 2;
      const hy = bedY / 2;

      // Batch segments by feature type for 60 FPS single-draw-call rendering
      const buckets = new Map<number, number[]>();
      const topLayerSegs: number[] = [];

      for (let li = 0; li < limit; li++) {
        const layer = toolpath.layers[li];
        const z = layer.z;
        const arr = layer.segs;
        const isActiveTop = li === limit - 1;
        for (let i = 0; i < arr.length; i += 5) {
          const x1 = arr[i];
          const y1 = arr[i + 1];
          const x2 = arr[i + 2];
          const y2 = arr[i + 3];
          const tId = arr[i + 4];
          if (tId === 0 && !showTravel) continue;

          const tx1 = x1 - hx;
          const tz1 = -(y1 - hy);
          const tx2 = x2 - hx;
          const tz2 = -(y2 - hy);

          if (isActiveTop && tId !== 0) {
            topLayerSegs.push(tx1, z + 0.05, tz1, tx2, z + 0.05, tz2);
          } else {
            let b = buckets.get(tId);
            if (!b) {
              b = [];
              buckets.set(tId, b);
            }
            b.push(tx1, z, tz1, tx2, z, tz2);
          }
        }
      }

      for (const [tId, coords] of buckets.entries()) {
        if (coords.length === 0) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(coords, 3));
        const mat = new THREE.LineBasicMaterial({
          color: FEATURE_COLORS[tId] ?? 0xfacc15,
          transparent: tId === 0,
          opacity: tId === 0 ? 0.25 : 0.92,
        });
        grp.add(new THREE.LineSegments(geo, mat));
      }

      // Highlight the currently scrubbed top layer in crisp bright white/cyan
      if (topLayerSegs.length > 0) {
        const topGeo = new THREE.BufferGeometry();
        topGeo.setAttribute("position", new THREE.Float32BufferAttribute(topLayerSegs, 3));
        grp.add(new THREE.LineSegments(topGeo, new THREE.LineBasicMaterial({ color: 0xffffff })));
      }
    }, [toolpath, visibleMaxLayer, showTravel, bedX, bedY]);

    return <div ref={containerRef} className="w-full h-full min-h-[420px] relative select-none" />;
  }
);

SlicerViewport3D.displayName = "SlicerViewport3D";
