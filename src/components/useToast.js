import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The short message of a page: `const [toast, notify] = useToast(2600);`
 * A newer message replaces the one before it and stays its full time.
 */
export default function useToast(ms) {
  const [toast, setToast] = useState('');
  const timerRef = useRef(0);

  const notify = useCallback((message) => {
    window.clearTimeout(timerRef.current);
    setToast(message);
    timerRef.current = window.setTimeout(() => setToast(''), ms);
  }, [ms]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return [toast, notify];
}
