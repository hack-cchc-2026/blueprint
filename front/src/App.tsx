import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import {
  Activity,
  Warehouse,
  BookUser,
  Building2,
  ChartGantt,
  ChevronDown,
  ChevronRight,
  Database,
  MessageSquare,
  PhoneCall,
  Users,
  Search,
  Settings2,
  LogOut,
  ShieldAlert,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import {
  api,
  clearTokens,
  getAccessToken,
  subscribeToEvents,
  TENANT_ROLE_TEXT,
  type AuthUser,
  type LiveHseEvent,
  type ProjectItem,
  type TenantUserItem,
} from './lib/api';

// bundle-dynamic-imports + bundle-preload: lazy-load route modules and expose preloaders
const loadLoginPage = () =>
  import('./components/LoginPage').then((m) => ({ default: m.LoginPage }));
const loadErpPanel = () =>
  import('./components/ErpPanel').then((m) => ({ default: m.ErpPanel }));
const ErpPanel = lazy(loadErpPanel);
const loadProjectsPanel = () =>
  import('./components/ProjectsPanel').then((m) => ({ default: m.ProjectsPanel }));
const loadUsersPanel = () =>
  import('./components/UsersPanel').then((m) => ({ default: m.UsersPanel }));
const loadAssistantPanel = () =>
  import('./components/AssistantPanel').then((m) => ({ default: m.AssistantPanel }));
const loadDevTestPage = () =>
  import('./components/DevTestPage').then((m) => ({ default: m.DevTestPage }));
const loadWhatsappWebPanel = () =>
  import('./components/WhatsappWebPanel').then((m) => ({ default: m.WhatsappWebPanel }));
const loadCallsInboxPanel = () =>
  import('./components/CallsInboxPanel').then((m) => ({ default: m.CallsInboxPanel }));
const loadContactsPanel = () =>
  import('./components/ContactsPanel').then((m) => ({ default: m.ContactsPanel }));
const loadAutomationsPanel = () =>
  import('./components/AutomationsPanel').then((m) => ({ default: m.AutomationsPanel }));
const loadRealPlanningView = () =>
  import('./planning/RealPlanningView').then((m) => ({ default: m.RealPlanningView }));
const loadLookaheadPlanningPanel = () =>
  import('./planning/LookaheadPlanningPanel').then((m) => ({
    default: m.LookaheadPlanningPanel,
  }));
const loadControlFollowupPanel = () =>
  import('./planning/ControlFollowupPanel').then((m) => ({
    default: m.ControlFollowupPanel,
  }));
const loadVectorMemoryPanel = () =>
  import('./components/VectorMemoryPanel').then((m) => ({
    default: m.VectorMemoryPanel,
  }));
const loadBackofficeOnboardingPage = () =>
  import('./components/BackofficeOnboardingPage').then((m) => ({
    default: m.BackofficeOnboardingPage,
  }));

const LoginPage = lazy(loadLoginPage);
const ProjectsPanel = lazy(loadProjectsPanel);
const UsersPanel = lazy(loadUsersPanel);
const AssistantPanel = lazy(loadAssistantPanel);
const DevTestPage = lazy(loadDevTestPage);
const WhatsappWebPanel = lazy(loadWhatsappWebPanel);
const CallsInboxPanel = lazy(loadCallsInboxPanel);
const ContactsPanel = lazy(loadContactsPanel);
const AutomationsPanel = lazy(loadAutomationsPanel);
const RealPlanningView = lazy(loadRealPlanningView);
const LookaheadPlanningPanel = lazy(loadLookaheadPlanningPanel);
const ControlFollowupPanel = lazy(loadControlFollowupPanel);
const VectorMemoryPanel = lazy(loadVectorMemoryPanel);
const BackofficeOnboardingPage = lazy(loadBackofficeOnboardingPage);

export type NavTab =
  | 'planning'
  | 'control'
  | 'assistant'
  | 'projects'
  | 'erp'
  | 'decisions'
  | 'automations'
  | 'contacts'
  | 'whatsapp'
  | 'calls'
  | 'users'
  | 'vector';

interface NavItemConfig {
  id: NavTab;
  to: string;
  label: string;
  icon: typeof Building2;
  group: 'primary' | 'config';
  preload: () => Promise<unknown>;
}

const NAV_ITEMS: NavItemConfig[] = [
  { id: 'planning', to: '/planificacion', label: 'Planificación', icon: ChartGantt, group: 'primary', preload: loadLookaheadPlanningPanel },
  { id: 'control', to: '/seguimiento', label: 'Seguimiento y Control', icon: Activity, group: 'primary', preload: loadControlFollowupPanel },
  { id: 'assistant', to: '/consultas', label: 'Consultas rápidas', icon: Search, group: 'primary', preload: loadAssistantPanel },
  { id: 'projects', to: '/', label: 'Obras y Edificios', icon: Building2, group: 'config', preload: loadProjectsPanel },
  { id: 'erp', to: '/erp', label: 'Abastecimiento ERP', icon: Warehouse, group: 'config', preload: loadErpPanel },
  { id: 'automations', to: '/automatizaciones', label: 'Automatizaciones', icon: Workflow, group: 'config', preload: loadAutomationsPanel },
  { id: 'contacts', to: '/contactos', label: 'Contactos', icon: BookUser, group: 'config', preload: loadContactsPanel },
  { id: 'whatsapp', to: '/whatsapp', label: 'WhatsApp', icon: MessageSquare, group: 'config', preload: loadWhatsappWebPanel },
  { id: 'calls', to: '/llamadas', label: 'Llamadas', icon: PhoneCall, group: 'config', preload: loadCallsInboxPanel },
  { id: 'users', to: '/equipo', label: 'Equipo y permisos', icon: Users, group: 'config', preload: loadUsersPanel },
  { id: 'vector', to: '/memoria-vectorial', label: 'Memoria Vectorial', icon: Database, group: 'config', preload: loadVectorMemoryPanel },
];

const PRIMARY_NAV_ITEMS = NAV_ITEMS.filter((i) => i.group === 'primary');
const CONFIG_NAV_ITEMS = NAV_ITEMS.filter((i) => i.group === 'config');

// js-index-maps: O(1) lookup for header title and section -> path mapping
const NAV_LABEL_BY_ID = new Map<NavTab, string>([
  ...NAV_ITEMS.map((item): [NavTab, string] => [item.id, item.label]),
  ['decisions', 'Carta Gantt CPM y Decisiones'],
]);
const NAV_PATH_BY_ID = new Map<NavTab, string>([
  ...NAV_ITEMS.map((item): [NavTab, string] => [item.id, item.to]),
  ['decisions', '/trabas'],
]);

// js-hoist-regexp: module-level regexes for route classification
const DECISIONS_ROUTE_RE = /^\/(trabas|obras\/[^/]+(\/decisiones\/[^/]+)?)(\/|$)/;
const PLANNING_ROUTE_RE = /^\/(planificacion|portafolio)(\/|$)/;
const CONTROL_ROUTE_RE = /^\/seguimiento(\/|$)/;
const DEV_TEST_ROUTE_RE = /^\/dev-test(\/|$)/;

// rendering-hoist-jsx: static loading fallbacks hoisted out of render
const AUTH_LOADING_FALLBACK = (
  <div className="min-h-screen bg-[#F6F5F1] flex items-center justify-center text-[#4B525E]">
    Cargando Destraba...
  </div>
);

const PANEL_LOADING_FALLBACK = (
  <div role="status" className="py-8 text-[14px] text-[#4B525E]">
    Cargando vista…
  </div>
);

function resolveActiveTab(pathname: string): NavTab {
  if (pathname === '/erp') return 'erp';
  if (CONTROL_ROUTE_RE.test(pathname)) return 'control';
  if (PLANNING_ROUTE_RE.test(pathname)) return 'planning';
  if (DECISIONS_ROUTE_RE.test(pathname)) return 'decisions';
  if (pathname === '/' || pathname.startsWith('/obras-config')) return 'projects';
  if (pathname.startsWith('/automatizaciones')) return 'automations';
  if (pathname.startsWith('/contactos')) return 'contacts';
  if (pathname.startsWith('/whatsapp')) return 'whatsapp';
  if (pathname.startsWith('/llamadas')) return 'calls';
  if (pathname.startsWith('/equipo')) return 'users';
  if (pathname.startsWith('/memoria-vectorial')) return 'vector';
  if (pathname.startsWith('/consultas')) return 'assistant';
  return 'planning';
}

export function App() {
  const location = useLocation();
  const routerNavigate = useNavigate();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [users, setUsers] = useState<TenantUserItem[]>([]);
  const [workspace, setWorkspace] = useState<'loading' | 'ready' | 'error'>('loading');
  const [hseAlerts, setHseAlerts] = useState<LiveHseEvent[]>([]);
  const [liveToast, setLiveToast] = useState<{
    text: string;
    kind: 'constraint' | 'notification' | 'mission';
  } | null>(null);

  const path = location.pathname;
  const activeTab = resolveActiveTab(path);
  const isConfigRoute = CONFIG_NAV_ITEMS.some((i) => i.id === activeTab) || activeTab === 'decisions';
  const [configExpanded, setConfigExpanded] = useState(false);

  useEffect(() => {
    if (isConfigRoute) {
      setConfigExpanded(true);
    }
  }, [isConfigRoute]);
  const userId = user?.id ?? null;
  const previousTab = useRef(activeTab);
  const workspaceVersion = useRef(0);

  // Scroll to top on pathname change
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);

  // rerender-dependencies: depend on primitive userId rather than user object reference
  useEffect(() => {
    if (!userId) {
      setHseAlerts([]);
      return;
    }

    void api.recentHseAlerts().then(setHseAlerts).catch(() => undefined);

    return subscribeToEvents((data) => {
      try {
        const evt = JSON.parse(data) as LiveHseEvent;
        window.dispatchEvent(new CustomEvent('destraba:sse-event', { detail: evt }));
        if (evt.type === 'hse_alert') {
          setHseAlerts((prev) => [evt, ...prev.filter((p) => p.id !== evt.id)].slice(0, 5));
        } else if (evt.type === 'constraint_created') {
          setLiveToast({
            text: `${evt.folio ? `[${evt.folio}] ` : ''}${evt.title}`,
            kind: 'constraint',
          });
        } else if (evt.type === 'notifications_dispatched') {
          setLiveToast({
            text: `${evt.folio ? `[${evt.folio}] ` : ''}${evt.title}`,
            kind: 'notification',
          });
        } else if (evt.type === 'mission_updated') {
          setLiveToast({
            text: `${evt.folio ? `[${evt.folio}] ` : ''}${evt.title}`,
            kind: 'mission',
          });
        }
      } catch {
        // ignore malformed SSE event
      }
    });
  }, [userId]);

  const handleDismissHse = useCallback(async (id: string) => {
    setHseAlerts((prev) => prev.filter((a) => a.id !== id));
    await api.dismissHseAlert(id).catch(() => undefined);
  }, []);

  const navigateTo = useCallback(
    (next: string, section?: NavTab) => {
      const target =
        next === '/' && section && section !== 'projects'
          ? NAV_PATH_BY_ID.get(section) || next
          : next;
      routerNavigate(target);
    },
    [routerNavigate],
  );

  // Navigation, order polling and post-save refreshes may complete out of order.
  const loadWorkspaceData = useCallback(async (refreshIdentity = true) => {
    const version = ++workspaceVersion.current;
    setWorkspace('loading');
    try {
      const [p, u, me] = await Promise.all([
        api.listProjects(), api.listUsers(), refreshIdentity ? api.me() : undefined,
      ]);
      if (version !== workspaceVersion.current) return;
      if (me) setUser(me);
      setProjects(p);
      setUsers(u);
      setWorkspace('ready');
    } catch (error) {
      if (version !== workspaceVersion.current) return;
      setWorkspace('error');
      throw error;
    }
  }, []);

  useEffect(() => {
    const changed = previousTab.current !== activeTab;
    previousTab.current = activeTab;
    if (userId && changed && ['users', 'projects'].includes(activeTab)) {
      void loadWorkspaceData().catch(() => undefined);
    }
  }, [userId, activeTab, loadWorkspaceData]);

  const clearWorkspace = useCallback(() => {
    ++workspaceVersion.current;
    clearTokens();
    setUser(null);
    setProjects([]);
    setUsers([]);
    setWorkspace('loading');
  }, []);

  // Start identity and workspace reads in parallel when a token is present.
  useEffect(() => {
    if (!getAccessToken()) {
      setCheckingAuth(false);
      return;
    }

    let cancelled = false;
    Promise.all([api.me(), loadWorkspaceData(false).catch(() => undefined)])
      .then(([me]) => {
        if (cancelled) return;
        setUser(me);
      })
      .catch(() => {
        // Project data may have arrived before the session check failed.
        if (!cancelled) clearWorkspace();
      })
      .finally(() => {
        if (!cancelled) setCheckingAuth(false);
      });

    return () => {
      cancelled = true;
      ++workspaceVersion.current;
    };
  }, [clearWorkspace, loadWorkspaceData]);

  const handleLoginSuccess = useCallback(
    async (loggedUser: AuthUser) => {
      setUser(loggedUser);
      await loadWorkspaceData(false).catch(() => undefined);
    },
    [loadWorkspaceData],
  );

  const handleLogout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    clearWorkspace();
    routerNavigate('/', { replace: true });
  }, [clearWorkspace, routerNavigate]);

  if (checkingAuth) {
    return AUTH_LOADING_FALLBACK;
  }

  if (path.startsWith('/backoffice/onboarding')) {
    return (
      <Suspense fallback={AUTH_LOADING_FALLBACK}>
        <BackofficeOnboardingPage
          currentUser={user}
          onRefreshWorkspace={user ? () => loadWorkspaceData(false) : undefined}
        />
      </Suspense>
    );
  }

  if (!user) {
    return (
      <Suspense fallback={AUTH_LOADING_FALLBACK}>
        <LoginPage onSuccess={handleLoginSuccess} />
      </Suspense>
    );
  }

  if (path === '/dev-test/erp') return <Navigate to="/erp" replace />;
  const erpProjects = projects.filter(p => p.erpName);
  if (DEV_TEST_ROUTE_RE.test(path)) {
    return (
      <Suspense fallback={AUTH_LOADING_FALLBACK}>
        <DevTestPage
          user={user}
          projects={projects}
          onBackToApp={() => routerNavigate('/')}
        />
      </Suspense>
    );
  }

  const isFullBleed = activeTab === 'whatsapp' || activeTab === 'calls';
  const lookaheadRouteElement =
    workspace === 'loading' ? (
      <p role="status">Cargando planificación…</p>
    ) : workspace === 'ready' ? (
      <LookaheadPlanningPanel
        projects={projects}
        onOpenControl={({ projectId, buildingId, planId }) => {
          const qs = new URLSearchParams({ projectId, planId });
          if (buildingId) qs.set('buildingId', buildingId);
          routerNavigate(`/seguimiento?${qs.toString()}`);
        }}
      />
    ) : null;
  const controlRouteElement =
    workspace === 'loading' ? (
      <p role="status">Cargando seguimiento y control…</p>
    ) : workspace === 'ready' ? (
      <ControlFollowupPanel
        projects={projects}
        onOpenPlan={(planId) => routerNavigate(`/planificacion?planId=${encodeURIComponent(planId)}`)}
        onOpenCopilot={() => routerNavigate('/consultas')}
        onOpenCpmSimulator={(projectId) => routerNavigate(`/obras/${encodeURIComponent(projectId)}`)}
      />
    ) : null;
  const planningRouteElement =
    workspace === 'loading' ? (
      <p role="status">Cargando planificación…</p>
    ) : workspace === 'ready' ? (
      <RealPlanningView projects={projects} path={path} navigate={navigateTo} />
    ) : null;

  return (
    <div
      className={`bg-[#F6F5F1] flex flex-col lg:flex-row ${
        isFullBleed ? 'h-screen overflow-hidden' : 'min-h-screen'
      }`}
    >
      <aside className="relative lg:w-[232px] shrink-0 bg-[#132347] text-[#F1F5F9] flex flex-col lg:sticky lg:top-0 lg:h-screen">
        <div className="px-4 py-3 lg:p-5 border-b border-[#24407D]">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-5 h-5 text-[#F1F5F9]" strokeWidth={1.75} />
            <span className="text-[18px] font-semibold tracking-[-0.01em]">Destraba</span>
          </div>
          <div className="mt-2 px-2.5 py-1 lg:py-2 rounded-[6px] bg-[#1C3263]">
            <div className="hidden lg:block text-[11px] uppercase tracking-wider text-[#9FB0CE]">
              Mi Constructora
            </div>
            <div className="text-[13px] font-medium text-[#F1F5F9] truncate mt-0.5">
              {user.tenant.name}
            </div>
          </div>
        </div>

        <nav className="px-2 py-2 lg:flex-1 lg:px-3 lg:py-4 lg:overflow-y-auto space-y-3">
          <div className="space-y-1">
            <div className="hidden lg:block px-3 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#9FB0CE]">
              Operación de Obra
            </div>
            <div className="grid grid-cols-3 gap-1 lg:block lg:space-y-1">
              {PRIMARY_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <NavLink
                    key={item.id}
                    to={item.to}
                    onMouseEnter={() => void item.preload()}
                    onFocus={() => void item.preload()}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full min-h-10 px-2 lg:px-3 rounded-[6px] flex items-center gap-1.5 lg:gap-2.5 text-[12.5px] lg:text-[14px] font-medium transition-colors ${
                      active
                        ? 'bg-[#24407D] text-white'
                        : 'text-[#C8D5EC] hover:bg-[#1C3263] hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-[#24407D]">
            <button
              type="button"
              onClick={() => setConfigExpanded((v) => !v)}
              aria-expanded={configExpanded}
              className="w-full px-3 py-1.5 rounded-[6px] text-[11.5px] font-semibold uppercase tracking-wider text-[#9FB0CE] hover:text-white hover:bg-[#1C3263] flex items-center justify-between transition-colors"
            >
              <span className="inline-flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5" />
                <span>Configuración y Canales</span>
              </span>
              {configExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>

            {configExpanded ? (
              <div className="mt-1 grid grid-cols-2 gap-1 lg:block lg:space-y-1">
                {CONFIG_NAV_ITEMS.map((item) => {
                  if (item.id === 'erp' && !erpProjects.length) return null;
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <NavLink
                      key={item.id}
                      to={item.to}
                      onMouseEnter={() => void item.preload()}
                      onFocus={() => void item.preload()}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full min-h-9 px-2 lg:px-3 rounded-[6px] flex items-center gap-1.5 lg:gap-2.5 text-[12.5px] lg:text-[13.5px] font-medium transition-colors ${
                        active
                          ? 'bg-[#24407D] text-white'
                          : 'text-[#9FB0CE] hover:bg-[#1C3263] hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  );
                })}
                {user.tenantRole === 'TENANT_ADMIN' ? (
                  <NavLink
                    to="/backoffice/onboarding"
                    onMouseEnter={() => void loadBackofficeOnboardingPage()}
                    className="w-full min-h-9 px-2 lg:px-3 rounded-[6px] flex items-center gap-1.5 lg:gap-2.5 text-[12px] lg:text-[12.5px] font-medium text-[#7C93BC] hover:bg-[#1C3263] hover:text-white transition-colors"
                  >
                    <Wrench className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">Backoffice Onboarding</span>
                  </NavLink>
                ) : null}
              </div>
            ) : null}
          </div>
        </nav>

        <div className="absolute top-2 right-1 lg:static lg:p-4 lg:border-t border-[#24407D]">
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full h-9 px-3 rounded-[6px] text-[#9FB0CE] hover:bg-[#1C3263] hover:text-white text-[13px] flex items-center gap-2 transition-colors"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.75} />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      <div className={`flex-1 flex flex-col min-w-0 ${isFullBleed ? 'min-h-0 overflow-hidden' : ''}`}>
        <header className="h-[56px] shrink-0 gap-3 py-2 bg-white border-b border-[#E2E0D8] px-4 lg:px-8 flex items-center justify-between">
          <h1 className="text-[17px] font-semibold text-[#17191C]">
            {NAV_LABEL_BY_ID.get(activeTab)}
          </h1>
          <div className="min-w-0 text-right wrap-anywhere">
            <div className="text-[13px] font-medium text-[#17191C]">{user.fullName}</div>
            <div className="text-[12px] text-[#6B7280]">
              {TENANT_ROLE_TEXT[user.tenantRole] || user.tenantRole}
            </div>
          </div>
        </header>

        {hseAlerts.length > 0 ? (
          <div
            role="alert"
            className="bg-[#991B1B] text-white px-4 lg:px-6 py-2.5 shrink-0 flex flex-wrap items-center justify-between gap-3 border-b border-[#7F1D1D]"
          >
            <div className="flex items-center gap-2.5 min-w-0 text-[13px]">
              <ShieldAlert className="w-5 h-5 shrink-0 text-[#FDE68A]" />
              <div className="min-w-0">
                <span className="font-bold uppercase tracking-wide mr-2">
                  Alerta Seguridad (HSE){hseAlerts[0].folio ? ` · ${hseAlerts[0].folio}` : ''}
                </span>
                <span className="text-[#FEE2E2]">
                  {hseAlerts[0].projectName ? `[${hseAlerts[0].projectName}] ` : ''}
                  {hseAlerts[0].detail}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => routerNavigate('/whatsapp')}
                className="px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-[12px] font-medium"
              >
                Ver chat
              </button>
              <button
                type="button"
                onClick={() => void handleDismissHse(hseAlerts[0].id)}
                className="p-1 rounded hover:bg-white/15"
                title="Acusar recibo"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : null}

        {liveToast ? (
          <div className="bg-[#132347] text-white px-4 lg:px-6 py-2 shrink-0 flex items-center justify-between gap-3 text-[12.5px]">
            <span className="min-w-0 truncate">{liveToast.text}</span>
            <div className="flex items-center gap-3 shrink-0">
              {liveToast.kind === 'notification' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setLiveToast(null);
                      routerNavigate('/llamadas');
                    }}
                    className="underline text-[#93C5FD]"
                  >
                    Ver Llamadas
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLiveToast(null);
                      routerNavigate('/whatsapp');
                    }}
                    className="underline text-[#86EFAC]"
                  >
                    Ver WhatsApp
                  </button>
                </>
              ) : liveToast.kind === 'mission' ? (
                <button
                  type="button"
                  onClick={() => {
                    setLiveToast(null);
                    routerNavigate('/seguimiento');
                  }}
                  className="underline text-[#93C5FD]"
                >
                  Ver en Seguimiento y Control
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setLiveToast(null);
                    routerNavigate('/trabas');
                  }}
                  className="underline text-[#93C5FD]"
                >
                  Ver en Trabas
                </button>
              )}
              <button type="button" onClick={() => setLiveToast(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        <main
          className={
            isFullBleed
              ? 'flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden p-0'
              : 'flex-1 px-3 py-4 sm:px-6 lg:px-8 lg:py-7 wrap-anywhere max-w-[1280px] w-full'
          }
        >
          {workspace === 'error' ? (
            <div role="alert" className="mb-4">
              No pudimos cargar las obras.{' '}
              <button className="underline" onClick={() => loadWorkspaceData().catch(() => {})}>
                Reintentar
              </button>
            </div>
          ) : null}

          <Suspense fallback={PANEL_LOADING_FALLBACK}>
            <Routes>
              <Route
                path="/"
                element={
                  <ProjectsPanel user={user} projects={projects} onRefresh={loadWorkspaceData} />
                }
              />
              <Route path="/planificacion" element={lookaheadRouteElement} />
              <Route path="/portafolio" element={lookaheadRouteElement} />
              <Route path="/seguimiento" element={controlRouteElement} />
              <Route
                path="/obras-config"
                element={
                  <ProjectsPanel user={user} projects={projects} onRefresh={loadWorkspaceData} />
                }
              />
              <Route path="/erp" element={<ErpPanel projects={erpProjects} />} />
              <Route path="/trabas" element={planningRouteElement} />
              <Route path="/obras/:projectId" element={planningRouteElement} />
              <Route
                path="/obras/:projectId/decisiones/:constraintId"
                element={planningRouteElement}
              />
              <Route
                path="/automatizaciones"
                element={
                  <AutomationsPanel
                    currentUser={user}
                    projects={projects}
                    onOpenContacts={() => routerNavigate('/contactos')}
                  />
                }
              />
              <Route
                path="/contactos"
                element={
                  <ContactsPanel
                    currentUser={user}
                    projects={projects}
                    onOpenAutomations={() => routerNavigate('/automatizaciones')}
                  />
                }
              />
              <Route path="/whatsapp" element={<WhatsappWebPanel users={users} />} />
              <Route path="/llamadas" element={<CallsInboxPanel projects={projects} users={users} />} />
              <Route
                path="/equipo"
                element={
                  <UsersPanel
                    currentUser={user}
                    users={users}
                    projects={projects}
                    onRefresh={loadWorkspaceData}
                  />
                }
              />
              <Route
                path="/memoria-vectorial"
                element={
                  <VectorMemoryPanel
                    projects={projects}
                    canSync={
                      user.tenantRole === 'TENANT_ADMIN' ||
                      user.tenantRole === 'OPERATIONS_MANAGER'
                    }
                  />
                }
              />
              <Route
                path="/consultas"
                element={
                  <AssistantPanel
                    defaultProjectName={projects[0]?.name}
                    onNavigate={navigateTo}
                  />
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}

export default App;
