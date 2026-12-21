import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock3, MoreHorizontal, PenLine } from 'lucide-react';

export function EntryActionMenu({ onHistory, onEdit }: { onHistory: () => void; onEdit: () => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState({ vertical: 'down', horizontal: 'end' });

  const place = useCallback(() => {
    const menu = ref.current;
    const trigger = menu?.querySelector('summary');
    if (!menu || !trigger) return;
    const triggerRect = trigger.getBoundingClientRect();
    const container = menu.closest('.detail-scroll')?.getBoundingClientRect();
    const top = Math.max(0, container?.top ?? 0);
    const bottom = Math.min(window.innerHeight, container?.bottom ?? window.innerHeight);
    const left = Math.max(0, container?.left ?? 0);
    const right = Math.min(window.innerWidth, container?.right ?? window.innerWidth);
    const below = bottom - triggerRect.bottom;
    const above = triggerRect.top - top;
    setPlacement({
      vertical: below < 120 && above > below ? 'up' : 'down',
      horizontal:
        triggerRect.right - left >= 190 || triggerRect.right - left >= right - triggerRect.left
          ? 'end'
          : 'start',
    });
  }, []);

  function close(returnFocus = false) {
    if (!ref.current) return;
    ref.current.open = false;
    setOpen(false);
    if (returnFocus) ref.current.querySelector('summary')?.focus();
  }

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  return (
    <details
      className="entry-action-menu"
      data-vertical={placement.vertical}
      data-horizontal={placement.horizontal}
      ref={ref}
      onToggle={(event) => {
        if (event.currentTarget.open) place();
        setOpen(event.currentTarget.open);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault();
          event.stopPropagation();
          close(true);
        }
      }}
    >
      <summary
        className="icon-button"
        role="button"
        aria-expanded={open}
        aria-label="Entry actions"
        title="Entry actions"
      >
        <MoreHorizontal size={18} />
      </summary>
      <div className="entry-action-popover">
        <button
          type="button"
          onClick={() => {
            close();
            onHistory();
          }}
        >
          <Clock3 size={15} /> View revision history
        </button>
        <button
          type="button"
          onClick={() => {
            close();
            onEdit();
          }}
        >
          <PenLine size={15} /> Edit this entry
        </button>
      </div>
    </details>
  );
}
