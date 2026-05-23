import { useEffect, useRef, useState } from "react";
import { Box, Button, Group, Loader, Stack, Text, TextInput } from "@mantine/core";
import type { SipCredentialsResponse } from "../pages/api/sip/credentials";

// ── Types ─────────────────────────────────────────────────────────────────────

type SipStatus =
  | "loading" // fetching credentials
  | "unconfigured" // env vars missing
  | "idle" // credentials ready, UA not started yet
  | "connecting" // WS connecting
  | "registering" // WS connected, REGISTER in flight
  | "registered" // ready for next call (UA kept alive)
  | "calling" // INVITE sent
  | "in-call" // call established
  | "ended" // call finished (brief, then → registered)
  | "error"; // unrecoverable — UA cleared, retry possible

type ConfiguredCreds = Extract<SipCredentialsResponse, { configured: true }>;
type LogEntry = { t: string; text: string; cls: "ok" | "err" | "info" };

export interface SipPhoneProps {
  onCallStart?: () => void;
  onCallEnd?: (durationMs: number) => void;
  onTranscript?: (role: "user" | "agent", text: string) => void;
  onTraceEvent?: (data: Record<string, unknown>) => void;
  sessionId?: string;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const STATUS_COLOR: Record<SipStatus, string> = {
  loading: "#86909C",
  unconfigured: "#86909C",
  idle: "#86909C",
  connecting: "#0091FF",
  registering: "#0091FF",
  registered: "#30D158",
  calling: "#0091FF",
  "in-call": "#30D158",
  ended: "#86909C",
  error: "#FF4245",
};

// FreeSWITCH is on a public IP — no STUN needed, avoids ICE gathering delay
const FALLBACK_ICE: RTCIceServer[] = [];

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

export default function SipPhone({ onCallStart, onCallEnd, onTranscript, onTraceEvent, sessionId }: SipPhoneProps) {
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
  const pendingCallRef = useRef(false); // auto-call once registration completes
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const callStartRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const levelTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const statsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const remoteCtxRef = useRef<AudioContext | null>(null);
  const remoteAnalyserRef = useRef<AnalyserNode | null>(null);
  const sseRef = useRef<EventSource | null>(null);

  function addLog(text: string, cls: LogEntry["cls"] = "info") {
    console.log(`[SipPhone][${cls}]`, text);
    setLog((prev) => [...prev.slice(-49), { t: fmtTime(), text, cls }]);
  }

  // ── On mount: only fetch credentials, no UA yet ───────────────────────────

  useEffect(() => {
    let cancelled = false;

    fetch("/api/v1/sip/credentials")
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
        setStatus("idle"); // ready, but UA not created yet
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

  // ── ICE pre-warm ─────────────────────────────────────────────────────────
  // Runs in background while SIP is registering so ICE candidates are ready
  // before ua.call() is invoked. Avoids blocking the call on STUN RTT.
  function warmupIce(iceServers: RTCIceServer[]) {
    if (!iceServers.length) return;
    try {
      const pc = new RTCPeerConnection({ iceServers });
      pc.createDataChannel("w");
      pc.createOffer()
        .then((o) => pc.setLocalDescription(o))
        .catch(() => {});
      const done = () => {
        try {
          pc.close();
        } catch {}
      };
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState === "complete") done();
      });
      setTimeout(done, 8000);
    } catch {}
  }

  // ── JsSIP UA init (called only on first click) ────────────────────────────

