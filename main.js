import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';

const wrap = document.getElementById('canvas-wrap');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf4ece0);

const camera = new THREE.PerspectiveCamera(40, wrap.clientWidth / wrap.clientHeight, 0.1, 100);
camera.position.set(0, 1.3, 4.2);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(wrap.clientWidth, wrap.clientHeight);
renderer.setPixelRatio(window.devicePixelRatio);
wrap.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.2, 0);
controls.enableDamping = true;
controls.minDistance = 1.5;
controls.maxDistance = 8;
controls.autoRotate = true;
controls.autoRotateSpeed = 2.2;

scene.add(new THREE.HemisphereLight(0xffffff, 0x554433, 1.1));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
dirLight.position.set(3, 6, 4);
scene.add(dirLight);

const catGroup = new THREE.Group();
scene.add(catGroup);

// The mesh decals are projected onto. Set once the FBX model has loaded.
let targetMesh = null;

new FBXLoader().load('assets/maneki.fbx', (obj) => {
  // Normalize scale/position: fit the model into a ~2.4 unit tall figure centered on the ground.
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  box.getSize(size);
  const scale = 2.4 / size.y;
  obj.scale.setScalar(scale);

  const box2 = new THREE.Box3().setFromObject(obj);
  obj.position.x -= (box2.min.x + box2.max.x) / 2;
  obj.position.z -= (box2.min.z + box2.max.z) / 2;
  obj.position.y -= box2.min.y;

  obj.traverse((child) => {
    if (child.isMesh) {
      child.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.05 });
      targetMesh = child;
    }
  });

  catGroup.add(obj);
});

// =====================================================================
// Decal layers — illustrations are projected straight onto the model's
// surface (instead of relying on the model's UV map, which is a
// scattered auto-unwrap atlas and not usable for predictable placement).
// Drag directly on an existing decal to move it; scroll over it to resize.
// =====================================================================

let layers = [];
let nextId = 1;
let selectedId = null;

const raycaster = new THREE.Raycaster();
const mouseHelper = new THREE.Object3D(); // used purely to compute lookAt orientation

function ndcFromClient(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  return new THREE.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1
  );
}

function raycastModel(ndc) {
  if (!targetMesh) return null;
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObject(targetMesh, true);
  return hits.length ? hits[0] : null;
}

function computeOrientation(point, normal, spin) {
  const n = normal.clone().transformDirection(targetMesh.matrixWorld);
  mouseHelper.position.copy(point);
  mouseHelper.lookAt(point.clone().add(n));
  mouseHelper.rotation.z = spin;
  return mouseHelper.rotation.clone();
}

function buildDecalMesh(layer) {
  const orientation = computeOrientation(layer.point, layer.normal, layer.spin);
  const size = new THREE.Vector3(layer.width * layer.scale, layer.height * layer.scale, 0.5);
  const geometry = new DecalGeometry(targetMesh, layer.point, orientation, size);
  if (layer.mesh) catGroup.remove(layer.mesh);
  const mesh = new THREE.Mesh(geometry, layer.material);
  catGroup.add(mesh);
  layer.mesh = mesh;
}

function rebuildDecal(layer) {
  buildDecalMesh(layer);
}

// --- Layer list / controls UI ---
const layerListEl = document.getElementById('layerList');
const layerControlsEl = document.getElementById('layerControls');
const rotationSlider = document.getElementById('rotationSlider');
const scaleSlider = document.getElementById('scaleSlider');

function selectLayer(id) {
  selectedId = id;
  const layer = layers.find((l) => l.id === id);
  if (layer) {
    rotationSlider.value = (layer.spin * 180) / Math.PI;
    scaleSlider.value = layer.scale;
    layerControlsEl.classList.remove('hidden');
  } else {
    layerControlsEl.classList.add('hidden');
  }
  renderLayerList();
}

function renderLayerList() {
  layerListEl.innerHTML = '';
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    const row = document.createElement('div');
    row.className = 'layer-row' + (layer.id === selectedId ? ' selected' : '');
    const thumb = document.createElement('img');
    thumb.src = layer.img.src;
    const name = document.createElement('span');
    name.className = 'layer-name';
    name.textContent = layer.name;
    const del = document.createElement('button');
    del.textContent = '✕';
    del.title = '削除';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      removeLayer(layer.id);
    });
    row.appendChild(thumb);
    row.appendChild(name);
    row.appendChild(del);
    row.addEventListener('click', () => selectLayer(layer.id));
    layerListEl.appendChild(row);
  }
}

function removeLayer(id) {
  const layer = layers.find((l) => l.id === id);
  if (layer && layer.mesh) catGroup.remove(layer.mesh);
  layers = layers.filter((l) => l.id !== id);
  if (selectedId === id) selectedId = null;
  selectLayer(selectedId);
}

