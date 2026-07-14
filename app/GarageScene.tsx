"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

type SceneService = {
  name: string;
  displayName: string;
  host: "windows" | "fedora";
  condition?: string;
};

type Props = {
  services: SceneService[];
  selectedName: string;
  onSelect: (name: string) => void;
  onOtisClick: () => void;
  otisSpeaking: boolean;
};

type OtisRig = {
  group: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  eyes: THREE.Mesh[];
};

const MACHINE_POSITIONS: Array<[number, number, number]> = [
  [-5.45, 0, -3.65], [-3.25, 0, -4.15], [-1.08, 0, -4.45],
  [1.08, 0, -4.45], [3.25, 0, -4.15], [5.45, 0, -3.65],
];

function labelTexture(text: string, accent: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 192;
  const context = canvas.getContext("2d");
  if (!context) return new THREE.Texture();
  context.fillStyle = "#0d1412";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = accent;
  context.fillRect(0, 0, 12, canvas.height);
  context.strokeStyle = "#34443f";
  context.lineWidth = 5;
  context.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
  context.fillStyle = "#77857f";
  context.font = "700 32px ui-monospace, monospace";
  context.fillText("SERVICE BAY · LIVE", 40, 56);
  context.fillStyle = "#eef2ef";
  context.font = "800 54px Arial";
  context.fillText(text.slice(0, 22).toUpperCase(), 40, 132);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function mat(color: number, roughness = .72, metalness = .35) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function addBox(
  group: THREE.Object3D,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material,
  cast = true,
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function addCylinder(
  group: THREE.Object3D,
  radius: number,
  length: number,
  position: [number, number, number],
  material: THREE.Material,
  rotation: [number, number, number] = [0, 0, 0],
) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 16), material);
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function conditionColor(condition = "healthy") {
  if (condition === "degraded" || condition === "blocked") return 0xe7a344;
  if (condition === "watch") return 0x73a9a0;
  return 0x63cb87;
}

function createMachine(service: SceneService, index: number) {
  const accent = conditionColor(service.condition);
  const group = new THREE.Group();
  group.name = `machine:${service.name}`;
  group.userData.serviceName = service.name;
  group.position.set(...(MACHINE_POSITIONS[index % MACHINE_POSITIONS.length] || [0, 0, -4]));
  group.rotation.y = group.position.x * -.028;

  const frame = mat(0x35423f, .38, .72);
  const dark = mat(0x0d1312, .82, .32);
  const inset = mat(0x19221f, .52, .58);
  const edge = mat(0x56645f, .28, .82);
  addBox(group, [1.58, 3.38, 1.22], [0, 1.69, 0], frame);
  addBox(group, [1.38, 3.14, 1.27], [0, 1.69, .015], dark);
  addBox(group, [.06, 3.18, .08], [-.68, 1.69, .68], edge);
  addBox(group, [.06, 3.18, .08], [.68, 1.69, .68], edge);

  const leds: THREE.Mesh[] = [];
  for (let unit = 0; unit < 6; unit += 1) {
    const y = .43 + unit * .47;
    addBox(group, [1.17, .32, .16], [0, y, .71], inset);
    addBox(group, [.48, .055, .012], [.22, y, .8], mat(0x2b3935, .7, .25), false);
    for (let light = 0; light < 3; light += 1) {
      const active = light === 0;
      const ledMaterial = new THREE.MeshStandardMaterial({
        color: active ? accent : 0x315047,
        emissive: active ? accent : 0x14251f,
        emissiveIntensity: active ? 3.1 : .25,
        roughness: .28,
      });
      const led = new THREE.Mesh(new THREE.SphereGeometry(.032, 10, 8), ledMaterial);
      led.position.set(-.47 + light * .14, y, .81);
      led.userData.pulseOffset = index * .7 + unit * .31;
      if (active) leds.push(led);
      group.add(led);
    }
  }

  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(1.52, .38),
    new THREE.MeshBasicMaterial({ map: labelTexture(service.displayName, `#${accent.toString(16).padStart(6, "0")}`) }),
  );
  sign.position.set(0, 3.65, .64);
  group.add(sign);

  const ringMaterial = new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0, depthWrite: false });
  const selectionRing = new THREE.Mesh(new THREE.RingGeometry(.84, .92, 40), ringMaterial);
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.set(0, .025, .12);
  group.add(selectionRing);

  const floorLight = new THREE.PointLight(accent, service.condition === "healthy" ? .38 : 1.15, 3.5, 2);
  floorLight.position.set(0, .38, .92);
  group.add(floorLight);
  group.userData.leds = leds;
  group.userData.selectionRing = selectionRing;
  group.traverse((child) => { child.userData.serviceName = service.name; });
  return group;
}

