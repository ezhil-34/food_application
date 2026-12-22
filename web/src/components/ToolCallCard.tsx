import React, { useState } from 'react';
import { ChevronDown, ChevronRight, CheckCircle2, XCircle, Terminal } from 'lucide-react';
import type { ToolCallTrace } from '../types';

export function ToolCallCard({ calls }: { calls: ToolCallTrace[] }) {
  const [open, setOpen] = useState(false);
  if (!calls || calls.length === 0) return null;

  return (
    <div className="mb-2.5 rounded-2xl border border-[#E6DDD2] bg-[#FAF6F0] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3.5 py-2 text-xs font-semibold text-[#5C5147] hover:bg-[#F2ECE3] transition"
      >
        <span className="flex items-center gap-2">
          <Terminal className="w-3.5 h-3.5 text-[#FF5200]" />
          <span>{calls.length} MCP tool {calls.length === 1 ? 'call' : 'calls'}</span>
          <span className="flex items-center gap-1 flex-wrap">
            {calls.map((c) => (
              <span
                key={c.id}
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                  c.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                }`}
              >
                {c.tool}
              </span>
            ))}
          </span>
        </span>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <div className="px-3.5 pb-3 space-y-2 border-t border-[#E6DDD2] pt-2.5">
          {calls.map((c) => (
            <div key={c.id} className="bg-white rounded-xl p-2.5 border border-[#EDE6DC] text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-[#1A1614] flex items-center gap-1.5">
                  {c.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-red-600" />
                  )}
                  {c.tool}
                </span>
                <span className="font-mono text-[10px] text-[#8C8074]">{c.duration_ms}ms</span>
              </div>
              <pre className="mt-1.5 p-2 rounded-lg bg-[#FAF8F5] text-[10px] font-mono text-[#4A4139] overflow-x-auto max-h-28">
                {JSON.stringify({ args: c.args, result: c.ok ? summarizeResult(c.result) : c.result }, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function summarizeResult(result: unknown): unknown {
  if (!result || typeof result !== 'object') return result;
  const r = result as Record<string, unknown>;
  if (Array.isArray(r.restaurants)) {
    return { count: r.restaurants.length, top: r.restaurants.slice(0, 3).map((x: Record<string, unknown>) => `${x.id} ${x.name}`) };
  }
  if (Array.isArray(r.dishes)) {
    return {
      restaurant: (r.restaurant as Record<string, unknown>)?.name,
      safe_dishes: r.dishes.length,
      filtered_out: r.filtered_out_count,
    };
  }
  if (r.confirmation_id) {
    return { confirmation_id: r.confirmation_id, high_value_warning: r.high_value_warning, total: (r.cart as Record<string, unknown>)?.total };
  }
  if (r.id && r.status) {
    return { order_id: r.id, status: r.status, total: r.total };
  }
  return r;
}
