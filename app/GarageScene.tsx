'use client';

import { ContactShadows, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { ObservedService } from './observed-evidence';
import { OTIS_ACTIVITY_LABELS, type OtisActivity } from './otis-voice';

type EnvironmentState = 'live' | 'preview' | 'unavailable';
type CameraPreset = 'overview' | 'rack' | 'otis';

type GarageSceneProps = {
  services: ObservedService[];
  selectedName: string;
  onSelect: (name: string) => void;
  onOtisClick: () => void;
  otisActivity: OtisActivity;
};

type SceneStatusProps = {
  environment: EnvironmentState;
  onlineCount: number;
};

type GroupProps = {
  position?: [number, number, number];
  rotation?: [number, number, number];
};

const PRESETS: Record<CameraPreset, { position: [number, number, number]; target: [number, number, number] }> = {
  overview: { position: [8.8, 5.4, 11.8], target: [0, 1.35, -0.5] },
  rack: { position: [0.9, 2.15, 1.35], target: [-3.35, 1.2, -1.15] },
  otis: { position: [0.35, 2.0, 1.3], target: [1.55, 1.05, -1.55] },
};

function CameraController({ preset }: { preset: CameraPreset }) {
  const { camera } = useThree();
  const controls = useRef<THREE.EventDispatcher & { target: THREE.Vector3; update: () => void }>(null);
  const goalPosition = useRef(new THREE.Vector3(...PRESETS.overview.position));
  const goalTarget = useRef(new THREE.Vector3(...PRESETS.overview.target));
  const moving = useRef(false);

  useEffect(() => {
    const next = PRESETS[preset];
    goalPosition.current.set(...next.position);
    goalTarget.current.set(...next.target);
    moving.current = true;
  }, [preset]);

  useFrame((_, delta) => {
    if (!controls.current || !moving.current) return;
    const amount = 1 - Math.exp(-delta * 4.2);
    camera.position.lerp(goalPosition.current, amount);
    controls.current.target.lerp(goalTarget.current, amount);
    controls.current.update();
    if (
      camera.position.distanceTo(goalPosition.current) < 0.02 &&
      controls.current.target.distanceTo(goalTarget.current) < 0.02
    ) {
      moving.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.06}
      minPolarAngle={0.25}
      maxPolarAngle={Math.PI / 2.05}
      minDistance={3}
      maxDistance={16}
      target={[0, 1.1, 0]}
    />
  );
}

function GarageShell() {
  const joists = useMemo(() => Array.from({ length: 8 }, (_, index) => -3.4 + index * 0.98), []);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[9, 8]} />
        <meshStandardMaterial color="#34383a" roughness={0.96} />
      </mesh>
      <mesh position={[0, 2.25, -3.95]} receiveShadow>
        <boxGeometry args={[9, 4.5, 0.15]} />
        <meshStandardMaterial color="#3d4542" roughness={0.9} />
      </mesh>
      <mesh position={[-4.45, 2.25, 0]} receiveShadow>
        <boxGeometry args={[0.15, 4.5, 8]} />
        <meshStandardMaterial color="#444a47" roughness={0.9} />
      </mesh>
      <mesh position={[4.45, 2.25, 0]} receiveShadow>
        <boxGeometry args={[0.15, 4.5, 8]} />
        <meshStandardMaterial color="#444a47" roughness={0.9} />
      </mesh>
      <mesh position={[0, 4.48, 0]} receiveShadow>
        <boxGeometry args={[9.2, 0.08, 8.2]} />
        <meshStandardMaterial color="#292e31" roughness={0.9} />
      </mesh>
      {joists.map((z) => (
        <mesh key={z} position={[0, 4.3, z]} castShadow>
          <boxGeometry args={[8.7, 0.16, 0.12]} />
          <meshStandardMaterial color="#443a2d" roughness={0.9} />
        </mesh>
      ))}
      {[-2.2, 0, 2.2].map((z) => (
        <group key={z} position={[0, 4.2, z]}>
          <mesh><boxGeometry args={[3.2, 0.07, 0.3]} /><meshStandardMaterial color="#32373b" metalness={0.4} /></mesh>
          <mesh position={[0, -0.05, 0]}>
            <boxGeometry args={[3, 0.03, 0.18]} />
            <meshStandardMaterial color="#fff4dc" emissive="#f7e5b8" emissiveIntensity={1.1} />
          </mesh>
        </group>
      ))}
      <group position={[0, 1.55, 3.92]}>
        {Array.from({ length: 5 }, (_, index) => (
          <mesh key={index} position={[0, index * 0.42, 0]} castShadow>
            <boxGeometry args={[8.45, 0.39, 0.1]} />
            <meshStandardMaterial color={index % 2 === 0 ? '#777e77' : '#6c736c'} metalness={0.35} roughness={0.58} />
          </mesh>
        ))}
      </group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 5.15]} receiveShadow>
        <planeGeometry args={[11, 2.4]} />
        <meshStandardMaterial color="#272c2f" roughness={0.98} />
      </mesh>
    </group>
  );
}

