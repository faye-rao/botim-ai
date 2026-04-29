import { useEffect, useRef, useState } from "react";
import { Box, Button, Group, Loader, Stack, Text } from "@mantine/core";
import type { SipCredentialsResponse } from "../pages/api/sip/credentials";

// ── Types ────────────────────────────────────────────────────────────────────

type SipStatus =
  | "loading"
  | "unconfigured"
  | "registering"
  | "registered"
  | "calling"
  | "in-call"
  | "ended"
  | "error";

type ConfiguredCreds = Extract<SipCredentialsResponse, { configured: true }>;

export interface SipPhoneProps {
  onCallStart?: () => void;
  onCallEnd?: (durationMs: number) => void;
  /** Stub for Phase 2 ESL bridge transcription events */
  onTranscription?: (text: string, isFinal: boolean, isAgent: boolean) => void;
}

// ── Constants ────────────────────────────────────────────────────────────────

const STATUS_COLOR: Record<SipStatus, string> = {
  loading:      "#86909C",
  unconfigured: "#86909C",
  registering:  "#0091FF",
  registered:   "#30D158",
  calling:      "#0091FF",
  "in-call":    "#30D158",
  ended:        "#86909C",
  error:        "#FF4245",
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmtDuration(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

// ── Component ────────────────────────────────────────────────────────────────

export default function SipPhone({ onCallStart, onCallEnd }: SipPhoneProps) {
  const [status, setStatus]         = useState<SipStatus>("loading");
  const [errorMsg, setErrorMsg]     = useState<string | null>(null);
  const [callMs, setCallMs]         = useState(0);

  const credsRef      = useRef<ConfiguredCreds | null>(null);
  const uaRef         = useRef<any>(null);
  const sessionRef    = useRef<any>(null);
  const remoteAudio   = useRef<HTMLAudioElement | null>(null);
  const callStartRef  = useRef<number | null>(null);
  const timerRef      = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── Fetch credentials & init UA on mount ──────────────────────────────────

  useEffect(() => {
    let cancelled = false;

    fetch("/api/sip/credentials")
      .then((r) => r.json() as Promise<SipCredentialsResponse>)
      .then((data) => {
        if (cancelled) return;
        if (!data.configured) { setStatus("unconfigured"); return; }
        credsRef.current = data;
        initUA(data);
      })
      .catch(() => {
        if (!cancelled) { setStatus("error"); setErrorMsg("Failed to load SIP config"); }
      });

    return () => {
      cancelled = true;
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Call duration ticker ──────────────────────────────────────────────────

  useEffect(() => {
    if (status === "in-call") {
      timerRef.current = setInterval(() => {
        setCallMs(callStartRef.current ? Date.now() - callStartRef.current : 0);
      }, 500);
    } else {
      if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [status]);

  // ── JsSIP UA init ─────────────────────────────────────────────────────────

  function initUA(creds: ConfiguredCreds) {
    import("jssip").then((mod) => {
      const JsSIP = mod.default ?? mod;
      (JsSIP as any).debug?.disable?.("JsSIP:*");

      const socket = new (JsSIP as any).WebSocketInterface(creds.wsServer);
      const ua = new (JsSIP as any).UA({
        sockets:   [socket],
        uri:       creds.sipUri,
        password:  creds.password,
        register:  true,
        register_expires: 60,
      });

      ua.on("connected",          () => setStatus("registering"));
      ua.on("disconnected",       () => { setStatus("error"); setErrorMsg("WebSocket disconnected"); });
      ua.on("registered",         () => setStatus("registered"));
      ua.on("unregistered",       () => { if (uaRef.current) setStatus("registering"); });
      ua.on("registrationFailed", (e: any) => {
        setStatus("error");
        setErrorMsg(`Registration failed: ${e.cause ?? "unknown"}`);
      });

      uaRef.current = ua;
      setStatus("registering");
      ua.start();
    }).catch(() => {
      setStatus("error");
      setErrorMsg("JsSIP failed to load");
    });
  }

  // ── Call control ──────────────────────────────────────────────────────────

  function startCall() {
    const creds = credsRef.current;
    const ua    = uaRef.current;
    if (!creds || !ua) return;

    setStatus("calling");
    setErrorMsg(null);

    const session = ua.call(creds.destination, {
      mediaConstraints:     { audio: true, video: false },
      pcConfig:             { iceServers: creds.iceServers },
      sessionTimersExpires: 120,
    });
    sessionRef.current = session;

    // Wire remote audio
    session.connection?.addEventListener("track", (e: RTCTrackEvent) => {
      if (e.streams?.[0] && remoteAudio.current) {
        remoteAudio.current.srcObject = e.streams[0];
        remoteAudio.current.play().catch(() => {});
      }
    });

    session.on("confirmed", () => {
      callStartRef.current = Date.now();
      setStatus("in-call");
      onCallStart?.();
    });

    session.on("failed", (e: any) => {
      setStatus("registered");
      setErrorMsg(`Call failed: ${e.cause ?? "unknown"}`);
      sessionRef.current = null;
    });

    session.on("ended", () => {
      const durationMs = callStartRef.current ? Date.now() - callStartRef.current : 0;
      callStartRef.current = null;
      setCallMs(durationMs);
      setStatus("ended");
      onCallEnd?.(durationMs);
      sessionRef.current = null;
      setTimeout(() => setStatus("registered"), 2000);
    });
  }

  function hangup() {
    try { sessionRef.current?.terminate(); } catch {}
  }

  function cleanup() {
    if (timerRef.current) clearInterval(timerRef.current);
    try { sessionRef.current?.terminate(); } catch {}
    try { uaRef.current?.stop(); } catch {}
    uaRef.current = null;
    sessionRef.current = null;
  }

  // ── Render ────────────────────────────────────────────────────────────────

  if (status === "unconfigured") {
    return (
      <Box p={12} style={{ background: "#F7F8FA", borderRadius: 8, border: "1px solid #E5E6EB" }}>
        <Text size="sm" fw={500} c="#1D2129" mb={6}>SIP 未配置</Text>
        <Text size="xs" c="#86909C" style={{ fontFamily: "monospace", lineHeight: "20px", whiteSpace: "pre" }}>
          {`在 .env.local 中设置：\nSIP_WS_SERVER=wss://host:7443\nSIP_DOMAIN=host\nSIP_USER=playground\nSIP_PASSWORD=secret\nSIP_DESTINATION=9000`}
        </Text>
      </Box>
    );
  }

  const statusLabel: Record<SipStatus, string> = {
    loading:      "加载中…",
    unconfigured: "未配置",
    registering:  "注册中…",
    registered:   "就绪",
    calling:      "呼叫中…",
    "in-call":    fmtDuration(callMs),
    ended:        `通话结束 · ${fmtDuration(callMs)}`,
    error:        errorMsg ?? "错误",
  };

  return (
    <Stack gap={10} align="center" py={10}>
      {/* Hidden audio element for remote stream */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio ref={remoteAudio} autoPlay style={{ display: "none" }} />

      {/* Status dot + label */}
      <Group gap={6}>
        <Box
          w={8} h={8}
          style={{ borderRadius: "50%", background: STATUS_COLOR[status], flexShrink: 0 }}
        />
        <Text size="xs" fw={500} style={{ color: STATUS_COLOR[status] }}>
          {statusLabel[status]}
        </Text>
        {(status === "registering" || status === "calling") && <Loader size={10} />}
      </Group>

      {/* Action button */}
      {status === "registered" && (
        <Button radius="xl" color="blue" variant="light" onClick={startCall}>
          SIP 通话
        </Button>
      )}
      {status === "calling" && (
        <Button radius="xl" color="red" variant="light" onClick={hangup}>
          取消
        </Button>
      )}
      {status === "in-call" && (
        <Button radius="xl" color="red" variant="filled" onClick={hangup}>
          挂断
        </Button>
      )}

      {status === "error" && errorMsg && (
        <Text size="xs" c="red" ta="center" maw={260}>{errorMsg}</Text>
      )}
    </Stack>
  );
}
