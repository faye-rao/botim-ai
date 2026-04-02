'use client';

import { useState, useRef, useEffect, Dispatch, SetStateAction } from 'react';
import {
  Box,
  Stack,
  Group,
  Text,
  TextInput,
  ActionIcon,
  UnstyledButton,
  ScrollArea,
  Loader,
  Overlay,
  Paper,
} from '@mantine/core';
import { sendMessage, sendMessageStream } from '@/lib/api';
import { Message } from '@/lib/types';
import { generateId } from '@/lib/utils';
import { TraceEvent } from './TracePanel';
import { Graph } from '@/app/page';

const QUICK_ACTIONS = [
  { label: 'Scenario 1', message: 'What is the current exchange rate for sending money to India?', user_id: 'u1' },
  { label: 'Scenario 2', message: "I transferred some money a few days ago, but the receiver hasn't got it. What's going on?", user_id: 'u2' },
  { label: 'Scenario 3', message: 'I wrote the wrong name for my transfer to India yeterday. Can I change it?', user_id: 'u3' },
];

interface ChatProps {
  onVoiceClick: () => void;
  sessionId: string | null;
  onSessionIdChange: (id: string | null) => void;
  setConnected: Dispatch<SetStateAction<boolean>>
  setEvents: Dispatch<SetStateAction<TraceEvent[]>>
  setGraph: Dispatch<SetStateAction<Graph[]>>
}