function FloorMarkings() {
  return (
    <group position={[0, 0.012, 0]}>
      {[-2.7, 2.7].map((x) => (
        <mesh key={x} rotation={[-Math.PI / 2, 0, 0]} position={[x, 0, 1.45]}>
          <planeGeometry args={[0.08, 4.5]} />
          <meshStandardMaterial color="#d4a83f" emissive="#5f4616" emissiveIntensity={0.15} />
        </mesh>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 3.35]}>
        <planeGeometry args={[5.5, 0.08]} />
        <meshStandardMaterial color="#d4a83f" />
      </mesh>
    </group>
  );
}

function BlinkLights({ environment, onlineCount }: SceneStatusProps) {
  const group = useRef<THREE.Group>(null);
  const lightCount = Math.max(6, Math.min(18, onlineCount || 6));
  const phases = useMemo(() => Array.from({ length: lightCount }, (_, index) => ({ speed: 1 + (index % 5) * 0.45, offset: index * 0.73 })), [lightCount]);
  const baseColor = environment === 'live' ? '#4ade80' : environment === 'preview' ? '#fbbf24' : '#ef4444';

  useFrame(({ clock }) => {
    if (!group.current) return;
    group.current.children.forEach((child, index) => {
      const material = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
      const phase = phases[index];
      material.emissiveIntensity = 0.3 + 0.8 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * phase.speed + phase.offset));
    });
  });

  return (
    <group ref={group}>
      {Array.from({ length: lightCount }, (_, index) => {
        const row = Math.floor(index / 3);
        const column = index % 3;
        return (
          <mesh key={index} position={[0.22 + column * 0.08, 0.28 + row * 0.24, 0.33]}>
            <boxGeometry args={[0.04, 0.03, 0.02]} />
            <meshStandardMaterial color={baseColor} emissive={baseColor} emissiveIntensity={0.8} />
          </mesh>
        );
      })}
    </group>
  );
}

function ServerRack({ position, rotation, environment, onlineCount }: GroupProps & SceneStatusProps) {
  return (
    <group position={position} rotation={rotation}>
      {[-0.35, 0.35].map((x) => (
        <mesh key={x} position={[x, 1.05, 0]} castShadow><boxGeometry args={[0.06, 2.1, 0.7]} /><meshStandardMaterial color="#171a1d" metalness={0.65} roughness={0.35} /></mesh>
      ))}
      <mesh position={[0, 1.05, -0.32]} castShadow><boxGeometry args={[0.7, 2, 0.04]} /><meshStandardMaterial color="#0d1012" /></mesh>
      {Array.from({ length: 8 }, (_, index) => (
        <group key={index} position={[0, 0.28 + index * 0.24, 0]}>
          <mesh castShadow><boxGeometry args={[0.68, 0.2, 0.62]} /><meshStandardMaterial color={index < 6 ? (index % 2 ? '#252b30' : '#1d2328') : '#13171a'} metalness={0.45} roughness={0.4} /></mesh>
          {index < 6 && [-0.05, 0, 0.05].map((y) => <mesh key={y} position={[0, y, 0.315]}><boxGeometry args={[0.54, 0.014, 0.01]} /><meshStandardMaterial color="#080a0c" /></mesh>)}
        </group>
      ))}
      <BlinkLights environment={environment} onlineCount={onlineCount} />
      <mesh position={[0, 0.02, 0]} receiveShadow><boxGeometry args={[0.95, 0.04, 0.9]} /><meshStandardMaterial color="#252a2e" roughness={0.9} /></mesh>
    </group>
  );
}

