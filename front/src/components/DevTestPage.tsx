import { useEffect, useState } from 'react';
import { ArrowLeft, Bot, MessageSquare, PhoneCall, Terminal } from 'lucide-react';
import { api, type AuthUser, type ProjectItem } from '../lib/api';
import { VoicePanel } from './VoicePanel';
import { WhatsappPanel } from './WhatsappPanel';

interface DevTestPageProps {
  user: AuthUser;
  projects: ProjectItem[];
  onBackToApp: () => void;
}

type DevChannelTab = 'voice' | 'whatsapp';

export function DevTestPage({ user, projects, onBackToApp }: DevTestPageProps) {
  const [channel, setChannel] = useState<DevChannelTab>('voice');
  const [voiceMode, setVoiceMode] = useState<'real' | 'sim'>('real');
  const [waMode, setWaMode] = useState<'real' | 'sim'>('real');
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    void api.voiceStatus().then((s) => {
      if (s.transportMode) setVoiceMode(s.transportMode);
    }).catch(() => undefined);
    void api.waStatus().then((s) => {
      const m = (s as { transportMode?: 'real' | 'sim' }).transportMode;
      if (m) setWaMode(m);
    }).catch(() => undefined);
  }, []);

  async function toggleVoiceMode(next: 'real' | 'sim') {
    setSwitching(true);
    try {
      const res = await api.voiceSetMode(next);
      setVoiceMode(res.transportMode);
    } finally {
      setSwitching(false);
    }
  }

  async function toggleWaMode(next: 'real' | 'sim') {
    setSwitching(true);
    try {
      const res = await api.waSetMode(next);
      setWaMode(res.transportMode);
    } finally {
      setSwitching(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F6F5F1] flex flex-col">
      <header className="bg-[#132347] text-[#F1F5F9] border-b border-[#24407D] px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-[6px] bg-[#24407D] flex items-center justify-center">
            <Terminal className="w-4 h-4 text-[#93C5FD]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[15px] font-semibold tracking-[-0.01em]">
                Destraba · Dev Test Omnicanal
              </h1>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-[#1C3263] text-[#93C5FD]">
                /dev-test
              </span>
            </div>
            <p className="text-[12px] text-[#9FB0CE]">
              Consola interna de pruebas y depuración para Twilio Voice + WhatsApp ({user.tenant.name})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 bg-[#1C3263] px-2.5 py-1.5 rounded-[6px] text-[12px]">
            <Bot className="w-3.5 h-3.5 text-[#93C5FD]" />
            <span className="text-[#9FB0CE]">Voz:</span>
            <button
              type="button"
              disabled={switching}
              onClick={() => void toggleVoiceMode(voiceMode === 'real' ? 'sim' : 'real')}
              className={`px-2 py-0.5 rounded-[4px] font-medium ${
                voiceMode === 'sim'
                  ? 'bg-[#FEF3C7] text-[#92400E]'
                  : 'bg-[#DCFCE7] text-[#166534]'
              }`}
            >
              {voiceMode === 'sim' ? 'Simulador IA (LLM)' : 'Real (Twilio)'}
            </button>
          </div>

          <div className="flex items-center gap-1.5 bg-[#1C3263] px-2.5 py-1.5 rounded-[6px] text-[12px]">
            <Bot className="w-3.5 h-3.5 text-[#93C5FD]" />
            <span className="text-[#9FB0CE]">WA:</span>
            <button
              type="button"
              disabled={switching}
              onClick={() => void toggleWaMode(waMode === 'real' ? 'sim' : 'real')}
              className={`px-2 py-0.5 rounded-[4px] font-medium ${
                waMode === 'sim'
                  ? 'bg-[#FEF3C7] text-[#92400E]'
                  : 'bg-[#DCFCE7] text-[#166534]'
              }`}
            >
              {waMode === 'sim' ? 'Simulador IA (LLM)' : 'Real (WhatsApp)'}
            </button>
          </div>

          <button
            type="button"
            onClick={onBackToApp}
            className="h-9 px-3.5 rounded-[6px] bg-[#1C3263] hover:bg-[#24407D] text-[#F1F5F9] text-[13px] font-medium inline-flex items-center gap-2 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver a Destraba</span>
          </button>
        </div>
      </header>

      <div className="bg-white border-b border-[#E2E0D8] px-6">
        <div className="max-w-[1280px] mx-auto flex gap-2 pt-2">
          <button
            type="button"
            onClick={() => setChannel('voice')}
            className={`px-4 py-2.5 text-[13px] font-medium border-b-2 inline-flex items-center gap-2 transition-colors ${
              channel === 'voice'
                ? 'border-[#132347] text-[#132347]'
                : 'border-transparent text-[#6B7280] hover:text-[#17191C]'
            }`}
          >
            <PhoneCall className="w-4 h-4" />
            <span>Twilio Voice (OpenAI Realtime)</span>
          </button>

          <button
            type="button"
            onClick={() => setChannel('whatsapp')}
            className={`px-4 py-2.5 text-[13px] font-medium border-b-2 inline-flex items-center gap-2 transition-colors ${
              channel === 'whatsapp'
                ? 'border-[#132347] text-[#132347]'
                : 'border-transparent text-[#6B7280] hover:text-[#17191C]'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span>WhatsApp de obra</span>
          </button>
        </div>
      </div>

      <main className="flex-1 px-6 py-7 max-w-[1280px] w-full mx-auto">
        {channel === 'voice' ? <VoicePanel projects={projects} /> : <WhatsappPanel />}
      </main>
    </div>
  );
}
