import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  ChartGantt,
  TriangleAlert,
  MessageSquare,
  PhoneCall,
  Users,
  Search,
  LogOut,
} from 'lucide-react';
import {
  api,
  clearTokens,
  getAccessToken,
  TENANT_ROLE_TEXT,
  type AuthUser,
  type ProjectItem,
  type TenantUserItem,
} from './lib/api';
import { LoginPage } from './components/LoginPage';
import { ProjectsPanel } from './components/ProjectsPanel';
import { UsersPanel } from './components/UsersPanel';
import { AssistantPanel } from './components/AssistantPanel';
import { DevTestPage } from './components/DevTestPage';
import { WeeklyPlanPanel } from './components/WeeklyPlanPanel';
import { WhatsappWebPanel } from './components/WhatsappWebPanel';
import { CallsInboxPanel } from './components/CallsInboxPanel';
import { LocalClient } from './planning/client';
import { Planning } from './planning/Planning';

type NavTab = 'projects' | 'planning' | 'decisions' | 'whatsapp' | 'calls' | 'users' | 'assistant';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Building2 }> = [
  { id: 'projects', label: 'Obras y Edificios', icon: Building2 },
  { id: 'planning', label: 'Planificación', icon: ChartGantt },
  { id: 'decisions', label: 'Trabas y Decisiones', icon: TriangleAlert },
  { id: 'whatsapp', label: 'WhatsApp', icon: MessageSquare },
  { id: 'calls', label: 'Llamadas', icon: PhoneCall },
  { id: 'users', label: 'Equipo y permisos', icon: Users },
  { id: 'assistant', label: 'Consultas rápidas', icon: Search },
];

function isDevTestPath(pathname: string): boolean {
  return pathname === '/dev-test' || pathname.startsWith('/dev-test/');
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [path, setPath] = useState(window.location.pathname);
  const [tab, setTab] = useState<NavTab>('projects');
  const activeTab: NavTab =
    /^\/trabas(\/|$)/.test(path) || /^\/obras\/[^/]+\/decisiones(\/|$)/.test(path)
      ? 'decisions'
      : /^\/(portafolio|obras)(\/|$)/.test(path)
        ? 'planning'
        : tab;
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [users, setUsers] = useState<TenantUserItem[]>([]);
  const [workspace, setWorkspace] = useState<'loading' | 'ready' | 'error'>('loading');
  const planning = useMemo(() => user && new LocalClient(user, projects), [user, projects]);

  function navigate(next: string, section: NavTab = 'projects') {
    if (next !== window.location.pathname) history.pushState({ section }, '', next);
    else history.replaceState({ section }, '', next);
    setTab(section);
    setPath(next);
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    const back = () => {
      setPath(window.location.pathname);
      setTab(history.state?.section ?? 'projects');
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setWorkspace('loading');
    try {
      const [p, u] = await Promise.all([api.listProjects(), api.listUsers()]);
      setProjects(p);
      setUsers(u);
      setWorkspace('ready');
    } catch (error) {
      setWorkspace('error');
      throw error;
    }
  }, []);

  useEffect(() => {
    if (!getAccessToken()) {
      setCheckingAuth(false);
      return;
    }

    api
      .me()
      .then(async (me) => {
        setUser(me);
        await loadWorkspaceData().catch(() => {});
      })
      .catch(() => {
        clearTokens();
        setUser(null);
      })
      .finally(() => setCheckingAuth(false));
  }, [loadWorkspaceData]);

  async function handleLoginSuccess(loggedUser: AuthUser) {
    setUser(loggedUser);
    await loadWorkspaceData().catch(() => {});
  }

  async function handleLogout() {
    await api.logout().catch(() => undefined);
    clearTokens();
    setUser(null);
    setProjects([]);
    setUsers([]);
    navigate('/');
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#F6F5F1] flex items-center justify-center text-[#4B525E]">
        Cargando Destraba...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={handleLoginSuccess} />;
  }

  if (isDevTestPath(path)) {
    return (
      <DevTestPage
        user={user}
        projects={projects}
        onBackToApp={() => navigate('/')}
      />
    );
  }

  const isFullBleed = activeTab === 'whatsapp' || activeTab === 'calls';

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

        <nav className="grid grid-cols-2 gap-1 px-2 py-2 lg:block lg:flex-1 lg:px-3 lg:py-4 lg:space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  navigate(
                    item.id === 'planning'
                      ? '/portafolio'
                      : item.id === 'decisions'
                        ? '/trabas'
                        : '/',
                    item.id,
                  )
                }
                aria-current={active ? 'page' : undefined}
                className={`w-full min-h-10 px-1.5 lg:px-3 rounded-[6px] flex items-center gap-1.5 lg:gap-2.5 text-[13px] lg:text-[14px] font-medium transition-colors ${
                  active
                    ? 'bg-[#24407D] text-white'
                    : 'text-[#9FB0CE] hover:bg-[#1C3263] hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="absolute top-2 right-1 lg:static lg:p-4 lg:border-t border-[#24407D]">
          <button
            type="button"
            onClick={handleLogout}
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
            {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
          </h1>
          <div className="min-w-0 text-right wrap-anywhere">
            <div className="text-[13px] font-medium text-[#17191C]">{user.fullName}</div>
            <div className="text-[12px] text-[#6B7280]">
              {TENANT_ROLE_TEXT[user.tenantRole] || user.tenantRole}
            </div>
          </div>
        </header>

        <main
          className={
            isFullBleed
              ? 'flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden p-0'
              : 'flex-1 px-3 py-4 sm:px-6 lg:px-8 lg:py-7 wrap-anywhere max-w-[1280px] w-full'
          }
        >
          {workspace === 'error' && (
            <div role="alert" className="mb-4">
              No pudimos cargar las obras.{' '}
              <button className="underline" onClick={() => loadWorkspaceData().catch(() => {})}>Reintentar</button>
            </div>
          )}
          {(activeTab === 'planning' || activeTab === 'decisions') && workspace === 'loading' && (
            <p role="status">Cargando planificación…</p>
          )}
          {(activeTab === 'planning' || activeTab === 'decisions') && workspace === 'ready' && planning && (
            <>
              {(path === '/trabas' || path === '/trabas/') && (
                <WeeklyPlanPanel projects={projects} />
              )}
              <Planning client={planning} path={path} navigate={navigate} />
            </>
          )}
          {activeTab === 'projects' && (
            <ProjectsPanel user={user} projects={projects} onRefresh={loadWorkspaceData} />
          )}
          {activeTab === 'whatsapp' && <WhatsappWebPanel users={users} />}
          {activeTab === 'calls' && <CallsInboxPanel projects={projects} users={users} />}
          {activeTab === 'users' && (
            <UsersPanel
              currentUser={user}
              users={users}
              projects={projects}
              onRefresh={loadWorkspaceData}
            />
          )}
          {activeTab === 'assistant' && (
            <AssistantPanel defaultProjectName={projects[0]?.name} />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