function Workbench({ position }: GroupProps) {
  return (
    <group position={position}>
      {[-1.05, 1.05].flatMap((x) => [-0.38, 0.38].map((z) => (
        <mesh key={`${x}-${z}`} position={[x, 0.45, z]} castShadow><boxGeometry args={[0.08, 0.9, 0.08]} /><meshStandardMaterial color="#292e32" metalness={0.5} /></mesh>
      )))}
      <mesh position={[0, 0.92, 0]} castShadow receiveShadow><boxGeometry args={[2.3, 0.08, 0.9]} /><meshStandardMaterial color="#6b5640" roughness={0.85} /></mesh>
      <mesh position={[0, 1.35, -0.4]} castShadow><boxGeometry args={[2.2, 0.75, 0.06]} /><meshStandardMaterial color="#4b514c" roughness={0.75} /></mesh>
      <group position={[0.55, 1.35, -0.28]}>
        <mesh castShadow><boxGeometry args={[0.72, 0.48, 0.04]} /><meshStandardMaterial color="#171b1f" metalness={0.4} /></mesh>
        <mesh position={[0, 0, 0.025]}><boxGeometry args={[0.64, 0.4, 0.01]} /><meshStandardMaterial color="#0c2118" emissive="#1a8a5b" emissiveIntensity={0.75} /></mesh>
        {[-0.1, 0, 0.1].map((y, index) => <mesh key={y} position={[-0.08, y, 0.032]}><boxGeometry args={[0.38 - index * 0.06, 0.035, 0.005]} /><meshStandardMaterial color="#5fd4a0" emissive="#5fd4a0" emissiveIntensity={0.9} /></mesh>)}
      </group>
      <mesh position={[-0.55, 0.99, 0.06]} castShadow><boxGeometry args={[0.62, 0.025, 0.36]} /><meshStandardMaterial color="#20252a" metalness={0.35} /></mesh>
      <mesh position={[-0.98, 1.02, 0.2]} castShadow><cylinderGeometry args={[0.055, 0.05, 0.11, 16]} /><meshStandardMaterial color="#8b4518" /></mesh>
    </group>
  );
}

function ShelvingUnit({ position, rotation }: GroupProps) {
  const shelves = [0.35, 0.95, 1.55, 2.15];
  return (
    <group position={position} rotation={rotation}>
      {[-0.55, 0.55].flatMap((x) => [-0.22, 0.22].map((z) => <mesh key={`${x}-${z}`} position={[x, 1.15, z]} castShadow><boxGeometry args={[0.06, 2.3, 0.06]} /><meshStandardMaterial color="#3a4045" metalness={0.55} /></mesh>))}
      {shelves.map((y, shelfIndex) => (
        <group key={y}>
          <mesh position={[0, y, 0]} castShadow><boxGeometry args={[1.15, 0.05, 0.5]} /><meshStandardMaterial color="#4a4035" roughness={0.9} /></mesh>
          {[-0.32, 0.05, 0.35].map((x, boxIndex) => <mesh key={x} position={[x, y + 0.18, 0]} castShadow><boxGeometry args={[0.28, 0.3, 0.32]} /><meshStandardMaterial color={['#8b5a2b', '#53675b', '#59636c'][(shelfIndex + boxIndex) % 3]} roughness={0.85} /></mesh>)}
        </group>
      ))}
    </group>
  );
}

function ToolChest() {
  return (
    <group position={[1.15, 0, -2.35]}>
      <mesh position={[0, 0.5, 0]} castShadow><boxGeometry args={[0.7, 1, 0.5]} /><meshStandardMaterial color="#c45c1a" roughness={0.55} metalness={0.25} /></mesh>
      {[0.2, 0.36, 0.55, 0.78].map((y) => <group key={y}><mesh position={[0, y, 0.255]}><boxGeometry args={[0.62, 0.13, 0.02]} /><meshStandardMaterial color="#a84d14" /></mesh><mesh position={[0, y, 0.28]}><boxGeometry args={[0.22, 0.03, 0.03]} /><meshStandardMaterial color="#292e32" metalness={0.7} /></mesh></group>)}
    </group>
  );
}

