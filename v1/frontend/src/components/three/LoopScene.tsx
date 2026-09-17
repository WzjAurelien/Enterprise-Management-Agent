import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";

/**
 * E-PAV 证据约束闭环的 3D 抽象表达：
 * 八个阶段节点组成一条持续流动的轨道，中心山体状线框表示确定性验证器。
 *
 * 设计原则：
 * - 只用加色混合与线框，保持极简、低饱和的夜间仪表盘气质；
 * - 所有动画由 time 驱动，不依赖外部状态，避免与 React 渲染耦合；
 * - 鼠标只产生极轻的视差，绝不喧宾夺主。
 */

export const STAGES = [
  { key: "goal", label: "目标理解", en: "GoalSpec" },
  { key: "plan", label: "计划生成", en: "PlanGraph" },
  { key: "tool", label: "受控工具调用", en: "Tool Observation" },
  { key: "evidence", label: "证据集合", en: "Evidence Set" },
  { key: "constraint", label: "约束校验", en: "Constraint Check" },
  { key: "proposal", label: "方案与风险门控", en: "Action Proposal" },
  { key: "approval", label: "人工审批", en: "Approved Action" },
  { key: "verify", label: "结果复验", en: "Outcome Verification" },
] as const;

const RING_RADIUS = 3.1;
const NODE_COUNT = STAGES.length;

function stagePosition(index: number, radius = RING_RADIUS): [number, number, number] {
  const angle = (index / NODE_COUNT) * Math.PI * 2 - Math.PI / 2;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius, 0];
}

/** 背景星尘：极低密度，只提供纵深。 */
function StarDust({ count = 420 }: { count?: number }) {
  const points = useMemo(() => {
    const positions = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      const radius = 6 + Math.random() * 12;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[index * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[index * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta) * 0.6;
      positions[index * 3 + 2] = -4 - Math.random() * 10;
    }
    return positions;
  }, [count]);

  const ref = useRef<THREE.Points>(null);
  useFrame((state) => {
    if (!ref.current) return;
    ref.current.rotation.z = state.clock.elapsedTime * 0.014;
  });

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[points, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={0.045}
        color="#8fa3b8"
        transparent
        opacity={0.5}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  );
}

/** 中心核：确定性验证器。线框缓慢自转，随活动状态轻微呼吸。 */
function Core({ activity }: { activity: number }) {
  const group = useRef<THREE.Group>(null);
  const inner = useRef<THREE.Mesh>(null);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    if (group.current) {
      group.current.rotation.y += delta * 0.22;
      group.current.rotation.x = Math.sin(t * 0.24) * 0.18;
    }
    if (inner.current) {
      const scale = 1 + Math.sin(t * 1.5) * 0.03 + activity * 0.08;
      inner.current.scale.setScalar(scale);
      inner.current.rotation.y -= delta * 0.4;
    }
  });

  return (
    <group ref={group}>
      <mesh ref={inner}>
        <icosahedronGeometry args={[0.78, 1]} />
        <meshBasicMaterial color="#f59e0b" wireframe transparent opacity={0.52} />
      </mesh>
      <mesh>
        <icosahedronGeometry args={[0.42, 0]} />
        <meshBasicMaterial color="#ffd08a" transparent opacity={0.16} />
      </mesh>
      <mesh>
        <sphereGeometry args={[1.5, 24, 24]} />
        <meshBasicMaterial
          color="#f59e0b"
          transparent
          opacity={0.03}
          side={THREE.BackSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

/** 轨道：底环 + 高亮扫描弧。 */
function Orbit({ activity }: { activity: number }) {
  const sweep = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!sweep.current) return;
    sweep.current.rotation.z = -state.clock.elapsedTime * (0.4 + activity * 0.25);
  });

  return (
    <group>
      <mesh>
        <torusGeometry args={[RING_RADIUS, 0.004, 8, 220]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.16} />
      </mesh>
      <mesh>
        <torusGeometry args={[RING_RADIUS * 1.16, 0.0025, 8, 180]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.07} />
      </mesh>
      <mesh ref={sweep}>
        <torusGeometry
          args={[RING_RADIUS, 0.009, 8, 64, Math.PI * 0.42]}
        />
        <meshBasicMaterial color="#f59e0b" transparent opacity={0.5} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
}