function defaultPlacement() {
  // Try a few screen points near the center to find a front-facing spot on the model.
  const candidates = [
    [0, -0.35], [0, -0.45], [0, -0.25], [0.2, -0.35], [-0.2, -0.35], [0, 0.05],
  ];
  for (const [x, y] of candidates) {
    const hit = raycastModel(new THREE.Vector2(x, y));
    if (hit) return { point: hit.point.clone(), normal: hit.face.normal.clone() };
  }
  return { point: new THREE.Vector3(0, 1.3, 0.45), normal: new THREE.Vector3(0, 0, 1) };
}

function addLayer(img, name) {
  const texture = new THREE.Texture(img);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
  });

  const aspect = img.naturalWidth / img.naturalHeight;
  const baseSize = 0.45;
  const { point, normal } = defaultPlacement();

  const layer = {
    id: nextId++,
    img,
    name,
    material,
    mesh: null,
    point,
    normal,
    spin: 0,
    scale: 1,
    width: aspect >= 1 ? baseSize : baseSize * aspect,
    height: aspect >= 1 ? baseSize / aspect : baseSize,
  };
  layers.push(layer);
  rebuildDecal(layer);
  selectLayer(layer.id);
}

rotationSlider.addEventListener('input', () => {
  const layer = layers.find((l) => l.id === selectedId);
  if (!layer) return;
  layer.spin = (Number(rotationSlider.value) * Math.PI) / 180;
  rebuildDecal(layer);
});

scaleSlider.addEventListener('input', () => {
  const layer = layers.find((l) => l.id === selectedId);
  if (!layer) return;
  layer.scale = Number(scaleSlider.value);
  rebuildDecal(layer);
});

document.getElementById('bringFrontBtn').addEventListener('click', () => {
  const layer = layers.find((l) => l.id === selectedId);
  if (!layer) return;
  rebuildDecal(layer); // re-adding moves it to the end of the parent's children list
});

document.getElementById('deleteLayerBtn').addEventListener('click', () => {
  if (selectedId != null) removeLayer(selectedId);
});

document.getElementById('clearAllBtn').addEventListener('click', () => {
  for (const layer of layers) {
    if (layer.mesh) catGroup.remove(layer.mesh);
  }
  layers = [];
  selectedId = null;
  selectLayer(null);
});

// --- File upload: each file becomes a new layer (multiple files supported) ---
const fileInput = document.getElementById('textureInput');
fileInput.addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []);
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => addLayer(img, file.name);
    img.src = url;
  }
  fileInput.value = '';
});

// --- Drag an existing decal to move it; wheel over it to resize ---
let dragging = null; // layer being dragged

function hitTestDecals(ndc) {
  if (!layers.length) return null;
  raycaster.setFromCamera(ndc, camera);
  const meshes = layers.map((l) => l.mesh).filter(Boolean);
  const hits = raycaster.intersectObjects(meshes, false);
  if (!hits.length) return null;
  return layers.find((l) => l.mesh === hits[0].object) || null;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  const ndc = ndcFromClient(e.clientX, e.clientY);
  const layer = hitTestDecals(ndc);
  if (!layer) return;
  selectLayer(layer.id);
  dragging = layer;
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const ndc = ndcFromClient(e.clientX, e.clientY);
  const hit = raycastModel(ndc);
  if (!hit) return;
  dragging.point = hit.point.clone();
  dragging.normal = hit.face.normal.clone();
  rebuildDecal(dragging);
});

function endDrag() {
  dragging = null;
  controls.enabled = true;
}
renderer.domElement.addEventListener('pointerup', endDrag);
renderer.domElement.addEventListener('pointercancel', endDrag);

renderer.domElement.addEventListener('wheel', (e) => {
  const ndc = ndcFromClient(e.clientX, e.clientY);
  const layer = hitTestDecals(ndc);
  if (!layer) return;
  e.preventDefault();
  selectLayer(layer.id);
  const delta = e.deltaY > 0 ? -0.08 : 0.08;
  layer.scale = Math.min(5, Math.max(0.2, layer.scale + delta));
  scaleSlider.value = layer.scale;
  rebuildDecal(layer);
}, { passive: false });

// --- Camera / controls boilerplate ---
const autoRotateCheckbox = document.getElementById('autoRotate');
autoRotateCheckbox.addEventListener('change', (e) => {
  controls.autoRotate = e.target.checked;
});

window.addEventListener('resize', () => {
  camera.aspect = wrap.clientWidth / wrap.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(wrap.clientWidth, wrap.clientHeight);
});

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});
