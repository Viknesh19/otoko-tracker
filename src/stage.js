// The 3D hero: a queue of cover slabs standing on a mirror floor. Each cover is its own light source.
import * as THREE from "./vendor/three.module.min.js";

const WIDTH = 2;
const HEIGHT = 3;
const LIFT = 0.1;
const MIN_SLABS = 9;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const vertexShader = `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  varying float vFace;
  void main() {
    vUv = uv;
    vFace = abs(normal.z);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const slabShader = `
  uniform sampler2D map;
  uniform vec3 base;
  uniform float alpha;
  uniform float lit;
  uniform float fog;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  varying float vFace;

  // Reflection of a six-pane window behind the viewer.
  float windowPane(vec3 ray) {
    vec2 p = (ray.xy / max(ray.z, 0.05) - vec2(-0.34, 0.2)) / vec2(0.17, 0.24);
    p.x += p.y * 0.12;
    vec2 edge = smoothstep(1.0, 0.94, abs(p));
    float mullions = smoothstep(0.03, 0.06, abs(p.x)) * smoothstep(0.03, 0.05, abs(abs(p.y) - 0.34));
    return edge.x * edge.y * mullions;
  }

  void main() {
    float depth = max(-vWorld.y, 0.0);
    vec3 color = texture2D(map, vUv, depth * 2.4).rgb * lit;
    vec3 view = normalize(cameraPosition - vWorld);
    vec3 normal = normalize(vNormalW);
    float rim = pow(1.0 - abs(dot(view, normal)), 3.0);

    // Edges glow like lit acrylic, faces are glossy.
    color = mix(color * 1.5 + 0.06, color + windowPane(reflect(-view, normal)) * 0.13 + rim * 0.12, step(0.9, vFace));
    color = mix(color, base, fog);
    if (vWorld.y < 0.0) color = mix(base, color, 0.42 * exp(-depth * 1.15));
    gl_FragColor = vec4(color, alpha);
    #include <colorspace_fragment>
  }
`;

const lightHead = `
  uniform sampler2D map;
  uniform float strength;
  varying vec2 vUv;
  vec3 spill(vec2 uv, float lod) {
    vec3 sum = vec3(0.0);
    for (int x = -1; x <= 1; x++)
      for (int y = -1; y <= 1; y++)
        sum += textureLod(map, clamp(uv + vec2(x, y) * 0.12, 0.06, 0.94), lod).rgb;
    sum /= 9.0;
    return max(mix(vec3(dot(sum, vec3(0.3, 0.6, 0.1))), sum, 1.5), 0.0);
  }
`;

const haloShader = `${lightHead}
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float falloff = pow(max(1.0 - length(p), 0.0), 2.0);
    gl_FragColor = vec4(spill(vUv * 1.6 - 0.3, 6.0), falloff * strength);
    #include <colorspace_fragment>
  }
`;

const poolShader = `${lightHead}
  void main() {
    float edge = smoothstep(0.0, 0.32, vUv.x) * smoothstep(1.0, 0.68, vUv.x);
    float falloff = edge * pow(1.0 - vUv.y, 1.8) * smoothstep(0.0, 0.04, vUv.y);
    gl_FragColor = vec4(spill(vec2(vUv.x, vUv.y * 0.8), 5.0), falloff * strength);
    #include <colorspace_fragment>
  }