  function initUA(creds: ConfiguredCreds) {
    if (uaRef.current) return; // guard: already initialised

    // Start ICE warm-up in parallel with SIP registration so gathering is
    // done (or nearly done) by the time ua.call() fires.
    warmupIce(creds.iceServers);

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

      ua.on("connecting", () => {
        addLog("WS connecting…");
        setStatus("connecting");
      });
      ua.on("connected", () => {
        addLog("WS connected", "ok");
        setStatus("registering");
      });

      ua.on("disconnected", () => {
        if (uaRef.current !== ua) return;
        // Transient drop — let JsSIP auto-reconnect (timer already queued before
        // this event fires, so calling ua.stop() here races and often loses).
        // We only stop on registrationFailed (a true terminal error).
        addLog("WS disconnected, retrying…", "info");
        setStatus("connecting");
      });

      ua.on("registered", () => {
        addLog("SIP registered", "ok");
        setStatus("registered");
        if (pendingCallRef.current) {
          pendingCallRef.current = false;
          doCall(); // auto-call after registration
        }
      });

      ua.on("unregistered", () => {
        addLog("SIP unregistered");
        if (uaRef.current) setStatus("registering");
      });

      ua.on("registrationFailed", (e: any) => {
        if (uaRef.current !== ua) return;
        const msg = `Registration failed: ${e.cause ?? "unknown"}`;
        addLog(msg, "err");
        pendingCallRef.current = false;
        uaRef.current = null;
        try {
          ua.stop();
        } catch {} // stop ghost WS
        setStatus("idle");
        setErrorMsg(msg);
      });

      uaRef.current = ua;
      ua.start();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[SipPhone] UA init error:", err);
      uaRef.current = null;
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

  // ── SSE transcript ────────────────────────────────────────────────────────

  function openSSE(callId: string) {
    closeSSE();
    const params = new URLSearchParams({ sip_call_id: callId });
    if (sessionId) params.set("session_id", sessionId);
    const es = new EventSource(`/api/v1/sip/stream?${params}`);
    sseRef.current = es;

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data) as Record<string, unknown>;
        // Route trace events to parent first (node_end / graph / domain)
        onTraceEvent?.(data);
        const t = data.type as string | undefined;
        if (t === "request" && data.text) {
          addLog(`User: ${data.text}`, "info");
          onTranscript?.("user", data.text as string);
        } else if (t === "response" && data.text) {
          addLog(`Bot: ${data.text}`, "ok");
          onTranscript?.("agent", data.text as string);
        } else if (t === "end") {
          closeSSE();
        }
      } catch {}
    };

    es.onerror = () => {
      addLog("SSE disconnected", "err");
      closeSSE();
    };
    addLog("SSE connected, waiting for transcript…", "ok");
  }

  function closeSSE() {
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
    }
  }

  // ── Call control ──────────────────────────────────────────────────────────

  // Actual SIP call — only called when UA is already registered
  function doCall() {
    const creds = credsRef.current;
    const ua = uaRef.current;
    if (!creds || !ua) return;

    const domain = creds.sipUri.split("@")[1] ?? "";
    const ext = destExt.trim() || "9000";
    const dest = `sip:${ext}@${domain}`;

    const t0 = Date.now();
    const ms = () => `+${Date.now() - t0}ms`;

    setStatus("calling");
    setErrorMsg(null);
    addLog(`[${ms()}] Calling ${ext} → ${dest}`);
    console.log("[SipPhone] doCall start", { dest, iceServers: creds.iceServers });

    const iceServers = creds.iceServers?.length ? creds.iceServers : FALLBACK_ICE;
    addLog(`[${ms()}] ua.call() start ice=${JSON.stringify(iceServers)}`);

    const session = ua.call(dest, {
      mediaConstraints: { audio: true, video: false },
      pcConfig: { iceServers },
      rtcOfferConstraints: { offerToReceiveAudio: true },
    });
    addLog(`[${ms()}] session created`);
    sessionRef.current = session;

    const pc: RTCPeerConnection | undefined = session.connection;
    if (pc) {
      addLog(`[${ms()}] RTCPeerConnection obtained`);

      // Windows has many virtual NICs (Hyper-V/WSL/VPN); Chrome waits 40s for
      // STUN on each one. Once we have a srflx candidate the SDP is usable —
      // dispatch a synthetic null icecandidate 1s later to unblock JsSIP early.
      let iceDone = false;
      let srflxTimer: ReturnType<typeof setTimeout> | null = null;

      const forceIceComplete = () => {
        if (iceDone) return;
        iceDone = true;
        addLog(`[${ms()}] ICE fast-complete (srflx+1s, skip virtual NICs)`, "ok");
        console.log("[SipPhone] forcing ICE complete", ms());
        try {
          pc.dispatchEvent(new RTCPeerConnectionIceEvent("icecandidate", { candidate: null }));
        } catch {}
      };

      pc.addEventListener("icegatheringstatechange", () => {
        const s = pc.iceGatheringState;
        addLog(`[${ms()}] ICE gathering: ${s}`, s === "complete" ? "ok" : "info");
        if (s === "complete") {
          iceDone = true;
          if (srflxTimer) clearTimeout(srflxTimer);
        }
      });

      pc.addEventListener("icecandidate", (e: RTCPeerConnectionIceEvent) => {
        if (!e.candidate) {
          iceDone = true;
          if (srflxTimer) {
            clearTimeout(srflxTimer);
            srflxTimer = null;
          }
          addLog(`[${ms()}] ICE gathering complete`, "ok");
          console.log("[SipPhone] ICE gathering done", ms());
          return;
        }
        const ctype = e.candidate.type;
        addLog(`[${ms()}] candidate ${ctype}/${e.candidate.protocol}`, "info");
        // Start 1s timer on first srflx — enough grace for multi-server setups
        if (ctype === "srflx" && !srflxTimer && !iceDone) {
          srflxTimer = setTimeout(forceIceComplete, 1000);
        }
      });

      pc.addEventListener("track", (e: RTCTrackEvent) => {
        addLog(`[${ms()}] Remote audio track received`, "ok");
        const stream = e.streams?.[0] ?? new MediaStream([e.track]);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = stream;
          remoteAudioRef.current.play().catch(() => {});
        }
        startRemoteMeter(stream);
      });

      pc.addEventListener("iceconnectionstatechange", () => {
        const s = pc.iceConnectionState;
        addLog(`[${ms()}] ICE conn: ${s}`, s === "failed" ? "err" : "info");
      });
    } else {
      addLog(`[${ms()}] Warning: session.connection is null`, "err");
    }

    session.on("progress", () => {
      addLog(`[${ms()}] Ringing (180/183)`);
      console.log("[SipPhone] progress", ms());
    });
    session.on("accepted", () => {
      addLog(`[${ms()}] Accepted (200 OK)`, "ok");
      console.log("[SipPhone] accepted", ms());
    });

    session.on("confirmed", () => {
      callStartRef.current = Date.now();
      setStatus("in-call");
      addLog("Call established (ACK)", "ok");
      onCallStart?.();

      // JsSIP: session.id = call_id + from_tag (no separator)
      // Try _request.call_id first; fall back to stripping _from_tag from the end
      const req = (session as any)._request ?? (session as any).request;
      const fromTag: string = (session as any)._from_tag ?? "";
      const sipCallId: string =
        req?.call_id ||
        (fromTag && session.id.endsWith(fromTag) ? session.id.slice(0, -fromTag.length) : "") ||
        session.id;
      addLog(`SSE call_id: ${sipCallId}`, "info");
      openSSE(sipCallId);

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
      addLog(`Call failed: ${e.cause}`, "err");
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
      addLog(`Call ended · ${fmtDuration(durationMs)}`, "ok");
      closeSSE();
      cleanupAudio();
      onCallEnd?.(durationMs);
      sessionRef.current = null;
      setTimeout(() => setStatus("registered"), 2000);
    });
  }

  // Entry point — creates UA if needed, otherwise calls directly
  function startCall() {
    const creds = credsRef.current;
    if (!creds) return;

    if (!uaRef.current) {
      // First call: init UA, register, then auto-call via pendingCallRef
      pendingCallRef.current = true;
      initUA(creds);
    } else {
      // Already registered (subsequent call)
      doCall();
    }
  }

  function hangup() {
    addLog("Hang up");
    try {
      sessionRef.current?.terminate();
    } catch {}
  }

  function cleanup() {
    closeSSE();
    cleanupAudio();
    pendingCallRef.current = false;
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
          SIP not configured
        </Text>
        <Text size="xs" c="#86909C" style={{ fontFamily: "monospace", lineHeight: "20px", whiteSpace: "pre" }}>
          {`Set in .env.local:\nSIP_WS_SERVER=wss://host:7443\nSIP_DOMAIN=host\nSIP_USER=playground\nSIP_PASSWORD=secret\nSIP_DESTINATION=9000`}
        </Text>
      </Box>
    );
  }

  const statusLabel: Record<SipStatus, string> = {
    loading: "Loading…",
    unconfigured: "Not configured",
    idle: "Ready",
    connecting: "Connecting…",
    registering: "Registering…",
    registered: "Registered",
    calling: "Calling…",
    "in-call": fmtDuration(callMs),
    ended: `Ended · ${fmtDuration(callMs)}`,
    error: errorMsg ?? "Error",
  };

  const isInCall = status === "in-call";
  const isCalling = status === "calling";
  const isBusy = status === "connecting" || status === "registering";
  const canStart = status === "idle" || status === "registered" || status === "error";

  return (
    <Stack gap={8}>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio ref={remoteAudioRef} autoPlay style={{ display: "none" }} />

      {/* Audio level meters */}
      {isInCall && (
        <Stack gap={4}>
          <Group gap={8} align="center">
            <Text size="xs" c="#86909C" style={{ width: 52, textAlign: "right", flexShrink: 0 }}>
              Mic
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
              Remote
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

      {/* Status + controls */}
      <Group justify="center" gap={10} align="center">
        <Group gap={5} style={{ flexShrink: 0 }}>
          <Box w={8} h={8} style={{ borderRadius: "50%", background: STATUS_COLOR[status] }} />
          <Text size="xs" fw={500} style={{ color: STATUS_COLOR[status] }}>
            {statusLabel[status]}
          </Text>
          {(isBusy || isCalling) && <Loader size={10} />}
        </Group>

        {(status === "registered" || isInCall) && (
          <TextInput
            size="xs"
            placeholder="Extension"
            value={destExt}
            onChange={(e) => setDestExt(e.currentTarget.value)}
            disabled={isInCall}
            style={{ width: 90 }}
          />
        )}

        <Button
          radius="xl"
          color={isInCall || isCalling ? "red" : "blue"}
          variant={isInCall ? "filled" : "light"}
          onClick={isInCall || isCalling ? hangup : startCall}
          disabled={!canStart && !isInCall && !isCalling}
          loading={isBusy}
        >
          {isInCall ? "End SIP Call" : isCalling ? "Cancel" : "Start SIP Call"}
        </Button>
      </Group>

      {status === "error" && errorMsg && (
        <Text size="xs" c="red" ta="center" maw={300} style={{ alignSelf: "center" }}>
          {errorMsg}
        </Text>
      )}

      {log.length > 0 && (
        <Box p={6} style={{ background: "#1e1e1e", borderRadius: 4, maxHeight: 140, overflowY: "auto" }}>
          {log.map((entry, i) => (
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