function limb(material: THREE.Material, length: number, radius: number) {
  const pivot = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length - radius * 2, 6, 10), material);
  mesh.position.y = -length / 2;
  mesh.castShadow = true;
  pivot.add(mesh);
  return pivot;
}

function buildOtis(): OtisRig {
  const group = new THREE.Group();
  group.name = "Otis";
  group.userData.kind = "otis";

  const uniform = mat(0x394742, .8, .08);
  const shirt = mat(0x202b28, .82, .06);
  const skin = mat(0xb98f6e, .88, 0);
  const dark = mat(0x111715, .72, .18);
  const boot = mat(0x090c0b, .8, .25);

  const hips = addBox(group, [.62, .34, .34], [0, .93, 0], uniform);
  hips.castShadow = true;
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.34, .58, 8, 16), shirt);
  torso.position.y = 1.38;
  torso.scale.set(1, 1, .76);
  torso.castShadow = true;
  group.add(torso);

  const head = new THREE.Group();
  head.position.y = 2.04;
  const face = new THREE.Mesh(new THREE.SphereGeometry(.31, 22, 18), skin);
  face.scale.y = 1.08;
  face.castShadow = true;
  head.add(face);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(.32, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), dark);
  hair.position.y = .15;
  head.add(hair);
  const eyes: THREE.Mesh[] = [];
  [-.115, .115].forEach((x) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(.027, 10, 8), dark);
    eye.position.set(x, .025, .292);
    eyes.push(eye);
    head.add(eye);
  });
  const nose = new THREE.Mesh(new THREE.ConeGeometry(.035, .1, 8), skin);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, -.035, .33);
  head.add(nose);
  group.add(head);

  const leftArm = limb(uniform, .75, .105);
  const rightArm = limb(uniform, .75, .105);
  leftArm.position.set(-.43, 1.64, 0);
  rightArm.position.set(.43, 1.64, 0);
  group.add(leftArm, rightArm);
  const leftHand = new THREE.Mesh(new THREE.SphereGeometry(.115, 12, 10), skin);
  const rightHand = leftHand.clone();
  leftHand.position.y = -.75;
  rightHand.position.y = -.75;
  leftArm.add(leftHand);
  rightArm.add(rightHand);

  const leftLeg = limb(uniform, .82, .13);
  const rightLeg = limb(uniform, .82, .13);
  leftLeg.position.set(-.18, .91, 0);
  rightLeg.position.set(.18, .91, 0);
  group.add(leftLeg, rightLeg);
  [leftLeg, rightLeg].forEach((leg) => {
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(.25, .16, .39), boot);
    shoe.position.set(0, -.82, .08);
    shoe.castShadow = true;
    leg.add(shoe);
  });

  const badge = new THREE.Mesh(new THREE.PlaneGeometry(.22, .15), new THREE.MeshBasicMaterial({ color: 0xe6dec5 }));
  badge.position.set(.16, 1.48, .275);
  group.add(badge);
  group.position.set(4.2, .86, 1.25);
  group.scale.setScalar(.92);
  group.traverse((child) => { child.userData.kind = "otis"; });
  return { group, head, leftArm, rightArm, leftLeg, rightLeg, eyes };
}

