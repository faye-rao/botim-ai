'use client';

import { useState, useRef, useCallback, Dispatch, SetStateAction } from 'react';
import { Box, Group, Text, TextInput, ActionIcon, UnstyledButton } from '@mantine/core';
import { LiveKitRoom, RoomAudioRenderer } from '@livekit/components-react';

import { sendMessageStream } from '@/lib/api';
import { Message } from '@/lib/types';
import { generateId } from '@/lib/utils';
import { TraceEvent } from './TracePanel';
import { Graph } from '@/app/page';
import { MessageList } from './chat/MessageList';
import { useLiveKit } from '@/hooks/useLiveKit';
import { DataListener } from './livekit/DataListener';
import { TranscriptionListener } from './livekit/TranscriptionListener';
import { AudioLevelMonitor } from './livekit/AudioLevelMonitor';
import { WaveformBars } from './livekit/WaveformBars';


const WELCOME_MESSAGE: Message = {
  id: generateId(),
  content: "Welcome to BOTIM AI! I'm here to help you track the real-time status of your remittance transactions, provide proactive updates, and quickly guide you through any delays or issues. If you have any questions or need assistance, just ask—I'm ready to help you resolve your queries and ensure a smooth experience!",
  type: 'agent',
  agent: 'Botim AI',
  timestamp: new Date(),
};

export const QUICK_ACTIONS = [
  { label: 'Scenario 1', message: 'What is the current exchange rate for sending money to India?', user_id: 'u1' },
  { label: 'Scenario 2', message: "I transferred some money a few days ago, but the receiver hasn't got it. What's going on?", user_id: 'u2' },
  { label: 'Scenario 3', message: 'I wrote the wrong name for my transfer to India yeterday. Can I change it?', user_id: 'u3' },
];

const formatRecordingTime = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

interface ChatProps {
  sessionId: string | null;
  onSessionIdChange: (id: string | null) => void;
  setConnected: Dispatch<SetStateAction<boolean>>;
  setEvents: Dispatch<SetStateAction<TraceEvent[]>>;
  setGraph: Dispatch<SetStateAction<Graph[]>>;
  initialUserId?: string;
}

