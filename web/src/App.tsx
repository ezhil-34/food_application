import { BookOpen, Mail, MessageCircle, Plug, ReceiptText, ShoppingBasket, Users } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { FoodRulesForm } from './components/FoodRules';
import { ProfileForm } from './components/ProfileForm';
import { Ticket } from './components/Ticket';
import { Unread } from './components/ThreadList';
import { Tracker } from './components/Tracker';
import { Dialog, Problem, Spinner } from './components/ui';
import { Wordmark } from './components/Wordmark';
import { api, ApiError } from './lib/api';
import { DIET_LABELS, isActive, joinWords, rupees } from './lib/format';
import { useRoute } from './lib/hooks';
import { SessionProvider, useSession } from './lib/session';
import type { Meta, User } from './lib/types';
import { Admin } from './views/Admin';
import { Chat } from './views/Chat';
import { Connect } from './views/Connect';
import { Group } from './views/Group';
import { GroupGuest } from './views/GroupGuest';
import { Inbox } from './views/Inbox';
import { Landing } from './views/Landing';
import { Menu } from './views/Menu';
import { Orders } from './views/Orders';
import { Partner } from './views/Partner';
import { Rider } from './views/Rider';
import { PartnerDoor } from './views/PartnerDoor';

/** `rest` is what follows the page's own path, as in /inbox/R001. */
const PAGES: Array<{
  path: string;
  label: string;
  icon: typeof BookOpen;
  view: (rest: string | null) => ReactNode;
}> = [
  { path: '/', label: 'Genie', icon: MessageCircle, view: () => <Chat /> },
  { path: '/menu', label: 'Menu', icon: BookOpen, view: () => <Menu /> },
  { path: '/group', label: 'Together', icon: Users, view: () => <Group /> },
  { path: '/orders', label: 'Orders', icon: ReceiptText, view: () => <Orders /> },
  { path: '/inbox', label: 'Inbox', icon: Mail, view: (id) => <Inbox restaurantId={id} /> },
  { path: '/connect', label: 'Connect', icon: Plug, view: () => <Connect /> },
];

function Profile({ onClose }: { onClose: () => void }) {
  const { meta, user, setUser, signOut } = useSession();
  return (
    <Dialog title="Your profile" onClose={onClose}>
      <ProfileForm
        meta={meta}
        user={user}
        submitLabel="Save"
        onSubmit={async (profile) => {
          setUser((await api.updateProfile(profile)).user);
          onClose();
        }}
      />
      <button type="button" className="mt-5 underline underline-offset-4" onClick={() => void signOut()}>
        {user.sandbox ? 'Leave the demo' : 'Sign out'}
      </button>
    </Dialog>
  );
}

