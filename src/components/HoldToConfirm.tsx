import { useEffect, useRef, useState } from 'react';

const HOLD_MILLISECONDS = 1000;

/**
 * Holding is an optional shortcut. A normal click, tap, keyboard activation,
 * or assistive-technology activation opens the ordinary confirmation instead.
 */
export function HoldToConfirm({
  disabled,
  onHold,
  onReview,
  describedBy,
  children,
}: {
  disabled: boolean;
  onHold: () => void;
  onReview: () => void;
  describedBy: string;
  children: string;
}) {
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | null>(null);
  const pointer = useRef<number | null>(null);
  const ready = useRef(false);
  const completed = useRef(false);
  const canceledPointer = useRef(false);

  function cancel() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    pointer.current = null;
    ready.current = false;
    setHolding(false);
    setArmed(false);
  }
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled]);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return (
    <button
      type="button"
      className={`button button-subtle hold-confirm ${holding ? 'is-holding' : ''} ${armed ? 'is-armed' : ''}`}
      disabled={disabled}
      aria-describedby={describedBy}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || disabled) return;
        completed.current = false;
        canceledPointer.current = false;
        const pointerId = event.pointerId;
        pointer.current = pointerId;
        setHolding(true);
        event.currentTarget.setPointerCapture(pointerId);
        timer.current = window.setTimeout(() => {
          if (pointer.current !== pointerId) return;
          timer.current = null;
          ready.current = true;
          setArmed(true);
        }, HOLD_MILLISECONDS);
      }}
      onPointerMove={(event) => {
        if (pointer.current !== event.pointerId) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        ) {
          canceledPointer.current = true;
          cancel();
        }
      }}
      onPointerUp={(event) => {
        // Complete on release, so dragging away can still abort a completed hold.
        const rect = event.currentTarget.getBoundingClientRect();
        const inside =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;
        const shouldConfirm = ready.current && pointer.current === event.pointerId && inside;
        if (pointer.current === event.pointerId && !inside) canceledPointer.current = true;
        if (shouldConfirm) completed.current = true;
        cancel();
        if (shouldConfirm) onHold();
      }}
      onPointerCancel={() => {
        canceledPointer.current = true;
        cancel();
      }}
      onLostPointerCapture={() => {
        if (pointer.current !== null) canceledPointer.current = true;
        cancel();
      }}
      onClick={(event) => {
        // A hold or a canceled drag can also produce a click on release.
        if (event.detail !== 0 && (completed.current || canceledPointer.current)) {
          completed.current = false;
          canceledPointer.current = false;
          return;
        }
        completed.current = false;
        canceledPointer.current = false;
        onReview();
      }}
    >
      <span>{children}</span>
    </button>
  );
}
