import * as THREE from 'three';
import type { QualityLevel } from '../app/appStore';
import { createRng, fnv1a } from '../sim/prng';
import type { ConeColor, Track } from '../tracks/types';
import { TileableNoise } from './noise';

export interface SiteTextures {
  asphaltMap: THREE.Texture;
  asphaltNormal: THREE.Texture;
  asphaltRoughness: THREE.Texture;
  puddleMask: THREE.Texture;
  concreteMap: THREE.Texture;
  grassMap: THREE.Texture;
  grassRoughness: THREE.Texture;
  gravelMap: THREE.Texture;
}

function mkCanvas(size: number, h = size): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  { color, repeat = 1, anisotropy = 8 }: { color: boolean; repeat?: number; anisotropy?: number },
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function heightToNormalCanvas(height: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const [canvas, ctx] = mkCanvas(size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      d[i] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      d[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      d[i + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function createSiteTextures(quality: QualityLevel, maxAniso = 8): SiteTextures {
  const size = quality === 'low' ? 512 : 1024;
  const aniso = Math.min(maxAniso, quality === 'low' ? 2 : quality === 'medium' ? 4 : 8);

  // ---- Asphalt (albedo + height -> normal + roughness)
  const nAsph = new TileableNoise(101, 64);
  const nGrain = new TileableNoise(202, 128);
  const [asphC, asphCtx] = mkCanvas(size);
  const [roughC, roughCtx] = mkCanvas(size);
  const asphImg = asphCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const rng = createRng(303);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = nAsph.fbm(u, v, 4, 3);
      const grain = nGrain.fbm(u, v, 32, 3);
      const stone = rng.next() > 0.86 ? (rng.next() - 0.3) * 26 : 0;
      const crackField = Math.abs(nAsph.fbm(u * 1.5, v * 1.5, 4, 3) - 0.5);
      const crack = crackField < 0.008 ? -18 : 0;

      const base = 58 + (macro - 0.5) * 18 + (grain - 0.5) * 24 + stone + crack;
      const r = Math.max(25, Math.min(115, Math.round(base)));
      const g = Math.max(25, Math.min(115, Math.round(base + 1)));
      const b = Math.max(28, Math.min(120, Math.round(base + 4)));
      const idx = (y * size + x) * 4;
      asphImg.data[idx] = r;
      asphImg.data[idx + 1] = g;
      asphImg.data[idx + 2] = b;
      asphImg.data[idx + 3] = 255;

      const hVal = grain * 0.65 + (stone > 0 ? 0.25 : 0) + (crack < 0 ? -0.3 : 0);
      height[y * size + x] = hVal;

      const roughVal = Math.max(150, Math.min(250, Math.round(215 + (grain - 0.5) * 35 - (stone > 0 ? 20 : 0))));
      roughImg.data[idx] = roughVal;
      roughImg.data[idx + 1] = roughVal;
      roughImg.data[idx + 2] = roughVal;
      roughImg.data[idx + 3] = 255;
    }
  }
  asphCtx.putImageData(asphImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  const normalC = heightToNormalCanvas(height, size, 2.2);

  // ---- Puddle mask (low-frequency smooth patches)
  const puddleSize = 256;
  const nPuddle = new TileableNoise(404, 32);
  const [puddleC, puddleCtx] = mkCanvas(puddleSize);
  const puddleImg = puddleCtx.createImageData(puddleSize, puddleSize);
  for (let y = 0; y < puddleSize; y++) {
    for (let x = 0; x < puddleSize; x++) {
      const f = nPuddle.fbm(x / puddleSize, y / puddleSize, 3, 3);
      const val = Math.max(0, Math.min(255, Math.round((f - 0.28) * 380)));
      const i = (y * puddleSize + x) * 4;
      puddleImg.data[i] = val;
      puddleImg.data[i + 1] = val;
      puddleImg.data[i + 2] = val;
      puddleImg.data[i + 3] = 255;
    }
  }
  puddleCtx.putImageData(puddleImg, 0, 0);

  // ---- Concrete slabs (paddock)
  const nConc = new TileableNoise(505, 64);
  const [concC, concCtx] = mkCanvas(size);
  const concImg = concCtx.createImageData(size, size);
  const slabs = 4;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const sy = (v * slabs) % 1;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (u * slabs) % 1;
      const m = nConc.fbm(u, v, 6, 3);
      const fine = nConc.fbm(u, v, 24, 2);
      const joint = sx < 0.014 || sy < 0.014 ? -45 : 0;
      const stain = m < 0.34 ? -12 : 0;
      const vCol = Math.max(60, Math.min(210, Math.round(156 + (m - 0.5) * 24 + (fine - 0.5) * 14 + joint + stain)));
      const i = (y * size + x) * 4;
      concImg.data[i] = vCol;
      concImg.data[i + 1] = vCol - 1;
      concImg.data[i + 2] = vCol - 4;
      concImg.data[i + 3] = 255;
    }
  }
  concCtx.putImageData(concImg, 0, 0);

  // ---- Grass (mowing stripes + subtle dry patches)
  const nGrass = new TileableNoise(606, 64);
  const [grassC, grassCtx] = mkCanvas(size);
  const [grassRC, grassRCtx] = mkCanvas(size);
  const grassImg = grassCtx.createImageData(size, size);
  const grassRImg = grassRCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = nGrass.fbm(u, v, 4, 3);
      const blade = nGrass.fbm(u, v, 32, 2);
      const stripe = Math.sin(u * Math.PI * 8) > 0 ? 7 : -7;
      const dry = macro > 0.65 ? (macro - 0.65) * 45 : 0;
      const r = Math.max(30, Math.min(165, Math.round(76 + stripe * 0.6 + (blade - 0.5) * 20 + dry)));
      const g = Math.max(45, Math.min(175, Math.round(108 + stripe + (blade - 0.5) * 24 + dry * 0.35)));
      const b = Math.max(22, Math.min(100, Math.round(52 + stripe * 0.3 + (blade - 0.5) * 12)));
      const i = (y * size + x) * 4;
      grassImg.data[i] = r;
      grassImg.data[i + 1] = g;
      grassImg.data[i + 2] = b;
      grassImg.data[i + 3] = 255;

      const rv = Math.max(190, Math.min(255, Math.round(230 + (blade - 0.5) * 35)));
      grassRImg.data[i] = rv;
      grassRImg.data[i + 1] = rv;
      grassRImg.data[i + 2] = rv;
      grassRImg.data[i + 3] = 255;
    }
  }
  grassCtx.putImageData(grassImg, 0, 0);
  grassRCtx.putImageData(grassRImg, 0, 0);

  // ---- Gravel run-off
  const nGrav = new TileableNoise(707, 64);
  const [gravC, gravCtx] = mkCanvas(512);
  const gravImg = gravCtx.createImageData(512, 512);
  const gRng = createRng(808);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const m = nGrav.fbm(x / 512, y / 512, 8, 3);
      const pebble = (gRng.next() - 0.5) * 46;
      const v = Math.max(70, Math.min(205, Math.round(138 + (m - 0.5) * 22 + pebble)));
      const i = (y * 512 + x) * 4;
      gravImg.data[i] = v + 6;
      gravImg.data[i + 1] = v + 2;
      gravImg.data[i + 2] = v - 6;
      gravImg.data[i + 3] = 255;
    }
  }
  gravCtx.putImageData(gravImg, 0, 0);

  return {
    asphaltMap: finalizeTexture(asphC, { color: true, repeat: 1, anisotropy: aniso }),
    asphaltNormal: finalizeTexture(normalC, { color: false, repeat: 1, anisotropy: aniso }),
    asphaltRoughness: finalizeTexture(roughC, { color: false, repeat: 1, anisotropy: aniso }),
    puddleMask: finalizeTexture(puddleC, { color: false, repeat: 1, anisotropy: 4 }),
    concreteMap: finalizeTexture(concC, { color: true, repeat: 1, anisotropy: aniso }),
    grassMap: finalizeTexture(grassC, { color: true, repeat: 1, anisotropy: aniso }),
    grassRoughness: finalizeTexture(grassRC, { color: false, repeat: 1, anisotropy: aniso }),
    gravelMap: finalizeTexture(gravC, { color: true, repeat: 1, anisotropy: aniso }),
  };
}

