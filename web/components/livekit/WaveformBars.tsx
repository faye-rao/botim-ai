'use client';
import { useState, useRef, useEffect } from 'react';
import { Box } from '@mantine/core';

export function WaveformBars({ audioLevel, isLoading }: { audioLevel: number; isLoading: boolean }) {
  const [phase, setPhase] = useState(0);
  const rafRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (isLoading) return;
    let p = 0;
    const tick = () => { p += 0.12; setPhase(p); rafRef.current = requestAnimationFrame(tick); };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [isLoading]);

  return (
    <Box style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 16 }}>
      {[...Array(7)].map((_, i) => (
        <Box key={i} style={{
          width: 3, borderRadius: 999, minHeight: 3,
          background: isLoading ? '#d1d5db' : '#f43f5e',
          height: isLoading ? 3 : `${3 + (Math.sin(phase + i * 0.9) * 0.5 + 0.5) * audioLevel * 13}px`,
        }} />
      ))}
    </Box>
  );
}
