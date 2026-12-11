// Avatar 3D con three.js + @pixiv/three-vrm. Se carga solo si existe el
// modelo (/avatar/model.vrm, exportado desde VRoid Studio).
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import type { Face } from './avatar.ts';
import type { Mood } from './persona.ts';

const MOOD_TO_EXPRESSION: Record<Mood, string | null> = {
  neutral: null,
  happy: 'happy',
  angry: 'angry',
  surprised: 'surprised',
  relaxed: 'relaxed',
};

export async function mountVrm(container: HTMLElement, url: string): Promise<Face> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync(url);
  const vrm = gltf.userData.vrm as VRM;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm); // los modelos VRM 0.x miran al lado contrario

  const width = container.clientWidth || 300;
  const height = container.clientHeight || 300;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  // Resolución acotada: en un móvil 3x renderizar a 1,5x se ve igual de nítido
  // a este tamaño y gasta ~4 veces menos GPU.
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
  renderer.setSize(width, height);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.add(vrm.scene);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(0.5, 1.5, 2);
  scene.add(key);
  scene.add(new THREE.AmbientLight(0xc9a7ff, 0.9));
  const rim = new THREE.DirectionalLight(0x9d4edd, 1.4);
  rim.position.set(-1, 1.5, -1.5);
  scene.add(rim);

  // Encuadre de busto: cámara a la altura de la cabeza.
  const head = vrm.humanoid.getNormalizedBoneNode('head');
  const headPos = new THREE.Vector3();
  vrm.scene.updateMatrixWorld(true);
  head?.getWorldPosition(headPos);
  const camera = new THREE.PerspectiveCamera(24, width / height, 0.1, 20);
  camera.position.set(0, headPos.y - 0.02, 1.6);
  camera.lookAt(0, headPos.y - 0.14, 0);

  // Bajar los brazos de la pose en T.
  const lArm = vrm.humanoid.getNormalizedBoneNode('leftUpperArm');
  const rArm = vrm.humanoid.getNormalizedBoneNode('rightUpperArm');
  if (lArm) lArm.rotation.z = -1.2;
  if (rArm) rArm.rotation.z = 1.2;
  const chest = vrm.humanoid.getNormalizedBoneNode('chest') ?? vrm.humanoid.getNormalizedBoneNode('spine');
  const neck = vrm.humanoid.getNormalizedBoneNode('neck');

  // Mirar a la cámara.
  if (vrm.lookAt) vrm.lookAt.target = camera;

  container.replaceChildren(renderer.domElement);

  let mood: Mood = 'neutral';
  let talking = false;
  let nextBlink = 2;
  let blinkT = -1;
  const clock = new THREE.Clock();
  const em = vrm.expressionManager;

  const setExpr = (name: string, v: number) => {
    if (em?.getExpression(name)) em.setValue(name, v);
  };

  // Visible en pantalla? (si no, no se renderiza nada).
  let onScreen = true;
  new IntersectionObserver(([e]) => {
    onScreen = !!e?.isIntersecting;
  }).observe(container);

  // Tope de fps: 30 hablando, 15 en uso, 5 tras 40 s sin tocar nada o si
  // el avatar está pequeño (pestañas que no son Inicio). Ahorra GPU y calor.
  let lastActive = performance.now();
  const wake = () => {
    lastActive = performance.now();
  };
  for (const ev of ['pointerdown', 'scroll', 'keydown'] as const) {
    addEventListener(ev, wake, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', wake);
  let acc = 0;
  const loop = () => {
    requestAnimationFrame(loop);
    if (!onScreen || document.visibilityState !== 'visible') {
      clock.getDelta();
      return;
    }
    const small = container.clientWidth < 180;
    const idle = performance.now() - lastActive > 40_000;
    const fps = talking ? 30 : small || idle ? 5 : 15;
    acc += clock.getDelta();
    if (acc < 1 / fps) return;
    const dt = Math.min(acc, 0.1);
    acc = 0;
    const t = clock.elapsedTime;
    // Respiración y balanceo suave.
    if (chest) chest.rotation.x = Math.sin(t * 1.6) * 0.02;
    if (neck) neck.rotation.y = Math.sin(t * 0.5) * 0.06;
    // Parpadeo.
    if (t > nextBlink && blinkT < 0) blinkT = 0;
    if (blinkT >= 0) {
      blinkT += dt;
      const v = blinkT < 0.07 ? blinkT / 0.07 : Math.max(0, 1 - (blinkT - 0.07) / 0.08);
      setExpr('blink', mood === 'happy' ? 0 : v);
      if (blinkT > 0.15) {
        blinkT = -1;
        nextBlink = t + 2.5 + Math.random() * 3.5;
      }
    }
    // Boca al hablar.
    setExpr('aa', talking ? 0.25 + 0.55 * Math.abs(Math.sin(t * 14)) : 0);
    // Expresión.
    for (const [m, name] of Object.entries(MOOD_TO_EXPRESSION)) {
      if (name) setExpr(name, m === mood ? 0.85 : 0);
    }
    vrm.update(dt);
    renderer.render(scene, camera);
  };
  requestAnimationFrame(loop);

  new ResizeObserver(() => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }).observe(container);

  return {
    setMood(m) {
      mood = m;
    },
    setTalking(on) {
      talking = on;
      wake();
    },
  };
}