export default function Chat({ onVoiceClick, sessionId, onSessionIdChange, setEvents, setConnected, setGraph }: ChatProps) {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: generateId(),
      content:
        "Welcome to BOTIM AI! I'm here to help you track the real-time status of your remittance transactions, provide proactive updates, and quickly guide you through any delays or issues. If you have any questions or need assistance, just ask—I'm ready to help you resolve your queries and ensure a smooth experience!",
      type: 'agent',
      agent: 'Botim AI',
      timestamp: new Date(),
    },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [currentAgent, setCurrentAgent] = useState('Botim AI');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [userId, setuserId] = useState("su")
  const scrollRef = useRef<HTMLDivElement>(null);
  const streamCancelRef = useRef<(() => void) | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioWorkletNodeRef = useRef<AudioWorkletNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const playbackContextRef = useRef<AudioContext | null>(null);
  const audioQueueRef = useRef<Int16Array[]>([]);
  const isPlayingRef = useRef<boolean>(false);
  const nextPlayTimeRef = useRef<number>(0);
  const thinkingSoundRef = useRef<OscillatorNode | null>(null);
  const thinkingGainRef = useRef<GainNode | null>(null);
  const isThinkingRef = useRef<boolean>(false);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSendMessage = async (messageText?: string) => {
    const text = messageText || input.trim();
    if (!text || isLoading) return;

    const userMessage: Message = {
      id: generateId(),
      content: text,
      type: 'user',
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);

    try {
      const response = await sendMessage(text, sessionId || undefined);

      if (response.session_id) {
        onSessionIdChange(response.session_id);
      }

      const agentMessage: Message = {
        id: generateId(),
        content: response.response,
        type: 'agent',
        agent: response.agent,
        timestamp: new Date(),
      };

      setMessages((prev) => [...prev, agentMessage]);
      setCurrentAgent(response.agent);
    } catch (error) {
      console.error('Error:', error);
      const errorMessage: Message = {
        id: generateId(),
        content: 'Sorry, I encountered an error. Please try again.',
        type: 'agent',
        agent: 'System',
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendMessageStream = (messageText?: string, user_id?: string) => {
    const text = messageText || input.trim();
    setuserId(user_id!)
    if (!text || isLoading) return;

    // Cancel any in-flight stream
    streamCancelRef.current?.();


    const userMessage: Message = {
      id: generateId(),
      content: text,
      type: 'user',
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);

    const agentMsgId = generateId();
    let agentMessageAdded = false;

    if (!sessionId) onSessionIdChange(agentMsgId);
    const cancel = sendMessageStream(text, sessionId || agentMsgId, user_id!, {
      onOpen: () => {
        setEvents(p => [...p, { type: `LangGraph_started`, data: { message: text } }])
        setConnected(true)
      },
      onGraph: (mermaid) => {
        setGraph(p => [...p, { message: text, mermaid }])
      },
      onToken: (chunkText) => {
        if (!agentMessageAdded) {
          agentMessageAdded = true;
          setIsLoading(false);
          setMessages((prev) => [
            ...prev,
            {
              id: agentMsgId,
              content: chunkText,
              type: 'agent',
              agent: currentAgent,
              timestamp: new Date(),
            },
          ]);
        } else {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === agentMsgId ? { ...m, content: m.content + chunkText } : m
            )
          );
        }
      },
      onNodeStart: (payload) => {
        setEvents(p => [...p, { type: `${payload.node}_started`, data: { latency_ms: payload.duration_ms } }])
      },
      onNodeEnd: (payload) => {
        setEvents(p => [...p, { type: `${payload.node}_complete`, data: { latency_ms: payload.duration_ms, output: payload?.output } }])
      },
      onDone: (payload) => {
        if (payload.session_id) onSessionIdChange(payload.session_id);
        // if (payload.domain) setCurrentAgent(payload.domain);
        // Blocked response (no chunks arrived)
        if (!agentMessageAdded) {
          setIsLoading(false);
          setMessages((prev) => [
            ...prev,
            {
              id: agentMsgId,
              content: payload.response,
              type: 'agent',
              agent: 'Botim AI',
              timestamp: new Date(),
            },
          ]);
        }
        setEvents(p => [...p.slice(0, -1), { ...p.at(-1), data: { ...p.at(-1)?.data, message: payload.response, domain: payload.domain }, }])
        streamCancelRef.current = null;
        setConnected(false)
      },
      onError: (error) => {
        console.error('Stream error:', error);
        setIsLoading(false);
        if (!agentMessageAdded) {
          setMessages((prev) => [
            ...prev,
            {
              id: agentMsgId,
              content: 'Sorry, I encountered an error. Please try again.',
              type: 'agent',
              agent: 'System',
              timestamp: new Date(),
            },
          ]);
        }
        streamCancelRef.current = null;
      },
      onDomain: (domain) => {
        setEvents(p => [...p.slice(0, -1), { ...p.at(-1), data: { ...p.at(-1)?.data, domain }, }])
      },
      onClose: () => {
        setConnected(false)
      }
    });

    streamCancelRef.current = cancel;
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessageStream(undefined, userId);
    }
  };

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  };

  const formatRecordingTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const startVoiceRecording = async () => {
    try {
      setIsRecording(true);
      setRecordingTime(0);
      setIsLoading(true);

      recordingTimerRef.current = setInterval(() => {
        setRecordingTime(prev => prev + 1);
      }, 1000);

      const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';
      let wsUrl = apiUrl.replace('http://', 'ws://').replace('https://', 'wss://') + '/voice/ws';
      if (sessionId) {
        wsUrl += `?session_id=${encodeURIComponent(sessionId)}`;
      }
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = async () => {
        console.log('Voice WebSocket connected');
        await startMicrophone();
        setIsLoading(false);
      };

      ws.onmessage = async (event) => {
        try {
          if (event.data instanceof ArrayBuffer || event.data instanceof Blob) {
            const arrayBuffer = event.data instanceof Blob
              ? await event.data.arrayBuffer()
              : event.data;
            const audioData = new Int16Array(arrayBuffer);
            playAudio(Array.from(audioData));
            return;
          }

          const data = JSON.parse(event.data);

          if (data.type === 'audio') {
            stopThinkingSound();
            const base64Data = data.data;
            const binaryString = atob(base64Data);
            const bytes = new Uint8Array(binaryString.length);
            for (let i = 0; i < binaryString.length; i++) {
              bytes[i] = binaryString.charCodeAt(i);
            }
            const int16Array = new Int16Array(bytes.buffer);
            playAudio(Array.from(int16Array));
          } else if (data.type === 'session_id') {
            if (data.data) {
              onSessionIdChange(data.data);
            }
          } else if (data.type === 'text') {
            const agentMessage: Message = {
              id: generateId(),
              content: data.data,
              type: 'agent',
              agent: currentAgent,
              timestamp: new Date(),
            };
            setMessages(prev => [...prev, agentMessage]);
          } else if (data.type === 'agent_change') {
            setCurrentAgent(data.agent);
          } else if (data.type === 'interrupt') {
            stopThinkingSound();
            stopAudioPlayback();
          } else if (data.type === 'processing_started') {
            startThinkingSound();
          }
        } catch (e) {
          console.error('Error parsing message:', e);
        }
      };

      ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        stopVoiceRecording();
      };

      ws.onclose = () => {
        stopVoiceRecording();
      };

    } catch (e) {
      console.error('Failed to start recording:', e);
      stopVoiceRecording();
    }
  };

  const startMicrophone = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        }
      });

      mediaStreamRef.current = stream;

      const audioContext = new AudioContext({ sampleRate: 16000 });
      audioContextRef.current = audioContext;

      const source = audioContext.createMediaStreamSource(stream);

      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;
      source.connect(analyser);

      monitorAudioLevel();

      await audioContext.audioWorklet.addModule('/audio-processor.js');
      const workletNode = new AudioWorkletNode(audioContext, 'audio-processor');
      audioWorkletNodeRef.current = workletNode;

      workletNode.port.onmessage = (event) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          const audioData = event.data as Int16Array;
          wsRef.current.send(audioData.buffer);
        }
      };

      source.connect(workletNode);

    } catch (e) {
      console.error('Microphone error:', e);
      stopVoiceRecording();
    }
  };

  const monitorAudioLevel = () => {
    if (!analyserRef.current) return;

    const analyser = analyserRef.current;
    const dataArray = new Uint8Array(analyser.frequencyBinCount);

    const updateLevel = () => {
      if (!analyserRef.current) return;

      analyser.getByteFrequencyData(dataArray);

      const sum = dataArray.reduce((a, b) => a + b, 0);
      const average = sum / dataArray.length;
      const normalized = average / 255;

      setAudioLevel(normalized);
      animationFrameRef.current = requestAnimationFrame(updateLevel);
    };

    updateLevel();
  };

  const stopVoiceRecording = () => {
    setIsRecording(false);
    setIsLoading(false);
    setAudioLevel(0);

    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }

    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(track => track.stop());
      mediaStreamRef.current = null;
    }

    if (audioWorkletNodeRef.current) {
      audioWorkletNodeRef.current.disconnect();
      audioWorkletNodeRef.current = null;
    }

    if (analyserRef.current) {
      analyserRef.current.disconnect();
      analyserRef.current = null;
    }

    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }

    if (playbackContextRef.current) {
      playbackContextRef.current.close();
      playbackContextRef.current = null;
    }
    nextPlayTimeRef.current = 0;
  };

  const getPlaybackContext = () => {
    if (!playbackContextRef.current || playbackContextRef.current.state === 'closed') {
      playbackContextRef.current = new AudioContext({ sampleRate: 24000 });
      nextPlayTimeRef.current = 0;
    }
    return playbackContextRef.current;
  };

  const stopAudioPlayback = () => {
    if (playbackContextRef.current && playbackContextRef.current.state !== 'closed') {
      playbackContextRef.current.close();
      playbackContextRef.current = null;
    }
    nextPlayTimeRef.current = 0;
    audioQueueRef.current = [];
    isPlayingRef.current = false;
  };

  const startThinkingSound = () => {
    if (isThinkingRef.current) return;

    try {
      const ctx = new AudioContext();

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.15, ctx.currentTime);
      masterGain.connect(ctx.destination);

      const frequencies = [261.63, 329.63, 392.00];
      const oscillators: OscillatorNode[] = [];

      frequencies.forEach((freq, index) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, ctx.currentTime);

        const pulseDuration = 1.5;
        const offset = index * 0.3;

        for (let i = 0; i < 15; i++) {
          const startTime = ctx.currentTime + offset + i * pulseDuration;
          gain.gain.setValueAtTime(0, startTime);
          gain.gain.linearRampToValueAtTime(0.3, startTime + 0.2);
          gain.gain.exponentialRampToValueAtTime(0.01, startTime + pulseDuration - 0.1);
        }

        osc.connect(gain);
        gain.connect(masterGain);
        osc.start();
        oscillators.push(osc);
      });

      thinkingSoundRef.current = oscillators[0];
      thinkingGainRef.current = masterGain;
      isThinkingRef.current = true;

      (thinkingSoundRef.current as any)._allOscillators = oscillators;
    } catch (e) {
      console.error('Error starting thinking sound:', e);
    }
  };

  const stopThinkingSound = () => {
    if (!isThinkingRef.current) return;

    try {
      if (thinkingSoundRef.current) {
        const allOscillators = (thinkingSoundRef.current as any)._allOscillators;
        if (allOscillators && Array.isArray(allOscillators)) {
          allOscillators.forEach((osc: OscillatorNode) => {
            try {
              osc.stop();
              osc.disconnect();
            } catch (e) { /* ignore */ }
          });
        } else {
          thinkingSoundRef.current.stop();
          thinkingSoundRef.current.disconnect();
        }
        thinkingSoundRef.current = null;
      }
      if (thinkingGainRef.current) {
        thinkingGainRef.current.disconnect();
        thinkingGainRef.current = null;
      }
      isThinkingRef.current = false;
    } catch (e) {
      console.error('Error stopping thinking sound:', e);
    }
  };

  const playAudio = async (audioData: number[]) => {
    try {
      const audioContext = getPlaybackContext();

      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }

      const audioBuffer = audioContext.createBuffer(1, audioData.length, 24000);
      const channelData = audioBuffer.getChannelData(0);

      for (let i = 0; i < audioData.length; i++) {
        channelData[i] = audioData[i] / 32768;
      }

      const source = audioContext.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(audioContext.destination);

      const startTime = Math.max(audioContext.currentTime, nextPlayTimeRef.current);
      source.start(startTime);
      nextPlayTimeRef.current = startTime + audioBuffer.duration;

    } catch (e) {
      console.error('Error playing audio:', e);
    }
  };

  const handleVoiceClick = () => {
    if (isRecording) {
      stopVoiceRecording();
    } else {
      startVoiceRecording();
    }
  };

  useEffect(() => {
    return () => {
      stopVoiceRecording();
    };
  }, []);

  return (
    <Box style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative', overflow: 'hidden', background: 'white' }}>

      {/* Messages Area */}
      <ScrollArea style={{ flex: 1 }}>
        <Box ref={scrollRef} style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {messages.map((message) => (
            <Box
              key={message.id}
              style={{ display: 'flex', justifyContent: message.type === 'user' ? 'flex-end' : 'flex-start' }}
            >
              {/* Agent Avatar */}
              {message.type === 'agent' && (
                <Box style={{ width: 24, height: 24, borderRadius: '50%', background: 'linear-gradient(135deg, #8b5cf6, #4f46e5)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginRight: 8 }}>
                  <svg width="12" height="12" fill="none" stroke="white" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                </Box>
              )}

              <Box style={{ maxWidth: '75%', display: 'flex', flexDirection: 'column', alignItems: message.type === 'user' ? 'flex-end' : 'flex-start' }}>
                {/* Agent name and timestamp */}
                {message.type === 'agent' && message.agent && (
                  <Group gap={6} mb={2}>
                    <Text size="xs" fw={500} style={{ fontSize: 10, color: '#374151' }}>
                      {message.agent}
                    </Text>
                    <Text style={{ fontSize: 10, color: '#9ca3af' }}>
                      {formatTime(message.timestamp)}
                    </Text>
                  </Group>
                )}

                {/* User timestamp */}
                {message.type === 'user' && (
                  <Group gap={6} mb={2} justify="flex-end">
                    <Text size="xs" fw={500} style={{ fontSize: 10, color: '#374151' }}>You</Text>
                    <Text style={{ fontSize: 10, color: '#9ca3af' }}>
                      {formatTime(message.timestamp)}
                    </Text>
                  </Group>
                )}

                {/* Message bubble */}
                {message.type === 'user' ? (
                  <Box style={{ padding: '8px 12px', borderRadius: 12, borderTopRightRadius: 2, background: '#f3f4f6', color: '#1f2937' }}>
                    <Text size="xs" style={{ lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                      {message.content}
                    </Text>
                  </Box>
                ) : (
                  <Box style={{ padding: '8px 12px', borderRadius: 12, borderTopLeftRadius: 2, background: '#f5f3ff', color: '#1f2937', border: '1px solid #ede9fe' }}>
                    <Text size="xs" style={{ lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                      {message.content}
                    </Text>
                  </Box>
                )}
              </Box>

              {/* User Avatar */}
              {message.type === 'user' && (
                <Box style={{ width: 24, height: 24, borderRadius: '50%', background: '#e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginLeft: 8 }}>
                  <svg width="12" height="12" fill="none" stroke="#4b5563" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                </Box>
              )}
            </Box>
          ))}

          {/* Loading indicator */}
          {isLoading && (
            <Box style={{ display: 'flex', justifyContent: 'flex-start' }}>
              <Box style={{ width: 24, height: 24, borderRadius: '50%', background: 'linear-gradient(135deg, #8b5cf6, #4f46e5)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginRight: 8 }}>
                <svg width="12" height="12" fill="none" stroke="white" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </Box>
              <Box style={{ padding: '8px 12px', borderRadius: 12, borderTopLeftRadius: 2, background: '#f5f3ff', border: '1px solid #ede9fe', display: 'flex', alignItems: 'center' }}>
                <Loader size="xs" color="violet" />
              </Box>
            </Box>
          )}
        </Box>
      </ScrollArea>

      {/* Quick Actions */}
      {messages.length === 1 && (
        <Box style={{ padding: '0 12px 6px' }}>
          <Group gap={6} wrap="wrap">
            {QUICK_ACTIONS.map((action) => (
              <UnstyledButton
                key={action.label}
                onClick={() => handleSendMessageStream(action.message, action.user_id)}
                disabled={isLoading}
                style={{ fontSize: 10, background: 'white', color: '#4b5563', padding: '4px 8px', borderRadius: 999, border: '1px solid #e5e7eb', opacity: isLoading ? 0.5 : 1 }}
              >
                {action.label}
              </UnstyledButton>
            ))}
          </Group>
        </Box>
      )}

      {/* Input Area */}
      <Box style={{ borderTop: '1px solid #e5e7eb', padding: '8px 12px', background: 'white' }}>
        <Group gap={6} align="center">
          {/* Input Field */}
          <TextInput
            placeholder="Type a message..."
            radius="xl"
            size="xs"
            style={{ flex: 1 }}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isLoading}
          />

          {/* Voice Button */}
          {/* <ActionIcon
            radius="xl"
            size="md"
            color={isRecording ? 'red' : 'gray'}
            variant={isRecording ? 'filled' : 'light'}
            onClick={handleVoiceClick}
          >
            {isRecording ? (
              <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            ) : (
              <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
                <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
              </svg>
            )}
          </ActionIcon> */}

          {/* Send Button */}
          <ActionIcon
            radius="xl"
            size="md"
            color="violet"
            variant="filled"
            disabled={!input.trim() || isLoading}
            onClick={() => handleSendMessageStream(undefined, userId)}
          >
            <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
            </svg>
          </ActionIcon>
        </Group>
      </Box>

      {/* Voice Recording Overlay */}
      {isRecording && (
        <Overlay opacity={0.5} color="#000" zIndex={50}>
          <Box style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
            <Paper p="xl" radius="xl" shadow="xl" style={{ width: '100%', maxWidth: 380, margin: '0 16px' }}>
              <Stack align="center" gap="md">
                {/* Recording Animation */}
                <Box style={{ position: 'relative' }}>
                  <Box
                    style={{
                      width: 64,
                      height: 64,
                      borderRadius: '50%',
                      background: '#f43f5e',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'transform 100ms',
                      transform: `scale(${1 + audioLevel * 0.4})`,
                    }}
                  >
                    <svg width="32" height="32" fill="white" viewBox="0 0 24 24">
                      <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
                      <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
                    </svg>
                  </Box>
                  <Box
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: '50%',
                      border: '4px solid #f43f5e',
                      transition: 'opacity 100ms',
                      transform: `scale(${1.3 + audioLevel * 0.5})`,
                      opacity: 0.6 * audioLevel,
                    }}
                  />
                </Box>

                {/* Status */}
                <Box style={{ textAlign: 'center' }}>
                  <Text size="sm" fw={500} style={{ color: '#374151' }}>
                    {isLoading ? 'Connecting...' : 'Listening...'}
                  </Text>
                  <Text style={{ fontSize: 24, fontFamily: 'monospace', fontWeight: 700, color: '#f43f5e', marginTop: 4 }}>
                    {formatRecordingTime(recordingTime)}
                  </Text>
                </Box>

                {/* Waveform */}
                {!isLoading && (
                  <Box style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, height: 32 }}>
                    {[...Array(5)].map((_, i) => {
                      const heightMultiplier = Math.sin((audioLevel * 10 + i) * 0.5) * 0.5 + 0.5;
                      return (
                        <Box
                          key={i}
                          style={{
                            width: 6,
                            background: '#f43f5e',
                            borderRadius: 999,
                            transition: 'height 100ms',
                            height: `${20 + heightMultiplier * audioLevel * 60}%`,
                          }}
                        />
                      );
                    })}
                  </Box>
                )}

                {/* Instructions */}
                <Text size="xs" style={{ color: '#9ca3af', textAlign: 'center' }}>
                  Speak naturally. AI responds when you pause.
                </Text>

                {/* Stop Button */}
                <UnstyledButton
                  onClick={stopVoiceRecording}
                  style={{ padding: '8px 24px', background: '#f43f5e', color: 'white', borderRadius: 999, fontSize: 14, fontWeight: 500 }}
                >
                  Stop Recording
                </UnstyledButton>
              </Stack>
            </Paper>
          </Box>
        </Overlay>
      )}
    </Box>
  );
}
