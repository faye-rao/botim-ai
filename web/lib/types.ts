/**
 * Type definitions for the Multi-Agent Customer Service System
 */

export interface Message {
  id: string;
  content: string;
  type: 'user' | 'agent';
  agent?: string;
  timestamp: Date;
}

export interface ChatResponse {
  response: string;
  agent: string;
  session_id: string;  // Session ID for conversation continuity
}

export interface ChatRequest {
  message: string;
  session_id?: string
}
export interface ChatStreamRequest {
  user_input: string;
  user_id: string;
  ticket_id: string;
  is_admin: boolean;
  session_id?: string;  // Optional: pass to continue conversation
}
