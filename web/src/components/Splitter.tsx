/**
 * 左/中栏分隔条：拖拽（或方向键）调整 DSL 栏宽度。
 * 约束在 App 侧 clamp：最小 MIN_DSL_WIDTH、最大视口 50%。
 */
import { useRef } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

/** DSL 栏最小宽度（px）；默认宽度在 App 侧按「与画布栏等宽」计算 */
export const MIN_DSL_WIDTH = 280;

/** 方向键步长（px） */
const KEY_STEP = 16;

export function Splitter({ onResize }: { onResize: (deltaX: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const lastX = useRef(0);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    dragging.current = true;
    lastX.current = e.clientX;
    ref.current?.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (!dragging.current) return;
    const delta = e.clientX - lastX.current;
    lastX.current = e.clientX;
    onResize(delta);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>): void => {
    dragging.current = false;
    ref.current?.releasePointerCapture(e.pointerId);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "ArrowLeft") onResize(-KEY_STEP);
    else if (e.key === "ArrowRight") onResize(KEY_STEP);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整 DSL 栏宽度"
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onKeyDown={onKeyDown}
    />
  );
}