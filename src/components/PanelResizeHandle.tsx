import { useRef } from "react";

type PanelResizeHandleProps = {
  label: string;
  side: "left" | "right";
  width: number;
  minWidth: number;
  maxWidth: number;
  onResize: (width: number) => void;
};

export default function PanelResizeHandle({
  label,
  side,
  width,
  minWidth,
  maxWidth,
  onResize,
}: PanelResizeHandleProps) {
  const start = useRef<{ x: number; width: number } | null>(null);

  return (
    <div
      role="separator"
      aria-label={`Resize ${label} panel`}
      aria-orientation="vertical"
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        start.current = { x: event.clientX, width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!start.current) return;
        const pointerDelta = event.clientX - start.current.x;
        const nextWidth = Math.round(
          start.current.width + (side === "left" ? pointerDelta : -pointerDelta),
        );
        onResize(nextWidth);
      }}
      onPointerUp={() => {
        start.current = null;
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 64 : 16;
        if (event.key === "Home") {
          event.preventDefault();
          onResize(minWidth);
        } else if (event.key === "End") {
          event.preventDefault();
          onResize(maxWidth);
        } else if (
          (side === "left" && event.key === "ArrowRight") ||
          (side === "right" && event.key === "ArrowLeft")
        ) {
          event.preventDefault();
          onResize(Math.min(maxWidth, width + step));
        } else if (
          (side === "left" && event.key === "ArrowLeft") ||
          (side === "right" && event.key === "ArrowRight")
        ) {
          event.preventDefault();
          onResize(Math.max(minWidth, width - step));
        }
      }}
      className="group relative hidden w-2 touch-none cursor-col-resize items-center justify-center outline-none focus-visible:bg-primary/10 lg:flex"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 w-px bg-border/80 transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary"
      />
      <span
        aria-hidden
        className="relative h-8 w-1.5 rounded-full bg-muted-foreground/25 transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary"
      />
    </div>
  );
}
