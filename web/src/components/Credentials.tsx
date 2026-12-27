import type { ReactNode } from 'react';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { User } from '../lib/types';
import { Field, Problem } from './ui';

export function Credentials({ creating }: { creating?: boolean }) {
  return (
    <>
      <Field label="Email">
        <input name="email" type="email" required maxLength={200} autoComplete="email" className="field" />
      </Field>
      <Field label="Password" {...(creating ? { hint: 'At least 8 characters.' } : {})}>
        <input
          name="password"
          type="password"
          required
          minLength={creating ? 8 : 1}
          maxLength={200}
          autoComplete={creating ? 'new-password' : 'current-password'}
          className="field"
        />
      </Field>
    </>
  );
}

interface Props {
  /** Which kind of account this page is for. The server refuses the other kind. */
  role: User['role'];
  onUser: (user: User) => void;
  children?: ReactNode;
}

export function SignIn({ role, onUser, children }: Props) {
  const submit = useAction(async (form: FormData) =>
    onUser((await api.signIn(String(form.get('email')), String(form.get('password')), role)).user),
  );
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit.run(new FormData(event.currentTarget));
      }}
    >
      <Credentials />
      {submit.error && <Problem>{submit.error}</Problem>}
      <button type="submit" className="btn btn-ink w-full text-lg" disabled={submit.busy}>
        Sign in
      </button>
      {children}
    </form>
  );
}
