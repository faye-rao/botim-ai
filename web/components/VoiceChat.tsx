'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { Box, Stack, Group, Text, Badge, Button, Paper, ScrollArea } from '@mantine/core';

type VoiceStatus = 'idle' | 'connecting' | 'connected' | 'speaking' | 'listening' | 'processing' | 'error';

interface VoiceChatProps {
  onBackToText?: () => void;
  sessionId?: string | null;
  onSessionIdChange?: (id: string | null) => void;
}

const getStatusBackground = (status: VoiceStatus): string => {
  switch (status) {
    case 'idle': return '#6b7280';
    case 'connecting': return '#eab308';
    case 'connected': return '#22c55e';
    case 'speaking': return '#3b82f6';
    case 'listening': return '#22c55e';
    case 'processing': return '#a855f7';
    case 'error': return '#ef4444';
    default: return '#6b7280';
  }
};

const getPingBorderColor = (status: VoiceStatus): string => {
  switch (status) {
    case 'speaking': return '#3b82f6';
    case 'processing': return '#a855f7';
    default: return '#22c55e';
  }
};

export default function VoiceChat({ onBackToText, sessionId, onSessionIdChange }: VoiceChatProps) {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [currentAgent, setCurrentAgent] = useState('Voice Gateway Agent');
  const [transcript, setTranscript] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const playbackContextRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const audioQueueRef = useRef<ArrayBuffer[]>([]);
  const isPlayingRef = useRef<boolean>(false);
  const isConnectedRef = useRef<boolean>(false);

  // Play queued audio
  const playNextAudio = useCallback(async () => {
    if (isPlayingRef.current || audioQueueRef.current.length === 0) {
      return;
    }

    const playbackContext = playbackContextRef.current;
    if (!playbackContext || playbackContext.state === 'closed') {
      return;
    }

    isPlayingRef.current = true;
    const audioData = audioQueueRef.current.shift()!;

    try {
      // Convert PCM16 to Float32
      const int16Array = new Int16Array(audioData);
      const float32Array = new Float32Array(int16Array.length);
      for (let i = 0; i < int16Array.length; i++) {
        float32Array[i] = int16Array[i] / 32768.0;
      }

      // Create audio buffer at 24kHz (Azure Realtime output rate)
      const audioBuffer = playbackContext.createBuffer(1, float32Array.length, 24000);
      audioBuffer.getChannelData(0).set(float32Array);

      const source = playbackContext.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(playbackContext.destination);

      source.onended = () => {
        isPlayingRef.current = false;
        if (audioQueueRef.current.length > 0) {
          playNextAudio();
        } else {
          setStatus(prev => prev === 'speaking' ? 'listening' : prev);
        }
      };

      setStatus('speaking');
      source.start();
    } catch (e) {
      console.error('Error playing audio:', e);
      isPlayingRef.current = false;
      playNextAudio();
    }
  }, []);

  const connectToVoice = async () => {
    try {
      setStatus('connecting');
      setError(null);
      setTranscript([]);
      audioQueueRef.current = [];

      // Create separate AudioContext for playback (avoids sample rate conflicts)
      console.log('Creating playback AudioContext...');
      const playbackContext = new AudioContext({ sampleRate: 24000 });
      playbackContextRef.current = playbackContext;

      // Create AudioContext for recording at 24kHz
      console.log('Creating recording AudioContext...');
      const audioContext = new AudioContext({ sampleRate: 24000 });
      audioContextRef.current = audioContext;

      // Resume contexts (needed for autoplay policy)
      await playbackContext.resume();
      await audioContext.resume();

      // Get microphone access
      console.log('Requesting microphone access...');
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        }
      });
      mediaStreamRef.current = mediaStream;
      console.log('Microphone connected');

      // Connect to backend WebSocket
      console.log('Connecting to backend WebSocket...');
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';
      let wsUrl = apiUrl.replace('http://', 'ws://').replace('https://', 'wss://') + '/voice/ws';
      if (sessionId) {
        wsUrl += `?session_id=${encodeURIComponent(sessionId)}`;
      }
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.binaryType = 'arraybuffer';

      ws.onopen = async () => {
        console.log('WebSocket connected');
        isConnectedRef.current = true;
        setStatus('connected');

        // Start audio capture using ScriptProcessorNode (simpler than AudioWorklet)
        const source = audioContext.createMediaStreamSource(mediaStream);
        sourceRef.current = source;

        // Use ScriptProcessorNode (deprecated but widely supported)
        const processor = audioContext.createScriptProcessor(4096, 1, 1);

        processor.onaudioprocess = (e) => {
          if (!isConnectedRef.current || ws.readyState !== WebSocket.OPEN) {
            return;
          }

          const inputData = e.inputBuffer.getChannelData(0);

          // Convert Float32 to Int16 (PCM16)
          const int16Array = new Int16Array(inputData.length);
          for (let i = 0; i < inputData.length; i++) {
            const s = Math.max(-1, Math.min(1, inputData[i]));
            int16Array[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
          }

          // Send as binary
          ws.send(int16Array.buffer);
        };

        source.connect(processor);
        // Connect to a silent destination to keep processing alive
        // but don't play back the microphone audio
        const gainNode = audioContext.createGain();
        gainNode.gain.value = 0;
        processor.connect(gainNode);
        gainNode.connect(audioContext.destination);

        console.log('Audio capture started');
        setStatus('listening');
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          // Binary audio data
          audioQueueRef.current.push(event.data);
          playNextAudio();
        } else {
          // JSON message
          try {
            const data = JSON.parse(event.data);
            handleBackendMessage(data);
          } catch (e) {
            console.error('Error parsing message:', e);
          }
        }
      };

      ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        setError('WebSocket connection error');
        setStatus('error');
      };

      ws.onclose = (event) => {
        console.log('WebSocket closed:', event.code, event.reason);
        isConnectedRef.current = false;
        if (status !== 'idle' && status !== 'error') {
          setStatus('idle');
        }
      };

    } catch (e) {
      console.error('Failed to connect:', e);
      setError(e instanceof Error ? e.message : 'Failed to connect');
      setStatus('error');
      disconnect();
    }
  };

  const handleBackendMessage = (data: any) => {
    console.log('Backend message:', data.type, data);

    switch (data.type) {
      case 'audio':
        // Base64 encoded audio
        if (data.data) {
          try {
            const binaryString = atob(data.data);
            const bytes = new Uint8Array(binaryString.length);
            for (let i = 0; i < binaryString.length; i++) {
              bytes[i] = binaryString.charCodeAt(i);
            }
            audioQueueRef.current.push(bytes.buffer);
            playNextAudio();
          } catch (e) {
            console.error('Error decoding audio:', e);
          }
        }
        break;

      case 'text':
        if (data.data) {
          setTranscript(prev => [...prev, `Agent: ${data.data}`]);
        }
        break;

      case 'user_transcript':
        if (data.data) {
          setTranscript(prev => [...prev, `You: ${data.data}`]);
        }
        break;

      case 'processing':
        setStatus('processing');
        break;

      case 'domain':
        if (data.data) {
          setCurrentAgent(`${data.data} Agent`);
        }
        break;

      case 'session_id':
        if (data.data && onSessionIdChange) {
          onSessionIdChange(data.data);
        }
        break;

      case 'error':
        console.error('Backend error:', data.message);
        setTranscript(prev => [...prev, `Error: ${data.message}`]);
        break;
    }
  };

  const disconnect = () => {
    console.log('Disconnecting...');
    isConnectedRef.current = false;

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    if (sourceRef.current) {
      sourceRef.current.disconnect();
      sourceRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(track => track.stop());
      mediaStreamRef.current = null;
    }

    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }

    if (playbackContextRef.current && playbackContextRef.current.state !== 'closed') {
      playbackContextRef.current.close();
      playbackContextRef.current = null;
    }

    audioQueueRef.current = [];
    isPlayingRef.current = false;
    setStatus('idle');
  };

  useEffect(() => {
    return () => {
      disconnect();
    };
  }, []);

  const getStatusText = (status: VoiceStatus) => {
    switch (status) {
      case 'idle': return 'Not Connected';
      case 'connecting': return 'Connecting...';
      case 'connected': return 'Connected';
      case 'speaking': return 'Agent Speaking';
      case 'listening': return 'Listening...';
      case 'processing': return 'Processing...';
      case 'error': return 'Error';
      default: return status;
    }
  };

  const getStatusIcon = (status: VoiceStatus) => {
    switch (status) {
      case 'speaking': return '🔊';
      case 'listening': return '🎤';
      case 'connecting': return '⏳';
      case 'processing': return '⚙️';
      case 'error': return '❌';
      default: return '🎙️';
    }
  };

  return (
    <Box style={{ display: 'flex', flexDirection: 'column', height: '100%', background: '#efeae2' }}>
      <Box style={{ flex: 1, overflow: 'hidden' }}>
        <Box style={{ maxWidth: '100%', margin: '0 auto', height: '100%', padding: 16 }}>
          <Stack align="center" justify="center" style={{ height: '100%' }} gap="lg">

            {/* Voice Indicator */}
            <Box style={{ position: 'relative' }}>
              <Box style={{
                width: 96,
                height: 96,
                borderRadius: '50%',
                background: getStatusBackground(status),
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 300ms',
                boxShadow: '0 10px 25px -5px rgba(0,0,0,0.25)',
              }}>
                <Text style={{ fontSize: 36 }}>{getStatusIcon(status)}</Text>
              </Box>
              {(status === 'listening' || status === 'speaking' || status === 'processing') && (
                <Box
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: '50%',
                    border: `4px solid ${getPingBorderColor(status)}`,
                    opacity: 0.3,
                  }}
                />
              )}
            </Box>

            {/* Status */}
            <Box style={{ textAlign: 'center' }}>
              <Text fw={600} size="xl" c="gray.9">
                {getStatusText(status)}
              </Text>
              <Text size="xs" c="gray.6" mt={4}>{currentAgent}</Text>
              {error && <Text size="xs" c="red.6" mt={4}>{error}</Text>}
            </Box>

            <Badge variant="outline" color="blue">
              Azure OpenAI Realtime + Unified Pipeline
            </Badge>

            {/* Controls */}
            <Group gap="md">
              {status === 'idle' || status === 'error' ? (
                <Button
                  onClick={connectToVoice}
                  size="lg"
                  color="blue"
                  style={{ paddingLeft: 32, paddingRight: 32 }}
                >
                  🎙️ Start Voice Chat
                </Button>
              ) : (
                <Button
                  onClick={disconnect}
                  size="lg"
                  color="red"
                  style={{ paddingLeft: 32, paddingRight: 32 }}
                >
                  ⏹️ End Call
                </Button>
              )}
              {onBackToText && (
                <Button
                  onClick={onBackToText}
                  size="lg"
                  variant="outline"
                  style={{ paddingLeft: 32, paddingRight: 32 }}
                >
                  💬 Back to Text
                </Button>
              )}
            </Group>

            {/* Instructions */}
            {status === 'idle' && (
              <Paper p="sm" radius="md" shadow="sm" style={{ textAlign: 'center', width: '100%' }}>
                <Text size="xs" fw={500} mb={4}>Voice chat through Unified Pipeline</Text>
                <Text size="xs" c="gray.5">Azure OpenAI Realtime → Same pipeline as text</Text>
              </Paper>
            )}

            {/* Transcript */}
            {transcript.length > 0 && (
              <Paper p="sm" radius="md" shadow="lg" style={{ width: '100%', maxHeight: 160 }}>
                <Text size="xs" fw={600} c="gray.7" mb={8}>Transcript:</Text>
                <ScrollArea style={{ maxHeight: 120 }}>
                  <Stack gap={4}>
                    {transcript.map((line, index) => (
                      <Text
                        key={index}
                        size="xs"
                        c={
                          line.startsWith('You:') ? 'blue.6' :
                          line.startsWith('Agent:') ? 'gray.6' :
                          line.startsWith('Error:') ? 'red.6' :
                          'violet.6'
                        }
                        fs={line.startsWith('You:') || line.startsWith('Agent:') || line.startsWith('Error:') ? undefined : 'italic'}
                      >
                        {line}
                      </Text>
                    ))}
                  </Stack>
                </ScrollArea>
              </Paper>
            )}

          </Stack>
        </Box>
      </Box>
    </Box>
  );
}
