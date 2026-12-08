"use client";

import { type PointerEvent, useEffect, useRef, useState } from "react";

type PixelPhoneMockupProps = {
  src: string;
  alt: string;
  variant?: "showcase" | "compact";
  onInteract?: () => void;
};

type SpringState = {
  targetRx: number;
  targetRy: number;
  curRx: number;
  curRy: number;
  targetGx: number;
  targetGy: number;
  curGx: number;
  curGy: number;
};

const INITIAL_SPRING: SpringState = {
  targetRx: 0,
  targetRy: 0,
  curRx: 0,
  curRy: 0,
  targetGx: 50,
  targetGy: 50,
  curGx: 50,
  curGy: 50,
};

export function PixelPhoneMockup({
  src,
  alt,
  variant = "showcase",
  onInteract,
}: PixelPhoneMockupProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const springRef = useRef<SpringState>({ ...INITIAL_SPRING });
  const [interacting, setInteracting] = useState(false);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const stepSpring = () => {
    const stage = stageRef.current;
    if (!stage) {
      rafRef.current = null;
      return;
    }

    const s = springRef.current;
    const ease = 0.14;
    s.curRx += (s.targetRx - s.curRx) * ease;
    s.curRy += (s.targetRy - s.curRy) * ease;
    s.curGx += (s.targetGx - s.curGx) * ease;
    s.curGy += (s.targetGy - s.curGy) * ease;

    stage.style.setProperty("--rx", `${s.curRx.toFixed(2)}deg`);
    stage.style.setProperty("--ry", `${s.curRy.toFixed(2)}deg`);
    stage.style.setProperty("--gx", `${s.curGx.toFixed(1)}%`);
    stage.style.setProperty("--gy", `${s.curGy.toFixed(1)}%`);
    stage.style.setProperty("--sx", `${(-s.curRy * 0.6).toFixed(2)}px`);
    stage.style.setProperty("--sy", `${(s.curRx * 0.6).toFixed(2)}px`);

    const settled =
      Math.abs(s.targetRx - s.curRx) < 0.02 &&
      Math.abs(s.targetRy - s.curRy) < 0.02 &&
      Math.abs(s.targetGx - s.curGx) < 0.05 &&
      Math.abs(s.targetGy - s.curGy) < 0.05;

    if (settled) {
      s.curRx = s.targetRx;
      s.curRy = s.targetRy;
      s.curGx = s.targetGx;
      s.curGy = s.targetGy;
      rafRef.current = null;
      return;
    }

    rafRef.current = requestAnimationFrame(stepSpring);
  };

  const ensureAnimation = () => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(stepSpring);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));

    springRef.current.targetRy = nx * 15;
    springRef.current.targetRx = -ny * 12;
    springRef.current.targetGx = ((nx + 1) * 50);
    springRef.current.targetGy = ((ny + 1) * 50);
    ensureAnimation();
  };

  const handlePointerEnter = () => {
    setInteracting(true);
  };

  const handlePointerLeave = () => {
    setInteracting(false);
    springRef.current.targetRx = 0;
    springRef.current.targetRy = 0;
    springRef.current.targetGx = 50;
    springRef.current.targetGy = 50;
    ensureAnimation();
  };

  return (
    <div
      ref={stageRef}
      className={`px-phone-stage px-phone-stage--${variant} ${interacting ? "is-interacting" : ""}`}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div className="px-phone-rig">
        <div className="px-phone">
          <span className="px-phone__side-btn px-phone__side-btn--vol1" aria-hidden="true" />
          <span className="px-phone__side-btn px-phone__side-btn--vol2" aria-hidden="true" />
          <span className="px-phone__side-btn px-phone__side-btn--power" aria-hidden="true" />

          <div className="px-phone__bezel-top" aria-hidden="true">
            <span className="px-phone__led" />
            <span className="px-phone__speaker" />
            <span className="px-phone__cam" />
          </div>

          <div className="px-phone__screen">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={alt} className="px-phone__img" width={450} height={975} loading="lazy" />
            <div className="px-phone__scan" aria-hidden="true" />
            <div className="px-phone__glare" aria-hidden="true" />
          </div>

          <div className="px-phone__bezel-bottom">
            <button
              type="button"
              className="px-phone__home-btn"
              aria-label="Ping mobile hardware frame"
              onClick={() => onInteract?.()}
            >
              <span className="px-phone__home-bar" aria-hidden="true" />
            </button>
            <span className="px-phone__os-tag" aria-hidden="true">WORL.OS // MOBILE</span>
          </div>
        </div>

        {variant === "showcase" && (
          <>
            <span className="px-chip px-chip--top" aria-hidden="true">AI EVALUATOR</span>
            <span className="px-chip px-chip--mid" aria-hidden="true">PINDAI HARGA</span>
            <span className="px-chip px-chip--bot" aria-hidden="true">RAKIT PC ACAK</span>
          </>
        )}
      </div>

      <div className="px-phone__shadow" aria-hidden="true" />
    </div>
  );
}
