import { useEffect, useState } from 'react';
import { CopyButton, Problem } from '../components/ui';
import { api } from '../lib/api';
import { dateOf } from '../lib/format';
import { useAction } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { AssistantToken } from '../lib/types';

interface Client {
  name: string;
  where: string;
  snippet: (url: string, token: string) => string;
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

const CLIENTS: Client[] = [
  {
    name: 'Claude Desktop',
    where: 'Settings, Developer, Edit config. Then restart the app.',
    snippet: (url, token) =>
      json({
        mcpServers: {
          twiggy: {
            command: 'npx',
            args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH_HEADER}'],
            env: { AUTH_HEADER: `Bearer ${token}` },
          },
        },
      }),
  },
  {
    name: 'Cursor',
    where: 'Add this to ~/.cursor/mcp.json',
    snippet: (url, token) => json({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } }),
  },
  {
    name: 'Claude Code',
    where: 'Run this in a terminal.',
    snippet: (url, token) => `claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${token}"`,
  },
  {
    name: 'MCP Inspector',
    where: 'Run this to list the tools.',
    snippet: (url, token) =>
      `npx @modelcontextprotocol/inspector --cli ${url} --transport http --header "Authorization: Bearer ${token}" --method tools/list`,
  },
];

export function Connect() {
  const { meta } = useSession();
  const [client, setClient] = useState(CLIENTS[0]!);
  const [token, setToken] = useState<string | null>(null);
  const [assistants, setAssistants] = useState<AssistantToken[]>([]);
  const refresh = useAction(async () => setAssistants((await api.assistants()).assistants));
  useEffect(() => void refresh.run(), [refresh.run]);

  const create = useAction(async () => {
    setToken((await api.createAssistant(client.name)).token);
    await refresh.run();
  });
  const revoke = useAction(async (id: string) => {
    await api.revokeAssistant(id);
    await refresh.run();
  });
  const snippet = client.snippet(`${window.location.origin}/mcp`, token ?? 'YOUR_TOKEN');

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <h1 className="display max-w-[16ch] text-[clamp(2rem,5vw,3.4rem)]">Order from the assistant you already use</h1>
        <p className="max-w-prose">
          Connect it once and it can search, fill this cart and track orders for you. Your diet, allergies and the
          confirm step apply there too, and the ticket here updates as it works.
        </p>
      </div>
      <section className="space-y-4" aria-label="Set up">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Assistant">
          {CLIENTS.map((option) => (
            <button
              key={option.name}
              type="button"
              className="chip"
              aria-pressed={option === client}
              onClick={() => setClient(option)}
            >
              {option.name}
            </button>
          ))}
        </div>
        <div className="overflow-hidden rounded-lg border-2 border-ink bg-ink text-paper">
          <pre className="scroll-thin overflow-x-auto p-4 font-mono text-[0.86rem] leading-relaxed" tabIndex={0}>
            {snippet}
          </pre>
        </div>
        <p>{client.where}</p>
        {token ? (
          <div className="flex flex-wrap items-center gap-3">
            <CopyButton text={snippet} label="Copy setup" />
            <p>Your token is filled in above. It is shown only once, so copy it now.</p>
          </div>
        ) : (
          <button type="button" className="btn btn-ink" disabled={create.busy} onClick={() => void create.run()}>
            Create a token for {client.name}
          </button>
        )}
        {create.error && <Problem>{create.error}</Problem>}
      </section>
      {assistants.length > 0 && (
        <section>
          <h2 className="label mb-2 text-lg">Connected assistants</h2>
          {revoke.error && <Problem>{revoke.error}</Problem>}
          <ul className="divide-y-2 divide-line border-y-2 border-line">
            {assistants.map((assistant) => (
              <li key={assistant.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                <span className="label">{assistant.label}</span>
                <span className="mr-auto text-ink-2">
                  Token ending {assistant.hint}, created {dateOf(assistant.created_at)}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={revoke.busy}
                  onClick={() => void revoke.run(assistant.id)}
                >
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2 className="label mb-2 text-lg">What it can do</h2>
        <dl className="grid gap-x-8 gap-y-3 md:grid-cols-2">
          {meta.tools.map((tool) => (
            <div key={tool.name}>
              <dt className="font-mono text-[0.95rem] font-medium">{tool.name}</dt>
              <dd className="text-ink-2">{tool.description.split('. ')[0]}.</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
