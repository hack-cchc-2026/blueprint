import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  KeyRound,
  Layers,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Upload,
  Users,
  Wrench,
} from 'lucide-react';
import {
  api,
  formatClp,
  type AuthUser,
  type BackofficeErpConfig,
  type BackofficeOnboardingResult,
  type BackofficeTenantSummary,
} from '../lib/api';

interface BackofficeOnboardingPageProps {
  currentUser: AuthUser | null;
  onRefreshWorkspace?: () => Promise<void>;
}

const STORAGE_KEY = 'destraba_backoffice_key';

const DAYS_OPTIONS = [
  { id: 'MON', label: 'Lun' },
  { id: 'TUE', label: 'Mar' },
  { id: 'WED', label: 'Mié' },
  { id: 'THU', label: 'Jue' },
  { id: 'FRI', label: 'Vie' },
  { id: 'SAT', label: 'Sáb' },
  { id: 'SUN', label: 'Dom' },
];

const SAMPLE_GANTT_CSV = `wbs,nombre,duracion_dias,inicio,termino,predecesoras,estado
1.1,Instalación de faenas y cierres,5,2026-04-06,2026-04-10,,COMPLETED
1.2,Excavaciones y sellos de fundación,8,2026-04-13,2026-04-22,1.1,IN_PROGRESS
1.3,Enfierradura y hormigonado fundaciones,10,2026-04-23,2026-05-06,1.2,PENDING
2.1,Obra gruesa Losa Piso 1 a 3,15,2026-05-07,2026-05-27,1.3,PENDING
2.2,Instalaciones sanitarias y eléctricas,12,2026-05-28,2026-06-12,2.1,PENDING
3.1,Terminaciones e instalación de artefactos sanitarios,10,2026-06-15,2026-06-26,2.2,PENDING
`;

const DEFAULT_ERP_DRAFT: BackofficeErpConfig = {
  provider: 'cordillera',
  displayName: 'Cordillera ERP',
  baseUrl: 'http://localhost:3910',
  client: 'demo',
  user: 'api',
  password: 'secret',
  companyId: 'EMP-01',
  businessCenterId: 'CC-OBRA-01',
  storageId: 'BOD-CENTRAL',
  includeUnits: false,
};