function Shell({ path }: { path: string }) {
  const { user, cart, orders, threads, go, meta } = useSession();
  const [panel, setPanel] = useState<'profile' | 'ticket' | null>(null);
  const [, first = '', rest = null] = path.split('/');
  const page = PAGES.find((candidate) => candidate.path === `/${first}`) ?? PAGES[0]!;
  const unread = threads.reduce((sum, thread) => sum + thread.unread, 0);
  const active = orders.filter(({ status }) => isActive(status));
  const count = cart?.item_count ?? 0;
  const labelOf = (id: string) => meta.allergens.find((allergen) => allergen.id === id)?.label ?? id;
  useEffect(() => {
    document.title = page.path === '/' ? 'Twiggy Genie' : `${page.label}, Twiggy`;
    setPanel(null);
  }, [page]);

  const links = PAGES.map(({ path: to, label, icon: Icon }) => (
    <a
      key={to}
      href={to}
      aria-current={to === page.path ? 'page' : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        go(to);
      }}
      className="group flex flex-col items-center gap-0.5 px-1 py-1.5 text-[0.92rem] leading-tight lg:py-2.5"
    >
      <span className="relative grid h-8 w-12 place-items-center lg:w-14 rounded-full group-hover:bg-paper/15 group-aria-[current=page]:bg-marigold group-aria-[current=page]:text-ink">
        <Icon size={21} aria-hidden />
        {to === '/inbox' && (
          <span className="absolute -right-1 -top-1">
            <Unread count={unread} />
          </span>
        )}
      </span>
      <span className="group-aria-[current=page]:font-bold">{label}</span>
    </a>
  ));

  return (
    <div className="lg:grid lg:h-dvh lg:grid-cols-[5.75rem_minmax(0,1fr)_22rem] lg:overflow-hidden">
      <nav
        aria-label="Main"
        className="z-20 bg-ink text-paper max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:pb-[env(safe-area-inset-bottom)] lg:py-4"
      >
        <a
          href="/"
          className="mb-5 hidden justify-center lg:flex"
          onClick={(event) => (event.preventDefault(), go('/'))}
        >
          <Wordmark compact />
        </a>
        <div className="grid grid-cols-6 lg:grid-cols-1 lg:gap-1.5">{links}</div>
      </nav>

      <div className="scroll-thin flex min-h-dvh flex-col px-4 pb-[calc(4.4rem+env(safe-area-inset-bottom))] sm:px-7 lg:min-h-0 lg:overflow-y-auto lg:pb-0">
        <header className="flex items-center gap-3 py-3.5">
          <button
            type="button"
            className="min-w-0 text-left leading-tight hover:underline hover:underline-offset-4"
            onClick={() => setPanel('profile')}
            aria-label="Edit your profile"
          >
            <span className="label block truncate">
              {user.name}, {user.city}
            </span>
            <span className="block truncate text-[0.95rem] text-ink-2">
              {DIET_LABELS[user.diet]}
              {user.allergens.length > 0 && `, no ${joinWords(user.allergens.map(labelOf), 'or')}`},{' '}
              {rupees(user.budget)}
            </span>
          </button>
          <button type="button" className="btn btn-sm ml-auto shrink-0 lg:hidden" onClick={() => setPanel('ticket')}>
            <ShoppingBasket size={17} aria-hidden />
            {count > 0 ? `${count}, ${rupees(cart!.total)}` : 'Cart'}
          </button>
        </header>
        <main className="grow pb-4 pt-1 lg:pb-0">{page.view(rest || null)}</main>
      </div>

      <aside
        aria-label="Cart and live orders"
        className="scroll-thin hidden space-y-5 overflow-y-auto border-l-2 border-line px-4 py-4 lg:block"
      >
        <Ticket />
        {page.path !== '/orders' &&
          active.map((order) => (
            <section key={order.id} className="space-y-2 bg-paper p-4 [&_li]:text-[0.77rem]">
              <h2 className="label">{order.restaurant_name}</h2>
              <Tracker order={order} />
            </section>
          ))}
      </aside>

      {panel === 'profile' && <Profile onClose={() => setPanel(null)} />}
      {panel === 'ticket' && (
        <Dialog title="Your order" onClose={() => setPanel(null)}>
          <div className="-m-5 bg-ground p-4">
            <Ticket />
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** Accounts that never answered the allergy question answer it before they can order. */
function AllergyCheck({ meta, user, setUser }: { meta: Meta; user: User; setUser: (user: User | null) => void }) {
  return (
    <main className="mx-auto max-w-xl space-y-5 px-4 py-8">
      <Wordmark />
      <h1 className="display text-[clamp(2rem,6vw,3.2rem)]">Before you order, {user.name}</h1>
      <p>Twiggy blocks every dish that has something you're allergic to. You can change this later in your profile.</p>
      <div className="frame p-5">
        <FoodRulesForm
          meta={meta}
          user={user}
          submitLabel="Save and continue"
          onSubmit={async (rules) => setUser((await api.updateProfile(rules)).user)}
        />
      </div>
      <button
        type="button"
        className="underline underline-offset-4"
        onClick={() => void api.signOut().then(() => setUser(null))}
      >
        Sign out
      </button>
    </main>
  );
}

export function App() {
  const [path, go] = useRoute();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.meta().then(setMeta, (problem: Error) => setError(problem.message));
    api.me().then(
      (result) => setUser(result.user),
      (problem) => {
        setUser(null);
        if (!(problem instanceof ApiError && problem.status === 401)) setError(problem.message);
      },
    );
  }, []);

  if (error) {
    return (
      <main className="mx-auto max-w-lg p-8">
        <Problem onRetry={() => window.location.reload()}>{error}</Problem>
      </main>
    );
  }
  if (!meta || user === undefined) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner />
      </main>
    );
  }
  const groupId = /^\/g\/([\w-]+)$/.exec(path)?.[1];
  if (groupId) return <GroupGuest groupId={groupId} meta={meta} />;
  const deliveryToken = /^\/d\/([\w-]+)$/.exec(path)?.[1];
  if (deliveryToken) return <Rider token={deliveryToken} meta={meta} />;
  if (path === '/admin') return <Admin />;
  if (!user) {
    const Door = path === '/restaurant' ? PartnerDoor : Landing;
    return <Door meta={meta} onUser={setUser} go={go} />;
  }
  if (user.role === 'user' && !user.allergens_confirmed) {
    return <AllergyCheck meta={meta} user={user} setUser={setUser} />;
  }
  return (
    <SessionProvider key={user.id} meta={meta} user={user} setUser={setUser} go={go}>
      {user.role === 'partner' ? <Partner /> : <Shell path={path} />}
    </SessionProvider>
  );
}
