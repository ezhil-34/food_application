import React, { useState } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { Diet, User } from '../types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

interface ProfileModalProps {
  user: User;
  onClose: () => void;
  onSaved: (user: User) => void;
}

export function ProfileModal({ user, onClose, onSaved }: ProfileModalProps) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateProfile({ name, city, address, diet, allergens, budget });
      onSaved(res.user);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-[#EDE6DC] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#EDE6DC] flex items-center justify-between bg-[#FAF8F5]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#FF5200]" />
            <h3 className="font-extrabold text-[#1A1614]">Safety Profile & Preferences</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-[#EDE6DC]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#5C534B] mb-1">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5C534B] mb-1">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm bg-white"
              >
                {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5C534B] mb-1">Delivery Address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#5C534B] mb-1">Diet (enforced in code)</label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as Diet)}
                className="w-full px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm bg-white"
              >
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5C534B] mb-1">Default Budget (₹)</label>
              <input
                type="number"
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5C534B] mb-1.5">
              Blocked Allergens (MCP server rejects matching dishes)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => (
                <button
                  type="button"
                  key={a}
                  onClick={() => toggleAllergen(a)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${
                    allergens.includes(a)
                      ? 'bg-[#FFE8DC] text-[#C93B00] border-[#FF5200]'
                      : 'bg-[#FAF8F5] text-[#6B6157] border-[#E2D9CE]'
                  }`}
                >
                  {a.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-semibold text-[#6B6157] hover:bg-[#F3EEE7]">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-[#FF5200] hover:bg-[#E64900] text-white text-sm font-bold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
