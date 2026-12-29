import React, { Component, Suspense, useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import type { LipSyncFrame } from '../audio-lipsync';
import type { CattyAvatarState } from './catty-rig-state';
import { CattyProceduralModel } from './CattyProceduralModel';
import { CattyGltfModel } from './CattyGltfModel';

export type Catty3DSceneProps = {
  state: CattyAvatarState;
  sampleLipSync: (deltaSec: number, out: LipSyncFrame) => LipSyncFrame;
  fallbackSrc?: string;
  alt: string;
  modelUrl?: string;
};

type BoundaryProps = {
  fallback: React.ReactNode;
  children: React.ReactNode;
};

type BoundaryState = {
  failed: boolean;
};

class CanvasErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false };
  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }
  render() {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

export default function Catty3DScene({
  state,
  sampleLipSync,
  fallbackSrc = '/catty.png',
  alt,
  modelUrl,
}: Catty3DSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef({ x: 0, y: 0 });
  const [contextLost, setContextLost] = useState(false);
  const [canvasReady, setCanvasReady] = useState(false);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const nx = ((event.clientX - (rect.left + rect.width / 2)) / (window.innerWidth * 0.5));
      const ny = ((event.clientY - (rect.top + rect.height / 2)) / (window.innerHeight * 0.5));
      pointerRef.current.x = Math.max(-1, Math.min(1, nx));
      pointerRef.current.y = Math.max(-1, Math.min(1, ny));
    };
    const onPointerLeave = () => {
      pointerRef.current.x = 0;
      pointerRef.current.y = 0;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  const fallbackImg = <img src={fallbackSrc} alt={alt} draggable={false} />;

  if (contextLost) {
    return fallbackImg;
  }

  return (
    <div
      ref={containerRef}
      className={'catty-3d-stage' + (canvasReady ? ' is-ready' : '')}
      role="img"
      aria-label={alt}
    >
      <CanvasErrorBoundary fallback={fallbackImg}>
        <Canvas
          dpr={[1, 2]}
          shadows="percentage"
          camera={{ position: [0, 0.22, 5.45], fov: 32 }}
          gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
          onCreated={({ gl }) => {
            setCanvasReady(true);
            gl.domElement.addEventListener(
              'webglcontextlost',
              (e) => {
                e.preventDefault();
                setContextLost(true);
              },
              false
            );
          }}
        >
          {/* Warm 3-point studio lighting harmonized with Catty's pink & cream palette */}
          <ambientLight intensity={0.82} color="#fff9f5" />
          <hemisphereLight args={['#fff4ee', '#f5d4e0', 0.6]} />
          <directionalLight
            position={[2.4, 3.6, 3.6]}
            intensity={1.32}
            color="#fff6ec"
            castShadow
            shadow-mapSize={[512, 512]}
            shadow-bias={-0.0005}
            shadow-normalBias={0.04}
          />
          {/* Subtle pink rim light */}
          <directionalLight position={[-2.8, 1.8, -2.2]} intensity={0.95} color="#ffb8d2" />
          {/* Gentle front fill */}
          <pointLight position={[0, -0.2, 3.0]} intensity={0.42} color="#fff2f7" />

          {modelUrl ? (
            <CanvasErrorBoundary
              fallback={
                <CattyProceduralModel
                  state={state}
                  sampleLipSync={sampleLipSync}
                  pointerRef={pointerRef}
                  reducedMotion={reducedMotion}
                />
              }
            >
              <Suspense
                fallback={
                  <CattyProceduralModel
                    state={state}
                    sampleLipSync={sampleLipSync}
                    pointerRef={pointerRef}
                    reducedMotion={reducedMotion}
                  />
                }
              >
                <CattyGltfModel
                  url={modelUrl}
                  state={state}
                  sampleLipSync={sampleLipSync}
                  pointerRef={pointerRef}
                  reducedMotion={reducedMotion}
                />
              </Suspense>
            </CanvasErrorBoundary>
          ) : (
            <CattyProceduralModel
              state={state}
              sampleLipSync={sampleLipSync}
              pointerRef={pointerRef}
              reducedMotion={reducedMotion}
            />
          )}

          {/* Soft transparent contact shadow plane beneath Catty */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.88, 0]} receiveShadow>
            <circleGeometry args={[1.05, 36]} />
            <shadowMaterial transparent opacity={0.14} />
          </mesh>
        </Canvas>
      </CanvasErrorBoundary>
    </div>
  );
}