function Pegboard() {
  return (
    <group position={[4.35, 1.85, -1.1]} rotation={[0, -Math.PI / 2, 0]}>
      <mesh castShadow><boxGeometry args={[1.6, 1.1, 0.04]} /><meshStandardMaterial color="#8b4518" roughness={0.85} /></mesh>
      {Array.from({ length: 6 }, (_, row) => Array.from({ length: 10 }, (_, column) => <mesh key={`${row}-${column}`} position={[-0.7 + column * 0.15, -0.4 + row * 0.16, 0.025]}><circleGeometry args={[0.015, 8]} /><meshStandardMaterial color="#332317" /></mesh>))}
      <mesh position={[-0.45, 0.05, 0.08]} rotation={[0, 0, 0.15]}><boxGeometry args={[0.04, 0.45, 0.04]} /><meshStandardMaterial color="#5c4030" /></mesh>
      <mesh position={[0.1, 0.05, 0.08]} rotation={[0, 0, -0.3]}><boxGeometry args={[0.05, 0.4, 0.03]} /><meshStandardMaterial color="#858b91" metalness={0.75} /></mesh>
    </group>
  );
}

function OtisForeman({ speaking, onClick }: { speaking: boolean; onClick: () => void }) {
  const group = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const rightArm = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);

  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    if (group.current) {
      group.current.position.y = 0.02 + Math.sin(time * 1.5) * 0.015;
    }
    if (head.current) {
      head.current.rotation.y = Math.sin(time * 0.65) * 0.08;
      head.current.rotation.x = speaking ? Math.sin(time * 7) * 0.025 : 0;
    }
    if (rightArm.current) {
      rightArm.current.rotation.z = speaking
        ? -0.35 + Math.sin(time * 4.5) * 0.22
        : -0.18 + Math.sin(time * 1.2) * 0.035;
    }
  });

  const accent = speaking ? '#5ee7b5' : hovered ? '#7cf7c9' : '#42c996';

  return (
    <group
      ref={group}
      position={[1.45, 0.02, -1.25]}
      rotation={[0, -0.38, 0]}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onPointerOver={(event) => {
        event.stopPropagation();
        setHovered(true);
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = 'default';
      }}
    >
      <mesh position={[0, 0.06, 0]} receiveShadow>
        <cylinderGeometry args={[0.33, 0.42, 0.05, 24]} />
        <meshStandardMaterial color="#171d20" roughness={0.9} />
      </mesh>

      <group position={[0, 0.88, 0]}>
        <mesh castShadow>
          <capsuleGeometry args={[0.24, 0.68, 8, 16]} />
          <meshStandardMaterial color="#4d7894" roughness={0.72} />
        </mesh>
        <mesh position={[0, 0.03, 0.22]} castShadow>
          <boxGeometry args={[0.29, 0.3, 0.05]} />
          <meshStandardMaterial color="#3d6680" roughness={0.72} />
        </mesh>
        <mesh position={[-0.12, 0.2, 0.2]} rotation={[0, 0, -0.18]} castShadow>
          <boxGeometry args={[0.055, 0.34, 0.03]} />
          <meshStandardMaterial color="#3d6680" roughness={0.72} />
        </mesh>
        <mesh position={[0.12, 0.2, 0.2]} rotation={[0, 0, 0.18]} castShadow>
          <boxGeometry args={[0.055, 0.34, 0.03]} />
          <meshStandardMaterial color="#3d6680" roughness={0.72} />
        </mesh>
        <mesh position={[0.15, 0.08, 0.255]}>
          <circleGeometry args={[0.045, 20]} />
          <meshStandardMaterial color={accent} emissive={accent} emissiveIntensity={1.2} />
        </mesh>
        <group position={[0, -0.33, 0.02]}>
          <mesh castShadow>
            <boxGeometry args={[0.55, 0.09, 0.32]} />
            <meshStandardMaterial color="#3a2a1c" roughness={0.88} />
          </mesh>
          <mesh position={[-0.18, -0.08, 0.08]} castShadow>
            <boxGeometry args={[0.16, 0.18, 0.12]} />
            <meshStandardMaterial color="#6b4426" roughness={0.9} />
          </mesh>
          <mesh position={[0.18, -0.06, 0.07]} rotation={[0, 0, -0.18]} castShadow>
            <boxGeometry args={[0.05, 0.24, 0.05]} />
            <meshStandardMaterial color="#9aa3a6" metalness={0.65} roughness={0.35} />
          </mesh>
          <mesh position={[0.24, -0.15, 0.07]} rotation={[0, 0, 0.35]} castShadow>
            <torusGeometry args={[0.065, 0.014, 8, 18, Math.PI]} />
            <meshStandardMaterial color="#9aa3a6" metalness={0.65} roughness={0.35} />
          </mesh>
        </group>
      </group>

      <group ref={head} position={[0, 1.62, 0.02]}>
        <mesh castShadow>
          <sphereGeometry args={[0.25, 24, 18]} />
          <meshStandardMaterial color="#b9c5c8" metalness={0.45} roughness={0.36} />
        </mesh>
        <mesh position={[0, 0.025, 0.225]} castShadow>
          <boxGeometry args={[0.245, 0.045, 0.025]} />
          <meshStandardMaterial color="#26373d" metalness={0.35} roughness={0.45} />
        </mesh>
        {[-0.07, 0.07].map((x) => (
          <mesh key={x} position={[x, 0.025, 0.242]}>
            <circleGeometry args={[0.041, 18]} />
            <meshStandardMaterial color="#91d7ef" emissive="#2f6f87" emissiveIntensity={0.42} transparent opacity={0.92} />
          </mesh>
        ))}
        <mesh position={[0, 0.025, 0.244]}>
          <boxGeometry args={[0.03, 0.012, 0.012]} />
          <meshStandardMaterial color="#26373d" metalness={0.35} roughness={0.45} />
        </mesh>
        <mesh position={[-0.04, -0.072, 0.247]} rotation={[0, 0, Math.PI / 2 + 0.22]} castShadow>
          <capsuleGeometry args={[0.016, 0.055, 5, 10]} />
          <meshStandardMaterial color="#5b3822" roughness={0.95} />
        </mesh>
        <mesh position={[0.04, -0.072, 0.247]} rotation={[0, 0, Math.PI / 2 - 0.22]} castShadow>
          <capsuleGeometry args={[0.016, 0.055, 5, 10]} />
          <meshStandardMaterial color="#5b3822" roughness={0.95} />
        </mesh>
        <mesh position={[0, -0.125, 0.237]}>
          <boxGeometry args={[0.09, 0.018, 0.018]} />
          <meshStandardMaterial color={speaking ? accent : '#6f7f85'} emissive={speaking ? accent : '#000000'} emissiveIntensity={speaking ? 0.9 : 0} />
        </mesh>
        <mesh position={[0, 0.205, 0]} scale={[1, 0.55, 1]} castShadow>
          <sphereGeometry args={[0.31, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color="#d79227" roughness={0.62} />
        </mesh>
        <mesh position={[0, 0.18, 0.14]} castShadow>
          <boxGeometry args={[0.46, 0.045, 0.24]} />
          <meshStandardMaterial color="#e2a23a" roughness={0.58} />
        </mesh>
        <mesh position={[0, 0.31, 0]} castShadow>
          <boxGeometry args={[0.035, 0.13, 0.22]} />
          <meshStandardMaterial color="#c47a17" roughness={0.65} />
        </mesh>
      </group>

      <group position={[-0.31, 1.08, 0]} rotation={[0, 0, 0.2]}>
        <mesh position={[0, -0.27, 0]} castShadow>
          <capsuleGeometry args={[0.075, 0.45, 6, 12]} />
          <meshStandardMaterial color="#36474d" roughness={0.65} />
        </mesh>
      </group>
      <group ref={rightArm} position={[0.31, 1.08, 0]} rotation={[0, 0, -0.18]}>
        <mesh position={[0, -0.27, 0]} castShadow>
          <capsuleGeometry args={[0.075, 0.45, 6, 12]} />
          <meshStandardMaterial color="#36474d" roughness={0.65} />
        </mesh>
      </group>

      {[-0.14, 0.14].map((x) => (
        <group key={x} position={[x, 0.42, 0]}>
          <mesh position={[0, -0.23, 0]} castShadow>
            <capsuleGeometry args={[0.085, 0.42, 6, 12]} />
            <meshStandardMaterial color="#1e292e" roughness={0.7} />
          </mesh>
          <mesh position={[0, -0.5, 0.08]} castShadow>
            <boxGeometry args={[0.18, 0.09, 0.34]} />
            <meshStandardMaterial color="#11181b" roughness={0.8} />
          </mesh>
        </group>
      ))}

      <mesh position={[0, 2.12, 0]}>
        <circleGeometry args={[0.055, 20]} />
        <meshStandardMaterial color={accent} emissive={accent} emissiveIntensity={speaking ? 2.2 : 1.2} />
      </mesh>
    </group>
  );
}

function SceneLighting() {
  return (
    <>
      <ambientLight intensity={0.48} color="#b7cad4" />
      <hemisphereLight args={['#9fc0d6', '#2a2119', 0.72]} />
      <spotLight position={[0, 4.4, 0]} angle={0.95} penumbra={0.6} intensity={68} color="#fff2d8" castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} shadow-bias={-0.0002} />
      <directionalLight position={[0.5, 4.5, 9]} intensity={1.15} color="#a9d2ee" />
      <pointLight position={[-3.2, 1.8, -1.1]} intensity={5.5} distance={7} color="#4fd1a5" />
      <pointLight position={[2.6, 2.2, -2]} intensity={6} distance={6} color="#ffd9a0" />
      <pointLight position={[0, 2.8, 3.6]} intensity={4.5} distance={9} color="#b9d8ee" />
    </>
  );
}

