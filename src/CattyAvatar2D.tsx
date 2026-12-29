import { useEffect, useRef } from 'react';
import {
  CATTY_OVERLAY_ORDER,
  Catty2DAnimator,
  type CattyMouthOverlay,
  type LipSyncSample,
} from './catty-lipsync';

const MOUTH_RECT = {
  left: '32.2169%',
  top: '41.547%',
  width: '31.1802%',
  height: '18.1818%',
} as const;

const EYES_RECT = {
  left: '21.5311%',
  top: '26.0766%',
  width: '54.3062%',
  height: '21.1324%',
} as const;

const MOUTH_OVERLAYS: Record<CattyMouthOverlay, string> = {
  closed: '/assets/catty-2d/mouth-closed.webp',
  mid: '/assets/catty-2d/mouth-mid.webp',
  round: '/assets/catty-2d/mouth-round.webp',
  wide: '/assets/catty-2d/mouth-wide.webp',
};

export interface CattyAvatar2DProps {
  talking: boolean;
  listening: boolean;
  thinking: boolean;
  sampleLipSync: () => LipSyncSample;
  alt: string;
}

export function CattyAvatar2D({
  talking,
  listening,
  thinking,
  sampleLipSync,
  alt,
}: CattyAvatar2DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mouthRefs = useRef<Record<CattyMouthOverlay, HTMLImageElement | null>>({
    closed: null,
    mid: null,
    round: null,
    wide: null,
  });
  const blinkRef = useRef<HTMLImageElement | null>(null);
  const animatorRef = useRef<Catty2DAnimator | null>(null);
  if (!animatorRef.current) animatorRef.current = new Catty2DAnimator();

  const stateRef = useRef({ talking, listening, thinking, sampleLipSync });
  stateRef.current = { talking, listening, thinking, sampleLipSync };

  useEffect(() => {
    const animator = animatorRef.current!;
    const mq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let reducedMotion = mq?.matches ?? false;
    const onMotionChange = (ev: MediaQueryListEvent) => {
      reducedMotion = ev.matches;
    };
    mq?.addEventListener?.('change', onMotionChange);

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (document.hidden) {
        lastTs = now;
        return;
      }
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const cur = stateRef.current;
      const frame = animator.step(dt, {
        talking: cur.talking,
        listening: cur.listening,
        thinking: cur.thinking,
        sample: cur.talking ? cur.sampleLipSync() : undefined,
        reducedMotion,
      });

      for (const key of CATTY_OVERLAY_ORDER) {
        const el = mouthRefs.current[key];
        if (el) el.style.opacity = frame.overlayOpacities[key].toFixed(3);
      }
      if (blinkRef.current) {
        blinkRef.current.style.opacity = frame.blinkOpacity.toFixed(3);
      }
      if (stageRef.current) {
        if (reducedMotion) {
          stageRef.current.style.transform = '';
        } else {
          stageRef.current.style.transform = `translate3d(0, ${frame.translateY.toFixed(2)}px, 0) rotate(${frame.tiltDeg.toFixed(2)}deg) scale(${frame.scaleX.toFixed(4)}, ${frame.scaleY.toFixed(4)})`;
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      mq?.removeEventListener?.('change', onMotionChange);
    };
  }, []);

  return (
    <div
      ref={stageRef}
      className="catty-2d-stage"
      onClick={() => animatorRef.current?.triggerBlink()}
    >
      <img
        src="/catty.png"
        alt={alt}
        className="catty-2d-base"
        draggable={false}
      />
      {CATTY_OVERLAY_ORDER.map((key) => (
        <img
          key={key}
          ref={(el) => {
            mouthRefs.current[key] = el;
          }}
          src={MOUTH_OVERLAYS[key]}
          alt=""
          aria-hidden="true"
          className="catty-2d-overlay"
          style={{
            ...MOUTH_RECT,
            opacity: key === 'closed' ? 1 : 0,
          }}
          draggable={false}
          decoding="async"
        />
      ))}
      <img
        ref={blinkRef}
        src="/assets/catty-2d/eyes-blink.webp"
        alt=""
        aria-hidden="true"
        className="catty-2d-overlay"
        style={{
          ...EYES_RECT,
          opacity: 0,
        }}
        draggable={false}
        decoding="async"
      />
    </div>
  );
}
