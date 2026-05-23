import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Button, Group, Loader, Progress, Stack, Text } from "@mantine/core";
import { getVoiceGatewayConfig } from "../lib/voicegateway";

// ── Types ──────────────────────────────────────────────────────────────────────

type SessionStatus = "idle" | "connecting" | "active" | "error";

export interface VoiceGatewaySessionProps {
  mode: "voice" | "call";
  onTranscript?: (role: "user" | "bot", text: string) => void;
  onCallStart?: () => void;
  onCallEnd?: (durationMs: number) => void;
  sessionId?: string;
}

// ── Constants ──────────────────────────────────────────────────────────────────

const SAMPLE_RATE = 16000;
const SCRIPT_PROCESSOR_SIZE = 4096;

const STATUS_COLOR: Record<SessionStatus, string> = {
  idle: "#86909C",
  connecting: "#0091FF",
  active: "#30D158",
  error: "#FF4245",
};

const STATUS_LABEL: Record<SessionStatus, string> = {
  idle: "Ready",
  connecting: "Connecting…",
  active: "Connected — speak now",
  error: "Connection failed",
};

// ── Component ──────────────────────────────────────────────────────────────────

export default function VoiceGatewaySession({
  mode,
  onTranscript,
  onCallStart,
  onCallEnd,
  sessionId: _sessionId,
}: VoiceGatewaySessionProps) {
  const [status, setStatus] = useState<SessionStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [volumeLevel, setVolumeLevel] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextPlayTimeRef = useRef(0);
  const callStartRef = useRef<number | null>(null);
  const activeRef = useRef(false);

  const cleanup = useCallback(() => {
    activeRef.current = false;

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {}
      wsRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {}
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
    nextPlayTimeRef.current = 0;
    setVolumeLevel(0);
  }, []);

  // Unmount cleanup
  useEffect(
    () => () => {
      cleanup();
    },
    [cleanup]
  );

  const playPcmChunk = useCallback((int16: Int16Array) => {
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state === "closed") return;
    if (ctx.state === "suspended") ctx.resume();

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768.0;

    const buffer = ctx.createBuffer(1, float32.length, SAMPLE_RATE);
    buffer.getChannelData(0).set(float32);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    if (nextPlayTimeRef.current < now) nextPlayTimeRef.current = now + 0.05;
    src.start(nextPlayTimeRef.current);
    nextPlayTimeRef.current += buffer.duration;
  }, []);

  const startCapture = useCallback((ctx: AudioContext, stream: MediaStream, ws: WebSocket) => {
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(SCRIPT_PROCESSOR_SIZE, 1, 1);

    processor.onaudioprocess = (e) => {
      if (!activeRef.current || ws.readyState !== WebSocket.OPEN) return;

      const float32 = e.inputBuffer.getChannelData(0);

      // Volume meter
      let sum = 0;
      for (let i = 0; i < float32.length; i++) sum += float32[i] * float32[i];
      setVolumeLevel(Math.min(100, Math.sqrt(sum / float32.length) * 500));

      // Float32 → Int16 PCM
      const int16 = new Int16Array(float32.length);
      for (let i = 0; i < float32.length; i++) {
        const s = Math.max(-1, Math.min(1, float32[i]));
        int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      ws.send(int16.buffer);
    };

    source.connect(processor);
    processor.connect(ctx.destination);
    processorRef.current = processor;
  }, []);

  const startSession = async () => {
    setError(null);
    setStatus("connecting");

    try {
      const { wsUrl } = getVoiceGatewayConfig();

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: SAMPLE_RATE, channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      mediaStreamRef.current = stream;

      const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
      if (ctx.state === "suspended") await ctx.resume();
      audioCtxRef.current = ctx;
      nextPlayTimeRef.current = 0;

      const ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        activeRef.current = true;
        callStartRef.current = Date.now();
        setStatus("active");
        startCapture(ctx, stream, ws);
        onCallStart?.();
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer && event.data.byteLength > 0) {
          playPcmChunk(new Int16Array(event.data));
        } else if (event.data instanceof Blob) {
          event.data.arrayBuffer().then((ab) => {
            if (ab.byteLength > 0) playPcmChunk(new Int16Array(ab));
          });
        } else if (typeof event.data === "string") {
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === "transcript" && msg.text) {
              onTranscript?.(msg.role === "bot" ? "bot" : "user", msg.text);
            }
          } catch {}
        }
      };

      ws.onclose = () => {
        if (activeRef.current) stopSession();
      };

      ws.onerror = () => {
        setError("WebSocket connection failed — is voicegateway running?");
        setStatus("error");
        cleanup();
      };
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start session");
      setStatus("error");
      cleanup();
    }
  };

  const stopSession = useCallback(() => {
    const durationMs = callStartRef.current ? Date.now() - callStartRef.current : 0;
    callStartRef.current = null;
    cleanup();
    setStatus("idle");
    onCallEnd?.(durationMs);
  }, [cleanup, onCallEnd]);

  const isCall = mode === "call";
  const isActive = status === "active";

  return (
    <Stack gap={10}>
      {/* Status row */}
      <Group gap={6}>
        <Box
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: STATUS_COLOR[status],
            flexShrink: 0,
          }}
        />
        <Text size="xs" c="#86909C">
          {STATUS_LABEL[status]}
        </Text>
        {status === "connecting" && <Loader size="xs" type="dots" color="blue" />}
      </Group>

      {/* Volume bar — shown while active */}
      {isActive && <Progress value={volumeLevel} size="xs" color="green" style={{ transition: "none" }} />}

      {/* Error message */}
      {error && (
        <Text size="xs" c="red">
          {error}
        </Text>
      )}

      {/* Action button */}
      <Group justify="center">
        <Button
          radius="xl"
          color={isActive ? "red" : isCall ? "green" : "blue"}
          variant={isActive ? "filled" : "light"}
          onClick={isActive ? stopSession : startSession}
          disabled={status === "connecting"}
          leftSection={
            <span style={{ fontSize: 16 }}>{isCall ? (isActive ? "📵" : "📞") : isActive ? "🔴" : "🎙️"}</span>
          }
        >
          {isCall ? (isActive ? "End Call" : "Start Call") : isActive ? "Stop Voice Session" : "Start Voice Session"}
        </Button>
      </Group>
    </Stack>
  );
}