export default function Chat({ sessionId, onSessionIdChange, setEvents, setConnected, setGraph, initialUserId }: ChatProps) {
  const [messages, setMessages] = useState<Message[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [userId, setUserId] = useState(initialUserId || 'u1');

  const streamCancelRef = useRef<(() => void) | null>(null);
  const voiceMsgIdRef = useRef<string | null>(null);

  const livekit = useLiveKit();

  const handleSendMessageStream = (messageText?: string, user_id?: string) => {
    const text = messageText || input.trim();
    if (!text || isLoading) return;
    if (user_id) setUserId(user_id);
    streamCancelRef.current?.();

    setMessages((prev) => [...prev, { id: generateId(), content: text, type: 'user', timestamp: new Date() }]);
    setInput('');
    setIsLoading(true);

    const agentMsgId = generateId();
    let agentMessageAdded = false;
    if (!sessionId) onSessionIdChange(agentMsgId);

    const cancel = sendMessageStream(text, sessionId || agentMsgId, user_id ?? userId, {
      onOpen: () => {
        setEvents((p) => [...p, { type: 'LangGraph_started', data: { message: text } }]);
        setConnected(true);
      },
      onGraph: (mermaid) => {
        setGraph((p) => [...p, { message: text, mermaid }]);
      },
      onToken: (chunk) => {
        if (!agentMessageAdded) {
          agentMessageAdded = true;
          setIsLoading(false);
          setMessages((prev) => [...prev, { id: agentMsgId, content: chunk, type: 'agent', agent: 'Botim AI', timestamp: new Date() }]);
        } else {
          setMessages((prev) => prev.map((m) => m.id === agentMsgId ? { ...m, content: m.content + chunk } : m));
        }
      },
      onNodeStart: (payload) => {
        setEvents((p) => [...p, { type: `${payload.node}_started`, data: { latency_ms: payload.duration_ms } }]);
      },
      onNodeEnd: (payload) => {
        setEvents((p) => [...p, { type: `${payload.node}_complete`, data: { latency_ms: payload.duration_ms, output: payload?.output } }]);
      },
      onDone: (payload) => {
        if (payload.session_id) onSessionIdChange(payload.session_id);
        if (!agentMessageAdded) {
          setIsLoading(false);
          setMessages((prev) => [...prev, { id: agentMsgId, content: payload.response, type: 'agent', agent: 'Botim AI', timestamp: new Date() }]);
        }
        setEvents((p) => [...p.slice(0, -1), { ...p.at(-1), data: { ...p.at(-1)?.data, message: payload.response, domain: payload.domain } }]);
        streamCancelRef.current = null;
        setConnected(false);
      },
      onError: (error) => {
        console.error('Stream error:', error);
        setIsLoading(false);
        if (!agentMessageAdded) {
          setMessages((prev) => [...prev, { id: agentMsgId, content: 'Sorry, I encountered an error. Please try again.', type: 'agent', agent: 'System', timestamp: new Date() }]);
        }
        streamCancelRef.current = null;
      },
      onDomain: (domain) => {
        setEvents((p) => [...p.slice(0, -1), { ...p.at(-1), data: { ...p.at(-1)?.data, domain } }]);
      },
      onClose: () => setConnected(false),
    });

    streamCancelRef.current = cancel;
  };

  const handleTranscription = useCallback((id: string, text: string, _isFinal: boolean, isAgent: boolean) => {
    const msgId = `voice_${id}`;

    if (!isAgent && _isFinal) {
      setEvents((p) => [...p, { type: 'LangGraph_started', data: { message: text } }]);
    }

    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.id === msgId);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = { ...updated[idx], content: text };
        return updated;
      }
      return [...prev, { id: msgId, content: text, type: isAgent ? 'agent' : 'user', agent: isAgent ? 'Botim AI' : undefined, timestamp: new Date() }];
    });
  }, []);

  const handleDataReceived = useCallback((data: any) => {
    switch (data.event) {
      case 'graph':
        setGraph((p) => [...p, { message: '', mermaid: data.mermaid }]);
        break;
      case 'token': {
        const chunk: string = data.text;
        if (!voiceMsgIdRef.current) {
          const id = generateId();
          voiceMsgIdRef.current = id;
          setMessages((prev) => [...prev, { id, content: chunk, type: 'agent', agent: 'Botim AI', timestamp: new Date() }]);
        } else {
          setMessages((prev) => prev.map((m) => m.id === voiceMsgIdRef.current ? { ...m, content: m.content + chunk } : m));
        }
        break;
      }
      case 'node_start':
        setEvents((p) => [...p, { type: `${data.node}_started`, data: { latency_ms: data.duration_ms } }]);
        break;
      case 'node_end':
        setEvents((p) => [...p, { type: `${data.node}_complete`, data: { latency_ms: data.duration_ms, output: data.output } }]);
        break;
      case 'done':
        if (data.session_id) onSessionIdChange(data.session_id);
        setEvents((p) => [...p.slice(0, -1), { ...p.at(-1), data: { ...p.at(-1)?.data, message: data.response, domain: data.domain } }]);
        voiceMsgIdRef.current = null;
        setConnected(false);
        break;
      case 'domain':
        setEvents((p) => [...p.slice(0, -1), { ...p.at(-1), data: { ...p.at(-1)?.data, domain: data.domain } }]);
        break;
    }
  }, [setGraph, setEvents, onSessionIdChange, setConnected]);

  const handleLiveKitStart = useCallback(
    () => {
      const agentMsgId = generateId();

      if (!sessionId) onSessionIdChange(agentMsgId);

      livekit.start({ userId, sessionId: sessionId || agentMsgId, ticketId: 't1' })
    },
    [sessionId, userId, onSessionIdChange, livekit.start],
  )

  return (
    <Box style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative', overflow: 'hidden', background: 'white' }}>

      <MessageList messages={messages} isLoading={isLoading} />

      {messages.length === 1 && (() => {
        const selectedAction = QUICK_ACTIONS.find(a => a.user_id === initialUserId);
        return (
        <Box style={{ padding: '0 12px 6px' }}>
              <UnstyledButton
              onClick={() => handleSendMessageStream(selectedAction?.message, selectedAction?.user_id)}
                disabled={isLoading}
              style={{ fontSize: 10, background: 'white', color: '#4b5563', padding: '6px 10px', borderRadius: 8, border: '1px solid #e5e7eb', opacity: isLoading ? 0.5 : 1, textAlign: 'left', width: '100%' }}
              >
              {selectedAction?.message}
              </UnstyledButton>
        </Box>
        )
      })()}

      <Box style={{ borderTop: '1px solid #e5e7eb', padding: '8px 12px', background: 'white' }}>
        {livekit.isRecording ? (
          <Group justify="space-between" align="center">
            <Group gap={10} align="center">
              <Box style={{ position: 'relative', width: 32, height: 32, flexShrink: 0 }}>
                <Box style={{ width: 32, height: 32, borderRadius: '50%', background: '#f43f5e', display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${1 + livekit.audioLevel * 0.3})`, transition: 'transform 100ms' }}>
                  <svg width="14" height="14" fill="white" viewBox="0 0 24 24">
                    <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
                    <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
                  </svg>
                </Box>
                {livekit.audioLevel > 0.05 && (
                  <Box style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: '2px solid #f43f5e', transform: `scale(${1.5 + livekit.audioLevel * 0.5})`, opacity: 0.4 * livekit.audioLevel, transition: 'all 100ms', pointerEvents: 'none' }} />
                )}
              </Box>
              <Box>
                <Text style={{ fontSize: 11, fontWeight: 600, color: '#374151', lineHeight: 1 }}>
                  {livekit.isConnecting ? 'Connecting...' : 'Listening'}
                </Text>
                <WaveformBars audioLevel={livekit.audioLevel} isLoading={livekit.isConnecting} />
              </Box>
            </Group>
            <Group gap={8} align="center">
              <Text style={{ fontSize: 12, fontFamily: 'monospace', fontWeight: 700, color: '#f43f5e' }}>
                {formatRecordingTime(livekit.recordingTime)}
              </Text>
              <ActionIcon radius="xl" size="sm" color="red" variant="light" onClick={livekit.stop}>
                <svg width="10" height="10" fill="currentColor" viewBox="0 0 24 24">
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
              </ActionIcon>
            </Group>
          </Group>
        ) : (
          <Group gap={6} align="center">
            <TextInput
              placeholder="Type a message..."
              radius="xl" size="xs" style={{ flex: 1 }}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendMessageStream(undefined, userId); } }}
              disabled={isLoading}
            />
            <ActionIcon radius="xl" size="md" color="gray" variant="light" onClick={handleLiveKitStart}>
              <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
                <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
              </svg>
            </ActionIcon>
            <ActionIcon
              radius="xl" size="md" color="violet" variant="filled"
              disabled={!input.trim() || isLoading}
              onClick={() => handleSendMessageStream(undefined, userId)}
            >
              <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
              </svg>
            </ActionIcon>
          </Group>
        )}
      </Box>

      {livekit.isRecording && livekit.token && livekit.serverUrl && (
        <LiveKitRoom
          serverUrl={livekit.serverUrl}
          token={livekit.token}
          audio={true} video={false} connect={true}
          onConnected={() => {
            // setEvents((p) => [...p, { type: 'LangGraph_started', data: {} }]);
            setConnected(true);
          }}
          onDisconnected={() => {
            setConnected(false);
            livekit.stop();
          }}
          style={{ display: 'none' }}
        >
          <RoomAudioRenderer />
          <AudioLevelMonitor onLevel={livekit.setAudioLevel} />
          <TranscriptionListener onSegment={handleTranscription} />
          <DataListener onData={handleDataReceived} />
        </LiveKitRoom>
      )}

    </Box>
  );
}
