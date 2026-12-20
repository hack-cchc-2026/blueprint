import { reveal } from '../industrial/motion';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, MessageSquare, PhoneCall, Terminal } from 'lucide-react';
import { api, type AuthUser, type ProjectItem } from '../lib/api';
import { Brand } from '../industrial/Navigation';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import '../industrial/dev-test.css';
import { VoicePanel } from './VoicePanel';
import { WhatsappPanel } from './WhatsappPanel';

interface DevTestPageProps {
  user: AuthUser;
  projects: ProjectItem[];
  onBackToApp: () => void;
}

type DevChannelTab = 'voice' | 'whatsapp';

function TransportMode({
  channel,
  mode,
  canSwitch,
  switching,
  onChange,
}: {
  channel: DevChannelTab;
  mode?: 'real' | 'sim' | null;
  canSwitch: boolean;
  switching: boolean;
  onChange: (next: 'real' | 'sim') => Promise<void>;
}) {
  const voice = channel === 'voice';
  const name = voice ? 'Voz' : 'WhatsApp';
  const Icon = voice ? PhoneCall : MessageSquare;
  const action = mode === 'real' ? 'Usar simulador' : 'Activar modo real';
  return (
    <div className="dx-transport" role="group" aria-label={'Modo de ' + name}>
      <span>
        <Icon size={15} /> {name}
      </span>
      <button
        type="button"
        disabled={!canSwitch || switching || !mode}
        data-mode={mode}
        title={mode && canSwitch ? action + ' · ' + name : undefined}
        onClick={() => void onChange(mode === 'real' ? 'sim' : 'real')}
      >
        <span>
          {!mode
            ? 'Sin verificar'
            : mode === 'sim'
              ? 'Simulador IA (LLM)'
              : voice
                ? 'Real (Twilio)'
                : 'Real (WhatsApp)'}
          {canSwitch && mode && (
            <small aria-hidden="true" className="block mt-1 font-medium">
              {action}
            </small>
          )}
        </span>
        {canSwitch && mode && <ArrowLeftRight size={15} aria-hidden="true" />}
      </button>
    </div>
  );
}

function SignalDrawing() {
  const amplitudes = [
    2, 4, 3, 7, 5, 11, 16, 8, 4, 6, 12, 20, 30, 24, 14, 18, 34, 44, 32, 18, 10, 5, 8, 16, 26, 15, 9, 6, 3, 5,
    13, 18, 10, 8, 14, 28, 36, 25, 13, 9, 15, 20, 10, 6, 3, 8, 11, 5, 3, 2,
  ];
  return (
    <svg className="dx-signal" viewBox="0 0 340 108" fill="none" aria-hidden="true">
      <path d="M0 54h340M120 0v108M240 0v108M14 24h312M14 84h312" stroke="#80a8bf" strokeDasharray="3 5" />
      <path d="M66 12h108M66 7v10M174 7v10M196 96h84m-84-5v10m84-10v10" stroke="#78a3bd" />
      {amplitudes.map((height, i) => (
        <path
          key={i}
          d={`M${18 + i * 6} ${54 - height}v${2 * height}`}
          stroke={i === 17 || i === 36 ? '#ed751c' : '#477490'}
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      ))}
      <circle cx="120" cy="10" r="4" fill="#f47c22" stroke="white" />
      <circle cx="234" cy="90" r="4" fill="#f47c22" stroke="white" />
    </svg>
  );
}

export function DevTestPage({ user, projects, onBackToApp }: DevTestPageProps) {
  const [channel, setChannel] = useState<DevChannelTab>('voice');
  const [voiceMode, setVoiceMode] = useState<'real' | 'sim' | null>();
  const [waMode, setWaMode] = useState<'real' | 'sim' | null>();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState('');
  const canSwitch = user.tenantRole === 'TENANT_ADMIN';
  const currentMode = channel === 'voice' ? voiceMode : waMode;
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (currentMode) return reveal(content.current);
  }, [channel, currentMode]);

  useEffect(() => {
    let active = true;
    void api
      .voiceStatus()
      .then(s => { if (active) setVoiceMode(s.transportMode ?? null); })
      .catch(() => { if (active) setVoiceMode(null); });
    void api
      .waStatus()
      .then(s => { if (active) setWaMode(s.transportMode ?? null); })
      .catch(() => { if (active) setWaMode(null); });
    return () => { active = false; };
  }, []);

  async function toggleVoiceMode(next: 'real' | 'sim') {
    setError('');
    setSwitching(true);
    try {
      const res = await api.voiceSetMode(next);
      setVoiceMode(res.transportMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar de modo.');
    } finally {
      setSwitching(false);
    }
  }

  async function toggleWaMode(next: 'real' | 'sim') {
    setError('');
    setSwitching(true);
    try {
      const res = await api.waSetMode(next);
      setWaMode(res.transportMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar de modo.');
    } finally {
      setSwitching(false);
    }
  }

  return (
    <div className="industrial dx-dev">
      <header className="dx-header">
        <Brand />
        <span className="dx-company">{user.tenant.name}</span>
        <button type="button" className="dx-back" onClick={onBackToApp}>
          <ArrowLeft size={17} /> Volver a dextraba
        </button>
      </header>
      <main>
        <div className="dx-card dx-dev-banner">
          <div className="dx-blueprint">
            <div>
              <code>
                <Terminal size={16} /> /dev-test
              </code>
              <h1 className="dx-title">Dev Test Omnicanal</h1>
              <p>{user.tenant.name}</p>
            </div>
            <SignalDrawing />
          </div>
          <div className="dx-transports">
            <TransportMode
              channel="voice"
              mode={voiceMode}
              canSwitch={canSwitch}
              switching={switching}
              onChange={toggleVoiceMode}
            />
            <TransportMode
              channel="whatsapp"
              mode={waMode}
              canSwitch={canSwitch}
              switching={switching}
              onChange={toggleWaMode}
            />
          </div>
        </div>
        <div className="dx-channels" role="group" aria-label="Canal de prueba">
          <button type="button" onClick={() => setChannel('voice')} aria-pressed={channel === 'voice'}>
            <PhoneCall size={17} />
            Twilio Voice (GPT Live)
          </button>
          <button type="button" onClick={() => setChannel('whatsapp')} aria-pressed={channel === 'whatsapp'}>
            <MessageSquare size={17} />
            WhatsApp de obra
          </button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-800">
            {error}
          </p>
        )}
        <div ref={content} className="min-w-0">
          {currentMode === undefined ? (
            <div className={channel === 'voice' ? 'dx-dev-columns' : 'dx-dev-columns dx-wa-columns'}>
              <div className="dx-card">
                <ViewSkeleton view="rows" count={5} label="Cargando canal de prueba…" />
              </div>
              <div className="dx-card">
                <ViewSkeleton view="rows" count={4} label="Cargando estado del canal…" />
              </div>
            </div>
          ) : currentMode === null ? (
            <p role="alert">
              No se pudo consultar el modo de {channel === 'voice' ? 'voz' : 'WhatsApp'}. Actualiza la página.
            </p>
          ) : channel === 'voice' ? (
            <VoicePanel key={currentMode} projects={projects} mode={currentMode} />
          ) : (
            <WhatsappPanel key={currentMode} mode={currentMode} projects={projects} />
          )}
        </div>
      </main>
    </div>
  );
}
