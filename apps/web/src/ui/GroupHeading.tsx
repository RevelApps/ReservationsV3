import { useCallback, useState } from 'react';
import { Icon } from './Icon';

/** Which groups of a table (or zones of the time matrix) are folded; every group starts open (register DR-126). */
export function useFoldedGroups() {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const open = useCallback(
    (id: string) => setFolded((now) => (now.has(id) ? new Set([...now].filter((x) => x !== id)) : now)),
    [],
  );
  return {
    isOpen: (id: string) => !folded.has(id),
    toggle: (id: string) =>
      setFolded((now) => {
        const next = new Set(now);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    open,
    openAll: () => setFolded(new Set()),
  };
}

/**
 * The title in a group heading row: folds the rows under it. Its click area is
 * the whole row (settings.css); other controls in the row stay above it. A
 * table with a single group shows the title only (register DR-126).
 */
export function GroupTitle({
  title,
  foldable,
  open,
  onToggle,
}: {
  title: string;
  foldable: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  if (!foldable) return <span className="grouptitle">{title}</span>;
  return (
    <button type="button" className="grouptitle grouptoggle" aria-expanded={open} onClick={onToggle}>
      {title}
      <Icon name="chev" />
    </button>
  );
}
