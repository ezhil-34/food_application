import { useAction } from '../lib/hooks';
import { useState } from 'react';
import { Problem } from './ui';

interface Props {
  digits: number;
  onSubmit: (code: string) => Promise<void>;
}

/** Where a rider or a kitchen enters the customer's code. */
export function CodeForm({ digits, onSubmit }: Props) {
  const [code, setCode] = useState('');
  const submit = useAction(async () => {
    try {
      await onSubmit(code);
    } finally {
      setCode('');
    }
  });
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit.run();
      }}
    >
      <div className="flex gap-2">
        <input
          value={code}
          onChange={({ target }) => setCode(target.value.replace(/\D/g, '').slice(0, digits))}
          className="field min-w-0 font-mono tracking-[0.18em] placeholder:tracking-normal"
          inputMode="numeric"
          autoComplete="off"
          aria-label="Customer's code"
          placeholder={`${digits}-digit code`}
        />
        <button type="submit" className="btn btn-ink" disabled={submit.busy || code.length !== digits}>
          Delivered
        </button>
      </div>
      {submit.error && <Problem>{submit.error}</Problem>}
    </form>
  );
}