`;

function slabGeometry() {
  const r = 0.07;
  const x = WIDTH / 2;
  const y = HEIGHT / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -y).lineTo(x - r, -y).quadraticCurveTo(x, -y, x, -y + r);
  shape.lineTo(x, y - r).quadraticCurveTo(x, y, x - r, y).lineTo(-x + r, y);
  shape.quadraticCurveTo(-x, y, -x, y - r).lineTo(-x, -y + r).quadraticCurveTo(-x, -y, -x + r, -y);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false, curveSegments: 6 });
  geometry.translate(0, y, -0.12);

  // Project the cover straight through, so the sides pick up the colour of the nearest cover edge.
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, (position.getX(i) + x) / WIDTH, position.getY(i) / HEIGHT);
  }
  return geometry;
}

function poolGeometry() {
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  // Light leaves the slab at its own width and spreads out across the floor.
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(
    [-3.4, 0, 5.2, 3.4, 0, 5.2, -1.5, 0, 0, 1.5, 0, 0], 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
  return geometry;
}

// Ink posters stand in until there is a library. Each one is numbered: episode one, episode two...
function posterCanvas(index, colors) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 768;
  const ctx = canvas.getContext("2d");
  const [paper, ink] = [["#e4e5df", "#0d0e0f"], ["#17191c", "#e4e5df"]][index % 2];
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, 512, 768);
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;

  const disc = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
  const drawings = [
    () => { // focus lines around a sun
      for (let i = 0; i < 90; i++) {
        const angle = (i / 90) * Math.PI * 2;
        const width = 0.008 + ((i * 7) % 5) * 0.005;
        const inner = 190 + ((i * 37) % 60);
        ctx.beginPath();
        ctx.moveTo(256 + Math.cos(angle) * inner, 330 + Math.sin(angle) * inner);
        ctx.lineTo(256 + Math.cos(angle - width) * 800, 330 + Math.sin(angle - width) * 800);
        ctx.lineTo(256 + Math.cos(angle + width) * 800, 330 + Math.sin(angle + width) * 800);
        ctx.fill();
      }
      ctx.fillStyle = colors.accent;
      disc(256, 330, 120);
    },
    () => { // halftone moon
      for (let y = 0; y < 48; y++) {
        for (let x = 0; x < 33; x++) {
          const distance = Math.hypot(x * 16 - 330, y * 16 - 250);
          const size = distance < 200 ? 8.6 : Math.max(0, 6.5 - distance / 75);
          if (size > 0.4) disc(x * 16 + (y % 2) * 8, y * 16, size);
        }
      }
    },
    () => { // sea and horizon
      disc(256, 300, 170);
      ctx.fillStyle = paper;
      for (let i = 0; i < 9; i++) ctx.fillRect(0, 300 + i * 20, 512, 3 + i * 1.8);
      ctx.fillStyle = ink;
      for (let i = 0; i < 12; i++) ctx.fillRect((i * 97) % 220, 490 + i * 13, 130 + ((i * 53) % 200), 3);
    },
    () => { // city at night
      disc(370, 170, 78);
      for (let i = 0; i < 11; i++) ctx.fillRect(i * 48 - 8, 390 + ((i * 89) % 170), 42, 768);
      ctx.fillStyle = paper;
      for (let i = 0; i < 70; i++) ctx.fillRect(4 + (i % 22) * 24, 590 + ((i * 41) % 150), 6, 10);
    },
    () => { // ripples
      ctx.lineWidth = 9;
      for (let r = 24; r < 640; r += 30) { ctx.beginPath(); ctx.arc(120, 560, r, 0, Math.PI * 2); ctx.stroke(); }
      disc(120, 560, 24);
    },
  ];
  drawings[index % drawings.length]();

  ctx.fillStyle = paper;
  ctx.fillRect(400, 40, 80, 232);
  ctx.fillStyle = ink;
  ctx.font = "700 60px 'Yu Gothic', 'Hiragino Sans', 'Noto Sans JP', 'Noto Sans CJK JP', sans-serif";
  ctx.textAlign = "center";
  ["第", "一二三四五六七八九"[index % 9], "話"].forEach((glyph, row) => ctx.fillText(glyph, 440, 104 + row * 72));
  return canvas;
}

function blankCanvas(colors) {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = colors.raised;
  ctx.fillRect(0, 0, 64, 96);
  return canvas;
}

function asTexture(source, renderer) {
  const texture = source instanceof THREE.Texture ? source : new THREE.CanvasTexture(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

// Where a slab stands, by its distance from the front of the queue. Negative means walking out of frame.
function placeOnPath(d) {
  if (d < 0) return { x: d * 3.4, z: -d * 2.6, turn: -0.34 - d * 0.5 };
  return { x: 2.75 * Math.sin(d * 0.62), z: -2.15 * d, turn: -0.34 + Math.min(d, 1) * 0.12 };
}

const modulo = (value, n) => ((value % n) + n) % n;

export function createStage(canvas, onPick) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  const loader = new THREE.TextureLoader();
  const raycaster = new THREE.Raycaster();
  const slabMesh = slabGeometry();
  const haloMesh = new THREE.PlaneGeometry(7.6, 8.6);
  const poolMesh = poolGeometry();
  const pointer = { x: 0, y: 0 };
  const eye = { x: 0, y: 0 };

  let slabs = [];
  let covers = [];
  let colors = {};
  let target = 0;
  let position = 0;
  let pulse = 0;
  let visible = true;
  let frame = 0;
  let last = 0;

  function clear() {
    slabs.forEach(({ group, uniforms, light, floor }) => {
      scene.remove(group);
      uniforms.map.value.dispose();
      group.traverse((node) => node.material?.dispose());
      light.map = floor.map = null;
    });
    slabs = [];
  }

  function addSlab(cover, index) {
    const texture = asTexture(
      cover.poster === undefined ? blankCanvas(colors) : posterCanvas(cover.poster, colors), renderer);
    const map = { value: texture };
    const uniforms = {
      map,
      base: { value: new THREE.Color(colors.base) },
      alpha: { value: 1 },
      lit: { value: 1 },
      fog: { value: 0 },
    };
    const light = { map, strength: { value: 0 } };
    const floor = { map, strength: { value: 0 } };
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader: slabShader, transparent: true });
    const glow = (shaderUniforms, fragmentShader) => new THREE.ShaderMaterial({
      uniforms: shaderUniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });

    const slab = new THREE.Mesh(slabMesh, material);
    slab.position.y = LIFT;
    slab.userData.index = index;
    const mirror = new THREE.Mesh(slabMesh, material);
    mirror.scale.y = -1;
    mirror.position.y = -LIFT;
    const halo = new THREE.Mesh(haloMesh, glow(light, haloShader));
    halo.position.set(0, HEIGHT / 2 + LIFT, -0.3);
    const pool = new THREE.Mesh(poolMesh, glow(floor, poolShader));
    pool.position.y = 0.01;

    const group = new THREE.Group();
    group.add(slab, mirror, halo, pool);
    scene.add(group);
    slabs.push({ group, slab, uniforms, light, floor, empty: !cover.url && cover.poster === undefined });

    if (cover.url) loadCover(cover.url, map);
  }

  function loadCover(url, map) {
    const placeholder = map.value;
    const apply = (texture) => {
      // The slab may have been rebuilt while the image was loading.
      if (!slabs.some((item) => item.uniforms.map === map)) return texture.dispose();
      map.value = asTexture(texture, renderer);
      placeholder.dispose();
      invalidate();
    };
    // AniList serves the same file in a larger size under /large/.
    loader.load(url.replace("/cover/medium/", "/cover/large/"), apply, undefined, () => {
      loader.load(url, apply, undefined, () => {});
    });
  }

  function build() {
    clear();
    renderer.setClearColor(colors.base, 1);
    const list = [...covers];
    if (list.length !== 1 || !covers[0].solo) while (list.length < MIN_SLABS) list.push({});
    list.forEach(addSlab);
  }

  function layout(time) {
    const n = slabs.length;
    slabs.forEach((item, index) => {
      let d = n > 1 ? modulo(index - position, n) : 0;
      if (d > n - 1 + 1e-3) d -= n;
      const { x, z, turn } = placeOnPath(d);
      const front = Math.max(0, 1 - Math.abs(d));
      const fade = d < 0 ? Math.max(0, 1 + d * 1.25) : 1;
      const fog = 1 - Math.exp(-Math.pow(Math.max(d, 0) * 0.27, 1.5));

      item.group.position.set(x, 0, z);
      item.group.rotation.y = turn + Math.sin(time * 0.45 + index * 1.7) * 0.05;
      item.slab.position.y = LIFT + Math.sin(pulse * Math.PI) * 0.16 * front;
      item.uniforms.alpha.value = fade;
      item.uniforms.fog.value = fog;
      item.uniforms.lit.value = 0.72 + front * 0.28 + pulse * 0.5 * front;
      const glow = (item.empty ? 0.1 : 1) * fade * (1 - fog);
      item.light.strength.value = glow * (colors.halo * (0.45 + 0.55 * front) + pulse * 0.35 * front);
      item.floor.strength.value = glow * (colors.pool * (0.5 + 0.5 * front) + pulse * 0.4 * front);
      item.group.visible = fade > 0.01;
    });
  }

  function draw(time) {
    layout(time);
    camera.position.set(-0.5 + eye.x * 0.7, 1.75 - eye.y * 0.35, camera.userData.distance);
    camera.lookAt(0, 1.35, 0);
    renderer.render(scene, camera);
  }

  function tick(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    position += (target - position) * (1 - Math.exp(-dt * 4.2));
    pulse = Math.max(0, pulse - dt * 1.5);
    eye.x += (pointer.x - eye.x) * (1 - Math.exp(-dt * 3));
    eye.y += (pointer.y - eye.y) * (1 - Math.exp(-dt * 3));
    draw(now / 1000);
    frame = requestAnimationFrame(tick);
  }

  // Runs continuously only while on screen. With reduced motion it draws single still frames.
  function invalidate() {
    cancelAnimationFrame(frame);
    if (!visible || !slabs.length) return;
    if (reducedMotion.matches) {
      position = target;
      pulse = 0;
      eye.x = eye.y = 0;
      frame = requestAnimationFrame(() => draw(0));
    } else {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const narrow = width < 960;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.userData.distance = narrow ? 14.5 : 8.6;
    // Slide the picture so the first slab sits right of the text, or above it on a phone.
    const [x, y] = narrow ? [0.5, 0.29] : [0.66, 0.5];
    camera.setViewOffset(width, height, (0.5 - x) * width, (0.5 - y) * height, width, height);
    invalidate();
  }

  function pick(event) {
    const box = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      1 - ((event.clientY - box.top) / box.height) * 2,
    ), camera);
    const hit = raycaster.intersectObjects(slabs.map((item) => item.slab))[0];
    return hit ? hit.object.userData.index : -1;
  }

  // The hero content sits above the canvas, so listen there and ignore real controls.
  const onHero = (event) => event.target.classList?.contains("hero");
  window.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (event.clientY / window.innerHeight) * 2 - 1;
    if (onHero(event)) event.target.style.cursor = covers.length > 1 && pick(event) >= 0 ? "pointer" : "";
  }, { passive: true });
  window.addEventListener("click", (event) => {
    if (!onHero(event) || covers.length < 2) return;
    const cover = covers[pick(event)];
    if (cover) onPick(cover.id);
  });
  reducedMotion.addEventListener("change", invalidate);
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    invalidate();
  }).observe(canvas);

  return {
    update(nextCovers, nextColors) {
      covers = nextCovers;
      colors = nextColors;
      const arriving = !slabs.length;
      build();
      // The queue walks in on first load.
      target = 0;
      position = arriving && slabs.length > 1 ? -1.6 : 0;
      resize();
    },
    show(id) {
      const index = covers.findIndex((cover) => cover.id === id);
      if (index < 0 || slabs.length < 2) return;
      const n = slabs.length;
      const step = modulo(index - target, n);
      target += step > n / 2 ? step - n : step;
      invalidate();
    },
    pulse() {
      pulse = 1;
      invalidate();
    },
  };
}
