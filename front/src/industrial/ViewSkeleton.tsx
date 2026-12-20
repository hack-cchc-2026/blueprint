import { useLayoutEffect, useRef } from 'react';
import { gsap } from 'gsap';
import type { NavTab } from '../App';

type View = NavTab | 'sites' | 'lookahead' | 'portfolio' | 'project-plan' | 'decision'
  | 'erp-data' | 'contact-list' | 'dispatches' | 'inbox-list' | 'call-detail'
  | 'chat-detail' | 'rows' | 'table' | 'image' | 'audio' | 'answer';

const panel = 'dx-card overflow-hidden';
const line = 'block rounded-[5px] bg-[#dce6ed]';

function Lines({ short = false }: { short?: boolean }) {
  return (
    <div className="min-w-0 flex-1 space-y-2">
      <i className={line + (short ? ' h-3.5 w-2/5' : ' h-3.5 w-3/5')} />
      <i className={line + (short ? ' h-2.5 w-3/5' : ' h-2.5 w-4/5')} />
    </div>
  );
}

function Toolbar() {
  return (
    <div className="flex items-center gap-3">
      <i className={line + ' h-11 w-full max-w-96'} />
      <i className={line + ' h-11 w-32'} />
    </div>
  );
}

function Rows({ count, avatar = false }: { count: number; avatar?: boolean }) {
  return Array.from({ length: count }, (_, i) => (
    <div key={i} className="flex items-center gap-3 border-b border-[#e6edf2] px-4 py-3.5 last:border-0">
      {avatar && <i className={line + ' size-10 shrink-0'} />}
      <Lines short={i % 2 === 1} />
      <i className={line + ' h-3 w-[12%]'} />
    </div>
  ));
}

function Table({ count = 5, people = false }: { count?: number; people?: boolean }) {
  return (
    <div className={panel}>
      <div className="hidden h-10 bg-[#eff4f7] md:block" />
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-[#e6edf2] px-4 py-3.5">
          {people && <i className={line + ' size-9'} />}
          {people ? <Lines short={i % 2 === 1} /> : <i className={line + ' h-3 w-1/4'} />}
          <i className={line + ' h-3 w-[18%]'} />
          <i className={line + (people ? ' h-3 w-1/6 max-md:hidden' : ' h-3 w-1/6')} />
          <i className={line + (people ? ' h-5 w-[12%]' : ' h-3 w-[12%]')} />
        </div>
      ))}
    </div>
  );
}

function ProjectOverview() {
  return (
    <div className="space-y-[var(--dx-gap)] max-[950px]:pt-3">
      <div className="min-[951px]:hidden"><Toolbar /></div>
      <div className="flex flex-col justify-between gap-3 min-[731px]:flex-row min-[731px]:items-center">
        <i className={line + ' my-2 h-7 w-56 max-w-full'} />
        <i className={line + ' h-11 min-[731px]:w-64'} />
      </div>
      <div className="dx-card dx-plan overflow-hidden">
        <div className="dx-blueprint">
          <svg viewBox="0 0 520 267" className="w-full max-h-[275px] min-[731px]:max-h-[410px]">
            {[5, 4].map((floors, index) => (
              <g key={index} transform={index ? 'translate(268 203)' : 'translate(65 174)'}>
                {Array.from({ length: floors }, (_, i) => (
                  <g key={i} transform={'translate(0 ' + (-17 * (i + 1)) + ')'}>
                    <g data-floor="">
                      <path d="M0 0 100 38v15L0 15Z" fill="#cddfea" />
                      <path d="M100 38 172 11v15l-72 27Z" fill="#b7cfdf" />
                      <path d="M0 0 72-27 172 11 100 38Z" fill="#e0edf5" />
                    </g>
                  </g>
                ))}
              </g>
            ))}
          </svg>
        </div>
        <div className="flex items-center self-center gap-3 p-4 min-[731px]:block min-[731px]:space-y-6">
          <i className={line + ' hidden h-5 w-2/3 min-[731px]:block'} />
          <Lines short /><Lines />
        </div>
      </div>
      <div className="dx-card flex gap-6 p-5"><Lines short /><Lines /></div>
      <div className={panel}><Rows count={2} /></div>
    </div>
  );
}

