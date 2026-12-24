import { ArrowUp, Mic, Square, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useDictation, type SpokenLanguage } from '../lib/speech';

interface Props {
  busy: boolean;
  language: SpokenLanguage;
  onLanguage: (language: SpokenLanguage) => void;
  aloud: boolean;
  onAloud: (aloud: boolean) => void;
  onSend: (text: string, spoken: boolean) => void;
}

export function Composer({ busy, language, onLanguage, aloud, onAloud, onSend }: Props) {
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const dictation = useDictation(language, (heard) => onSend(heard, true));
  useEffect(() => {
    if (!busy && window.matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, [busy]);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim() || busy) return;
        onSend(text.trim(), false);
        setText('');
      }}
    >
      <div
        className={`flex items-center gap-1.5 rounded-lg border-2 bg-paper p-1.5 focus-within:border-peacock ${dictation.listening ? 'border-chilli' : 'border-ink'}`}
      >
        {dictation.supported && (
          <button
            type="button"
            className={`grid size-11 shrink-0 place-items-center rounded-md ${dictation.listening ? 'bg-chilli text-paper' : 'hover:bg-marigold'}`}
            onClick={dictation.listening ? dictation.stop : dictation.start}
            disabled={busy}
            aria-label={dictation.listening ? 'Stop listening' : 'Speak your order'}
          >
            {dictation.listening ? <Square size={17} aria-hidden /> : <Mic size={20} aria-hidden />}
          </button>
        )}
        <input
          ref={input}
          value={dictation.listening ? dictation.heard : text}
          onChange={(event) => setText(event.target.value)}
          readOnly={dictation.listening}
          maxLength={1000}
          aria-label="Message to Genie"
          placeholder={dictation.listening ? 'Listening…' : 'A dish, a taste, a budget…'}
          className="min-w-0 grow bg-transparent px-2 pt-1 text-lg outline-none placeholder:text-ink-2"
          autoComplete="off"
          enterKeyHint="send"
        />
        <button
          type="submit"
          className="btn btn-ink size-11 shrink-0 p-0"
          disabled={busy || !text.trim()}
          aria-label="Send"
        >
          <ArrowUp size={21} aria-hidden />
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.95rem] text-ink-2">
        {dictation.supported && (
          <label className="inline-flex items-center gap-1.5">
            <span className="max-sm:sr-only">Speaking in</span>
            <select
              value={language}
              onChange={(event) => onLanguage(event.target.value as SpokenLanguage)}
              className="border-b-2 border-line bg-transparent text-ink"
            >
              <option value="en-IN">English or Hinglish</option>
              <option value="hi-IN">हिन्दी</option>
            </select>
          </label>
        )}
        <button
          type="button"
          aria-pressed={aloud}
          className="inline-flex items-center gap-1.5 hover:text-ink"
          onClick={() => onAloud(!aloud)}
        >
          {aloud ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />}
          {aloud ? 'Reading aloud' : 'Read aloud'}
        </button>
        {dictation.error && (
          <span role="alert" className="text-chilli">
            {dictation.error}
          </span>
        )}
      </div>
    </form>
  );
}
