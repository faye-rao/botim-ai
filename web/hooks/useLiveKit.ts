'use client';
import { useState, useRef, useEffect, useCallback } from 'react';

export function useLiveKit() {
  const [isRecording, setIsRecording] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [token, setToken] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const stop = useCallback(() => {
    setIsRecording(false);
    setIsConnecting(false);
    setAudioLevel(0);
    setToken(null);
    setServerUrl(null);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const start = useCallback(async (params: { userId: string; sessionId?: string | null; ticketId?: string }) => {
    setIsRecording(true);
    setIsConnecting(true);
    setRecordingTime(0);
    timerRef.current = setInterval(() => setRecordingTime((p) => p + 1), 1000);
    try {
      const qs = new URLSearchParams({ userId: params.userId });
      if (params.sessionId) qs.set('sessionId', params.sessionId);
      if (params.ticketId) qs.set('ticketId', params.ticketId);
      const res = await fetch(`/api/livekit/token?${qs}`);
      if (!res.ok) throw new Error(`Token fetch failed: ${res.status}`);
      const { serverUrl: url, participantToken } = await res.json();
      setServerUrl(url);
      setToken(participantToken);
    } catch (e) {
      console.error('LiveKit connection failed:', e);
      stop();
    } finally {
      setIsConnecting(false);
    }
  }, [stop]);

  useEffect(() => () => stop(), []);

  return { isRecording, isConnecting, recordingTime, audioLevel, setAudioLevel, token, serverUrl, start, stop };
}