function Metrics() {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[0, 1, 2, 3].map(i => (
        <div key={i} className="dx-card space-y-2.5 p-4">
          <i className={line + ' h-2.5 w-1/2'} />
          <i className={line + ' h-5 w-4/5'} />
        </div>
      ))}
    </div>
  );
}

function InboxDetail({ chat }: { chat: boolean }) {
  return (
    <div className="flex h-full flex-col bg-[#eef4f7]">
      <div className="flex items-center gap-3 bg-white px-5 py-3">
        <i className={line + ' size-9'} />
        <Lines short />
      </div>
      <div className="flex flex-col gap-5 p-5">
        {!chat && <div className="dx-card p-5"><Lines /></div>}
        {[0, 1, 2].map(i => (
          <div key={i} className={i === 1 ? 'dx-card w-1/2 self-end p-4' : 'dx-card w-2/3 p-4'}>
            <Lines short={i === 2} />
          </div>
        ))}
      </div>
      {chat && <div className="mt-auto bg-white p-3"><i className={line + ' h-11'} /></div>}
    </div>
  );
}

// Each route uses the same pieces for its lazy chunk and subsequent data read.
function Layout({ view, count }: { view: View; count?: number }) {
  switch (view) {
    case 'sites':
      return (
        <div className="space-y-4 p-1">
          <i className={line + ' my-2 h-5 w-20'} />
          <div className="dx-card p-4"><Lines /></div>
        </div>
      );
    case 'projects':
      return <ProjectOverview />;
    case 'erp':
      return (
        <div className="dx-card space-y-5 p-5">
          <Lines /><Toolbar /><Lines /><Toolbar /><Layout view="erp-data" />
        </div>
      );
    case 'erp-data':
      return (
        <div className="space-y-5">
          <i className={line + ' h-3 w-2/5'} />
          <div className="grid gap-5 xl:grid-cols-[6fr_7fr]">
            {[0, 1].map(i => (
              <div key={i} className="space-y-3">
                <i className={line + ' h-4 w-1/3'} /><Table />
              </div>
            ))}
          </div>
        </div>
      );
    case 'planning':
      return (
        <div className="space-y-6">
          <Toolbar />
          <div className="dx-card space-y-5 p-5"><Lines /><Lines short /><Toolbar /></div>
          <Layout view="lookahead" />
        </div>
      );
    case 'lookahead':
      return (
        <div className="space-y-6">
          <Toolbar /><Metrics />
          <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
            <div className={panel}><Rows count={5} /></div>
            <div className={panel}><Rows count={5} avatar /></div>
          </div>
        </div>
      );
    case 'portfolio':
      return <div className="space-y-4"><Lines short /><Table /></div>;
    case 'project-plan':
      return (
        <div className="space-y-4">
          <i className={line + ' h-5 w-36'} /><Lines short /><Metrics />
          <div className={panel}>
            {['10%', '23%', '32%', '48%', '57%'].map(offset => (
              <div key={offset} className="flex items-center gap-3 border-b border-[#e6edf2] p-4">
                <i className={line + ' h-3 w-1/4'} />
                <div className="flex-1"><i className={line + ' h-5 w-1/3'} style={{ marginLeft: offset }} /></div>
              </div>
            ))}
          </div>
        </div>
      );
    case 'decisions':
      return (
        <div className="space-y-4">
          <Toolbar />
          <div className="dx-card space-y-5 p-5"><Lines /><Toolbar /></div>
          <div className={panel}><Rows count={5} /></div>
        </div>
      );
    case 'decision':
    case 'assistant':
      return (
        <div className="space-y-6">
          <i className={line + ' h-4 w-1/2'} />
          <div className="grid gap-5 lg:grid-cols-2">
            {[0, 1].map(i => (
              <div key={i} className="dx-card space-y-5 p-5">
                <i className={line + ' h-5 w-3/5'} />
                {!i && <Lines />}
                <i className={line + ' h-24'} />
                <i className={line + ' h-11 w-2/5'} />
                {view === 'decision' && <Table count={3} />}
              </div>
            ))}
          </div>
        </div>
      );
    case 'automations':
      return (
        <div className="space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
            <Lines /><Toolbar />
          </div>
          <Toolbar />
          {[0, 1, 2, 3].map(i => (
            <div key={i} className="dx-card flex items-center gap-4 p-5">
              <i className={line + ' size-10'} />
              <div className="flex-1 space-y-3"><Lines short={i % 2 === 1} /><i className={line + ' h-4 w-1/4'} /></div>
              <i className={line + ' h-6 w-11 rounded-full'} />
            </div>
          ))}
        </div>
      );
    case 'users':
      return <div className="space-y-5"><Lines short /><Toolbar /><Table people /></div>;
    case 'contacts':
      return <div className={panel}><div className="px-4 pt-4"><Toolbar /></div><Layout view="contact-list" /></div>;
    case 'contact-list':
      return <><div className="flex h-11 items-center px-4"><i className={line + ' h-3 w-24'} /></div><Table people count={6} /></>;
    case 'whatsapp':
    case 'calls':
      return (
        <div className="flex h-full bg-white">
          <div className="w-full border-r border-[#cfdae1] lg:w-80">
            <div className="space-y-5 p-4"><Lines short /><i className={line + ' h-9'} /></div>
            <Rows count={7} avatar />
          </div>
          <div className="hidden flex-1 lg:block"><InboxDetail chat={view === 'whatsapp'} /></div>
        </div>
      );
    case 'chat-detail':
    case 'call-detail':
      return <InboxDetail chat={view === 'chat-detail'} />;
    case 'inbox-list':
      return <Rows count={count ?? 7} avatar />;
    case 'dispatches':
      return Array.from({ length: count ?? 2 }, (_, i) => (
        <div className="dx-card mb-2 space-y-3 p-4" key={i}>
          <i className={line + ' h-5 w-24'} /><Lines /><i className={line + ' h-3 w-1/3'} />
        </div>
      ));
    case 'answer':
      return <div className="dx-card space-y-3 p-4"><Lines /><i className={line + ' h-2.5 w-2/5'} /></div>;
    case 'rows':
      return <Rows count={count ?? 4} />;
    case 'table':
      return <Table count={count} />;
    case 'image':
      return <i className={line + ' aspect-video w-60 max-w-full'} />;
    case 'audio':
      return <i className={line + ' h-9 rounded-full'} />;
  }
}

