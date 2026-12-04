import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlcSim } from '../../engines/plc/sim';

/** Runs a PLC and its machine in real time, re-rendering after each tick. */
export function usePlcSim(make: () => PlcSim, deps: unknown[] = []) {
  const ref = useRef<PlcSim | null>(null);
  const [version, setVersion] = useState(0);
  if (ref.current === null) ref.current = make();
  const reset = useCallback(() => {
    ref.current = make();
    setVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    const id = window.setInterval(() => {
      ref.current!.step(50);
      setVersion((v) => v + 1);
    }, 50);
    return () => window.clearInterval(id);
  }, []);
  const apply = useCallback((fn: (s: PlcSim) => void) => {
    fn(ref.current!);
    setVersion((v) => v + 1);
  }, []);
  const replace = useCallback((s: PlcSim) => {
    ref.current = s;
    setVersion((v) => v + 1);
  }, []);
  return { sim: ref.current!, version, reset, apply, replace };
}
