import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { reveal } from './motion';
import './inbox.css';

// Only the list/detail step goes in history. Phone numbers, message drafts and
// call identifiers stay in the mounted panel, never in a URL or history entry.
export function useInboxDetail(selection: string) {
  const navigate = useNavigate();
  const { state, pathname } = useLocation();
  const detail = Boolean(selection && state?.inboxDetail);
  const pane = useRef<HTMLElement>(null);
  const source = useRef<HTMLButtonElement | null>(null);

  function open(button?: HTMLButtonElement) {
    // A call can finish after the user has already left the inbox.
    if (!pane.current || window.matchMedia('(min-width: 64rem)').matches) return;
    source.current = button ?? null;
    navigate(pathname, { state: { inboxDetail: true } });
  }

  useLayoutEffect(() => {
    if (detail) {
      pane.current?.querySelector<HTMLButtonElement>('.dx-inbox-back')?.focus({ preventScroll: true });
      return reveal(pane.current);
    }
    if (source.current) {
      source.current.focus({ preventScroll: true });
      source.current = null;
    }
  }, [detail]);

  return { detail, open, pane, back: () => navigate(-1) };
}