export function ViewSkeleton({ view, count, label = 'Cargando vista…' }: {
  view: View; count?: number; label?: string;
}) {
  const region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const motion = gsap.matchMedia(region);
    motion.add('(prefers-reduced-motion: no-preference)', () => {
      if (view === 'projects') {
        gsap.from('[data-floor]', {
          y: -12, stagger: .065, duration: .48, ease: 'back.out(1.6)',
        });
      }
      // One moving highlight per region, independent of the number of rows.
      gsap.fromTo('[data-sweep]', { xPercent: -100 }, {
        xPercent: 100, ease: 'sine.inOut', duration: 1.45, repeat: -1, repeatDelay: .24,
      });
    });
    return () => motion.revert();
  }, [view]);

  const fullHeight = ['whatsapp', 'calls', 'chat-detail', 'call-detail'].includes(view);
  return (
    <div role="status" data-skeleton={view} className={'relative min-w-0 overflow-hidden' + (fullHeight ? ' h-full flex-1' : '')}>
      <span className="sr-only">{label}</span>
      <div ref={region} aria-hidden="true" className={fullHeight ? 'h-full' : undefined}>
        <Layout view={view} count={count} />
        <div data-sweep="" className="pointer-events-none absolute inset-0 bg-linear-to-r from-transparent via-white/65 to-transparent motion-reduce:hidden" />
      </div>
    </div>
  );
}