function addGarageDetails(room: THREE.Group) {
  const steel = mat(0x313a37, .42, .72);
  const concrete = mat(0x1b211f, .96, .04);
  const painted = mat(0x25312d, .75, .22);
  const red = mat(0x793626, .68, .28);
  const rubber = mat(0x111413, .95, .02);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(22, 22), concrete);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  room.add(floor);

  const patchMaterial = new THREE.MeshBasicMaterial({ color: 0x090c0b, transparent: true, opacity: .17, depthWrite: false });
  [[-5, 3, 1.8], [3.4, -.4, 2.4], [0, 4.7, 1.2]].forEach(([x, z, scale]) => {
    const patch = new THREE.Mesh(new THREE.CircleGeometry(scale, 28), patchMaterial);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(x, .014, z);
    patch.scale.y = .42;
    room.add(patch);
  });

  const wall = mat(0x151d1a, .92, .12);
  addBox(room, [22, 8, .32], [0, 4, -6.25], wall, false);
  addBox(room, [.32, 8, 20], [-9.65, 4, 2], wall, false);
  addBox(room, [.32, 8, 20], [9.65, 4, 2], wall, false);

  for (let y = .45; y < 7.8; y += .56) addBox(room, [19.2, .018, .025], [0, y, -6.06], steel, false);
  for (let x = -8; x <= 8; x += 4) addBox(room, [.17, .17, 18], [x, 6.55, 1.4], steel, false);
  for (let z = -5; z <= 7; z += 3) addBox(room, [19, .15, .15], [0, 6.55, z], steel, false);

  const door = new THREE.Group();
  addBox(door, [5.6, 4.9, .12], [0, 2.45, 0], mat(0x242d2a, .62, .68), false);
  for (let y = .38; y < 4.8; y += .43) addBox(door, [5.4, .035, .04], [0, y, .08], steel, false);
  addBox(door, [.18, 5.2, .28], [-2.9, 2.6, 0], steel, false);
  addBox(door, [.18, 5.2, .28], [2.9, 2.6, 0], steel, false);
  door.position.set(-6.25, 0, -6.02);
  room.add(door);

  const officeWindow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.1, 1.45),
    new THREE.MeshStandardMaterial({ color: 0x183330, emissive: 0x183c38, emissiveIntensity: .65, roughness: .24, metalness: .2 }),
  );
  officeWindow.position.set(5.8, 3.55, -6.04);
  room.add(officeWindow);
  addBox(room, [3.35, .12, .16], [5.8, 4.33, -5.97], steel, false);
  addBox(room, [3.35, .12, .16], [5.8, 2.77, -5.97], steel, false);
  addBox(room, [.12, 1.68, .16], [4.13, 3.55, -5.97], steel, false);
  addBox(room, [.12, 1.68, .16], [7.47, 3.55, -5.97], steel, false);
  addBox(room, [.08, 1.45, .12], [5.8, 3.55, -5.95], steel, false);

  const pipeMaterial = mat(0x785935, .46, .72);
  addCylinder(room, .07, 18, [0, 5.62, -5.92], pipeMaterial, [0, 0, Math.PI / 2]);
  addCylinder(room, .055, 18, [0, 5.36, -5.92], steel, [0, 0, Math.PI / 2]);
  [-7.8, 7.8].forEach((x) => addCylinder(room, .07, 4.8, [x, 3.4, -5.92], pipeMaterial));

  const toolChest = new THREE.Group();
  addBox(toolChest, [1.35, 1.35, .62], [0, .68, 0], red);
  for (let y = .25; y < 1.25; y += .22) {
    addBox(toolChest, [1.15, .035, .04], [0, y, .33], steel, false);
    addBox(toolChest, [.28, .025, .025], [0, y - .07, .36], steel, false);
  }
  toolChest.position.set(-8.6, 0, -4.9);
  room.add(toolChest);

  const tireStack = new THREE.Group();
  for (let y = .15; y < .85; y += .27) {
    const tire = new THREE.Mesh(new THREE.TorusGeometry(.43, .14, 12, 28), rubber);
    tire.rotation.x = Math.PI / 2;
    tire.position.y = y;
    tire.castShadow = true;
    tireStack.add(tire);
  }
  tireStack.position.set(8.45, 0, -4.85);
  room.add(tireStack);

  const lift = new THREE.Group();
  [-1.15, 1.15].forEach((x) => {
    addBox(lift, [.28, 4.4, .36], [x, 2.2, 0], painted);
    addBox(lift, [.7, .14, 1.1], [x * .62, .38, .24], steel);
  });
  addBox(lift, [2.6, .28, .42], [0, 4.12, 0], painted);
  lift.position.set(6.9, 0, 3.5);
  lift.rotation.y = -.08;
  room.add(lift);

  const stripeMaterial = new THREE.MeshBasicMaterial({ color: 0xc49136, transparent: true, opacity: .58 });
  [-6.5, -4.32, -2.16, 0, 2.16, 4.32, 6.5].forEach((x) => addBox(room, [.055, .018, 8.4], [x, .025, -1.5], stripeMaterial, false));
}