export function BackofficeOnboardingPage({
  currentUser,
  onRefreshWorkspace,
}: BackofficeOnboardingPageProps) {
  const isTenantAdmin = currentUser?.tenantRole === 'TENANT_ADMIN';
  const [backofficeKey, setBackofficeKey] = useState<string>(
    () => sessionStorage.getItem(STORAGE_KEY) || '',
  );
  const [keyDraft, setKeyDraft] = useState(backofficeKey);
  const [authorized, setAuthorized] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);

  const [activeTab, setActiveTab] = useState<'wizard' | 'tenants'>('wizard');
  const [tenants, setTenants] = useState<BackofficeTenantSummary[]>([]);
  const [actorMode, setActorMode] = useState<'BACKOFFICE_KEY' | 'TENANT_ADMIN'>('TENANT_ADMIN');

  // Wizard state
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [companyName, setCompanyName] = useState('');
  const [rut, setRut] = useState('');
  const [corporateFixedHrMonthlyClp, setCorporateFixedHrMonthlyClp] = useState('18000000');
  const [adminFullName, setAdminFullName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPhone, setAdminPhone] = useState('+569');
  const [adminPassword, setAdminPassword] = useState('Destraba2026!');

  const [projectCode, setProjectCode] = useState('OBRA-01');
  const [projectName, setProjectName] = useState('');
  const [projectLocation, setProjectLocation] = useState('');
  const [siteFixedDailyClp, setSiteFixedDailyClp] = useState('1450000');
  const [workingDays, setWorkingDays] = useState<string[]>(['MON', 'TUE', 'WED', 'THU', 'FRI']);
  const [workingStart, setWorkingStart] = useState('08:00');
  const [workingEnd, setWorkingEnd] = useState('18:00');
  const [buildings, setBuildings] = useState<Array<{ code: string; name: string; floors: number }>>([
    { code: 'ED-N', name: 'Edificio Norte', floors: 12 },
    { code: 'ED-S', name: 'Edificio Sur', floors: 12 },
  ]);

  const [ganttFile, setGanttFile] = useState<File | null>(null);

  const [useErp, setUseErp] = useState(false);
  const [erpConfig, setErpConfig] = useState<BackofficeErpConfig>(DEFAULT_ERP_DRAFT);
  const [erpTesting, setErpTesting] = useState(false);
  const [erpTestResult, setErpTestResult] = useState<{
    ok: boolean;
    itemsCount: number;
    ordersCount: number;
    error?: string;
  } | null>(null);

  const [contacts, setContacts] = useState<
    Array<{
      name: string;
      company: string;
      contactType: 'SUPPLIER' | 'SUBCONTRACTOR' | 'INSPECTOR' | 'INTERNAL' | 'OTHER';
      specialty: string;
      phone: string;
      email: string;
      preferredChannel: 'CALL' | 'WHATSAPP' | 'EMAIL';
    }>
  >([
    {
      name: 'Carlos Muñoz',
      company: 'Sanitarios Chile SpA',
      contactType: 'SUPPLIER',
      specialty: 'Artefactos sanitarios y grifería',
      phone: '+56987654321',
      email: 'despachos@sanitarioschile.cl',
      preferredChannel: 'CALL',
    },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<BackofficeOnboardingResult | null>(null);
  const [tenantActionMsg, setTenantActionMsg] = useState<string | null>(null);
  const [busyTenantId, setBusyTenantId] = useState<string | null>(null);

  const effectiveKey = backofficeKey.trim() || undefined;

  const loadTenants = useCallback(
    async (overrideKey?: string) => {
      setChecking(true);
      setAuthError(null);
      try {
        const res = await api.backofficeListTenants(overrideKey ?? effectiveKey);
        setTenants(res.tenants);
        setActorMode(res.actorMode);
        setAuthorized(true);
      } catch (err) {
        setAuthorized(false);
        if (overrideKey || effectiveKey || isTenantAdmin) {
          setAuthError(err instanceof Error ? err.message : 'Acceso denegado al Backoffice.');
        }
      } finally {
        setChecking(false);
      }
    },
    [effectiveKey, isTenantAdmin],
  );

  useEffect(() => {
    if (isTenantAdmin || backofficeKey) {
      void loadTenants();
    } else {
      setChecking(false);
    }
  }, [isTenantAdmin, backofficeKey, loadTenants]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = keyDraft.trim();
    if (!cleaned) return;
    sessionStorage.setItem(STORAGE_KEY, cleaned);
    setBackofficeKey(cleaned);
    await loadTenants(cleaned);
  }

  function handleDownloadSampleGantt() {
    const blob = new Blob([SAMPLE_GANTT_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-carta-gantt-destraba.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleTestErp() {
    setErpTesting(true);
    setErpTestResult(null);
    try {
      const res = await api.backofficeTestErp(erpConfig, effectiveKey);
      setErpTestResult(res);
    } catch (err) {
      setErpTestResult({
        ok: false,
        itemsCount: 0,
        ordersCount: 0,
        error: err instanceof Error ? err.message : 'Error al probar ERP.',
      });
    } finally {
      setErpTesting(false);
    }
  }

  async function handleFinishOnboarding() {
    setSubmitting(true);
    setSubmitError(null);
    setResult(null);
    try {
      const res = await api.backofficeOnboardCompany(
        {
          companyName,
          rut: rut || undefined,
          corporateFixedHrMonthlyClp: Number(corporateFixedHrMonthlyClp) || 0,
          adminFullName,
          adminEmail,
          adminPhone: adminPhone || undefined,
          adminPassword,
          projectCode: projectCode.trim().toUpperCase(),
          projectName,
          projectLocation: projectLocation || undefined,
          siteFixedDailyClp: Number(siteFixedDailyClp) || 1200000,
          workingDays,
          workingStart,
          workingEnd,
          buildings: buildings.filter((b) => b.name.trim() && b.code.trim()),
          contacts: contacts.filter((c) => c.name.trim()),
          erpConfig: useErp ? erpConfig : null,
        },
        ganttFile,
        effectiveKey,
      );
      setResult(res);
      await loadTenants();
      if (onRefreshWorkspace) await onRefreshWorkspace().catch(() => undefined);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'No pudimos completar el onboarding.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSyncTenantVector(tenantId: string, projectId?: string) {
    setBusyTenantId(tenantId);
    setTenantActionMsg(null);
    try {
      const sync = await api.backofficeSyncVector(tenantId, projectId, effectiveKey);
      setTenantActionMsg(
        `Base vectorial sincronizada: ${sync.indexed} documentos indexados (${sync.embeddingModel}) en ${sync.durationMs} ms.`,
      );
      await loadTenants();
    } catch (err) {
      setTenantActionMsg(err instanceof Error ? err.message : 'Error al sincronizar vectores.');
    } finally {
      setBusyTenantId(null);
    }
  }

  async function handleUploadGanttExisting(tenantId: string, projectId: string, file: File) {
    setBusyTenantId(tenantId);
    setTenantActionMsg(null);
    try {
      const res = await api.backofficeUploadProjectGantt(tenantId, projectId, file, effectiveKey);
      setTenantActionMsg(
        `Carta Gantt v${res.versionNumber} cargada (${res.tasksCount} partidas) y ${res.vectorSync.indexed} documentos indexados en pgvector.`,
      );
      await loadTenants();
    } catch (err) {
      setTenantActionMsg(err instanceof Error ? err.message : 'Error al subir Carta Gantt.');
    } finally {
      setBusyTenantId(null);
    }
  }

  function toggleDay(day: string) {
    setWorkingDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day],
    );
  }

  const inputCls =
    'w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[14px] text-[#17191C]';
  const labelCls = 'block text-[12.5px] font-medium text-[#17191C] mb-1';

  return (
    <div className="min-h-screen bg-[#F6F5F1] text-[#17191C]">
      {/* Top Bar */}
      <header className="bg-[#132347] text-white border-b border-[#24407D]">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[8px] bg-[#24407D] flex items-center justify-center">
              <Wrench className="w-4.5 h-4.5 text-white" />
            </div>
            <div>
              <div className="text-[16px] font-semibold leading-tight">
                Destraba · Backoffice SaaS Onboarding
              </div>
              <div className="text-[12px] text-[#9FB0CE]">
                Alta de constructoras, Carta Gantt, ERP e inicialización de Base Vectorial (pgvector)
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {authorized && (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#1C3263] text-[12px] text-[#C8D5EC]">
                <Database className="w-3.5 h-3.5 text-[#86EFAC]" />
                {actorMode === 'BACKOFFICE_KEY' ? 'Modo Backoffice Interno' : 'Administrador'}
              </span>
            )}
            <Link
              to="/"
              className="h-9 px-3 rounded-[6px] bg-white/10 hover:bg-white/20 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              {currentUser ? 'Volver a la plataforma' : 'Ir al Login'}
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-[1160px] mx-auto px-4 sm:px-6 py-7">
        {checking ? (
          <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-8 text-center text-[#4B525E]">
            Validando acceso al Backoffice…
          </div>
        ) : !authorized ? (
          <div className="max-w-[440px] mx-auto bg-white border border-[#E2E0D8] rounded-[8px] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-5 h-5 text-[#1C3D8C]" />
              <h1 className="text-[17px] font-semibold">Acceso Backoffice Interno</h1>
            </div>
            <p className="text-[13px] text-[#4B525E]">
              Esta consola es de uso interno del equipo de implementación de Destraba para onboardear nuevas constructoras SaaS. Ingresa la clave de backoffice o inicia sesión como Administrador.
            </p>
            {authError && (
              <div role="alert" className="px-3 py-2 rounded bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[13px]">
                {authError}
              </div>
            )}
            <form onSubmit={handleUnlock} className="space-y-3">
              <div>
                <label className={labelCls}>Clave interna de Backoffice</label>
                <input
                  type="password"
                  required
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder="Clave BACKOFFICE_KEY"
                  className={inputCls}
                />
                <p className="text-[11.5px] text-[#6B7280] mt-1">
                  En entorno demo/desarrollo: <code className="font-numeric">destraba-backoffice-2026</code>
                </p>
              </div>
              <button
                type="submit"
                className="w-full h-10 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[14px] font-medium"
              >
                Ingresar al Backoffice
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Sub-navigation tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E0D8] pb-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('wizard')}
                  className={`h-9 px-4 rounded-[6px] text-[13.5px] font-medium transition-colors ${
                    activeTab === 'wizard'
                      ? 'bg-[#132347] text-white'
                      : 'bg-white border border-[#E2E0D8] text-[#4B525E] hover:text-[#17191C]'
                  }`}
                >
                  + Nuevo Onboarding SaaS
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('tenants')}
                  className={`h-9 px-4 rounded-[6px] text-[13.5px] font-medium transition-colors ${
                    activeTab === 'tenants'
                      ? 'bg-[#132347] text-white'
                      : 'bg-white border border-[#E2E0D8] text-[#4B525E] hover:text-[#17191C]'
                  }`}
                >
                  Empresas y Base Vectorial ({tenants.length})
                </button>
              </div>
            </div>

            {activeTab === 'wizard' ? (
              <div className="space-y-5">
                {/* Stepper */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {[
                    { n: 1 as const, label: '1. Empresa y Admin', icon: Building2 },
                    { n: 2 as const, label: '2. Obra y Edificios', icon: Layers },
                    { n: 3 as const, label: '3. Carta Gantt', icon: FileSpreadsheet },
                    { n: 4 as const, label: '4. Conexión ERP', icon: Server },
                    { n: 5 as const, label: '5. Proveedores y Vector', icon: Database },
                  ].map((s) => {
                    const Icon = s.icon;
                    const active = step === s.n;
                    const done = step > s.n;
                    return (
                      <button
                        key={s.n}
                        type="button"
                        onClick={() => setStep(s.n)}
                        className={`px-3 py-2.5 rounded-[6px] border text-left flex items-center gap-2 text-[12.5px] font-medium transition-colors ${
                          active
                            ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#132347]'
                            : done
                              ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                              : 'bg-white border-[#E2E0D8] text-[#4B525E]'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{s.label}</span>
                      </button>
                    );
                  })}
                </div>

                {result ? (
                  <div className="bg-white border border-[#B7E1C8] rounded-[8px] p-6 space-y-5">
                    <div className="flex items-start gap-3">
                      <CheckCircle2 className="w-6 h-6 text-[#157347] shrink-0 mt-0.5" />
                      <div>
                        <h2 className="text-[18px] font-semibold text-[#17191C]">
                          Onboarding completado y Base Vectorial creada
                        </h2>
                        <p className="text-[13.5px] text-[#4B525E] mt-0.5">
                          <strong>{result.tenant.name}</strong> ({result.tenant.slug}) quedó operativa con su memoria vectorial en <code className="font-numeric">pgvector</code>.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3.5 rounded-[6px] bg-[#F6F5F1] border border-[#E2E0D8]">
                        <div className="text-[12px] text-[#4B525E]">Obra inicial</div>
                        <div className="text-[15px] font-semibold mt-0.5">
                          {result.project.code} · {result.project.name}
                        </div>
                        <div className="text-[11.5px] text-[#6B7280]">{result.buildingsCount} edificios</div>
                      </div>
                      <div className="p-3.5 rounded-[6px] bg-[#F6F5F1] border border-[#E2E0D8]">
                        <div className="text-[12px] text-[#4B525E]">Carta Gantt</div>
                        <div className="text-[20px] font-semibold font-numeric mt-0.5">
                          {result.ganttTasksCount}
                        </div>
                        <div className="text-[11.5px] text-[#6B7280]">partidas cargadas</div>
                      </div>
                      <div className="p-3.5 rounded-[6px] bg-[#F6F5F1] border border-[#E2E0D8]">
                        <div className="text-[12px] text-[#4B525E]">ERP conectado</div>
                        <div className="text-[15px] font-semibold mt-0.5">
                          {result.erpConnected ? 'Sí (Activo)' : 'Bodega local'}
                        </div>
                        <div className="text-[11.5px] text-[#6B7280]">{result.contactsCount} proveedores</div>
                      </div>
                      <div className="p-3.5 rounded-[6px] bg-[#EDF7F1] border border-[#B7E1C8]">
                        <div className="text-[12px] text-[#157347]">Base Vectorial (pgvector)</div>
                        <div className="text-[20px] font-semibold font-numeric text-[#157347] mt-0.5">
                          {result.vectorSync.indexed} docs
                        </div>
                        <div className="text-[11px] text-[#157347] font-numeric">
                          {result.vectorSync.embeddingModel} · {result.vectorSync.durationMs} ms
                        </div>
                      </div>
                    </div>

                    <div className="p-4 rounded-[6px] bg-[#FBFBF9] border border-[#E2E0D8] text-[13px] space-y-1">
                      <div className="font-semibold text-[#17191C]">Credenciales del cliente para ingresar en Login:</div>
                      <div>
                        Correo: <code className="font-numeric font-medium">{result.adminUser.email}</code> · Nombre: {result.adminUser.fullName}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setResult(null);
                          setStep(1);
                          setCompanyName('');
                          setAdminEmail('');
                          setProjectName('');
                          setGanttFile(null);
                        }}
                        className="h-10 px-4 rounded-[6px] bg-[#1C3D8C] text-white text-[13.5px] font-medium"
                      >
                        Onboardear otra constructora
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('tenants')}
                        className="h-10 px-4 rounded-[6px] border border-[#C8C5BA] bg-white text-[13.5px] font-medium"
                      >
                        Ver en listado de empresas
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-6 space-y-5">
                    {submitError && (
                      <div role="alert" className="px-4 py-3 rounded-[6px] bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[13px]">
                        {submitError}
                      </div>
                    )}

                    {/* STEP 1 */}
                    {step === 1 && (
                      <div className="space-y-4">
                        <h2 className="text-[16px] font-semibold">1. Datos de la constructora y administrador inicial</h2>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className={labelCls}>Razón social / Nombre de la constructora *</label>
                            <input
                              type="text"
                              value={companyName}
                              onChange={(e) => setCompanyName(e.target.value)}
                              placeholder="Ej. Constructora Pacífico SpA"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>RUT empresa</label>
                            <input
                              type="text"
                              value={rut}
                              onChange={(e) => setRut(e.target.value)}
                              placeholder="Ej. 76.543.210-K"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Gasto fijo corporativo mensual (CLP)</label>
                            <input
                              type="number"
                              min={0}
                              value={corporateFixedHrMonthlyClp}
                              onChange={(e) => setCorporateFixedHrMonthlyClp(e.target.value)}
                              className={`${inputCls} font-numeric`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Nombre completo del Administrador *</label>
                            <input
                              type="text"
                              value={adminFullName}
                              onChange={(e) => setAdminFullName(e.target.value)}
                              placeholder="Ej. Ana Morales"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Correo electrónico del Administrador *</label>
                            <input
                              type="email"
                              value={adminEmail}
                              onChange={(e) => setAdminEmail(e.target.value)}
                              placeholder="ana@pacifico.cl"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Teléfono WhatsApp (alertas HSE y voz)</label>
                            <input
                              type="text"
                              value={adminPhone}
                              onChange={(e) => setAdminPhone(e.target.value)}
                              placeholder="+56912345678"
                              className={`${inputCls} font-numeric`}
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className={labelCls}>Contraseña inicial del cliente (mín. 8 caracteres) *</label>
                            <input
                              type="text"
                              value={adminPassword}
                              onChange={(e) => setAdminPassword(e.target.value)}
                              className={inputCls}
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* STEP 2 */}
                    {step === 2 && (
                      <div className="space-y-5">
                        <h2 className="text-[16px] font-semibold">2. Obra inicial, horario laboral y edificios</h2>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className={labelCls}>Código de obra *</label>
                            <input
                              type="text"
                              value={projectCode}
                              onChange={(e) => setProjectCode(e.target.value.toUpperCase())}
                              placeholder="OBRA-01"
                              className={`${inputCls} font-numeric`}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Nombre de la obra *</label>
                            <input
                              type="text"
                              value={projectName}
                              onChange={(e) => setProjectName(e.target.value)}
                              placeholder="Ej. Condominio Costanera"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Ubicación / Comuna</label>
                            <input
                              type="text"
                              value={projectLocation}
                              onChange={(e) => setProjectLocation(e.target.value)}
                              placeholder="Ej. Providencia, Región Metropolitana"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Gasto fijo diario de faena (CLP) *</label>
                            <input
                              type="number"
                              min={0}
                              value={siteFixedDailyClp}
                              onChange={(e) => setSiteFixedDailyClp(e.target.value)}
                              className={`${inputCls} font-numeric`}
                            />
                          </div>
                        </div>

                        <div className="p-4 rounded-[6px] bg-[#FBFBF9] border border-[#E2E0D8] space-y-3">
                          <div className="text-[13px] font-medium">Horario laboral para gestiones autónomas (llamadas/WhatsApp)</div>
                          <div className="flex flex-wrap items-center gap-2">
                            {DAYS_OPTIONS.map((d) => {
                              const active = workingDays.includes(d.id);
                              return (
                                <button
                                  key={d.id}
                                  type="button"
                                  onClick={() => toggleDay(d.id)}
                                  className={`px-3 py-1.5 rounded-[5px] text-[12.5px] font-medium border ${
                                    active
                                      ? 'bg-[#132347] border-[#132347] text-white'
                                      : 'bg-white border-[#C8C5BA] text-[#4B525E]'
                                  }`}
                                >
                                  {d.label}
                                </button>
                              );
                            })}
                            <input
                              type="time"
                              value={workingStart}
                              onChange={(e) => setWorkingStart(e.target.value)}
                              className="h-9 px-2 rounded border border-[#C8C5BA] bg-white text-[13px] font-numeric"
                            />
                            <span className="text-[13px] text-[#4B525E]">a</span>
                            <input
                              type="time"
                              value={workingEnd}
                              onChange={(e) => setWorkingEnd(e.target.value)}
                              className="h-9 px-2 rounded border border-[#C8C5BA] bg-white text-[13px] font-numeric"
                            />
                          </div>
                        </div>

                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between">
                            <div className="text-[13.5px] font-semibold">Edificios / Frentes de la obra</div>
                            <button
                              type="button"
                              onClick={() =>
                                setBuildings((prev) => [
                                  ...prev,
                                  { code: `ED-0${prev.length + 1}`, name: `Edificio ${prev.length + 1}`, floors: 8 },
                                ])
                              }
                              className="h-8 px-3 rounded border border-[#1C3D8C] text-[#1C3D8C] text-[12.5px] font-medium inline-flex items-center gap-1"
                            >
                              <Plus className="w-3.5 h-3.5" /> Agregar edificio
                            </button>
                          </div>
                          {buildings.map((b, idx) => (
                            <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                              <input
                                type="text"
                                value={b.code}
                                onChange={(e) =>
                                  setBuildings((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, code: e.target.value } : x)),
                                  )
                                }
                                placeholder="Código"
                                className="col-span-3 h-9 px-2.5 rounded border border-[#C8C5BA] text-[13px] font-numeric"
                              />
                              <input
                                type="text"
                                value={b.name}
                                onChange={(e) =>
                                  setBuildings((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)),
                                  )
                                }
                                placeholder="Nombre edificio"
                                className="col-span-6 h-9 px-2.5 rounded border border-[#C8C5BA] text-[13px]"
                              />
                              <input
                                type="number"
                                min={1}
                                value={b.floors}
                                onChange={(e) =>
                                  setBuildings((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, floors: Number(e.target.value) || 1 } : x)),
                                  )
                                }
                                className="col-span-2 h-9 px-2.5 rounded border border-[#C8C5BA] text-[13px] font-numeric"
                              />
                              <button
                                type="button"
                                disabled={buildings.length <= 1}
                                onClick={() => setBuildings((prev) => prev.filter((_, i) => i !== idx))}
                                className="col-span-1 h-9 flex items-center justify-center text-[#B42318] disabled:opacity-30"
                                title="Quitar"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* STEP 3 */}
                    {step === 3 && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="text-[16px] font-semibold">3. Subir Carta Gantt inicial (Opcional)</h2>
                            <p className="text-[13px] text-[#4B525E]">
                              Carga un Excel (.xlsx) o CSV con las partidas del programa maestro. Todas las partidas se guardan en el plan base y se indexan en la base vectorial.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleDownloadSampleGantt}
                            className="h-9 px-3 rounded-[6px] border border-[#1C3D8C] text-[#1C3D8C] text-[12.5px] font-medium hover:bg-[#EBF0FA]"
                          >
                            Descargar plantilla CSV
                          </button>
                        </div>

                        <label className="block border-2 border-dashed border-[#C8C5BA] hover:border-[#1C3D8C] rounded-[8px] p-8 text-center cursor-pointer bg-[#FBFBF9] transition-colors">
                          <Upload className="w-7 h-7 text-[#1C3D8C] mx-auto mb-2" />
                          <div className="text-[14px] font-medium text-[#17191C]">
                            {ganttFile ? ganttFile.name : 'Haz clic para seleccionar Carta Gantt (.xlsx o .csv)'}
                          </div>
                          <div className="text-[12px] text-[#6B7280] mt-1">
                            Columnas soportadas: wbs/codigo, nombre/partida, duracion_dias, inicio, termino, predecesoras, estado
                          </div>
                          <input
                            type="file"
                            accept=".csv,.xlsx,.xls"
                            className="hidden"
                            onChange={(e) => setGanttFile(e.target.files?.[0] || null)}
                          />
                        </label>

                        {ganttFile && (
                          <div className="flex items-center justify-between px-3.5 py-2.5 rounded bg-[#EDF7F1] border border-[#B7E1C8] text-[13px] text-[#157347]">
                            <span>Archivo listo: <strong>{ganttFile.name}</strong> ({(ganttFile.size / 1024).toFixed(1)} KB)</span>
                            <button type="button" onClick={() => setGanttFile(null)} className="underline">
                              Quitar
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* STEP 4 */}
                    {step === 4 && (
                      <div className="space-y-4">
                        <h2 className="text-[16px] font-semibold">4. Conexión con ERP de la constructora</h2>
                        <div className="flex flex-wrap gap-3">
                          <button
                            type="button"
                            onClick={() => setUseErp(false)}
                            className={`px-4 py-2.5 rounded-[6px] border text-[13.5px] font-medium ${
                              !useErp
                                ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#132347]'
                                : 'bg-white border-[#E2E0D8] text-[#4B525E]'
                            }`}
                          >
                            Sin ERP por ahora (Bodega local)
                          </button>
                          <button
                            type="button"
                            onClick={() => setUseErp(true)}
                            className={`px-4 py-2.5 rounded-[6px] border text-[13.5px] font-medium ${
                              useErp
                                ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#132347]'
                                : 'bg-white border-[#E2E0D8] text-[#4B525E]'
                            }`}
                          >
                            Conectar ERP (Cordillera / Defontana Chile)
                          </button>
                        </div>

                        {useErp && (
                          <div className="p-4 rounded-[8px] border border-[#E2E0D8] bg-[#FBFBF9] space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                              <div>
                                <label className={labelCls}>Proveedor ERP</label>
                                <select
                                  value={erpConfig.provider}
                                  onChange={(e) =>
                                    setErpConfig({
                                      ...erpConfig,
                                      provider: e.target.value as 'cordillera' | 'defontana',
                                      displayName:
                                        e.target.value === 'cordillera' ? 'Cordillera ERP' : 'Defontana Chile',
                                    })
                                  }
                                  className={inputCls}
                                >
                                  <option value="cordillera">Cordillera ERP (REST compatible Defontana)</option>
                                  <option value="defontana">Defontana Chile</option>
                                </select>
                              </div>
                              <div>
                                <label className={labelCls}>URL Base API</label>
                                <input
                                  type="url"
                                  value={erpConfig.baseUrl}
                                  onChange={(e) => setErpConfig({ ...erpConfig, baseUrl: e.target.value })}
                                  placeholder="http://localhost:3910"
                                  className={`${inputCls} font-numeric`}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>Cliente / Tenant ERP</label>
                                <input
                                  type="text"
                                  value={erpConfig.client}
                                  onChange={(e) => setErpConfig({ ...erpConfig, client: e.target.value })}
                                  className={inputCls}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>Usuario API</label>
                                <input
                                  type="text"
                                  value={erpConfig.user}
                                  onChange={(e) => setErpConfig({ ...erpConfig, user: e.target.value })}
                                  className={inputCls}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>Contraseña API</label>
                                <input
                                  type="password"
                                  value={erpConfig.password}
                                  onChange={(e) => setErpConfig({ ...erpConfig, password: e.target.value })}
                                  className={inputCls}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>ID Empresa (`companyId`)</label>
                                <input
                                  type="text"
                                  value={erpConfig.companyId}
                                  onChange={(e) => setErpConfig({ ...erpConfig, companyId: e.target.value })}
                                  className={`${inputCls} font-numeric`}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>Centro de Costo (`businessCenterId`)</label>
                                <input
                                  type="text"
                                  value={erpConfig.businessCenterId}
                                  onChange={(e) => setErpConfig({ ...erpConfig, businessCenterId: e.target.value })}
                                  className={`${inputCls} font-numeric`}
                                />
                              </div>
                              <div>
                                <label className={labelCls}>Bodega (`storageId`)</label>
                                <input
                                  type="text"
                                  value={erpConfig.storageId}
                                  onChange={(e) => setErpConfig({ ...erpConfig, storageId: e.target.value })}
                                  className={`${inputCls} font-numeric`}
                                />
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                              <button
                                type="button"
                                disabled={erpTesting}
                                onClick={() => void handleTestErp()}
                                className="h-9 px-4 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium disabled:opacity-50"
                              >
                                {erpTesting ? 'Probando conexión...' : 'Probar conexión ERP'}
                              </button>
                              {erpTestResult && (
                                <span
                                  className={`text-[13px] font-medium ${
                                    erpTestResult.ok ? 'text-[#157347]' : 'text-[#B42318]'
                                  }`}
                                >
                                  {erpTestResult.ok
                                    ? `Conexión exitosa: ${erpTestResult.itemsCount} SKUs y ${erpTestResult.ordersCount} OC detectadas.`
                                    : `Error: ${erpTestResult.error}`}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* STEP 5 */}
                    {step === 5 && (
                      <div className="space-y-5">
                        <div className="flex items-center justify-between">
                          <div>
                            <h2 className="text-[16px] font-semibold">5. Proveedores clave y creación de Base Vectorial</h2>
                            <p className="text-[13px] text-[#4B525E]">
                              Registra los primeros proveedores/subcontratistas. Al confirmar, se creará la empresa y se indexará toda su información en <code className="font-numeric">pgvector</code>.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setContacts((prev) => [
                                ...prev,
                                {
                                  name: '',
                                  company: '',
                                  contactType: 'SUPPLIER',
                                  specialty: '',
                                  phone: '+569',
                                  email: '',
                                  preferredChannel: 'CALL',
                                },
                              ])
                            }
                            className="h-8 px-3 rounded border border-[#1C3D8C] text-[#1C3D8C] text-[12.5px] font-medium inline-flex items-center gap-1"
                          >
                            <Plus className="w-3.5 h-3.5" /> Agregar contacto
                          </button>
                        </div>

                        <div className="space-y-2.5">
                          {contacts.map((c, idx) => (
                            <div key={idx} className="p-3 rounded-[6px] border border-[#E2E0D8] bg-[#FBFBF9] grid grid-cols-1 sm:grid-cols-6 gap-2 items-center">
                              <input
                                type="text"
                                value={c.name}
                                onChange={(e) =>
                                  setContacts((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)),
                                  )
                                }
                                placeholder="Nombre"
                                className="h-9 px-2.5 rounded border border-[#C8C5BA] bg-white text-[13px]"
                              />
                              <input
                                type="text"
                                value={c.company}
                                onChange={(e) =>
                                  setContacts((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, company: e.target.value } : x)),
                                  )
                                }
                                placeholder="Empresa"
                                className="h-9 px-2.5 rounded border border-[#C8C5BA] bg-white text-[13px]"
                              />
                              <input
                                type="text"
                                value={c.specialty}
                                onChange={(e) =>
                                  setContacts((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, specialty: e.target.value } : x)),
                                  )
                                }
                                placeholder="Especialidad"
                                className="h-9 px-2.5 rounded border border-[#C8C5BA] bg-white text-[13px]"
                              />
                              <input
                                type="text"
                                value={c.phone}
                                onChange={(e) =>
                                  setContacts((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, phone: e.target.value } : x)),
                                  )
                                }
                                placeholder="+569..."
                                className="h-9 px-2.5 rounded border border-[#C8C5BA] bg-white text-[13px] font-numeric"
                              />
                              <select
                                value={c.preferredChannel}
                                onChange={(e) =>
                                  setContacts((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? { ...x, preferredChannel: e.target.value as 'CALL' | 'WHATSAPP' | 'EMAIL' }
                                        : x,
                                    ),
                                  )
                                }
                                className="h-9 px-2 rounded border border-[#C8C5BA] bg-white text-[13px]"
                              >
                                <option value="CALL">Llamada IA</option>
                                <option value="WHATSAPP">WhatsApp</option>
                                <option value="EMAIL">Correo</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => setContacts((prev) => prev.filter((_, i) => i !== idx))}
                                className="h-9 text-[#B42318] flex items-center justify-center"
                                title="Quitar"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>

                        {/* Summary before submit */}
                        <div className="p-4 rounded-[6px] bg-[#EBF0FA] border border-[#C5D4F2] text-[13px] text-[#132347] space-y-1">
                          <div className="font-semibold flex items-center gap-1.5">
                            <Database className="w-4 h-4" />
                            Resumen del alta e indexación vectorial
                          </div>
                          <div>
                            Constructora: <strong>{companyName || '(pendiente)'}</strong> · Admin: <strong>{adminEmail || '(pendiente)'}</strong>
                          </div>
                          <div>
                            Obra: <strong>{projectCode} · {projectName || '(pendiente)'}</strong> ({buildings.length} edificios) · Carta Gantt: <strong>{ganttFile ? ganttFile.name : 'No adjuntada'}</strong> · ERP: <strong>{useErp ? erpConfig.displayName || erpConfig.provider : 'Bodega local'}</strong>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Navigation footer */}
                    <div className="pt-4 border-t border-[#E2E0D8] flex items-center justify-between">
                      <button
                        type="button"
                        disabled={step === 1}
                        onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4 | 5) : s))}
                        className="h-10 px-4 rounded-[6px] border border-[#C8C5BA] bg-white text-[13.5px] font-medium disabled:opacity-40"
                      >
                        Anterior
                      </button>

                      {step < 5 ? (
                        <button
                          type="button"
                          onClick={() => setStep((s) => (s < 5 ? ((s + 1) as 1 | 2 | 3 | 4 | 5) : s))}
                          className="h-10 px-5 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[13.5px] font-medium"
                        >
                          Siguiente paso
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={submitting || !companyName.trim() || !adminEmail.trim() || !projectName.trim()}
                          onClick={() => void handleFinishOnboarding()}
                          className="h-10 px-5 rounded-[6px] bg-[#157347] hover:bg-[#115E3A] text-white text-[13.5px] font-medium inline-flex items-center gap-2 disabled:opacity-50"
                        >
                          <Database className="w-4 h-4" />
                          {submitting
                            ? 'Creando empresa y vectorizando...'
                            : 'Completar Onboarding e Indexar pgvector'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* TAB 2: Existing Tenants + Vector DB sync + Gantt upload */
              <div className="space-y-4">
                {tenantActionMsg && (
                  <div className="px-4 py-3 rounded-[6px] bg-[#EBF0FA] border border-[#C5D4F2] text-[#132347] text-[13px]">
                    {tenantActionMsg}
                  </div>
                )}

                {tenants.map((t) => (
                  <div key={t.id} className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E0D8] pb-3.5">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-[16px] font-semibold text-[#17191C]">{t.name}</h3>
                          <span className="px-2 py-0.5 rounded bg-[#EFEDE7] text-[11.5px] font-numeric text-[#4B525E]">
                            {t.slug}
                          </span>
                          {t.rut && (
                            <span className="text-[12px] text-[#6B7280] font-numeric">RUT {t.rut}</span>
                          )}
                        </div>
                        <div className="text-[12.5px] text-[#4B525E] mt-1 flex flex-wrap gap-3">
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3.5 h-3.5" /> {t.counts.users} usuarios
                          </span>
                          <span>{t.counts.externalContacts} contactos</span>
                          <span className="inline-flex items-center gap-1 font-medium text-[#157347]">
                            <Database className="w-3.5 h-3.5" /> {t.counts.vectorDocuments} docs en pgvector
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busyTenantId === t.id}
                        onClick={() => void handleSyncTenantVector(t.id)}
                        className="h-9 px-3.5 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${busyTenantId === t.id ? 'animate-spin' : ''}`} />
                        Reindexar Base Vectorial
                      </button>
                    </div>

                    <div className="space-y-2.5">
                      {t.projects.map((p) => (
                        <div
                          key={p.id}
                          className="p-3.5 rounded-[6px] bg-[#FBFBF9] border border-[#E2E0D8] flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11.5px] font-numeric px-1.5 py-0.5 rounded bg-[#EFEDE7] text-[#4B525E]">
                                {p.code}
                              </span>
                              <span className="text-[14px] font-semibold">{p.name}</span>
                              {p.erpProvider && (
                                <span className="px-2 py-0.5 rounded bg-[#EDF7F1] text-[#157347] text-[11px] font-medium">
                                  ERP: {p.erpDisplayName || p.erpProvider}
                                </span>
                              )}
                            </div>
                            <div className="text-[12px] text-[#4B525E] mt-0.5">
                              {p.buildingsCount} edificios · {p.ganttTasksCount} partidas Gantt · {p.lookaheadPlansCount} planes Lookahead · Gasto fijo diario {formatClp(p.siteFixedDailyClp)}
                            </div>
                          </div>

                          <label className="h-8 px-3 rounded border border-[#C8C5BA] bg-white hover:bg-[#F6F5F1] text-[12px] font-medium text-[#17191C] inline-flex items-center gap-1.5 cursor-pointer">
                            <FileSpreadsheet className="w-3.5 h-3.5 text-[#1C3D8C]" />
                            Subir Carta Gantt
                            <input
                              type="file"
                              accept=".csv,.xlsx,.xls"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void handleUploadGanttExisting(t.id, p.id, file);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