function GarageWorld({ environment, onlineCount, preset, onRackClick, onBenchClick, onOtisClick, otisActivity }: SceneStatusProps & { preset: CameraPreset; onRackClick: () => void; onBenchClick: () => void; onOtisClick: () => void; otisActivity: OtisActivity }) {
  return (
    <>
      <SceneLighting />
      <CameraController preset={preset} />
      <Suspense fallback={null}>
        <GarageShell />
        <FloorMarkings />
        <group onClick={onBenchClick}>
          <Workbench position={[2.6, 0, -2.15]} />
        </group>
        <group onClick={onRackClick}>
          <ServerRack position={[-3.45, 0, -1.15]} rotation={[0, Math.PI / 2, 0]} environment={environment} onlineCount={onlineCount} />
        </group>
        <OtisForeman speaking={otisActivity === 'speaking'} onClick={onOtisClick} />
        <ShelvingUnit position={[-3.55, 0, 2.35]} />
        <ShelvingUnit position={[3.55, 0, 1.6]} rotation={[0, Math.PI, 0]} />
        <ToolChest />
        <Pegboard />
        <ContactShadows position={[0, 0.01, 0]} opacity={0.45} scale={16} blur={2.4} far={8} color="#000000" />
      </Suspense>
    </>
  );
}

