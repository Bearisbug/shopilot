// 浏览器里的渲染端：读 GLB，按零件名给材质，布光，路径追踪，自己做色调映射，交回透明底的 PNG
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { GradientEquirectTexture, ShapedAreaLight, WebGLPathTracer } from "three-gpu-pathtracer";

let renderer;
let tracer;

window.shoot = async ({ glb, parts, word, turn = [0, 0, 0], lights, exposure, frame, from = [0, 0, 20], aspect, height, samples }) => {
  const width = Math.round(height * aspect);
  renderer ??= new THREE.WebGLRenderer({ alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height);
  renderer.setClearColor(0, 0);

  const scene = new THREE.Scene();
  const thing = new THREE.Group();
  const model = await new GLTFLoader().parseAsync(Uint8Array.from(atob(glb), (c) => c.charCodeAt(0)).buffer, "");
  model.scene.traverse((o) => {
    if (!o.isMesh) return;
    let n = o;
    while (n && !parts[n.name]) n = n.parent;
    if (!n) throw new Error(`没给材质：${o.name || o.parent?.name}`);
    o.material = new THREE.MeshPhysicalMaterial({ metalness: 0, ...parts[n.name], color: new THREE.Color(parts[n.name].color) });
  });
  thing.add(model.scene);
  if (word) thing.add(await sticker(word));
  thing.rotation.set(...turn.map((d) => (d * Math.PI) / 180));
  scene.add(thing);

  for (const l of lights) {
    const lamp = new ShapedAreaLight(new THREE.Color(l.color), l.power, ...l.size);
    lamp.position.set(...l.at);
    lamp.lookAt(...(l.to ?? [0, 0, 0]));
    scene.add(lamp);
  }
  const sky = new GradientEquirectTexture(16);
  sky.topColor.set("#e9d8c6");
  sky.bottomColor.set("#3a2a1e");
  sky.exponent = 1;
  sky.update();
  scene.environment = sky;
  scene.environmentIntensity = 0.5;

  const [cx, cy, half] = frame;
  const camera = new THREE.OrthographicCamera(cx - half * aspect, cx + half * aspect, cy + half, cy - half, 0.1, 60);
  camera.position.set(...from);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);

  tracer ??= Object.assign(new WebGLPathTracer(renderer), { bounces: 6, filterGlossyFactor: 0.4, renderToCanvas: false, dynamicLowRes: false, minSamples: 1, fadeDuration: 0, renderDelay: 0, rasterizeScene: false });
  tracer.tiles.set(1, 1);
  tracer.setScene(scene, camera);
  while (tracer.samples < samples) {
    tracer.renderSample();
    if (tracer.isCompiling || Math.floor(tracer.samples) % 8 === 0) await new Promise((r) => setTimeout(r));
  }
  const buf = new Float32Array(width * height * 4);
  renderer.readRenderTargetPixels(tracer.target, 0, 0, width, height, buf);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = ((height - 1 - y) * width + x) * 4;
      const o = (y * width + x) * 4;
      const a = Math.min(1, Math.max(0, buf[i + 3]));
      if (a > 0.002) {
        const rgb = neutral([0, 1, 2].map((j) => (buf[i + j] / a) * exposure));
        rgb.forEach((c, j) => (image.data[o + j] = Math.round(encode(c) * 255 + Math.random() - 0.5)));
      }
      image.data[o + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
};

/** 气泡正面的字：用页面字体写在画布上，当贴图 */
async function sticker({ text, color, size, z, glow }) {
  const font = '600 200px Inter, "Noto Sans Thai"';
  await document.fonts.load(font, text);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 120;
  canvas.height = 340;
  Object.assign(ctx, { font, fillStyle: "#fff", textBaseline: "middle" });
  ctx.fillText(text, 60, 175);
  const alphaMap = new THREE.CanvasTexture(canvas);
  alphaMap.anisotropy = 8;
  const ink = new THREE.Color(color);
  const material = new THREE.MeshPhysicalMaterial({ color: ink, emissive: ink, emissiveIntensity: glow, roughness: 0.5, transparent: true, alphaMap, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry((canvas.width * size) / 200, (canvas.height * size) / 200), material);
  mesh.position.z = z;
  return mesh;
}

/** Khronos PBR Neutral：基本色尽量不变，只压高光 */
function neutral(rgb) {
  const low = Math.min(...rgb);
  const off = low < 0.08 ? low - 6.25 * low * low : 0.04;
  const c = rgb.map((k) => k - off);
  const peak = Math.max(...c);
  if (peak < 0.76) return c;
  const top = 1 - 0.24 ** 2 / (peak + 0.24 - 0.76);
  const g = 1 - 1 / (0.15 * (peak - top) + 1);
  return c.map((k) => ((k * top) / peak) * (1 - g) + top * g);
}
const encode = (k) => (k <= 0.0031308 ? 12.92 * Math.max(k, 0) : 1.055 * Math.min(k, 1) ** (1 / 2.4) - 0.055);