/**
 * Safely tries to load an optional texture from /public/textures/.
 * Verifies non-HTML response so Vite SPA fallback never throws a texture error.
 */
export async function tryLoadPublicTexture(
  url: string,
  color: boolean,
  anisotropy = 8,
): Promise<THREE.Texture | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/html')) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    return await new Promise<THREE.Texture | null>((resolve) => {
      new THREE.TextureLoader().load(
        objUrl,
        (tex) => {
          URL.revokeObjectURL(objUrl);
          tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.anisotropy = anisotropy;
          tex.needsUpdate = true;
          resolve(tex);
        },
        undefined,
        () => {
          URL.revokeObjectURL(objUrl);
          resolve(null);
        },
      );
    });
  } catch {
    return null;
  }
}

/** Soft radial cloud puff texture generated on canvas (no external CDN). */
export function createCloudPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = mkCanvas(size);
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.82)');
  grad.addColorStop(0.45, 'rgba(250,252,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Carbon fiber 2x2 twill normal map for wings & undertray. */
export function createCarbonNormalTexture(): THREE.CanvasTexture {
  const size = 64;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tx = Math.floor(x / 4);
      const ty = Math.floor(y / 4);
      const phase = ((tx + ty) % 4) < 2;
      const lx = (x % 4) / 4;
      const ly = (y % 4) / 4;
      height[y * size + x] = phase ? Math.sin(lx * Math.PI) * 0.7 : Math.sin(ly * Math.PI) * 0.4;
    }
  }
  const c = heightToNormalCanvas(height, size, 1.8);
  return finalizeTexture(c, { color: false, repeat: 18, anisotropy: 4 });
}

