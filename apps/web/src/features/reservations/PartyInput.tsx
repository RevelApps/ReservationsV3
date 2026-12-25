import { useState } from 'react';

/** The number between − and +: a large party is typed at once instead of tapped guest by guest. */
export function PartyInput({
  id,
  label,
  value,
  onChange,
  onLeave,
}: {
  id?: string;
  label?: string;
  value: number;
  onChange: (party: number) => void;
  /** The field is left: where a change is saved at once, this is the moment to save what was typed. */
  onLeave?: () => void;
}) {
  // What is being typed: the field may be empty for a moment, the party keeps its last number meanwhile.
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <>
      <input
        id={id}
        className="val"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        aria-label={label}
        value={typed ?? String(value)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          // A phone may put the cursor behind the number instead of selecting it: 15 typed over 2 is 15, never 215.
          const first = typed === null ? (e.nativeEvent as InputEvent).data : null;
          const digits = (first ?? e.target.value).replace(/\D/g, '');
          setTyped(digits);
          if (Number(digits) >= 1) onChange(Math.min(1000, Number(digits)));
        }}
        onBlur={() => {
          setTyped(null);
          onLeave?.();
        }}
      />
      {/* − and + say the new number, also to who cannot see it. */}
      <span className="sr-only" aria-live="polite">
        {typed ?? value}
      </span>
    </>
  );
}
