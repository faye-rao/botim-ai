import { useEffect, useRef, useState } from "react";
import { Box, Button, Group, Loader, Stack, Text, TextInput } from "@mantine/core";
import type { SipCredentialsResponse } from "../pages/api/sip/credentials";

// ── Types ─────────────────────────────────────────────────────────────────────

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
type LogEntry = { t: string; text: string; cls: "ok" | "err" | "info" };

export interface SipPhoneProps {
  onCallStart?: () => void;
  onCallEnd?: (durationMs: number) => void;
  onTranscription?: (text: string, isFinal: boolean, isAgent: boolean) => void;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const STATUS_COLOR: Record<SipStatus, string> = {
  loading: "#86909C",
  unconfigured: "#86909C",
  registering: "#0091FF",
  registered: "#30D158",
  calling: "#0091FF",
  "in-call": "#30D158",
  ended: "#86909C",
  error: "#FF4245",
};

const FALLBACK_ICE = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }];

// ── JsSIP loader ─────────────────────────────────────────────────────────────

function loadJsSIP(): any {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require("jssip");
  return mod?.default ?? mod;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtDuration(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function fmtTime() {
  return new Date().toLocaleTimeString();
}

function computeLevel(buf: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.min(100, Math.round(Math.sqrt(sum / buf.length) * 300));
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function SipPhone({ onCallStart, onCallEnd }: SipPhoneProps) {
  const [status, setStatus] = useState<SipStatus>("loading");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [callMs, setCallMs] = useState(0);
  const [destExt, setDestExt] = useState("9000");
  const [micLevel, setMicLevel] = useState(0);
  const [remoteLevel, setRemoteLevel] = useState(0);
  const [callStats, setCallStats] = useState("");
  const [log, setLog] = useState<LogEntry[]>([]);

  const credsRef = useRef<ConfiguredCreds | null>(null);
  const uaRef = useRef<any>(null);
  const sessionRef = useRef<any>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const callStartRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const levelTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const statsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const remoteCtxRef = useRef<AudioContext | null>(null);
  const remoteAnalyserRef = useRef<AnalyserNode | null>(null);

  function addLog(text: string, cls: LogEntry["cls"] = "info") {
    setLog((prev) => [...prev.slice(-29), { t: fmtTime(), text, cls }]);
  }

  // ── Fetch credentials & init UA on mount ─────────────────────────────────

  useEffect(() => {
    let cancelled = false;

    fetch("/api/sip/credentials")
      .then((r) => r.json() as Promise<SipCredentialsResponse>)
      .then((data) => {
        if (cancelled) return;
        if (!data.configured) {
          setStatus("unconfigured");
          return;
        }
        credsRef.current = data;
        const ext = data.destination.replace(/^sip:(\S+?)@.*$/, "$1");
        setDestExt(ext);
        initUA(data);
      })
      .catch(() => {
        if (!cancelled) {
          setStatus("error");
          setErrorMsg("Failed to load SIP config");
        }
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
      timerRef.current = setInterval(
        () => setCallMs(callStartRef.current ? Date.now() - callStartRef.current : 0),
        500
      );
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [status]);

  // ── JsSIP UA init ─────────────────────────────────────────────────────────

  function initUA(creds: ConfiguredCreds) {
    let JsSIP: any;
    try {
      JsSIP = loadJsSIP();
      if (!JsSIP?.UA || !JsSIP?.WebSocketInterface) {
        throw new Error(`Unexpected JsSIP shape: keys=${Object.keys(JsSIP ?? {}).join(",")}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[SipPhone] load error:", err);
      setStatus("error");
      setErrorMsg(`Load failed: ${msg}`);
      return;
    }

    try {
      JsSIP.debug?.disable?.("JsSIP:*");

      const socket = new JsSIP.WebSocketInterface(creds.wsServer);
      const ua = new JsSIP.UA({
        sockets: [socket],
        uri: creds.sipUri,
        password: creds.password,
        register: true,
        register_expires: 60,
        session_timers: false,
      });

      ua.on("connecting", () => addLog("WS 连接中…"));
      ua.on("connected", () => {
        addLog("WS 已连接", "ok");
        setStatus("registering");
      });
      ua.on("disconnected", () => {
        addLog("WS 断开", "err");
        setStatus("error");
        setErrorMsg("WebSocket disconnected");
      });
      ua.on("registered", () => {
        addLog("SIP 注册成功", "ok");
        setStatus("registered");
      });
      ua.on("unregistered", () => {
        addLog("SIP 已注销");
        if (uaRef.current) setStatus("registering");
      });
      ua.on("registrationFailed", (e: any) => {
        const msg = `注册失败: ${e.cause ?? "unknown"}`;
        addLog(msg, "err");
        setStatus("error");
        setErrorMsg(`Registration failed: ${e.cause ?? "unknown"}`);
      });

      uaRef.current = ua;
      setStatus("registering");
      ua.start();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[SipPhone] UA init error:", err);
      setStatus("error");
      setErrorMsg(`UA init failed: ${msg}`);
    }
  }

  // ── Audio meters ──────────────────────────────────────────────────────────

  function startMicMeter(stream: MediaStream) {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      micCtxRef.current = ctx;
      micAnalyserRef.current = analyser;
    } catch {}
  }

  function startRemoteMeter(stream: MediaStream) {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      remoteCtxRef.current = ctx;
      remoteAnalyserRef.current = analyser;
    } catch {}

    if (levelTimerRef.current) clearInterval(levelTimerRef.current);
    levelTimerRef.current = setInterval(() => {
      const buf = new Uint8Array(256);
      if (micAnalyserRef.current) {
        micAnalyserRef.current.getByteTimeDomainData(buf);
        setMicLevel(computeLevel(buf));
      }
      if (remoteAnalyserRef.current) {
        remoteAnalyserRef.current.getByteTimeDomainData(buf);
        setRemoteLevel(computeLevel(buf));
      }
    }, 100);
  }

  function startStatsLoop(pc: RTCPeerConnection) {
    if (statsTimerRef.current) clearInterval(statsTimerRef.current);
    statsTimerRef.current = setInterval(async () => {
      try {
        const stats = await pc.getStats();
        let inb: any = null,
          out: any = null;
        stats.forEach((r: any) => {
          if (r.type === "inbound-rtp" && r.kind === "audio") inb = r;
          if (r.type === "outbound-rtp" && r.kind === "audio") out = r;
        });
        setCallStats(
          `↑${out?.packetsSent ?? 0}pkt  ↓${inb?.packetsReceived ?? 0}pkt  ` +
            `jitter ${(inb?.jitter ?? 0).toFixed(3)}s  loss ${inb?.packetsLost ?? 0}`
        );
      } catch {}
    }, 2000);
  }

  function cleanupAudio() {
    if (levelTimerRef.current) {
      clearInterval(levelTimerRef.current);
      levelTimerRef.current = null;
    }
    if (statsTimerRef.current) {
      clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    if (micCtxRef.current) {
      micCtxRef.current.close();
      micCtxRef.current = null;
      micAnalyserRef.current = null;
    }
    if (remoteCtxRef.current) {
      remoteCtxRef.current.close();
      remoteCtxRef.current = null;
      remoteAnalyserRef.current = null;
    }
    setMicLevel(0);
    setRemoteLevel(0);
    setCallStats("");
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
  }

  // ── Call control ──────────────────────────────────────────────────────────

  function startCall() {
    const creds = credsRef.current;
    const ua = uaRef.current;
    if (!creds || !ua) return;

    const domain = creds.sipUri.split("@")[1] ?? "";
    const ext = destExt.trim() || "9000";
    const dest = `sip:${ext}@${domain}`;

    setStatus("calling");
    setErrorMsg(null);
    addLog(`呼叫 ${ext}`);

    const session = ua.call(dest, {
      mediaConstraints: { audio: true, video: false },
      pcConfig: { iceServers: creds.iceServers?.length ? creds.iceServers : FALLBACK_ICE },
      rtcOfferConstraints: { offerToReceiveAudio: true },
    });
    sessionRef.current = session;

    const pc: RTCPeerConnection | undefined = session.connection;

    if (pc) {
      pc.addEventListener("track", (e: RTCTrackEvent) => {
        addLog("收到远端音频 track", "ok");
        const stream = e.streams?.[0] ?? new MediaStream([e.track]);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = stream;
          remoteAudioRef.current.play().catch(() => {});
        }
        startRemoteMeter(stream);
      });
      pc.addEventListener("iceconnectionstatechange", () => {
        addLog(`ICE: ${pc.iceConnectionState}`, pc.iceConnectionState === "failed" ? "err" : "info");
      });
    }

    session.on("progress", () => addLog("呼叫进行中 (180/183)"));
    session.on("accepted", () => addLog("对端接受 (200 OK)", "ok"));

    session.on("confirmed", () => {
      callStartRef.current = Date.now();
      setStatus("in-call");
      addLog("通话已建立 (ACK)", "ok");
      onCallStart?.();

      // Start mic meter from sender track
      const activePc: RTCPeerConnection | undefined = session.connection;
      if (activePc) {
        for (const s of activePc.getSenders()) {
          if (s.track?.kind === "audio") {
            startMicMeter(new MediaStream([s.track]));
            break;
          }
        }
        startStatsLoop(activePc);
      }
    });

    session.on("failed", (e: any) => {
      addLog(`呼叫失败: ${e.cause}`, "err");
      setStatus("registered");
      setErrorMsg(`Call failed: ${e.cause ?? "unknown"}`);
      cleanupAudio();
      sessionRef.current = null;
    });

    session.on("ended", () => {
      const durationMs = callStartRef.current ? Date.now() - callStartRef.current : 0;
      callStartRef.current = null;
      setCallMs(durationMs);
      setStatus("ended");
      addLog(`通话结束 · ${fmtDuration(durationMs)}`, "ok");
      cleanupAudio();
      onCallEnd?.(durationMs);
      sessionRef.current = null;
      setTimeout(() => setStatus("registered"), 2000);
    });
  }

  function hangup() {
    addLog("主动挂断");
    try {
      sessionRef.current?.terminate();
    } catch {}
  }

  function cleanup() {
    cleanupAudio();
    if (timerRef.current) clearInterval(timerRef.current);
    try {
      sessionRef.current?.terminate();
    } catch {}
    try {
      uaRef.current?.stop();
    } catch {}
    uaRef.current = null;
    sessionRef.current = null;
  }

  // ── Render ────────────────────────────────────────────────────────────────

  if (status === "unconfigured") {
    return (
      <Box p={12} style={{ background: "#F7F8FA", borderRadius: 8, border: "1px solid #E5E6EB" }}>
        <Text size="sm" fw={500} c="#1D2129" mb={6}>
          SIP 未配置
        </Text>
        <Text size="xs" c="#86909C" style={{ fontFamily: "monospace", lineHeight: "20px", whiteSpace: "pre" }}>
          {`在 .env.local 中设置：\nSIP_WS_SERVER=wss://host:7443\nSIP_DOMAIN=host\nSIP_USER=playground\nSIP_PASSWORD=secret\nSIP_DESTINATION=9000`}
        </Text>
      </Box>
    );
  }

  const statusLabel: Record<SipStatus, string> = {
    loading: "加载中…",
    unconfigured: "未配置",
    registering: "注册中…",
    registered: "就绪",
    calling: "呼叫中…",
    "in-call": fmtDuration(callMs),
    ended: `通话结束 · ${fmtDuration(callMs)}`,
    error: errorMsg ?? "错误",
  };

  const isInCall = status === "in-call";
  const isCalling = status === "calling";

  return (
    <Stack gap={8}>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio ref={remoteAudioRef} autoPlay style={{ display: "none" }} />

      {/* Audio level meters — visible during call */}
      {isInCall && (
        <Stack gap={4}>
          <Group gap={8} align="center">
            <Text size="xs" c="#86909C" style={{ width: 52, textAlign: "right", flexShrink: 0 }}>
              麦克风
            </Text>
            <Box style={{ flex: 1, height: 6, background: "#E5E6EB", borderRadius: 3, overflow: "hidden" }}>
              <Box
                style={{
                  width: `${micLevel}%`,
                  height: "100%",
                  background: "linear-gradient(90deg,#4caf50,#ffeb3b,#f44336)",
                  transition: "width 0.1s",
                }}
              />
            </Box>
          </Group>
          <Group gap={8} align="center">
            <Text size="xs" c="#86909C" style={{ width: 52, textAlign: "right", flexShrink: 0 }}>
              远端
            </Text>
            <Box style={{ flex: 1, height: 6, background: "#E5E6EB", borderRadius: 3, overflow: "hidden" }}>
              <Box
                style={{
                  width: `${remoteLevel}%`,
                  height: "100%",
                  background: "linear-gradient(90deg,#4caf50,#ffeb3b,#f44336)",
                  transition: "width 0.1s",
                }}
              />
            </Box>
          </Group>
          {callStats && (
            <Text ta="center" c="#86909C" style={{ fontSize: 10, fontFamily: "monospace" }}>
              {callStats}
            </Text>
          )}
        </Stack>
      )}

      {/* Status + action button row */}
      <Group justify="center" gap={10} align="center">
        {/* Status indicator */}
        <Group gap={5} style={{ flexShrink: 0 }}>
          <Box w={8} h={8} style={{ borderRadius: "50%", background: STATUS_COLOR[status] }} />
          <Text size="xs" fw={500} style={{ color: STATUS_COLOR[status] }}>
            {statusLabel[status]}
          </Text>
          {(status === "registering" || status === "calling") && <Loader size={10} />}
        </Group>

        {/* Destination input — only when ready */}
        {(status === "registered" || status === "in-call") && (
          <TextInput
            size="xs"
            placeholder="分机号"
            value={destExt}
            onChange={(e) => setDestExt(e.currentTarget.value)}
            disabled={isInCall}
            style={{ width: 90 }}
          />
        )}

        {/* Main action button — styled to match Voice tab */}
        <Button
          radius="xl"
          color={isInCall || isCalling ? "red" : "blue"}
          variant={isInCall ? "filled" : "light"}
          onClick={isInCall || isCalling ? hangup : startCall}
          disabled={status !== "registered" && !isInCall && !isCalling}
        >
          {isInCall ? "End SIP Call" : isCalling ? "Cancel" : "Start SIP Call"}
        </Button>
      </Group>

      {status === "error" && errorMsg && (
        <Text size="xs" c="red" ta="center" maw={300} style={{ alignSelf: "center" }}>
          {errorMsg}
        </Text>
      )}

      {/* Compact log */}
      {log.length > 0 && (
        <Box p={6} style={{ background: "#1e1e1e", borderRadius: 4, maxHeight: 78, overflowY: "auto" }}>
          {log.slice(-6).map((entry, i) => (
            <Text
              key={i}
              style={{
                fontSize: 10,
                fontFamily: "monospace",
                lineHeight: "16px",
                color: entry.cls === "err" ? "#f48771" : entry.cls === "ok" ? "#b5cea8" : "#9cdcfe",
              }}
            >
              [{entry.t}] {entry.text}
            </Text>
          ))}
        </Box>
      )}
    </Stack>
  );
}