/** Procedural side-view team livery canvas texture (used when /public/textures/livery.png is absent). */
export function createFallbackLiveryTexture(teamColor: string, accentColor: string): THREE.CanvasTexture {
  const [canvas, ctx] = mkCanvas(512, 256);
  ctx.fillStyle = teamColor;
  ctx.fillRect(0, 0, 512, 256);

  // Diagonal racing stripes
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.moveTo(90, 256);
  ctx.lineTo(220, 0);
  ctx.lineTo(275, 0);
  ctx.lineTo(145, 256);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#15181e';
  ctx.beginPath();
  ctx.moveTo(275, 0);
  ctx.lineTo(315, 0);
  ctx.lineTo(185, 256);
  ctx.lineTo(145, 256);
  ctx.closePath();
  ctx.fill();

  // Subtle sidepod carbon lower band
  ctx.fillStyle = 'rgba(15, 18, 22, 0.78)';
  ctx.fillRect(0, 212, 512, 44);

  // Car number "1" badge
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(338, 66, 98, 98, 12);
  ctx.fill();
  ctx.fillStyle = '#111418';
  ctx.font = '900 72px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('1', 387, 118);

  // Generic FS EV badge
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = '700 18px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('FS-DV EV', 32, 46);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Cone texture with reflective stripe(s) and subtle base grime. */
export function createConeTexture(color: ConeColor): THREE.CanvasTexture {
  const [canvas, ctx] = mkCanvas(128, 256);
  const bodyHex =
    color === 'blue' ? '#1f5fd6' : color === 'yellow' ? '#f2c400' : '#ff6a00';
  const stripeHex = color === 'yellow' ? '#141414' : '#f4f7fb';

  ctx.fillStyle = bodyHex;
  ctx.fillRect(0, 0, 128, 256);

  // Note: LatheGeometry v=0 is bottom (y=0), v=1 is top (y=height), canvas y=0 is top (v=1).
  if (color === 'bigOrange') {
    // Two white reflective stripes
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, Math.round(256 * 0.26), 128, Math.round(256 * 0.14));
    ctx.fillRect(0, Math.round(256 * 0.50), 128, Math.round(256 * 0.14));
  } else {
    // Single reflective stripe around 42%..64% height (canvas y 36%..58%)
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, Math.round(256 * 0.36), 128, Math.round(256 * 0.22));
  }

  // Subtle dirt/scuff gradient near the base (canvas bottom)
  const grime = ctx.createLinearGradient(0, 210, 0, 256);
  grime.addColorStop(0, 'rgba(25,22,18,0)');
  grime.addColorStop(1, 'rgba(25,22,18,0.28)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, 210, 128, 46);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a subtle tire-rubbering-in ribbon texture for the track centerline.
 */
export function createRubberTrackTexture(trackHash: string): THREE.CanvasTexture {
  const [canvas, ctx] = mkCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);
  const rng = createRng(Number.parseInt(fnv1a(trackHash + 'rubber'), 16) || 17);

  // Left & right wheel track bands around center (u = 0.5)
  const drawBand = (cx: number, width: number, alpha: number) => {
    const g = ctx.createLinearGradient(cx - width, 0, cx + width, 0);
    g.addColorStop(0, 'rgba(18, 19, 22, 0)');
    g.addColorStop(0.5, `rgba(18, 19, 22, ${alpha})`);
    g.addColorStop(1, 'rgba(18, 19, 22, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - width, 0, width * 2, 256);
  };
  drawBand(96, 26, 0.24);
  drawBand(160, 26, 0.24);

  // Faint rubber streaks
  for (let i = 0; i < 28; i++) {
    const x = (rng.next() < 0.5 ? 96 : 160) + (rng.next() - 0.5) * 26;
    const y = rng.next() * 256;
    const h = 18 + rng.next() * 44;
    ctx.fillStyle = `rgba(12, 13, 16, ${0.06 + rng.next() * 0.1})`;
    ctx.fillRect(x, y, 2 + rng.next() * 3, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Creates a generic "START / FINISH" or "DV AREA" canvas sign texture. */
export function createSignTexture(title: string, subtitle: string, bg = '#151922', fg = '#f8fafc', accent = '#e11d48'): THREE.CanvasTexture {
  const [canvas, ctx] = mkCanvas(512, 128);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 18, 128);
  ctx.fillRect(494, 0, 18, 128);

  ctx.fillStyle = fg;
  ctx.font = '800 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, subtitle ? 50 : 64);

  if (subtitle) {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 22px system-ui, sans-serif';
    ctx.fillText(subtitle, 256, 94);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Builds a smooth centerline ribbon geometry with UVs [0..1 across width, arcLength/4 along track]. */
export function buildCenterlineRibbonGeometry(track: Track, width = 2.6): THREE.BufferGeometry {
  const pts = track.centerline;
  const n = pts.length;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const indices: number[] = [];

  let s = 0;
  const hw = width / 2;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    if (i > 0) s += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    // Left normal in track frame is (-ty, tx)
    const nx = -ty;
    const ny = tx;

    const lx = p.x + nx * hw;
    const ly = p.y + ny * hw;
    const rx = p.x - nx * hw;
    const ry = p.y - ny * hw;

    const vIdx = i * 2;
    positions[vIdx * 3] = lx;
    positions[vIdx * 3 + 1] = 0.003;
    positions[vIdx * 3 + 2] = -ly;

    positions[(vIdx + 1) * 3] = rx;
    positions[(vIdx + 1) * 3 + 1] = 0.003;
    positions[(vIdx + 1) * 3 + 2] = -ry;

    normals[vIdx * 3 + 1] = 1;
    normals[(vIdx + 1) * 3 + 1] = 1;

    const vCoord = s / 4;
    uvs[vIdx * 2] = 0;
    uvs[vIdx * 2 + 1] = vCoord;
    uvs[(vIdx + 1) * 2] = 1;
    uvs[(vIdx + 1) * 2 + 1] = vCoord;

    if (i < n - 1) {
      const a = vIdx;
      const b = vIdx + 1;
      const c = vIdx + 2;
      const d = vIdx + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}
