import { useCallback, useEffect, useState } from 'react';

/** Loads data, ignoring answers that arrive after the inputs changed. Memoize `load`. */
export function useAsync<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setData(undefined);
    setError(undefined);
    load().then(
      (value) => current && setData(value),
      (reason: Error) => current && setError(reason.message),
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, error, reload };
}
