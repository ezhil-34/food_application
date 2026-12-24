import { Check, Copy, LoaderCircle, Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useCopied } from '../lib/hooks';
import type { VegType } from '../lib/types';

export function Dialog({
  title,
  onClose,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(event) => event.target === ref.current && ref.current.close()}
      aria-label={title}
      className={`frame m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-hidden p-0 text-ink ${wide ? 'max-w-3xl' : 'max-w-lg'}`}
    >
      <div className="flex max-h-[calc(92dvh-4px)] flex-col">
        <header className="flex items-center justify-between gap-4 border-b-2 border-ink px-5 py-3">
          <h2 className="display pt-1 text-xl">{title}</h2>
          <button
            type="button"
            className="btn btn-sm -mr-1 px-2"
            onClick={() => ref.current?.close()}
            aria-label="Close"
          >
            <X size={18} aria-hidden />
          </button>
        </header>
        <div className="scroll-thin overflow-y-auto p-5">{children}</div>
      </div>
    </dialog>
  );
}

export const Spinner = ({ label = 'Loading' }: { label?: string }) => (
  <span role="status" className="inline-flex items-center gap-2 text-ink-2">
    <LoaderCircle size={18} className="animate-spin" aria-hidden />
    {label}
  </span>
);

export const Problem = ({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center gap-3 border-l-4 border-chilli bg-paper px-4 py-2.5">
    <p className="grow">{children}</p>
    {onRetry && (
      <button type="button" className="btn btn-sm" onClick={onRetry}>
        Try again
      </button>
    )}
  </div>
);

const VEG_MARKS: Record<VegType, { label: string; color: string }> = {
  veg: { label: 'Vegetarian', color: '#25743a' },
  egg: { label: 'Contains egg', color: '#b57700' },
  nonveg: { label: 'Non-vegetarian', color: '#8f2a12' },
};

/** The mark every packaged food in India carries: a dot for vegetarian, a triangle for meat. */
export function VegMark({ type, size = 15 }: { type: VegType; size?: number }) {
  const { label, color } = VEG_MARKS[type];
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} role="img" aria-label={label} className="shrink-0">
      <rect x="1" y="1" width="14" height="14" fill="#fff" stroke={color} strokeWidth="1.8" />
      {type === 'nonveg' ? <path d="M8 4l4.2 7.6H3.8z" fill={color} /> : <circle cx="8" cy="8" r="3.6" fill={color} />}
    </svg>
  );
}

export function Spice({ level }: { level: number }) {
  if (level === 0) return <span>No heat</span>;
  return (
    <span className="inline-flex items-center gap-1" title={`Spice ${level} of 5`}>
      <span className="sr-only">Spice {level} of 5</span>
      <svg viewBox="0 0 65 12" width="65" height="12" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i} transform={`translate(${i * 13})`} fill={i < level ? 'var(--color-chilli)' : 'var(--color-line)'}>
            <path d="M1 4.2C1.4 9 5.6 11.8 11.4 10.6C8.2 9.4 7 7.2 6.8 4.2C5.6 2.4 2.2 2.4 1 4.2z" />
            <path
              d="M3.4 3.2L4.6 0.6"
              stroke={i < level ? 'var(--color-leaf)' : 'var(--color-line)'}
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </g>
        ))}
      </svg>
    </span>
  );
}

interface StepperProps {
  value: number;
  max: number;
  label: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export const Stepper = ({ value, max, label, disabled, onChange }: StepperProps) => (
  <span
    className="inline-flex items-center border-2 border-ink bg-paper"
    role="group"
    aria-label={`Quantity of ${label}`}
  >
    <button
      type="button"
      className="grid size-9 place-items-center hover:bg-marigold"
      disabled={disabled}
      onClick={() => onChange(value - 1)}
      aria-label={value === 1 ? `Remove ${label}` : 'One less'}
    >
      <Minus size={15} aria-hidden />
    </button>
    <output className="min-w-7 pt-0.5 text-center font-mono font-medium">{value}</output>
    <button
      type="button"
      className="grid size-9 place-items-center hover:bg-marigold"
      disabled={disabled || value >= max}
      onClick={() => onChange(value + 1)}
      aria-label="One more"
    >
      <Plus size={15} aria-hidden />
    </button>
  </span>
);

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, copy] = useCopied();
  return (
    <button type="button" className="btn btn-sm" onClick={() => copy(text)}>
      {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
}

export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block">
    <span className="label mb-1 block">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-[0.95rem] text-ink-2">{hint}</span>}
  </label>
);