export default function GarageScene({ services, selectedName, onSelect, onOtisClick, otisActivity }: GarageSceneProps) {
  const [preset, setPreset] = useState<CameraPreset>('overview');
  const environment: EnvironmentState = services.some((service) => service.source === 'live')
    ? 'live'
    : services.some((service) => service.source === 'preview')
      ? 'preview'
      : 'unavailable';
  const onlineCount = services.filter((service) => service.health.status === 'healthy').length;
  const selectedService = services.find((service) => service.name === selectedName) ?? services[0];
  const presets: Array<{ id: CameraPreset; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'rack', label: 'Server Rack' },
    { id: 'otis', label: 'Otis' },
  ];

  return (
    <div className="relative h-full min-h-[420px] w-full overflow-hidden rounded-[inherit] bg-[#0b1014]">
      <Canvas shadows dpr={[1, 1.75]} camera={{ position: PRESETS.overview.position, fov: 48, near: 0.1, far: 80 }} gl={{ antialias: true, toneMappingExposure: 1.28, powerPreference: 'high-performance' }}>
        <color attach="background" args={['#0b1014']} />
        <fog attach="fog" args={['#0b1014', 14, 32]} />
        <GarageWorld
          environment={environment}
          onlineCount={onlineCount}
          preset={preset}
          onRackClick={() => selectedService && onSelect(selectedService.name)}
          onBenchClick={onOtisClick}
          onOtisClick={onOtisClick}
          otisActivity={otisActivity}
        />
      </Canvas>
      <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-white/10 bg-slate-950/70 px-2.5 py-1.5 text-[10px] uppercase tracking-[0.18em] text-slate-300 backdrop-blur-md">
        {environment === 'live' ? `${onlineCount} online` : environment} · {OTIS_ACTIVITY_LABELS[otisActivity]}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-center bg-gradient-to-t from-black/75 via-black/20 to-transparent px-3 pb-3 pt-12">
        <div className="pointer-events-auto flex max-w-full gap-1.5 overflow-x-auto rounded-xl border border-emerald-300/20 bg-slate-950/75 p-1.5 backdrop-blur-md">
          {presets.map((item) => (
            <button key={item.id} type="button" onClick={() => setPreset(item.id)} className={`whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${preset === item.id ? 'border-emerald-300/45 bg-emerald-400/15 text-emerald-200' : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/20 hover:text-white'}`}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
