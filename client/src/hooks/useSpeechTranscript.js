import { useCallback, useEffect, useRef, useState } from 'react';

export function useSpeechTranscript({ socket, onToast }) {
  const [supported] = useState(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
  );
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState('zh-TW');
  const [localInterim, setLocalInterim] = useState('');

  const recognitionRef = useRef(null);
  const shouldKeepListeningRef = useRef(false);
  const langRef = useRef(lang);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const startListening = useCallback(() => {
    if (!supported) {
      onToast?.(
        '目前瀏覽器不支援內建語音辨識（建議使用 Chrome 或 Edge），您仍可錄音後上傳轉錄或手動新增逐字稿。',
        'error',
      );
      return false;
    }
    if (shouldKeepListeningRef.current) return true;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = langRef.current;

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const transcript = (res[0]?.transcript || '').trim();
        if (!transcript) continue;
        if (res.isFinal) {
          socket?.emit('transcript:add', {
            text: transcript,
            source: 'live',
            timestampMs: Date.now(),
          });
          socket?.emit('transcript:interim', { text: '' });
        } else {
          interim += transcript;
        }
      }
      setLocalInterim(interim);
      if (interim) {
        socket?.emit('transcript:interim', { text: interim });
      }
    };

    recognition.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        shouldKeepListeningRef.current = false;
        setListening(false);
        onToast?.('麥克風語音辨識權限被拒絕，請於瀏覽器網址列允許麥克風權限。', 'error');
      }
    };

    recognition.onend = () => {
      setLocalInterim('');
      socket?.emit('transcript:interim', { text: '' });
      if (shouldKeepListeningRef.current) {
        try {
          recognition.lang = langRef.current;
          recognition.start();
        } catch {
          shouldKeepListeningRef.current = false;
          setListening(false);
        }
      } else {
        setListening(false);
      }
    };

    try {
      shouldKeepListeningRef.current = true;
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      return true;
    } catch (err) {
      shouldKeepListeningRef.current = false;
      setListening(false);
      onToast?.(`啟動即時語音辨識失敗：${err.message}`, 'error');
      return false;
    }
  }, [supported, socket, onToast]);

  const stopListening = useCallback(() => {
    shouldKeepListeningRef.current = false;
    setListening(false);
    setLocalInterim('');
    socket?.emit('transcript:interim', { text: '' });
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
  }, [socket]);

  const toggleListening = useCallback(() => {
    if (listening) {
      stopListening();
    } else {
      startListening();
    }
  }, [listening, startListening, stopListening]);

  // Restart if language changes while listening
  useEffect(() => {
    if (listening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, [lang, listening]);

  useEffect(() => {
    return () => {
      shouldKeepListeningRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  return {
    supported,
    listening,
    lang,
    setLang,
    localInterim,
    startListening,
    stopListening,
    toggleListening,
  };
}