function addWorkbench(scene: THREE.Scene) {
  const bench = new THREE.Group();
  addBox(bench, [4.8, .25, 1.45], [0, 1.08, 2.15], mat(0x6b5131, .83, .04));
  [-2.08, 2.08].forEach((x) => addBox(bench, [.23, 1.08, .23], [x, .54, 2.15], mat(0x2a312e, .52, .72)));
  [-1.28, 0, 1.28].forEach((x) => {
    const monitor = addBox(bench, [1.08, .72, .1], [x, 1.75, 2.02], mat(0x222a27, .42, .62));
    monitor.rotation.x = -.08;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(.91, .55),
      new THREE.MeshBasicMaterial({ color: x === 0 ? 0x28583e : 0x17352e }),
    );
    screen.position.set(x, 1.75, 1.962);
    screen.rotation.y = Math.PI;
    bench.add(screen);
  });
  addBox(bench, [2.1, .08, .5], [0, 1.19, 1.66], mat(0x121715, .62, .28));
  scene.add(bench);
}

function dampAngle(current: number, target: number, lambda: number, delta: number) {
  const difference = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + difference * (1 - Math.exp(-lambda * delta));
}

export default function GarageScene({ services, selectedName, onSelect, onOtisClick, otisSpeaking }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef(selectedName);
  const onSelectRef = useRef(onSelect);
  const onOtisClickRef = useRef(onOtisClick);
  const otisSpeakingRef = useRef(otisSpeaking);
  const modeRef = useRef<"overview" | "walk">("overview");
  const [mode, setMode] = useState<"overview" | "walk">("overview");

  useEffect(() => { focusRef.current = selectedName; }, [selectedName]);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { onOtisClickRef.current = onOtisClick; }, [onOtisClick]);
  useEffect(() => { otisSpeakingRef.current = otisSpeaking; }, [otisSpeaking]);
  useEffect(() => { modeRef.current = mode; }, [mode]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x080c0b);
    scene.fog = new THREE.FogExp2(0x09100e, .026);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.55));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.setAttribute("aria-label", "Interactive three dimensional service garage");
    renderer.domElement.tabIndex = 0;
    mount.appendChild(renderer.domElement);

    const camera = new THREE.PerspectiveCamera(44, mount.clientWidth / mount.clientHeight, .1, 80);
    camera.position.set(0, 5.65, 12.8);
    const cameraTarget = new THREE.Vector3(0, 1.55, -1.7);
    const desiredCamera = camera.position.clone();
    const desiredTarget = cameraTarget.clone();
    const cameraGoal = new THREE.Vector3();
    const orbitOffset = new THREE.Vector3();
    const scaleGoal = new THREE.Vector3(1, 1, 1);

    scene.add(new THREE.HemisphereLight(0xa9cbbb, 0x0b0d0c, 1.55));
    const key = new THREE.DirectionalLight(0xe9f2df, 3.3);
    key.position.set(-4.5, 9.5, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1536, 1536);
    key.shadow.camera.left = -11;
    key.shadow.camera.right = 11;
    key.shadow.camera.top = 9;
    key.shadow.camera.bottom = -7;
    key.shadow.bias = -.00035;
    scene.add(key);
    const workLight = new THREE.PointLight(0xe6a04a, 18, 17, 2);
    workLight.position.set(0, 4.4, 3.4);
    scene.add(workLight);
    const coolFill = new THREE.PointLight(0x72a99f, 9, 15, 2);
    coolFill.position.set(-6.4, 3.8, -1.5);
    scene.add(coolFill);

    const room = new THREE.Group();
    scene.add(room);
    addGarageDetails(room);
    for (let x = -6.8; x <= 6.8; x += 4.5) {
      const fixture = addBox(room, [2.15, .08, .28], [x, 6.13, -.8], new THREE.MeshBasicMaterial({ color: 0xdce8dc }), false);
      const light = new THREE.PointLight(0xbad9c8, 2.1, 6.2, 2);
      light.position.copy(fixture.position).setY(5.85);
      room.add(light);
    }

    const machineGroups = new Map<string, THREE.Group>();
    services.slice(0, 6).forEach((service, index) => {
      const machine = createMachine(service, index);
      machineGroups.set(service.name, machine);
      scene.add(machine);
    });

    addWorkbench(scene);
    const otis = buildOtis();
    scene.add(otis.group);
    const otisPath = new THREE.CatmullRomCurve3([
      new THREE.Vector3(4.25, .86, 1.2),
      new THREE.Vector3(1.7, .86, .75),
      new THREE.Vector3(-1.7, .86, 1.05),
      new THREE.Vector3(-4.5, .86, .25),
      new THREE.Vector3(-2.6, .86, 2.65),
      new THREE.Vector3(1.6, .86, 2.7),
      new THREE.Vector3(4.25, .86, 1.2),
    ], true, "catmullrom", .55);
    const otisPosition = new THREE.Vector3();
    const otisTangent = new THREE.Vector3();
    let otisProgress = .015;

    const dustCount = 170;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i += 1) {
      dustPositions[i * 3] = (Math.random() - .5) * 19;
      dustPositions[i * 3 + 1] = Math.random() * 6;
      dustPositions[i * 3 + 2] = (Math.random() - .35) * 15;
    }
    const dustGeometry = new THREE.BufferGeometry();
    dustGeometry.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
    const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({ color: 0xd2c59e, size: .018, transparent: true, opacity: .22, depthWrite: false }));
    scene.add(dust);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let orbitX = 0;
    let orbitY = 0;
    let targetOrbitX = 0;
    let targetOrbitY = 0;
    let zoom = 0;
    let targetZoom = 0;
    let pointerParallaxX = 0;
    let pointerParallaxY = 0;
    let targetParallaxX = 0;
    let targetParallaxY = 0;

    function focusMachine(name: string) {
      const machine = machineGroups.get(name);
      if (!machine) {
        desiredCamera.set(0, 5.65, 12.8);
        desiredTarget.set(0, 1.55, -1.7);
        return;
      }
      desiredTarget.set(machine.position.x * .84, 1.58, machine.position.z + .1);
      desiredCamera.set(machine.position.x * .28, 4.75, 9.8);
    }

    function onPointerDown(event: PointerEvent) {
      dragging = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
      renderer.domElement.setPointerCapture(event.pointerId);
    }

    function onPointerMove(event: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect();
      targetParallaxX = ((event.clientX - rect.left) / rect.width - .5) * .32;
      targetParallaxY = ((event.clientY - rect.top) / rect.height - .5) * .18;
      if (!dragging) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 5) moved = true;
      if (modeRef.current === "walk") {
        targetOrbitX = THREE.MathUtils.clamp(targetOrbitX + dx * .0032, -.82, .82);
        targetOrbitY = THREE.MathUtils.clamp(targetOrbitY + dy * .0021, -.32, .32);
      }
      startX = event.clientX;
      startY = event.clientY;
    }

    function onPointerLeave() {
      targetParallaxX = 0;
      targetParallaxY = 0;
    }

    function onPointerUp(event: PointerEvent) {
      dragging = false;
      if (renderer.domElement.hasPointerCapture(event.pointerId)) renderer.domElement.releasePointerCapture(event.pointerId);
      if (moved) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects([...Array.from(machineGroups.values()), otis.group], true)
        .find((item) => item.object.userData.serviceName || item.object.userData.kind === "otis");
      if (hit?.object.userData.kind === "otis") onOtisClickRef.current();
      else if (hit?.object.userData.serviceName) onSelectRef.current(hit.object.userData.serviceName);
    }

    function onWheel(event: WheelEvent) {
      event.preventDefault();
      targetZoom = THREE.MathUtils.clamp(targetZoom + event.deltaY * .0022, -1.15, 2.25);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "ArrowLeft") targetOrbitX = THREE.MathUtils.clamp(targetOrbitX - .1, -.82, .82);
      if (event.key === "ArrowRight") targetOrbitX = THREE.MathUtils.clamp(targetOrbitX + .1, -.82, .82);
      if (event.key === "ArrowUp") targetOrbitY = THREE.MathUtils.clamp(targetOrbitY - .08, -.32, .32);
      if (event.key === "ArrowDown") targetOrbitY = THREE.MathUtils.clamp(targetOrbitY + .08, -.32, .32);
    }

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
    renderer.domElement.addEventListener("keydown", onKeyDown);

    let animationId = 0;
    let previousFocus = "";
    let isVisible = true;
    const clock = new THREE.Clock();

    function animate() {
      const delta = Math.min(clock.getDelta(), .05);
      const elapsed = clock.elapsedTime;
      if (!isVisible) {
        animationId = requestAnimationFrame(animate);
        return;
      }

      if (focusRef.current !== previousFocus) {
        focusMachine(focusRef.current);
        previousFocus = focusRef.current;
      }

      const smoothCamera = 1 - Math.exp(-4.8 * delta);
      const smoothTarget = 1 - Math.exp(-6.2 * delta);
      orbitX += (targetOrbitX - orbitX) * (1 - Math.exp(-8 * delta));
      orbitY += (targetOrbitY - orbitY) * (1 - Math.exp(-8 * delta));
      zoom += (targetZoom - zoom) * (1 - Math.exp(-7 * delta));
      pointerParallaxX += (targetParallaxX - pointerParallaxX) * (1 - Math.exp(-3.5 * delta));
      pointerParallaxY += (targetParallaxY - pointerParallaxY) * (1 - Math.exp(-3.5 * delta));

      if (modeRef.current === "walk") {
        orbitOffset.set(Math.sin(orbitX) * 4.2, orbitY * 3.1, (1 - Math.cos(orbitX)) * 2.5 + zoom);
      } else {
        orbitOffset.set(pointerParallaxX, -pointerParallaxY, zoom * .45);
      }
      cameraGoal.copy(desiredCamera).add(orbitOffset);
      camera.position.lerp(cameraGoal, smoothCamera);
      cameraTarget.lerp(desiredTarget, smoothTarget);
      camera.lookAt(cameraTarget);

      machineGroups.forEach((group, name) => {
        const selected = name === focusRef.current;
        scaleGoal.setScalar(selected ? 1.025 : 1);
        group.scale.lerp(scaleGoal, 1 - Math.exp(-7 * delta));
        const ring = group.userData.selectionRing as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
        ring.material.opacity += ((selected ? .48 + Math.sin(elapsed * 3.1) * .12 : 0) - ring.material.opacity) * (1 - Math.exp(-8 * delta));
        (group.userData.leds as THREE.Mesh[]).forEach((led) => {
          const ledMaterial = led.material as THREE.MeshStandardMaterial;
          ledMaterial.emissiveIntensity = 2.7 + Math.sin(elapsed * 2.2 + Number(led.userData.pulseOffset)) * .55;
        });
      });

      const speaking = otisSpeakingRef.current;
      if (!speaking) otisProgress = (otisProgress + delta * .018) % 1;
      otisPath.getPointAt(otisProgress, otisPosition);
      otisPath.getTangentAt(otisProgress, otisTangent);
      otis.group.position.lerp(otisPosition, 1 - Math.exp(-8 * delta));
      const walkHeading = Math.atan2(otisTangent.x, otisTangent.z);
      const speakingHeading = Math.atan2(camera.position.x - otis.group.position.x, camera.position.z - otis.group.position.z);
      otis.group.rotation.y = dampAngle(otis.group.rotation.y, speaking ? speakingHeading : walkHeading, speaking ? 7 : 10, delta);

      const stride = speaking ? 0 : Math.sin(elapsed * 5.4) * .48;
      otis.leftLeg.rotation.x += (stride - otis.leftLeg.rotation.x) * (1 - Math.exp(-11 * delta));
      otis.rightLeg.rotation.x += (-stride - otis.rightLeg.rotation.x) * (1 - Math.exp(-11 * delta));
      otis.leftArm.rotation.x += ((-stride * .72) - otis.leftArm.rotation.x) * (1 - Math.exp(-10 * delta));
      const rightArmTarget = speaking ? -1.02 + Math.sin(elapsed * 4.2) * .16 : stride * .72;
      otis.rightArm.rotation.x += (rightArmTarget - otis.rightArm.rotation.x) * (1 - Math.exp(-10 * delta));
      otis.rightArm.rotation.z += ((speaking ? -.45 : 0) - otis.rightArm.rotation.z) * (1 - Math.exp(-10 * delta));
      otis.head.rotation.x = Math.sin(elapsed * (speaking ? 3.1 : 1.15)) * (speaking ? .045 : .018);
      otis.head.rotation.y = Math.sin(elapsed * .7) * .055;
      otis.group.position.y = otisPosition.y + (speaking ? Math.sin(elapsed * 2.6) * .006 : Math.abs(Math.sin(elapsed * 5.4)) * .025);
      const blink = Math.sin(elapsed * .82) > .992 ? .12 : 1;
      otis.eyes.forEach((eye) => { eye.scale.y = blink; });

      dust.rotation.y = elapsed * .006;
      dust.position.y = Math.sin(elapsed * .17) * .08;
      workLight.intensity = 17.5 + Math.sin(elapsed * .45) * .35;
      renderer.render(scene, camera);
      animationId = requestAnimationFrame(animate);
    }
    animate();

    function onVisibilityChange() {
      isVisible = document.visibilityState === "visible";
      if (isVisible) clock.getDelta();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    const resizeObserver = new ResizeObserver(() => {
      if (!mount.clientWidth || !mount.clientHeight) return;
      camera.aspect = mount.clientWidth / mount.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(mount.clientWidth, mount.clientHeight);
    });
    resizeObserver.observe(mount);

    return () => {
      cancelAnimationFrame(animationId);
      resizeObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("wheel", onWheel);
      renderer.domElement.removeEventListener("keydown", onKeyDown);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
          object.geometry?.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((material) => {
            const mapped = material as THREE.MeshBasicMaterial;
            mapped.map?.dispose();
            material.dispose();
          });
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [services]);

  return <section className="machine-floor-3d" aria-label="Interactive machine floor">
    <div ref={mountRef} className="scene-canvas" />
    <div className="scene-vignette" />
    <div className="scene-title"><span>LIVE MACHINE FLOOR</span><b>3D SERVICE GARAGE</b><small>CLICK EQUIPMENT · SCROLL TO ZOOM · DRAG IN WALK MODE</small></div>
    <div className="scene-controls"><button className={mode === "overview" ? "active" : ""} onClick={() => setMode("overview")}>OVERVIEW</button><button className={mode === "walk" ? "active" : ""} onClick={() => setMode("walk")}>WALK MODE</button></div>
    <div className="scene-motion-status"><i /> FLUID MOTION</div>
    <div className="scene-legend"><span><i className="healthy"/> NORMAL</span><span><i className="watch"/> AFFECTED</span><span><i className="degraded"/> ATTENTION</span></div>
  </section>;
}
