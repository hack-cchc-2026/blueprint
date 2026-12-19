import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Building2, ShieldCheck, Wrench } from 'lucide-react';
import { api, setTokens, type AuthUser } from '../lib/api';

interface LoginPageProps {
  onSuccess: (user: AuthUser) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Constructora Andes · Administrador',
    email: 'admin@andes.cl',
    desc: 'Ve todas las obras, planificación, equipo y permisos',
  },
  {
    label: 'Constructora Andes · Jefe de Obra',
    email: 'jefe@andes.cl',
    desc: 'Acceso solo a Conjunto Cordillera',
  },
  {
    label: 'Constructora Litoral · Administrador',
    email: 'admin@litoral.cl',
    desc: 'Otra constructora aislada (Obra Puerto)',
  },
];

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [demo, setDemo] = useState<boolean>();

  useEffect(() => {
    let active = true;
    api
      .health()
      .then((info) => {
        if (!active) return;
        if (info.demo) {
          setEmail(DEMO_ACCOUNTS[0].email);
          setPassword('Destraba2026!');
        }
        setDemo(!!info.demo);
      })
      .catch(() => {
        if (active) setDemo(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(email, password);
      setTokens(res.accessToken, res.refreshToken);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos iniciar sesión.');
    } finally {
      setLoading(false);
    }
  }

  if (demo === undefined) return <p role="status">Cargando acceso…</p>;
  return (
    <div className="min-h-screen bg-[#F6F5F1] flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-[440px]">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-[8px] bg-[#132347] text-[#F1F5F9] flex items-center justify-center">
            <Building2 className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[#17191C]">
              Destraba
            </h1>
            <p className="text-[13px] text-[#4B525E]">
              Control operativo y preventivo de obras
            </p>
          </div>
        </div>

        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-6">
          <div className="mb-5 pb-3 border-b border-[#E2E0D8]">
            <h2 className="text-[16px] font-semibold text-[#17191C]">
              Ingresar a tu constructora
            </h2>
            <p className="text-[12.5px] text-[#4B525E] mt-0.5">
              Usa las credenciales habilitadas por el equipo de implementación de Destraba.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 px-3.5 py-2.5 rounded-[6px] bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[13px]"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[13px] font-medium text-[#17191C] mb-1">
                Correo electrónico
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nombre@constructora.cl"
                className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[15px]"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium text-[#17191C] mb-1">
                Contraseña
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tu contraseña"
                className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[15px]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full h-10 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white font-medium text-[15px] transition-colors disabled:opacity-60"
            >
              {loading ? 'Validando...' : 'Entrar a mi constructora'}
            </button>
          </form>

          {demo && (
            <div className="mt-6 pt-5 border-t border-[#E2E0D8]">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#4B525E] mb-2.5">
                <ShieldCheck className="w-4 h-4 text-[#1C3D8C]" strokeWidth={1.75} />
                <span>Cuentas de prueba (clave: Destraba2026!)</span>
              </div>
              <div className="space-y-2">
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword('Destraba2026!');
                      setError(null);
                    }}
                    className="w-full text-left px-3 py-2 rounded-[6px] border border-[#E2E0D8] bg-[#F6F5F1] hover:bg-[#EFEDE7] transition-colors"
                  >
                    <div className="text-[13px] font-medium text-[#17191C]">{acc.label}</div>
                    <div className="text-[12px] text-[#4B525E]">
                      <span className="font-numeric">{acc.email}</span> · {acc.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 text-center">
          <Link
            to="/backoffice/onboarding"
            className="inline-flex items-center gap-1.5 text-[12px] text-[#6B7280] hover:text-[#132347] transition-colors"
          >
            <Wrench className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Backoffice interno · Onboarding SaaS</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
