export const Wordmark = ({ compact }: { compact?: boolean }) => (
  <span className="inline-flex items-center gap-2.5">
    <img src="/favicon.svg" alt="" width={compact ? 40 : 36} height={compact ? 40 : 36} />
    <span className={compact ? 'sr-only' : 'display pt-1 text-2xl'}>Twiggy</span>
  </span>
);
