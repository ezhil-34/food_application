import { useCallback, useEffect, useRef, useState } from 'react';

interface Recognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

const Recogniser = (window as unknown as Record<string, (new () => Recognition) | undefined>)[
  'SpeechRecognition' in window ? 'SpeechRecognition' : 'webkitSpeechRecognition'
];

export type SpokenLanguage = 'en-IN' | 'hi-IN';

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'Microphone access is blocked. Allow it in your browser to talk to Genie.',
  'no-speech': "I didn't hear anything. Try again.",
  network: 'Speech recognition needs an internet connection.',
};

/** Dictation through the browser. `onFinal` gets the finished sentence. */
export function useDictation(language: SpokenLanguage, onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [error, setError] = useState<string | null>(null);
  const active = useRef<Recognition | null>(null);
  const deliver = useRef(onFinal);
  deliver.current = onFinal;

  const stop = useCallback(() => active.current?.stop(), []);
  const start = useCallback(() => {
    if (!Recogniser) return;
    window.speechSynthesis?.cancel();
    const recognition = new Recogniser();
    recognition.lang = language;
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      const pieces = Array.from(results);
      const text = pieces.map((piece) => piece[0]!.transcript).join('');
      setHeard(text);
      if (pieces.at(-1)?.isFinal && text.trim()) {
        recognition.stop();
        deliver.current(text.trim());
      }
    };
    recognition.onerror = ({ error: code }) => setError(PROBLEMS[code] ?? 'Speech recognition stopped. Try again.');
    recognition.onend = () => {
      active.current = null;
      setListening(false);
      setHeard('');
    };
    active.current = recognition;
    setError(null);
    setListening(true);
    recognition.start();
  }, [language]);
  useEffect(() => stop, [stop]);

  return { supported: Boolean(Recogniser), listening, heard, error, start, stop };
}

export function speak(text: string, language: SpokenLanguage): void {
  if (!('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(text.replace(/₹\s?([\d,]+)/g, '$1 rupees'));
  utterance.lang = language;
  const voice = speechSynthesis.getVoices().find((candidate) => candidate.lang.replace('_', '-') === language);
  if (voice) utterance.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}
