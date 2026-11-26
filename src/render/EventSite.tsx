import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { QualityLevel } from '../app/appStore';
import { signedDistanceToPolyline } from '../sim/geometry';
import { createRng, fnv1a, type Rng } from '../sim/prng';
import type { Track, Vec2 } from '../tracks/types';
import { useWetness } from './Atmosphere';
import {
  buildCenterlineRibbonGeometry,
  createRubberTrackTexture,
  createSignTexture,
  createSiteTextures,
  tryLoadPublicTexture,
  type SiteTextures,
} from './textures';

/** Helper to check clearance from both track boundaries (>= minClearance meters). */
function hasTrackClearance(p: Vec2, track: Track, minClearance: number): boolean {
  const dL = Math.abs(signedDistanceToPolyline(p, track.boundaries.left));
  const dR = Math.abs(signedDistanceToPolyline(p, track.boundaries.right));
  return Math.min(dL, dR) >= minClearance;
}

/** Build paved polygon ShapeGeometry with planar world-space UVs so asphalt tiles evenly at 8 m / repeat. */
function buildPavedGeometry(track: Track): THREE.BufferGeometry {
  const shape = new THREE.Shape(track.paved.map((p) => new THREE.Vector2(p.x, p.y)));
  const geo = new THREE.ShapeGeometry(shape);
  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = pos.getX(i) / 8;
    uvs[i * 2 + 1] = pos.getY(i) / 8;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/** Rolling hills ring 320..620 m away so the horizon feels like a real airfield / circuit valley. */
function buildRollingHillsGeometry(cx: number, cy: number, radius: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.RingGeometry(radius, radius + 340, 72, 6);
  geo.rotateX(-Math.PI / 2);
  const rng = createRng(seed);
  const p1 = rng.range(0, 6.28);
  const p2 = rng.range(0, 6.28);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const t = Math.max(0, Math.min(1, (r - radius) / 340));
    const ang = Math.atan2(z, x);
    const h =
      t *
      t *
      (10 + 7 * Math.sin(ang * 3 + p1) + 4.5 * Math.cos(ang * 7 + p2) + 2.5 * Math.sin(ang * 13));
    pos.setXYZ(i, x + cx, h - 0.5, z - cy);
  }
  geo.computeVertexNormals();
  return geo;
}

