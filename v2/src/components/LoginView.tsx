'use client';

import { useState } from 'react';
import { Building2, Lock, LogIn } from 'lucide-react';

interface LoginViewProps {
  onLoggedIn: (user: { id: string; email: string; name: string; role: string }) => void;
}

export function LoginView({ onLoggedIn }: LoginViewProps) {
  const [email, setEmail] = useState('claudio@dextraba.cl');
  const [password, setPassword] = useState('dextraba2026');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        user?: { id: string; email: string; name: string; role: string };
        error?: string;
      };
      if (!res.ok || !data.user) {
        throw new Error(data.error || 'Credenciales inválidas');
      }
      onLoggedIn(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F6F5F1] flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm p-6 rounded-[14px] bg-white border border-[#E2E0D8] shadow-sm space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-[9px] bg-[#132347] text-white flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[18px] font-bold text-[#132347] leading-tight">Dextraba</div>
            <div className="text-[12px] text-[#6B7280]">Acceso de Obra · Producción</div>
          </div>
        </div>

        {error && (
          <div className="p-2.5 rounded-[7px] bg-[#FEF3F2] border border-[#FECDCA] text-[12.5px] text-[#B42318]">
            {error}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="block text-[12px] font-semibold text-[#4B525E] mb-1">
              Correo corporativo
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] text-[13px]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#4B525E] mb-1">
              Contraseña
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] text-[13px]"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full h-10 rounded-[8px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <LogIn className="w-4 h-4" />
          {busy ? 'Ingresando...' : 'Ingresar a Dextraba'}
        </button>

        <div className="pt-2 border-t border-[#F0EFE9] text-[11px] text-[#6B7280] flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          Sesión firmada HttpOnly · Roles ADMIN / JEFE_TERRENO
        </div>
      </form>
    </div>
  );
}
