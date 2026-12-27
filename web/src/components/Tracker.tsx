import { STAGES, STATUS_LABELS, timeOf } from '../lib/format';
import { DeliveryCode } from './DeliveryCode';
import type { Order } from '../lib/types';

const Scooter = () => (
  <svg viewBox="0 0 48 36" width="48" height="36" aria-hidden>
    <path d="M4 8h15v13H4z" fill="var(--color-chilli)" stroke="var(--color-ink)" strokeWidth="2" />
    <path d="M4 13h15" stroke="var(--color-marigold)" strokeWidth="2.5" />
    <path
      d="M6 22h20q3 0 4 -4l3 -12h5M33 8l6 18"
      fill="none"
      stroke="var(--color-ink)"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="12" cy="28" r="6" fill="var(--color-paper)" stroke="var(--color-ink)" strokeWidth="3" />
    <circle cx="39" cy="28" r="6" fill="var(--color-paper)" stroke="var(--color-ink)" strokeWidth="3" />
    <circle cx="25" cy="7" r="4.5" fill="var(--color-marigold)" stroke="var(--color-ink)" strokeWidth="2" />
    <path
      d="M24 12l-3 9h8l3 -5"
      fill="var(--color-peacock)"
      stroke="var(--color-ink)"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
);

/** The order's journey, moved along by live events. */
export function Tracker({ order }: { order: Order }) {
  const latest = order.status_history.at(-1)!;
  if (order.status === 'CANCELLED') {
    return (
      <p>
        <span className="stamp mr-3 text-ink-2">CANCELLED</span> {latest.note}, {timeOf(latest.timestamp)}
      </p>
    );
  }
  const reached = STAGES.indexOf(order.status);
  const progress = (reached / (STAGES.length - 1)) * 100;
  return (
    <div>
      <p aria-live="polite" className="label">
        {latest.note}.<span className="ml-2 font-normal text-ink-2">{timeOf(latest.timestamp)}</span>
      </p>
      <div className="relative mx-6 mt-2 h-14" aria-hidden>
        <div className="absolute inset-x-0 bottom-3 h-1.5 bg-line" />
        <div
          className="absolute bottom-3 left-0 h-1.5 bg-ink transition-[width] duration-1000 ease-in-out"
          style={{ width: `${progress}%` }}
        />
        {STAGES.map((stage, index) => (
          <span
            key={stage}
            className={`absolute bottom-1.5 size-[1.1rem] -translate-x-1/2 rounded-full border-[3px] border-ink ${index <= reached ? 'bg-marigold' : 'bg-paper'}`}
            style={{ left: `${(index / (STAGES.length - 1)) * 100}%` }}
          />
        ))}
        <span
          className="absolute bottom-3.5 -translate-x-1/2 transition-[left] duration-1000 ease-in-out"
          style={{ left: `${progress}%` }}
        >
          <Scooter />
        </span>
      </div>
      <ol className="mx-6 flex justify-between text-[0.84rem] leading-tight">
        {STAGES.map((stage, index) => (
          <li
            key={stage}
            aria-current={index === reached ? 'step' : undefined}
            className={`flex w-0 justify-center whitespace-nowrap ${index === reached ? 'label' : 'text-ink-2'}`}
          >
            {STATUS_LABELS[stage]}
          </li>
        ))}
      </ol>
      {order.status === 'OUT_FOR_DELIVERY' && <DeliveryCode order={order} />}
    </div>
  );
}