export function EventSite({
  track,
  quality,
  windSpeed,
  windDirDeg,
}: {
  track: Track;
  quality: QualityLevel;
  windSpeed: number;
  windDirDeg: number;
}) {
  const { gl } = useThree();
  const maxAniso = gl.capabilities.getMaxAnisotropy();
  const { trackWetness, puddleMask } = useWetness();

  // Procedural textures generated once per quality tier
  const procTextures = useMemo(() => createSiteTextures(quality, maxAniso), [quality, maxAniso]);
  const [overrides, setOverrides] = useState<Partial<SiteTextures>>({});

  // Optional AI-generated / real textures from /public/textures/
  useEffect(() => {
    let alive = true;
    Promise.all([
      tryLoadPublicTexture('/textures/asphalt.jpg', true, maxAniso),
      tryLoadPublicTexture('/textures/asphalt_normal.jpg', false, maxAniso),
      tryLoadPublicTexture('/textures/grass.jpg', true, maxAniso),
      tryLoadPublicTexture('/textures/concrete.jpg', true, maxAniso),
    ]).then(([asphaltMap, asphaltNormal, grassMap, concreteMap]) => {
      if (!alive) return;
      const next: Partial<SiteTextures> = {};
      if (asphaltMap) next.asphaltMap = asphaltMap;
      if (asphaltNormal) next.asphaltNormal = asphaltNormal;
      if (grassMap) next.grassMap = grassMap;
      if (concreteMap) next.concreteMap = concreteMap;
      setOverrides(next);
    });
    return () => {
      alive = false;
    };
  }, [maxAniso]);

  const tex = useMemo(() => ({ ...procTextures, ...overrides }), [procTextures, overrides]);

  const bounds = useMemo(() => {
    const xs = track.paved.map((p) => p.x);
    const ys = track.paved.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return {
      minX,
      maxX,
      minY,
      maxY,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      span: Math.max(maxX - minX, maxY - minY),
    };
  }, [track]);

  const pavedGeo = useMemo(() => buildPavedGeometry(track), [track]);
  const ribbonGeo = useMemo(() => buildCenterlineRibbonGeometry(track, 2.5), [track]);
  const rubberTex = useMemo(() => createRubberTrackTexture(track.hash), [track.hash]);
  const hillsGeo = useMemo(
    () => buildRollingHillsGeometry(bounds.cx, bounds.cy, Math.max(320, bounds.span * 1.4 + 220), Number.parseInt(fnv1a(track.hash), 16) || 1),
    [bounds.cx, bounds.cy, bounds.span, track.hash],
  );

  // Tile grass/gravel repeats
  useEffect(() => {
    const grassSize = bounds.span + 1100;
    tex.grassMap.repeat.set(grassSize / 16, grassSize / 16);
    tex.grassRoughness.repeat.set(grassSize / 16, grassSize / 16);
    tex.gravelMap.repeat.set((bounds.span + 40) / 6, (bounds.span + 40) / 6);
    tex.concreteMap.repeat.set(6, 3);
  }, [tex, bounds.span]);

  // Wetness-reactive asphalt material with puddle mask via onBeforeCompile
  const wetUniforms = useMemo(
    () => ({
      uWetness: { value: trackWetness },
      uPuddleMap: { value: puddleMask ?? procTextures.puddleMask },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [procTextures],
  );

  useEffect(() => {
    wetUniforms.uWetness.value = trackWetness;
    wetUniforms.uPuddleMap.value = puddleMask ?? procTextures.puddleMask;
  }, [wetUniforms, trackWetness, puddleMask, procTextures.puddleMask]);

  const asphaltMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      map: tex.asphaltMap,
      normalMap: tex.asphaltNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: tex.asphaltRoughness,
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 1.15,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWetness = wetUniforms.uWetness;
      shader.uniforms.uPuddleMap = wetUniforms.uPuddleMap;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWorldPuddleUv;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvec4 wp = modelMatrix * vec4(transformed, 1.0);\nvWorldPuddleUv = wp.xz * 0.035;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uWetness;\nuniform sampler2D uPuddleMap;\nvarying vec2 vWorldPuddleUv;',
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float puddleN = texture2D(uPuddleMap, vWorldPuddleUv).r;
          float puddleMask = smoothstep(0.52 - uWetness * 0.35, 0.72 - uWetness * 0.25, puddleN) * smoothstep(0.55, 0.85, uWetness);
          diffuseColor.rgb *= mix(1.0, 0.56, uWetness * 0.85);
          diffuseColor.rgb *= mix(1.0, 0.78, puddleMask);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float wetR = mix(roughnessFactor, 0.25, uWetness);
          float pN2 = texture2D(uPuddleMap, vWorldPuddleUv).r;
          float pM2 = smoothstep(0.52 - uWetness * 0.35, 0.72 - uWetness * 0.25, pN2) * smoothstep(0.55, 0.85, uWetness);
          roughnessFactor = mix(wetR, 0.05, pM2);`,
        );
    };
    mat.customProgramCacheKey = () => 'wet-asphalt-v1';
    return mat;
  }, [tex.asphaltMap, tex.asphaltNormal, tex.asphaltRoughness, wetUniforms]);

  useEffect(() => () => asphaltMat.dispose(), [asphaltMat]);

  const grassSize = bounds.span + 1100;
  const grassTint = trackWetness > 0.3 ? '#879287' : '#ffffff';

  return (
    <>
      {/* Horizon grass ground */}
      <mesh rotation-x={-Math.PI / 2} position={[bounds.cx, -0.04, -bounds.cy]} receiveShadow>
        <planeGeometry args={[grassSize, grassSize]} />
        <meshStandardMaterial
          map={tex.grassMap}
          roughnessMap={tex.grassRoughness}
          color={grassTint}
          roughness={0.95 - trackWetness * 0.25}
        />
      </mesh>

      {/* Gravel run-off apron around paved area */}
      <mesh rotation-x={-Math.PI / 2} position={[bounds.cx, -0.02, -bounds.cy]} receiveShadow>
        <planeGeometry args={[bounds.span + 34, bounds.span + 34]} />
        <meshStandardMaterial map={tex.gravelMap} roughness={0.95 - trackWetness * 0.2} color={trackWetness > 0.3 ? '#9a9e9f' : '#d2d4d0'} />
      </mesh>

      {/* Rolling perimeter hills */}
      <mesh geometry={hillsGeo} receiveShadow={false}>
        <meshStandardMaterial color="#495f36" roughness={0.95} />
      </mesh>

      {/* Paved track surface */}
      <mesh rotation-x={-Math.PI / 2} geometry={pavedGeo} material={asphaltMat} receiveShadow />

      {/* Rubbering-in centerline decal */}
      <mesh geometry={ribbonGeo} receiveShadow>
        <meshStandardMaterial
          map={rubberTex}
          transparent
          opacity={0.75}
          depthWrite={false}
          roughness={0.6}
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>

      {/* Timing lines */}
      {track.timingLines.map((l, i) => {
        const mx = (l.a.x + l.b.x) / 2;
        const my = (l.a.y + l.b.y) / 2;
        const w = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
        const ang = Math.atan2(l.b.y - l.a.y, l.b.x - l.a.x);
        return (
          <mesh key={i} rotation={[-Math.PI / 2, 0, ang - Math.PI / 2]} position={[mx, 0.006, -my]} receiveShadow>
            <planeGeometry args={[0.18, w]} />
            <meshStandardMaterial
              color="#f1f5f9"
              roughness={0.65 - trackWetness * 0.35}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
            />
          </mesh>
        );
      })}

      <EventFurniture
        track={track}
        bounds={bounds}
        concreteMap={tex.concreteMap}
        quality={quality}
        windSpeed={windSpeed}
        windDirDeg={windDirDeg}
        trackWetness={trackWetness}
      />
    </>
  );
}

interface Placement {
  x: number;
  y: number;
  yaw: number;
}

function EventFurniture({
  track,
  bounds,
  concreteMap,
  quality,
  windSpeed,
  windDirDeg,
  trackWetness,
}: {
  track: Track;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; cx: number; cy: number; span: number };
  concreteMap: THREE.Texture;
  quality: QualityLevel;
  windSpeed: number;
  windDirDeg: number;
  trackWetness: number;
}) {
  const layout = useMemo(() => {
    const rng: Rng = createRng(Number.parseInt(fnv1a(track.hash + 'site'), 16) || 1337);

    // Find a clear paddock center on one side of the track (>= 18m from track boundaries)
    const candidates: { x: number; y: number; yaw: number }[] = [
      { x: bounds.cx, y: bounds.minY - 26, yaw: Math.PI / 2 },
      { x: bounds.cx, y: bounds.maxY + 26, yaw: -Math.PI / 2 },
      { x: bounds.minX - 28, y: bounds.cy, yaw: 0 },
      { x: bounds.maxX + 28, y: bounds.cy, yaw: Math.PI },
    ];
    let paddock = candidates[0];
    for (const c of candidates) {
      if (hasTrackClearance(c, track, 14)) {
        paddock = c;
        break;
      }
    }

    const px = Math.cos(paddock.yaw);
    const py = Math.sin(paddock.yaw);
    // Tangent along paddock front
    const tx = -py;
    const ty = px;

    // Paddock tents (6..10)
    const tentCount = 8;
    const tents: (Placement & { color: string })[] = [];
    const tentColors = ['#b91c1c', '#1d4ed8', '#047857', '#d97706', '#334155', '#7c3aed', '#0f766e', '#be123c'];
    for (let i = 0; i < tentCount; i++) {
      const offsetAlong = (i - (tentCount - 1) / 2) * 6.5;
      const depthRow = i % 2 === 0 ? 0 : -6.2;
      const x = paddock.x + tx * offsetAlong + px * depthRow;
      const y = paddock.y + ty * offsetAlong + py * depthRow;
      if (hasTrackClearance({ x, y }, track, 8.5)) {
        tents.push({ x, y, yaw: paddock.yaw, color: tentColors[i % tentColors.length] });
      }
    }

    // Vans / trailers
    const vans: (Placement & { color: string })[] = [];
    const vanColors = ['#e2e8f0', '#cbd5e1', '#1e293b', '#f8fafc'];
    for (let i = 0; i < 4; i++) {
      const offsetAlong = (i - 1.5) * 14 + rng.range(-1.5, 1.5);
      const x = paddock.x + tx * offsetAlong - px * 13;
      const y = paddock.y + ty * offsetAlong - py * 13;
      if (hasTrackClearance({ x, y }, track, 10)) {
        vans.push({ x, y, yaw: paddock.yaw + Math.PI / 2, color: vanColors[i % vanColors.length] });
      }
    }

    // Fencing segments along paddock front
    const fences: Placement[] = [];
    for (let i = -14; i <= 14; i++) {
      const x = paddock.x + tx * (i * 2.5) + px * 5.2;
      const y = paddock.y + ty * (i * 2.5) + py * 5.2;
      if (hasTrackClearance({ x, y }, track, 8)) {
        fences.push({ x, y, yaw: paddock.yaw + Math.PI / 2 });
      }
    }

    // 2 Grandstands on opposite/adjacent safe edge
    const stands: Placement[] = [];
    const standSpots: Placement[] = [
      { x: bounds.cx - 18, y: bounds.maxY + 18, yaw: -Math.PI / 2 },
      { x: bounds.cx + 18, y: bounds.maxY + 18, yaw: -Math.PI / 2 },
      { x: bounds.cx - 18, y: bounds.minY - 18, yaw: Math.PI / 2 },
      { x: bounds.cx + 18, y: bounds.minY - 18, yaw: Math.PI / 2 },
    ];
    for (const s of standSpots) {
      if (stands.length >= 2) break;
      if (hasTrackClearance(s, track, 10) && Math.hypot(s.x - paddock.x, s.y - paddock.y) > 20) {
        stands.push(s);
      }
    }

    // Spectators inside grandstands & behind paddock fence
    const spectators: { x: number; y: number; h: number; yaw: number; color: string }[] = [];
    const shirtColors = ['#ef4444', '#3b82f6', '#eab308', '#f8fafc', '#10b981', '#f97316', '#94a3b8'];
    for (const st of stands) {
      const sx = Math.cos(st.yaw);
      const sy = Math.sin(st.yaw);
      const stx = -sy;
      const sty = sx;
      for (let row = 0; row < 3; row++) {
        for (let col = -6; col <= 6; col++) {
          if (rng.next() < 0.35) continue;
          const x = st.x + stx * (col * 0.9 + rng.range(-0.15, 0.15)) - sx * (row * 0.85);
          const y = st.y + sty * (col * 0.9 + rng.range(-0.15, 0.15)) - sy * (row * 0.85);
          spectators.push({
            x,
            y,
            h: 0.55 + row * 0.42,
            yaw: st.yaw,
            color: shirtColors[Math.floor(rng.next() * shirtColors.length)],
          });
        }
      }
    }

    // Marshal posts (2..3) around track
    const marshals: Placement[] = [];
    for (let i = 0; i < 16 && marshals.length < 3; i++) {
      const idx = Math.floor(((i + 0.5) / 16) * track.centerline.length);
      const pt = track.centerline[idx];
      const next = track.centerline[(idx + 1) % track.centerline.length];
      const ang = Math.atan2(next.y - pt.y, next.x - pt.x);
      const side = i % 2 === 0 ? 1 : -1;
      const mx = pt.x - Math.sin(ang) * 11 * side;
      const my = pt.y + Math.cos(ang) * 11 * side;
      if (hasTrackClearance({ x: mx, y: my }, track, 8.5)) {
        marshals.push({ x: mx, y: my, yaw: ang + (side > 0 ? -Math.PI / 2 : Math.PI / 2) });
      }
    }

    // Flags along paddock & start area
    const flags: (Placement & { color: string })[] = [];
    for (let i = -3; i <= 3; i++) {
      const x = paddock.x + tx * (i * 8.5) + px * 4.2;
      const y = paddock.y + ty * (i * 8.5) + py * 4.2;
      if (hasTrackClearance({ x, y }, track, 8)) {
        flags.push({ x, y, yaw: 0, color: tentColors[Math.abs(i) % tentColors.length] });
      }
    }

    // Distant trees on 310..560 m ring
    const treeCount = quality === 'low' ? 120 : quality === 'medium' ? 220 : 340;
    const treeRingR = Math.max(260, bounds.span * 1.15 + 170);
    const trees = Array.from({ length: treeCount }, () => {
      const ang = rng.range(0, Math.PI * 2);
      const rad = treeRingR + rng.range(0, 180);
      return {
        x: bounds.cx + Math.cos(ang) * rad,
        y: bounds.cy + Math.sin(ang) * rad,
        scale: rng.range(0.75, 1.45),
        rot: rng.range(0, Math.PI * 2),
        tint: rng.range(0.78, 1.15),
      };
    });

    // Distant airfield hangars (4)
    const hangars = Array.from({ length: 4 }, (_, i) => {
      const ang = (i / 4) * Math.PI * 2 + 0.55;
      const rad = treeRingR - 35;
      return {
        x: bounds.cx + Math.cos(ang) * rad,
        y: bounds.cy + Math.sin(ang) * rad,
        yaw: ang + Math.PI / 2,
        w: rng.range(24, 38),
        h: rng.range(8, 12),
        d: rng.range(16, 22),
      };
    });

    return { paddock, tents, vans, fences, stands, spectators, marshals, flags, trees, hangars };
  }, [track, bounds, quality]);

  // Sign textures
  const startBannerTex = useMemo(() => createSignTexture('START / FINISH', 'FORMULA STUDENT TIMING', '#111827', '#f8fafc', '#ef4444'), []);
  const dvSignTex = useMemo(() => createSignTexture('DV AREA', 'AUTONOMOUS SYSTEM ZONE', '#0f172a', '#fde047', '#2563eb'), []);
  useEffect(
    () => () => {
      startBannerTex.dispose();
      dvSignTex.dispose();
    },
    [startBannerTex, dvSignTex],
  );

  // Merged gantry & beacon geometry
  const startLine = track.timingLines.find((l) => l.kind === 'start' || l.kind === 'startFinish');
  const gantryPose = useMemo(() => {
    if (!startLine) return null;
    const mx = (startLine.a.x + startLine.b.x) / 2;
    const my = (startLine.a.y + startLine.b.y) / 2;
    const w = Math.hypot(startLine.b.x - startLine.a.x, startLine.b.y - startLine.a.y) + 2.4;
    const ang = Math.atan2(startLine.b.y - startLine.a.y, startLine.b.x - startLine.a.x);
    return { mx, my, w, ang };
  }, [startLine]);

  // DV sign near staging
  const dvSignPose = useMemo(() => {
    const sp = track.startPose;
    const rightX = Math.sin(sp.yaw);
    const rightY = -Math.cos(sp.yaw);
    const candidate = { x: sp.x - Math.cos(sp.yaw) * 2.5 + rightX * 4.5, y: sp.y - Math.sin(sp.yaw) * 2.5 + rightY * 4.5 };
    return { ...candidate, yaw: sp.yaw };
  }, [track.startPose]);

  // Instanced refs
  const treeTrunkRef = useRef<THREE.InstancedMesh>(null);
  const treeCrownRef = useRef<THREE.InstancedMesh>(null);
  const fenceRef = useRef<THREE.InstancedMesh>(null);
  const specRef = useRef<THREE.InstancedMesh>(null);
  const flagRef = useRef<THREE.InstancedMesh>(null);

  // Merged tree crown + fence geometry
  const fenceGeo = useMemo(() => {
    const postL = new THREE.BoxGeometry(0.06, 1.1, 0.06).translate(-1.15, 0.55, 0);
    const postR = new THREE.BoxGeometry(0.06, 1.1, 0.06).translate(1.15, 0.55, 0);
    const railTop = new THREE.BoxGeometry(2.35, 0.06, 0.04).translate(0, 1.02, 0);
    const railMid = new THREE.BoxGeometry(2.35, 0.06, 0.04).translate(0, 0.55, 0);
    const meshPanel = new THREE.BoxGeometry(2.26, 0.85, 0.015).translate(0, 0.58, 0);
    return mergeGeometries([postL, postR, railTop, railMid, meshPanel])!;
  }, []);

  const specGeo = useMemo(() => {
    const torso = new THREE.CylinderGeometry(0.16, 0.14, 0.58, 7).translate(0, 0.65, 0);
    const legs = new THREE.CylinderGeometry(0.13, 0.11, 0.65, 7).translate(0, 0.32, 0);
    const head = new THREE.SphereGeometry(0.12, 8, 6).translate(0, 1.07, 0);
    return mergeGeometries([legs, torso, head])!;
  }, []);

  const tentFrameGeo = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    for (const [lx, lz] of [[-1.9, -1.9], [1.9, -1.9], [-1.9, 1.9], [1.9, 1.9]]) {
      parts.push(new THREE.CylinderGeometry(0.04, 0.04, 2.3, 6).translate(lx, 1.15, lz));
    }
    return mergeGeometries(parts)!;
  }, []);

  const tentRoofGeo = useMemo(() => new THREE.ConeGeometry(2.9, 1.05, 4).rotateY(Math.PI / 4).translate(0, 2.8, 0), []);

  const tentFrameRef = useRef<THREE.InstancedMesh>(null);
  const tentRoofRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const d = new THREE.Object3D();
    const col = new THREE.Color();

    // Tents
    if (tentFrameRef.current && tentRoofRef.current) {
      layout.tents.forEach((t, i) => {
        d.position.set(t.x, 0, -t.y);
        d.rotation.set(0, t.yaw, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        tentFrameRef.current!.setMatrixAt(i, d.matrix);
        tentRoofRef.current!.setMatrixAt(i, d.matrix);
        tentRoofRef.current!.setColorAt(i, col.set(t.color));
      });
      tentFrameRef.current.instanceMatrix.needsUpdate = true;
      tentRoofRef.current.instanceMatrix.needsUpdate = true;
      if (tentRoofRef.current.instanceColor) tentRoofRef.current.instanceColor.needsUpdate = true;
      tentFrameRef.current.computeBoundingSphere();
      tentRoofRef.current.computeBoundingSphere();
    }

    // Fences
    if (fenceRef.current) {
      layout.fences.forEach((f, i) => {
        d.position.set(f.x, 0, -f.y);
        d.rotation.set(0, f.yaw, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        fenceRef.current!.setMatrixAt(i, d.matrix);
      });
      fenceRef.current.instanceMatrix.needsUpdate = true;
      fenceRef.current.computeBoundingSphere();
    }

    // Spectators
    if (specRef.current) {
      layout.spectators.forEach((s, i) => {
        d.position.set(s.x, s.h, -s.y);
        d.rotation.set(0, s.yaw, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        specRef.current!.setMatrixAt(i, d.matrix);
        specRef.current!.setColorAt(i, col.set(s.color));
      });
      specRef.current.instanceMatrix.needsUpdate = true;
      if (specRef.current.instanceColor) specRef.current.instanceColor.needsUpdate = true;
      specRef.current.computeBoundingSphere();
    }

    // Trees
    if (treeTrunkRef.current && treeCrownRef.current) {
      layout.trees.forEach((tr, i) => {
        d.position.set(tr.x, 0, -tr.y);
        d.rotation.set(0, tr.rot, 0);
        d.scale.set(tr.scale, tr.scale, tr.scale);
        d.updateMatrix();
        treeTrunkRef.current!.setMatrixAt(i, d.matrix);
        treeCrownRef.current!.setMatrixAt(i, d.matrix);
        col.set('#375a2b').multiplyScalar(tr.tint);
        treeCrownRef.current!.setColorAt(i, col);
      });
      treeTrunkRef.current.instanceMatrix.needsUpdate = true;
      treeCrownRef.current.instanceMatrix.needsUpdate = true;
      if (treeCrownRef.current.instanceColor) treeCrownRef.current.instanceColor.needsUpdate = true;
      treeTrunkRef.current.computeBoundingSphere();
      treeCrownRef.current.computeBoundingSphere();
    }

    // Flags initial colors
    if (flagRef.current) {
      layout.flags.forEach((fl, i) => {
        flagRef.current!.setColorAt(i, col.set(fl.color));
      });
      if (flagRef.current.instanceColor) flagRef.current.instanceColor.needsUpdate = true;
    }
  }, [layout]);

  // Animate flags gently in wind
  const flagElapsed = useRef(0);
  const flagDummy = useMemo(() => new THREE.Object3D(), []);
  useFrame((_, delta) => {
    const fm = flagRef.current;
    if (!fm || layout.flags.length === 0) return;
    flagElapsed.current += delta;
    const toRad = ((windDirDeg + 180) * Math.PI) / 180;
    const flutter = Math.min(0.45, 0.05 + windSpeed * 0.035);
    layout.flags.forEach((fl, i) => {
      const wave = Math.sin(flagElapsed.current * (3 + windSpeed * 0.5) + i * 1.3) * flutter;
      flagDummy.position.set(fl.x, 4.1, -fl.y);
      flagDummy.rotation.set(0, toRad + wave, 0);
      flagDummy.updateMatrix();
      fm.setMatrixAt(i, flagDummy.matrix);
    });
    fm.instanceMatrix.needsUpdate = true;
  });

  useEffect(
    () => () => {
      fenceGeo.dispose();
      specGeo.dispose();
      tentFrameGeo.dispose();
      tentRoofGeo.dispose();
    },
    [fenceGeo, specGeo, tentFrameGeo, tentRoofGeo],
  );

  return (
    <group>
      {/* Concrete paddock slab */}
      <mesh
        position={[layout.paddock.x, -0.005, -layout.paddock.y]}
        rotation={[-Math.PI / 2, 0, layout.paddock.yaw]}
        receiveShadow
      >
        <planeGeometry args={[28, 62]} />
        <meshStandardMaterial
          map={concreteMap}
          roughness={0.85 - trackWetness * 0.4}
          color={trackWetness > 0.3 ? '#9ea5ae' : '#ffffff'}
        />
      </mesh>

      {/* Paddock tents (instanced) */}
      {layout.tents.length > 0 && (
        <>
          <instancedMesh ref={tentFrameRef} args={[tentFrameGeo, undefined, layout.tents.length]} castShadow={quality !== 'low'}>
            <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.4} />
          </instancedMesh>
          <instancedMesh ref={tentRoofRef} args={[tentRoofGeo, undefined, layout.tents.length]} castShadow={quality !== 'low'} receiveShadow>
            <meshStandardMaterial roughness={0.75} />
          </instancedMesh>
        </>
      )}

      {/* Team vans / trailers */}
      {layout.vans.map((v, i) => (
        <group key={i} position={[v.x, 0, -v.y]} rotation={[0, v.yaw, 0]}>
          <mesh position={[0, 1.25, 0]} castShadow={quality !== 'low'} receiveShadow>
            <boxGeometry args={[5.4, 2.2, 2.1]} />
            <meshStandardMaterial color={v.color} roughness={0.45} metalness={0.15} />
          </mesh>
          <mesh position={[2.2, 0.9, 0]}>
            <boxGeometry args={[1.1, 1.3, 2.0]} />
            <meshStandardMaterial color="#1e293b" roughness={0.6} />
          </mesh>
        </group>
      ))}

      {/* Crowd barriers */}
      {layout.fences.length > 0 && (
        <instancedMesh ref={fenceRef} args={[fenceGeo, undefined, layout.fences.length]}>
          <meshStandardMaterial color="#94a3b8" metalness={0.5} roughness={0.5} />
        </instancedMesh>
      )}

      {/* Grandstands */}
      {layout.stands.map((s, i) => (
        <group key={i} position={[s.x, 0, -s.y]} rotation={[0, s.yaw, 0]}>
          {[0, 1, 2].map((tier) => (
            <mesh key={tier} position={[-tier * 0.85, 0.28 + tier * 0.42, 0]} castShadow={quality === 'high'} receiveShadow>
              <boxGeometry args={[0.82, 0.5, 13]} />
              <meshStandardMaterial color="#64748b" roughness={0.8} />
            </mesh>
          ))}
        </group>
      ))}

      {/* Spectators */}
      {layout.spectators.length > 0 && (
        <instancedMesh ref={specRef} args={[specGeo, undefined, layout.spectators.length]}>
          <meshStandardMaterial roughness={0.85} />
        </instancedMesh>
      )}

      {/* Flags on poles */}
      {layout.flags.map((fl, i) => (
        <mesh key={i} position={[fl.x, 2.3, -fl.y]}>
          <cylinderGeometry args={[0.035, 0.045, 4.6, 6]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
      {layout.flags.length > 0 && (
        <instancedMesh ref={flagRef} args={[undefined, undefined, layout.flags.length]} frustumCulled={false}>
          <boxGeometry args={[1.25, 0.72, 0.03]} />
          <meshStandardMaterial roughness={0.8} />
        </instancedMesh>
      )}

      {/* Start / Finish Gantry */}
      {gantryPose && (
        <group position={[gantryPose.mx, 0, -gantryPose.my]} rotation={[0, gantryPose.ang - Math.PI / 2, 0]}>
          <mesh position={[0, 1.9, -gantryPose.w / 2]} castShadow={quality !== 'low'}>
            <boxGeometry args={[0.28, 3.8, 0.28]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.35} />
          </mesh>
          <mesh position={[0, 1.9, gantryPose.w / 2]} castShadow={quality !== 'low'}>
            <boxGeometry args={[0.28, 3.8, 0.28]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.35} />
          </mesh>
          <mesh position={[0, 3.85, 0]} castShadow={quality !== 'low'}>
            <boxGeometry args={[0.4, 0.75, gantryPose.w + 0.4]} />
            <meshStandardMaterial map={startBannerTex} roughness={0.45} />
          </mesh>
        </group>
      )}

      {/* Timing beacons on tripods at every timing line */}
      {track.timingLines.flatMap((l, li) =>
        [l.a, l.b].map((pt, pi) => (
          <group key={`${li}-${pi}`} position={[pt.x, 0, -pt.y]}>
            <mesh position={[0, 0.38, 0]}>
              <cylinderGeometry args={[0.025, 0.14, 0.76, 6]} />
              <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.5} />
            </mesh>
            <mesh position={[0, 0.78, 0]}>
              <boxGeometry args={[0.14, 0.12, 0.14]} />
              <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={0.4} roughness={0.35} />
            </mesh>
          </group>
        )),
      )}

      {/* DV Area sign near staging */}
      <group position={[dvSignPose.x, 0, -dvSignPose.y]} rotation={[0, dvSignPose.yaw + Math.PI / 2, 0]}>
        <mesh position={[-0.7, 0.9, 0]}>
          <cylinderGeometry args={[0.03, 0.03, 1.8, 6]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.6} />
        </mesh>
        <mesh position={[0.7, 0.9, 0]}>
          <cylinderGeometry args={[0.03, 0.03, 1.8, 6]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.6} />
        </mesh>
        <mesh position={[0, 1.55, 0]}>
          <boxGeometry args={[1.9, 0.52, 0.06]} />
          <meshStandardMaterial map={dvSignTex} roughness={0.5} />
        </mesh>
      </group>

      {/* Marshal posts */}
      {layout.marshals.map((m, i) => (
        <group key={i} position={[m.x, 0, -m.y]} rotation={[0, m.yaw, 0]}>
          <mesh position={[0, 0.55, 0]}>
            <cylinderGeometry args={[0.35, 0.35, 1.1, 8]} />
            <meshStandardMaterial color="#f97316" roughness={0.7} />
          </mesh>
          <mesh position={[0.2, 1.1, 0.3]} rotation={[0.3, 0, -0.25]}>
            <cylinderGeometry args={[0.02, 0.02, 1.4, 5]} />
            <meshStandardMaterial color="#e2e8f0" />
          </mesh>
          <mesh position={[0.35, 1.65, 0.3]}>
            <boxGeometry args={[0.48, 0.32, 0.02]} />
            <meshStandardMaterial color="#eab308" roughness={0.8} />
          </mesh>
        </group>
      ))}

      {/* Distant tree line */}
      <instancedMesh ref={treeTrunkRef} args={[undefined, undefined, layout.trees.length]}>
        <cylinderGeometry args={[0.32, 0.48, 4.5, 5]} />
        <meshStandardMaterial color="#4a3728" roughness={0.95} />
      </instancedMesh>
      {quality === 'low' ? (
        <instancedMesh ref={treeCrownRef} args={[undefined, undefined, layout.trees.length]}>
          <planeGeometry args={[6.5, 9]} />
          <meshStandardMaterial roughness={0.95} side={THREE.DoubleSide} />
        </instancedMesh>
      ) : (
        <instancedMesh ref={treeCrownRef} args={[undefined, undefined, layout.trees.length]}>
          <coneGeometry args={[3.4, 9.5, 6]} />
          <meshStandardMaterial roughness={0.9} />
        </instancedMesh>
      )}

      {/* Distant airfield hangars */}
      {layout.hangars.map((h, i) => (
        <group key={i} position={[h.x, 0, -h.y]} rotation={[0, h.yaw, 0]}>
          <mesh position={[0, h.h / 2, 0]}>
            <boxGeometry args={[h.w, h.h, h.d]} />
            <meshStandardMaterial color="#64748b" roughness={0.75} metalness={0.2} />
          </mesh>
          <mesh position={[0, h.h + 1.2, 0]}>
            <boxGeometry args={[h.w + 0.6, 2.4, h.d + 0.6]} />
            <meshStandardMaterial color="#334155" roughness={0.65} metalness={0.35} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
