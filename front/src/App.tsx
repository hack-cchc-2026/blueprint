import { Brand, Navigation, type NavItemConfig } from './industrial/Navigation';
import './industrial/industrial.css';
import { QuickFind } from './industrial/QuickFind';
import { reveal } from './industrial/motion';
import { identity as assistantIdentity } from './assistant/identity';
import { HsePanel } from './components/HsePanel';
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
  Warehouse,
  BookUser,
  Building2,
  ChartGantt,
  Database,
  TriangleAlert,
  MessageSquare,
  PhoneCall,
  Users,
  Search,
  LogOut,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import {
  api,
  clearTokens,
  getAccessToken,
  subscribeToEvents,
  TENANT_ROLE_TEXT, PROJECT_ROLE_TEXT,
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
const loadVectorMemoryPanel = () =>
  import('./components/VectorMemoryPanel').then((m) => ({
    default: m.VectorMemoryPanel,
  }));
const loadBackofficeOnboardingPage = () =>
  import('./components/BackofficeOnboardingPage').then((m) => ({
    default: m.BackofficeOnboardingPage,
  }));

const LoginPage = lazy(loadLoginPage);
const FloatingAssistant = lazy(() => import('./assistant/Assistant'));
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
const VectorMemoryPanel = lazy(loadVectorMemoryPanel);
const BackofficeOnboardingPage = lazy(loadBackofficeOnboardingPage);

export type NavTab =
  | 'projects'
  | 'erp'
  | 'planning'
  | 'decisions'
  | 'automations'
  | 'contacts'
  | 'whatsapp'
  | 'calls'
  | 'users'
  | 'assistant'
  | 'vector';

const NAV_ITEMS: NavItemConfig[] = [
  { id: 'projects', to: '/', label: 'Obras y Edificios', icon: Building2, preload: loadProjectsPanel },
  { id: 'erp', to: '/erp', label: 'Abastecimiento ERP', icon: Warehouse, preload: loadErpPanel },
  { id: 'planning', to: '/portafolio', label: 'Planificación', icon: ChartGantt, preload: loadLookaheadPlanningPanel },
  { id: 'decisions', to: '/trabas', label: 'Trabas y Decisiones', icon: TriangleAlert, preload: loadRealPlanningView },
  { id: 'automations', to: '/automatizaciones', label: 'Automatizaciones', icon: Workflow, preload: loadAutomationsPanel },
  { id: 'contacts', to: '/contactos', label: 'Contactos', icon: BookUser, preload: loadContactsPanel },
  { id: 'whatsapp', to: '/whatsapp', label: 'WhatsApp', icon: MessageSquare, preload: loadWhatsappWebPanel },
  { id: 'calls', to: '/llamadas', label: 'Llamadas', icon: PhoneCall, preload: loadCallsInboxPanel },
  { id: 'users', to: '/equipo', label: 'Equipo y permisos', icon: Users, preload: loadUsersPanel },
  { id: 'vector', to: '/memoria-vectorial', label: 'Memoria Vectorial', icon: Database, preload: loadVectorMemoryPanel },
  { id: 'assistant', to: '/consultas', label: 'Consultas rápidas', icon: Search, preload: loadAssistantPanel },
];

// js-index-maps: O(1) lookup for header title and section -> path mapping
const NAV_LABEL_BY_ID = new Map<NavTab, string>(NAV_ITEMS.map((item) => [item.id, item.label]));
const NAV_PATH_BY_ID = new Map<NavTab, string>(NAV_ITEMS.map((item) => [item.id, item.to]));

// js-hoist-regexp: module-level regexes for route classification
const DECISIONS_ROUTE_RE = /^\/(trabas|obras\/[^/]+\/decisiones)(\/|$)/;
const PLANNING_ROUTE_RE = /^\/(portafolio|obras)(\/|$)/;
const DEV_TEST_ROUTE_RE = /^\/dev-test(\/|$)/;

// rendering-hoist-jsx: static loading fallbacks hoisted out of render
const AUTH_LOADING_FALLBACK = (
  <div className="min-h-screen bg-[#F6F5F1] flex items-center justify-center text-[#4B525E]">
    Cargando dextraba…
  </div>
);

const PANEL_LOADING_FALLBACK = (
  <div role="status" className="py-8 text-[14px] text-[#4B525E]">
    Cargando vista…
  </div>
);

function resolveActiveTab(pathname: string): NavTab {
  if (pathname === '/erp') return 'erp';
  if (DECISIONS_ROUTE_RE.test(pathname)) return 'decisions';
  if (PLANNING_ROUTE_RE.test(pathname)) return 'planning';
  if (pathname.startsWith('/automatizaciones')) return 'automations';
  if (pathname.startsWith('/contactos')) return 'contacts';
  if (pathname.startsWith('/whatsapp')) return 'whatsapp';
  if (pathname.startsWith('/llamadas')) return 'calls';
  if (pathname.startsWith('/equipo')) return 'users';
  if (pathname.startsWith('/memoria-vectorial')) return 'vector';
  if (pathname.startsWith('/consultas')) return 'assistant';
  return 'projects';
}

export function App() {
  const location = useLocation();
  const routerNavigate = useNavigate();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [users, setUsers] = useState<TenantUserItem[]>([]);
  const [workspace, setWorkspace] = useState<'loading' | 'ready' | 'error'>('loading');
  const [assistantRevision, refreshView] = useState(0);
  const [planningSubTab, setPlanningSubTab] = useState<'checklist' | 'gantt'>('checklist');
  const [liveToast, setLiveToast] = useState<{
    text: string;
    kind: 'constraint' | 'notification' | 'mission';
  } | null>(null);

  const [projectSlot, setProjectSlot] = useState<HTMLDivElement | null>(null);
  const path = location.pathname;
  const activeTab = resolveActiveTab(path);
  const userId = user?.id ?? null;
  const previousTab = useRef(activeTab);
  const workspaceVersion = useRef(0);

  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (liveToast) return reveal(notice.current);
  }, [liveToast]);

  // Scroll to top on pathname change
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);

  // rerender-dependencies: depend on primitive userId rather than user object reference
  useEffect(() => {
    if (!userId) return;
    return subscribeToEvents((data) => {
      try {
        const evt = JSON.parse(data) as LiveHseEvent;
        window.dispatchEvent(new CustomEvent('destraba:sse-event', { detail: evt }));
        if (evt.type === 'constraint_created') {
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
    }, () => window.dispatchEvent(new Event('destraba:stream-open')));
  }, [userId]);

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
  const loadWorkspaceData = useCallback(async (refreshIdentity = true, background = false) => {
    const version = ++workspaceVersion.current;
    if (!background) setWorkspace('loading');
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
      if (!background) setWorkspace('error');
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
    setLiveToast(null);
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

  async function refreshAfterAction(action: string) {
    if (/project|building|working_hours|material|dispatch|user|assign_role|notifications/.test(action)) {
      await loadWorkspaceData(true, true);
    }
    // Detail panels own their query state. Only reload the affected panel.
    if ((['planning','decisions'].includes(activeTab) && /^(planning|weekly|lookahead)_/.test(action)) ||
        (activeTab === 'contacts' && action.includes('contact')) ||
        (activeTab === 'automations' && /automation|mission/.test(action)) ||
        (isFullBleed && /call|whatsapp|channel/.test(action))) {
      refreshView(value => value + 1);
    }
  }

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

  const visibleItems = NAV_ITEMS.filter(item => item.id !== 'erp' || erpProjects.length);
  const isFullBleed = activeTab === 'whatsapp' || activeTab === 'calls';
  const lookaheadRouteElement =
    workspace === 'loading' ? (
      <p role="status">Cargando planificación…</p>
    ) : workspace === 'ready' ? (
      <LookaheadPlanningPanel user={user} projects={projects} key={user.id + location.search} />
    ) : null;
  const planningRouteElement =
    workspace === 'loading' ? (
      <p role="status">Cargando planificación…</p>
    ) : workspace === 'ready' ? (
      <RealPlanningView user={user} projects={projects} path={path} navigate={navigateTo} />
    ) : null;

  const initials = user.fullName.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  return (
    <div className={`industrial ${isFullBleed ? 'dx-inbox' : ''}`} data-section={activeTab}>
      <header className="dx-header">
        <Brand />
        <span className="dx-company">{user.tenant.name}</span>
        <QuickFind items={visibleItems} projects={projects} />
        <div className="dx-account">
          <div className="dx-identity">
            <strong>{user.fullName}</strong>
            <span>{user.tenantRole === 'MEMBER' && user.projectRoles.length === 1
                ? [PROJECT_ROLE_TEXT[user.projectRoles[0].role] || user.projectRoles[0].role, projects[0]?.code].filter(Boolean).join(' · ')
                : TENANT_ROLE_TEXT[user.tenantRole] || user.tenantRole}</span>
          </div>
          <span className="dx-initials" title={user.fullName}>{initials}</span>
          {user.tenantRole === 'TENANT_ADMIN' && (
            <NavLink
              to="/backoffice/onboarding"
              aria-label="Backoffice Onboarding SaaS"
              title="Backoffice Onboarding SaaS"
              className="dx-icon"
            >
              <Wrench size={16} />
            </NavLink>
          )}
          <button type="button" aria-label="Cerrar sesión" title="Cerrar sesión"
            className="dx-icon" onClick={() => void handleLogout()}>
            <LogOut size={17} />
          </button>
        </div>
      </header>
      <Navigation active={activeTab} items={visibleItems}>
        <div ref={setProjectSlot} />
        {activeTab !== 'projects' && projects.length > 0 && (
          <div className="dx-picker">
            <h2>Obras <sup>{String(projects.length).padStart(2, '0')}</sup></h2>
            <div className="dx-sites">
              {projects.map(project => (
                <NavLink key={project.id} to={'/#obra-' + project.id} className="dx-site">
                  <code>{project.code}</code>
                  <strong>{project.name}</strong>
                  {project.location && <small>{project.location}</small>}
                </NavLink>
              ))}
            </div>
          </div>
        )}
      </Navigation>
      <div className="dx-content">
        {activeTab === 'projects' && user.projectRoles.some(r => r.role === 'SITE_CHIEF') &&
          <NavLink to="/trabas#bloqueos" className="lg:hidden flex items-center min-h-11 dx-blockers px-4">
            Ver bloqueos
          </NavLink>}
        <HsePanel key={user.id} user={user} projects={projects} users={users}
          decisions={path === '/trabas' || path === '/trabas/'}
          onDecisions={() => routerNavigate('/trabas')} />

        {liveToast ? (
          <div role="status" ref={notice} className="dx-live px-4 lg:px-6 py-2 shrink-0 flex items-center justify-between gap-3 text-[12.5px]">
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
                    className="underline"
                  >
                    Ver Llamadas
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLiveToast(null);
                      routerNavigate('/whatsapp');
                    }}
                    className="underline"
                  >
                    Ver WhatsApp
                  </button>
                </>
              ) : liveToast.kind === 'mission' ? (
                <button
                  type="button"
                  onClick={() => {
                    setLiveToast(null);
                    routerNavigate('/automatizaciones');
                  }}
                  className="underline"
                >
                  Ver en Automatizaciones
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setLiveToast(null);
                    routerNavigate('/trabas');
                  }}
                  className="underline"
                >
                  Ver en Trabas
                </button>
              )}
              <button type="button" aria-label="Cerrar aviso" onClick={() => setLiveToast(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        <main>
          <h1 aria-live="polite" className={activeTab === 'projects' || activeTab === 'automations' || isFullBleed ? 'sr-only' : 'dx-title'}>
            {NAV_LABEL_BY_ID.get(activeTab)}
          </h1>
          {workspace === 'error' ? (
            <div role="alert" className="mb-4">
              No pudimos cargar las obras.{' '}
              <button className="underline" onClick={() => loadWorkspaceData().catch(() => {})}>
                Reintentar
              </button>
            </div>
          ) : null}

          <Suspense fallback={PANEL_LOADING_FALLBACK}>
            <Routes key={assistantRevision}>
              <Route
                path="/"
                element={
                  <ProjectsPanel projectSlot={projectSlot} user={user} projects={projects} onRefresh={loadWorkspaceData} />
                }
              />
              <Route path="/erp" element={<ErpPanel projects={erpProjects} />} />
              <Route
                path="/portafolio"
                element={
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#E2E0D8] rounded-[8px] px-4 py-2.5">
                      <div className="inline-flex items-center gap-1 bg-[#F4F3EE] p-1 rounded-[7px]" role="tablist" aria-label="Vistas de planificación">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={planningSubTab === 'checklist'}
                          onClick={() => setPlanningSubTab('checklist')}
                          className={`px-3.5 py-1.5 rounded-[5px] text-[13px] font-semibold transition-colors ${
                            planningSubTab === 'checklist'
                              ? 'bg-[#132347] text-white shadow-xs'
                              : 'text-[#4B525E] hover:text-[#132347]'
                          }`}
                        >
                          Checklist y Destrabe
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={planningSubTab === 'gantt'}
                          onClick={() => setPlanningSubTab('gantt')}
                          className={`px-3.5 py-1.5 rounded-[5px] text-[13px] font-semibold transition-colors ${
                            planningSubTab === 'gantt'
                              ? 'bg-[#132347] text-white shadow-xs'
                              : 'text-[#4B525E] hover:text-[#132347]'
                          }`}
                        >
                          Carta Gantt y CPM
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => routerNavigate('/automatizaciones')}
                        className="text-[12.5px] font-medium text-[#4B525E] hover:text-[#132347] underline underline-offset-2"
                      >
                        ⚙ Configurar automatizaciones
                      </button>
                    </div>
                    {planningSubTab === 'checklist' ? lookaheadRouteElement : planningRouteElement}
                  </div>
                }
              />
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
              <Route path="/whatsapp" element={<WhatsappWebPanel projects={projects} users={users} />} />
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
                    key={JSON.stringify([user.tenant.id, user.id, projects.map(p => p.id)])}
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
      <Suspense fallback={null}>
        <FloatingAssistant
          key={assistantIdentity(user)}
          user={user}
          projects={projects}
          section={activeTab === 'vector' ? 'assistant' : activeTab}
          logout={handleLogout}
          refresh={refreshAfterAction}
        />
      </Suspense>
    </div>
  );
}

export default App;
