/**
 * API integration layer for communicating with the Python backend
 */

import { ChatRequest, ChatResponse, ChatStreamRequest } from './types';
import { SSE, SSEvent } from 'sse.js';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || '';

export async function sendMessage(message: string, sessionId?: string): Promise<ChatResponse> {
  const request: ChatRequest = { message };
  if (sessionId) {
    request.session_id = sessionId;
  }

  const response = await fetch(`${API_BASE_URL}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    throw new Error('Failed to send message');
  }

  return response.json();
}

export interface StreamStatus {
  step: string;
  status?: string;
  session_id?: string;
  domain?: string;
  time_ms?: number;
  layer1_enabled?: boolean;
  layer2_enabled?: boolean;
}

export interface StreamDonePayload {
  response: string;
  domain: string;
  intent: string;
  confidence: number;
  session_id: string;
  tools_used?: string[];
  blocked?: boolean;
  block_reason?: string;
  timing?: { orchestrator_ms: number; total_ms: number };
  trace_events?: number;
}

export interface StreamCallbacks {
  onStatus?: (status: StreamStatus) => void;
  onToken?: (text: string) => void;
  onDone?: (payload: StreamDonePayload) => void;
  onError?: (error: string, details?: string) => void;
  onNodeStart?: (payload: { node: string, duration_ms: number }) => void;
  onNodeEnd?: (node: { node: string, duration_ms: number, output?: string }) => void;
  onOpen?: () => void
  onClose?: () => void
  onGraph?: (mermaid: string) => void;
  onDomain?: (domain: string) => void;
}

/**
 * Streams a chat message via SSE using sse.js.
 *
 * Returns a cancel function — call it to close the connection.
 *
 * Usage:
 *   const cancel = sendMessageStream("Hello", "session-123", {
 *     onChunk: (text) => appendText(text),
 *     onDone:  (payload) => console.log("done", payload),
 *     onError: (err) => console.error(err),
 *   });
 *   // later: cancel();
 */
export function sendMessageStream(
  message: string,
  sessionId: string | undefined,
  user_id: string,
  callbacks: StreamCallbacks,
): () => void {
  const request: ChatStreamRequest = { user_input: message, user_id, ticket_id: "t1", is_admin: true };
  if (sessionId) request.session_id = sessionId;

  const source = new SSE(`${API_BASE_URL}/agent/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    payload: JSON.stringify(request),
  });

  const parseAndDispatch = (event: string, raw?: string) => {
    try {
      const payload = raw ? JSON.parse(raw) : undefined;
      if (event === 'status') {
        callbacks.onStatus?.(payload as StreamStatus);
      }
      else if (event === 'node_start') {
        callbacks.onNodeStart?.(payload);
      }
      else if (event === 'node_end') {
        callbacks.onNodeEnd?.(payload);
      }
      else if (event === 'token') {
        callbacks.onToken?.(payload.token as string);
      } else if (event === 'done') {
        callbacks.onDone?.(payload as StreamDonePayload);
        source.close();
      } else if (event === 'open') {
        callbacks.onOpen?.();
      }
      else if (event === 'graph') {
        callbacks.onGraph?.(payload.mermaid as string);
      }
      else if (event === 'error') {
        callbacks.onError?.(payload.error as string, payload.details as string);
      }
      else if (event === 'domain') {
        callbacks.onDomain?.(payload.domain as string);
      }
      else if (event === 'close') {
        callbacks.onClose?.();
      }
    } catch {
      // malformed JSON — skip frame
    }
  };

  source.close = () => parseAndDispatch('close')
  source.addEventListener('open', () => parseAndDispatch('open'))
  source.addEventListener('graph', (e: SSEvent) => parseAndDispatch('graph', e.data))
  source.addEventListener('node_start', (e: SSEvent) => parseAndDispatch('node_start', e.data));
  source.addEventListener('node_end', (e: SSEvent) => parseAndDispatch('node_end', e.data));
  source.addEventListener('status', (e: SSEvent) => parseAndDispatch('status', e.data));
  source.addEventListener('token', (e: SSEvent) => parseAndDispatch('token', e.data));
  source.addEventListener('done', (e: SSEvent) => parseAndDispatch('done', e.data));
  source.addEventListener('error', (e: SSEvent) => parseAndDispatch('error', e.data));
  source.addEventListener('domain', (e: SSEvent) => parseAndDispatch('domain', e.data));

  source.stream();

  return () => source.close();
}
