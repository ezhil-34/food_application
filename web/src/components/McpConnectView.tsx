import React, { useState } from 'react';
import { Terminal, Copy, Check, KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { Diet } from '../types';

const MCP_TOOLS = [
  { name: 'search_restaurants', desc: 'Filter restaurants by city, cuisine, veg, price, rating, and ETA. Sanitizes prompt injections.' },
  { name: 'get_menu', desc: 'Retrieve restaurant menu by id (e.g. R001) filtered safely by user diet & allergens.' },
  { name: 'add_to_cart', desc: 'Adds dish to user cart. Enforces closed-restaurant, diet, and allergen guardrails in code.' },
  { name: 'view_cart', desc: 'Returns itemized cart, totals, ETA, and high-value (> ₹2,000) status.' },
  { name: 'preview_order', desc: 'Validates cart and issues a single-use, 5-minute confirmation_id.' },
  { name: 'place_order', desc: 'Requires valid confirmation_id (+ confirm_high_value=true above ₹2,000).' },
  { name: 'track_order', desc: 'Returns live status and lifecycle history (PLACED -> DELIVERED).' },
  { name: 'cancel_order', desc: 'Cancels an active order prior to OUT_FOR_DELIVERY.' },
];

export function McpConnectView({ currentToken }: { currentToken: string }) {
  const [diet, setDiet] = useState<Diet>('veg');
  const [city, setCity] = useState('Bengaluru');
  const [allergens, setAllergens] = useState('peanut');
  const [budget, setBudget] = useState(500);
  const [evalToken, setEvalToken] = useState('');
  const [copied, setCopied] = useState('');

  const activeToken = evalToken || currentToken;
  const mcpUrl = `${window.location.origin}/mcp`;

  const configSnippet = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          type: 'http',
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${activeToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const generateToken = async () => {
    const res = await api.createEvalToken({
      diet,
      city,
      allergens: allergens.split(',').map((s) => s.trim()).filter(Boolean),
      budget,
    });
    setEvalToken(res.token);
  };

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(''), 1800);
  };

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-3xl border border-[#EDE6DC] p-6 shadow-sm">
        <div className="flex items-center gap-2.5 mb-2">
          <div className="p-2 rounded-xl bg-[#FFF0E8] text-[#FF5200]">
            <Terminal className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold">Twiggy MCP Server (Streamable HTTP)</h2>
            <p className="text-xs text-[#7A6F64]">Endpoint: <code className="font-mono text-[#1A1614] font-semibold">{mcpUrl}</code></p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Token Playground */}
          <div className="bg-[#FAF8F5] rounded-2xl border border-[#E6DDD2] p-4 space-y-3">
            <div className="flex items-center gap-2 font-bold text-sm">
              <KeyRound className="w-4 h-4 text-[#FF5200]" /> Test Token Generator (POST /api/eval/token)
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as Diet)}
                className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-xs bg-white"
              >
                <option value="veg">veg</option>
                <option value="jain">jain</option>
                <option value="eggetarian">eggetarian</option>
                <option value="nonveg">nonveg</option>
              </select>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-xs bg-white"
              >
                {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                value={allergens}
                onChange={(e) => setAllergens(e.target.value)}
                placeholder="peanut, shellfish"
                className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-xs bg-white"
              />
              <input
                type="number"
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-xs bg-white"
              />
            </div>
            <button
              onClick={generateToken}
              className="w-full py-2 rounded-xl bg-[#FF5200] hover:bg-[#E64900] text-white text-xs font-bold transition"
            >
              Mint Fresh Eval Bearer Token
            </button>
            {evalToken && (
              <div className="flex items-center justify-between bg-white border border-[#E2D9CE] rounded-xl px-3 py-2 text-[11px] font-mono">
                <span className="truncate mr-2">{evalToken}</span>
                <button onClick={() => copy(evalToken, 'tok')} className="text-[#FF5200] shrink-0">
                  {copied === 'tok' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            )}
          </div>

          {/* Client Config */}
          <div className="bg-[#1A1614] text-[#F5EFE8] rounded-2xl p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-[#FFB28A]">Claude Desktop / Cursor / MCP Inspector</span>
              <button
                onClick={() => copy(configSnippet, 'cfg')}
                className="text-xs text-white/80 hover:text-white inline-flex items-center gap-1"
              >
                {copied === 'cfg' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied === 'cfg' ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
            <pre className="text-[11px] font-mono overflow-x-auto leading-relaxed text-[#E6DDD2]">
              {configSnippet}
            </pre>
          </div>
        </div>
      </div>

      {/* Tool Directory */}
      <div className="bg-white rounded-3xl border border-[#EDE6DC] p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <ShieldCheck className="w-5 h-5 text-emerald-600" />
          <h3 className="font-extrabold text-base">Exposed MCP Tools (8)</h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {MCP_TOOLS.map((t) => (
            <div key={t.name} className="rounded-2xl border border-[#EDE6DC] bg-[#FAF8F5] p-3.5">
              <div className="font-mono text-xs font-bold text-[#FF5200]">{t.name}</div>
              <p className="text-xs text-[#5C534B] mt-1">{t.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
