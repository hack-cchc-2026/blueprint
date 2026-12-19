import { useEffect, useRef, useState } from 'react';

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

// Dictation edits the draft. Only an explicit send can turn it into a command.
export function useDictation() {
  const active = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  function abort() {
    const previous = active.current;
    active.current = null;
    previous?.abort();
    setListening(false);
  }
  useEffect(
    () => () => {
      const previous = active.current;
      active.current = null;
      previous?.abort();
    },
    [],
  );

  function toggle(draft: string, change: (value: string) => void) {
    if (active.current) {
      active.current.stop();
      return;
    }
    const browser = window as SpeechWindow;
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Speech) {
      setError('Este navegador no permite dictar. Usa el micrófono del teclado o escribe tu solicitud.');
      return;
    }
    setError('');
    try {
      const recognition = new Speech();
      active.current = recognition;
      recognition.lang = 'es-CL';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.onresult = (event) => {
        if (recognition !== active.current) return;
        const words = Array.from(event.results, (r) => r[0].transcript);
        change([draft, ...words].join(' ').trim().slice(0, 2000));
      };
      recognition.onerror = (e) => {
        if (recognition !== active.current) return;
        setError(
          e.error === 'not-allowed'
            ? 'El navegador no tiene permiso para usar el micrófono.'
            : 'No pude escuchar la solicitud. Intenta dictarla de nuevo o escríbela.',
        );
      };
      recognition.onend = () => {
        if (recognition !== active.current) return;
        active.current = null;
        setListening(false);
      };
      recognition.start();
      setListening(true);
    } catch {
      abort();
      setError('No pude iniciar el dictado en este navegador.');
    }
  }
  return { listening, error, toggle, abort, reset: () => setError('') };
}
