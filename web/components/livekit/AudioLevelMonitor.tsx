'use client';
import { useEffect, useRef } from 'react';
import { useLocalParticipant } from '@livekit/components-react';

export function AudioLevelMonitor({ onLevel }: { onLevel: (v: number) => void }) {
  const { microphoneTrack } = useLocalParticipant();
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const mediaStreamTrack = microphoneTrack?.track?.mediaStreamTrack;
    if (!mediaStreamTrack) return;

    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(new MediaStream([mediaStreamTrack]));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(data);
      onLevel(data.reduce((a, b) => a + b, 0) / data.length / 255);
      rafRef.current = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      source.disconnect();
      ctx.close();
    };
  }, [microphoneTrack, onLevel]);

  return null;
}
