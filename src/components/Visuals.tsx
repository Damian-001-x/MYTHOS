import { useEffect, useRef, type PointerEvent } from 'react';
import {
  BookOpen,
  Castle,
  Crown,
  Gem,
  Heart,
  PawPrint,
  PenLine,
  Sparkles,
  Swords,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { allowsExpressiveMotion } from '../lib/appearance';
import { displayType, formatRelative, type Entry, type EntryType } from '../lib/archive';

export const entryIcons: Record<EntryType, LucideIcon> = {
  Character: UserRound,
  World: Castle,
  Faction: Crown,
  Ability: Sparkles,
  Artifact: Gem,
  Lore: BookOpen,
  Event: Swords,
  Species: PawPrint,
  Custom: PenLine,
};

export function MythosMark({ size = 38 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className="mythos-mark"
    >
      <path d="M24 3.8 44.2 24 24 44.2 3.8 24 24 3.8Z" stroke="currentColor" strokeWidth="1" />
      <path
        d="M13 34V14l11 13 11-13v20M24 7.8v6M24 34v6M7.8 24h6m20.2 0h6"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24" cy="24" r="1.4" fill="currentColor" />
    </svg>
  );
}

export function TypeIcon({ type, size = 17 }: { type: EntryType; size?: number }) {
  const Icon = entryIcons[type];
  return <Icon size={size} strokeWidth={1.55} aria-hidden="true" />;
}

export function EntryImage({ entry, className = '' }: { entry: Entry; className?: string }) {
  return entry.image ? (
    <img
      className={`${className} image-${entry.type.toLowerCase()}`}
      src={entry.image}
      alt=""
      loading="lazy"
    />
  ) : (
    <div className={`image-fallback ${className}`}>
      <TypeIcon type={entry.type} size={32} />
    </div>
  );
}

export function Status({ status }: { status: Entry['status'] }) {
  return (
    <span className={`status status-${status.toLowerCase()}`}>
      <span className="status-dot" />
      {status}
    </span>
  );
}

export function EntryCard({
  entry,
  onOpen,
  onFavorite,
}: {
  entry: Entry;
  onOpen: () => void;
  onFavorite: () => void;
}) {
  const lastPointer = useRef<{ x: number; time: number } | null>(null);
  const settle = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (settle.current !== null) window.clearTimeout(settle.current);
    },
    [],
  );

  function moveArtwork(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse' || !allowsExpressiveMotion()) return;
    const now = event.timeStamp;
    const previous = lastPointer.current;
    lastPointer.current = { x: event.clientX, time: now };
    if (!previous) return;
    const velocity = (event.clientX - previous.x) / Math.max(8, now - previous.time);
    const angle = Math.max(-0.9, Math.min(0.9, velocity * 0.45));
    const element = event.currentTarget;
    element.style.setProperty('--velocity-tilt', `${angle.toFixed(2)}deg`);
    if (settle.current !== null) window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => element.style.setProperty('--velocity-tilt', '0deg'), 130);
  }

  return (
    <article
      className="entry-card"
      onPointerMove={moveArtwork}
      onPointerLeave={(event) => {
        lastPointer.current = null;
        if (settle.current !== null) window.clearTimeout(settle.current);
        event.currentTarget.style.removeProperty('--velocity-tilt');
      }}
    >
      <button className="entry-card-main" onClick={onOpen} title={`Open ${entry.title}`}>
        <span className="sr-only">Open </span>
        <div className="entry-card-image">
          <EntryImage entry={entry} />
          <span className="image-shade" />
          <span className="card-type">
            <TypeIcon type={entry.type} size={13} /> {displayType(entry)}
          </span>
        </div>
        <div className="entry-card-content">
          <div className="card-title-line">
            <h3>{entry.title}</h3>
          </div>
          <p>{entry.summary || 'A story waiting to be written.'}</p>
          <div className="entry-card-footer">
            <Status status={entry.status} />
            <span>Edited {formatRelative(entry.updatedAt)}</span>
          </div>
        </div>
      </button>
      <button
        className={`favorite-button ${entry.favorite ? 'is-favorite' : ''}`}
        onClick={onFavorite}
        aria-label={
          entry.favorite ? `Remove ${entry.title} from favorites` : `Add ${entry.title} to favorites`
        }
        aria-pressed={entry.favorite}
        title={entry.favorite ? 'Remove from favorites' : 'Add to favorites'}
      >
        <Heart size={15} fill={entry.favorite ? 'currentColor' : 'none'} strokeWidth={1.5} />
      </button>
    </article>
  );
}