/** 阶段节点：未激活时是低调的灰点，激活时点亮并出现脉冲环。 */
function StageNode({
  index,
  active,
  focused,
}: {
  index: number;
  active: number;
  focused: boolean;
}) {
  const group = useRef<THREE.Group>(null);
  const dot = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  const position = useMemo(() => stagePosition(index), [index]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const intensity = active;
    if (dot.current) {
      const material = dot.current.material as THREE.MeshBasicMaterial;
      material.opacity = 0.32 + intensity * 0.68;
      const scale = 1 + intensity * 0.5 + (focused ? 0.35 : 0);
      dot.current.scale.setScalar(scale);
      dot.current.position.z = Math.sin(t * 0.9 + index) * 0.05;
    }
    if (halo.current) {
      const material = halo.current.material as THREE.MeshBasicMaterial;
      const pulse = (Math.sin(t * 1.6 - index * 0.5) + 1) / 2;
      material.opacity = intensity * (0.1 + pulse * 0.22) + (focused ? 0.16 : 0);
      halo.current.scale.setScalar(1 + pulse * 0.7 + intensity * 0.4);
    }
    if (group.current) {
      group.current.rotation.z = Math.sin(t * 0.3 + index) * 0.02;
    }
  });

  return (
    <group ref={group} position={position}>
      <mesh ref={halo}>
        <ringGeometry args={[0.1, 0.135, 32]} />
        <meshBasicMaterial
          color={focused ? "#ffd08a" : "#f59e0b"}
          transparent
          opacity={0.2}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>
      <mesh ref={dot}>
        <circleGeometry args={[0.072, 24]} />
        <meshBasicMaterial
          color={focused ? "#fff3dc" : active > 0.5 ? "#ffc46b" : "#cfd8e3"}
          transparent
          opacity={0.5}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

/** 沿轨道流动的证据粒子：表现“证据驱动下一步”的连续过程。 */
function EvidenceFlow({
  count = 26,
  speed = 0.055,
  activity,
}: {
  count?: number;
  speed?: number;
  activity: number;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const offsets = useMemo(
    () => Array.from({ length: count }, (_, index) => index / count),
    [count],
  );

  useFrame((state) => {
    if (!mesh.current) return;
    const t = state.clock.elapsedTime;
    offsets.forEach((offset, index) => {
      const progress = (offset + t * speed * (1 + activity * 0.6)) % 1;
      const angle = progress * Math.PI * 2 - Math.PI / 2;
      const radius = RING_RADIUS + Math.sin(progress * Math.PI * 4) * 0.035;
      dummy.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
      const scale = 0.5 + Math.sin(progress * Math.PI) * 0.9;
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.current!.setMatrixAt(index, dummy.matrix);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, count]}>
      <circleGeometry args={[0.018, 12]} />
      <meshBasicMaterial
        color="#ffb340"
        transparent
        opacity={0.85}
        blending={THREE.AdditiveBlending}
        depthWrite={false}
      />
    </instancedMesh>
  );
}

/** 镜头：缓慢自转 + 指针视差。 */
function Rig() {
  const { camera, pointer } = useThree();
  const target = useRef(new THREE.Vector3(0, 0, 0));

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const parallaxX = pointer.x * 0.55;
    const parallaxY = pointer.y * 0.4;
    camera.position.x += (parallaxX + Math.sin(t * 0.08) * 0.25 - camera.position.x) * 0.035;
    camera.position.y += (parallaxY + Math.cos(t * 0.06) * 0.18 - camera.position.y) * 0.035;
    camera.position.z += (8.6 - camera.position.z) * 0.02;
    camera.lookAt(target.current);
  });
  return null;
}

function SceneContent({
  activeStage,
  focusStage,
  activity,
  interactive,
}: {
  activeStage: number;
  focusStage: number | null;
  activity: number;
  interactive: boolean;
}) {
  return (
    <>
      <StarDust />
      <Rig />
      <group rotation={[0, 0, interactive ? 0 : 0.2]}>
        <Orbit activity={activity} />
        <Core activity={activity} />
        <EvidenceFlow activity={activity} />
        {STAGES.map((stage, index) => {
          const isActive = index <= activeStage;
          const distance = Math.abs(index - activeStage);
          const intensity = isActive ? Math.max(0.25, 1 - distance * 0.16) : 0.08;
          return (
            <StageNode
              key={stage.key}
              index={index}
              active={intensity}
              focused={focusStage === index}
            />
          );
        })}
      </group>
    </>
  );
}

export default function LoopCanvas({
  activeStage = 7,
  focusStage = null,
  activity = 0.4,
  interactive = true,
}: {
  activeStage?: number;
  focusStage?: number | null;
  activity?: number;
  interactive?: boolean;
}) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: [0, 0, 8.6], fov: 42 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      style={{ pointerEvents: interactive ? "auto" : "none" }}
    >
      <SceneContent
        activeStage={activeStage}
        focusStage={focusStage}
        activity={activity}
        interactive={interactive}
      />
    </Canvas>
  );
}
