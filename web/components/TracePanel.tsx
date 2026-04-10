'use client';

import { useEffect, useState, useRef, useMemo, Dispatch, SetStateAction, RefObject } from 'react';
import {
  Box,
  Stack,
  Group,
  Text,
  Badge,
  UnstyledButton,
  Paper,
  SegmentedControl,
  ThemeIcon,
} from '@mantine/core';
import TraceFlow from './TraceFlow';
import { Graph } from '@/app/page';

export interface TraceEvent {
  timestamp?: string;
  channel?: 'text' | 'voice' | 'system' | 'pipeline';
  type?: string;
  data: Record<string, any>;
}

export interface TraceRun {
  id: string;
  userMessage: string;
  timestamp: string;
  events: TraceEvent[];
  totalDuration?: number;
  responseText?: string;
}

type ViewMode = 'timeline' | 'flow';

// Tailwind color → hex mapping
const DOT_COLOR_MAP: Record<string, string> = {
  'bg-emerald-500': '#10b981',
  'bg-violet-500': '#8b5cf6',
  'bg-blue-500': '#3b82f6',
  'bg-amber-500': '#f59e0b',
  'bg-amber-600': '#d97706',
  'bg-indigo-500': '#6366f1',
  'bg-indigo-600': '#4f46e5',
  'bg-cyan-500': '#06b6d4',
  'bg-cyan-600': '#0891b2',
  'bg-sky-500': '#0ea5e9',
  'bg-sky-600': '#0284c7',
  'bg-rose-400': '#fb7185',
  'bg-rose-500': '#f43f5e',
  'bg-orange-500': '#f97316',
  'bg-gray-400': '#9ca3af',
  'bg-purple-600': '#9333ea',
};

function resolveDotColor(twClass: string): string {
  return DOT_COLOR_MAP[twClass] ?? twClass;
}

const randomColor = () =>
  `#${Math.floor(Math.random() * 16777215).toString(16)}`;

interface EventGroup {
  key: string;
  isGroup: boolean;
  events: TraceEvent[];
}

function groupConsecutiveEvents(events: TraceEvent[]): EventGroup[] {
  const result: EventGroup[] = [];
  for (const event of events) {
    const type = event.type || '';
    const colonIdx = type.indexOf(':');
    if (colonIdx !== -1) {
      const groupKey = type.substring(0, colonIdx);
      const last = result[result.length - 1];
      if (last && last.isGroup && last.key === groupKey) {
        last.events.push(event);
        continue;
      }
      result.push({ key: groupKey, isGroup: true, events: [event] });
    } else {
      result.push({ key: type, isGroup: false, events: [event] });
    }
  }
  return result.map(g => ({ ...g, isGroup: g.isGroup && g.events.length > 1 }));
}

type Props = {
  events: TraceEvent[]
  sessionId: string | null
  connected: boolean
  graph: Graph[]
  handleClearTrace: () => void
}
export default function TracePanel({ events, sessionId, connected, graph, handleClearTrace }: Props) {
  // const [events, setEvents] = useState<TraceEvent[]>([]);
  // const [connected, setConnected] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('timeline');
  // const [sessionId, setSessionId] = useState<string | null>(null);
  const [collapsedRuns, setCollapsedRuns] = useState<Set<string>>(new Set());
  const bottomRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);


  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';
    const wsUrl = apiUrl.replace('http://', 'ws://').replace('https://', 'wss://') + '/trace/ws';

    const connect = () => {
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        // setConnected(true);
        // setSessionId(`r-${Math.random().toString(36).substring(2, 10)}-${Math.random().toString(36).substring(2, 6)}-${Date.now().toString(36)}`);
      };

      ws.onmessage = (event) => {
        try {
          const traceEvent = JSON.parse(event.data) as TraceEvent;
          if (traceEvent.type === 'ping') return;
        } catch (e) {
          console.error('Failed to parse trace event:', e);
        }
      };

      ws.onclose = () => {
        // setConnected(false);
        setTimeout(connect, 2000);
      };

      ws.onerror = (error) => {
        console.error('Trace WebSocket error:', error);
      };

      wsRef.current = ws;
    };

    // connect();

    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [events]);

  // Group events into runs - memoized to keep stable IDs
  const runs = useMemo((): TraceRun[] => {
    const result: TraceRun[] = [];
    let currentRun: TraceRun | null = null;
    let runCounter = 0;

    events.forEach((event, idx) => {
      if (event.type === 'request_received' || event.type === 'voice_request_received' || event.type === 'LangGraph_started') {
        if (currentRun) {
          result.push(currentRun);
        }
        const message = event.data.message || event.data.text || 'User request';
        runCounter++;
        currentRun = {
          id: `run-${runCounter}-${event.timestamp}`,
          userMessage: typeof message === 'string' ? message : JSON.stringify(message),
          timestamp: event?.timestamp!,
          events: [event],
        };
      } else if (currentRun) {
        currentRun.events.push(event);

        if (event.type === 'response_ready' || event.type === 'voice_response_ready') {
          const startTime = new Date(currentRun.timestamp).getTime();
          const endTime = new Date(event?.timestamp!).getTime();
          currentRun.totalDuration = endTime - startTime;
          currentRun.responseText = event.data.response || event.data.message || '';
        }
      } else {
        result.push({
          id: `standalone-${idx}-${event.timestamp}`,
          userMessage: event.data.message || 'System Event',
          timestamp: event?.timestamp!,
          events: [event],
        });
      }
    });

    if (currentRun) {
      result.push(currentRun);
    }

    return result;
  }, [events]);

  const toggleRun = (id: string) => {
    setCollapsedRuns((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const formatDuration = (ms: number | undefined) => {
    if (!ms) return '';
    if (ms < 1000) return `${ms.toFixed(0)}ms`;
    return `${(ms / 1000).toFixed(2)}s`;
  };

  const getEventDisplay = (event: TraceEvent) => {
    const displays: Record<string, { label: string; dotColor: string }> = {
      // Connection
      connected: { label: 'Connected', dotColor: 'bg-emerald-500' },

      //Lang Graph
      LangGraph_started: { label: 'Request Received', dotColor: 'bg-violet-500' },
      LangGraph_complete: { label: 'Response Ready', dotColor: 'bg-emerald-500' },

      // Request
      request_received: { label: 'Request Received', dotColor: 'bg-violet-500' },
      voice_request_received: { label: 'Voice Input', dotColor: 'bg-violet-500' },
      pipeline_started: { label: 'Pipeline Started', dotColor: 'bg-blue-500' },

      // Guardrails
      guardrails_started: { label: 'Guardrails Check', dotColor: 'bg-rose-400' },
      guardrails_complete: { label: 'Guardrails Passed', dotColor: 'bg-emerald-500' },
      guardrails_skipped: { label: 'Guardrails Disabled', dotColor: 'bg-gray-400' },
      guardrail_check: { label: 'Guardrail Check', dotColor: 'bg-rose-400' },
      guardrail_blocked: { label: 'Blocked', dotColor: 'bg-rose-600' },
      request_blocked: { label: 'Request Blocked', dotColor: 'bg-rose-600' },
      voice_request_blocked: { label: 'Voice Blocked', dotColor: 'bg-rose-600' },

      //route_after_guardrails
      route_after_guardrails_started: { label: "Route After Guardrails Started", dotColor: "bg-orange-500" },
      route_after_guardrails_complete: { label: "Route After Guardrails Complete", dotColor: "bg-emerald-500" },

      router_started: { label: 'Router Started', dotColor: 'bg-orange-500' },
      router_complete: { label: 'Router Complete', dotColor: 'bg-emerald-500' },

      route_after_intent_started: { label: 'Route After Intent Started', dotColor: 'bg-orange-500' },
      route_after_intent_complete: { label: 'Route After Intent Complete', dotColor: 'bg-emerald-500' },

      other_agent_route_started: { label: 'Other Agent Route Started', dotColor: 'bg-indigo-500' },
      other_agent_route_complete: { label: 'Other Agent Route Complete', dotColor: 'bg-indigo-600' },

      skill_resolver_started: { label: 'Skill Resolver Started', dotColor: 'bg-cyan-500' },
      skill_resolver_complete: { label: 'Skill Resolver Complete', dotColor: 'bg-cyan-600' },

      skill_execution_started: { label: 'Skill Execution Started', dotColor: 'bg-sky-500' },
      skill_execution_complete: { label: 'Skill Execution Complete', dotColor: 'bg-sky-600' },

      // Orchestrator (Agent-as-Tool)
      orchestrator_started: { label: 'Orchestrator Started', dotColor: 'bg-amber-500' },
      orchestrator_routing_started: { label: 'Routing Decision', dotColor: 'bg-orange-500' },
      routing_decision_complete: { label: 'LLM Routing Done', dotColor: 'bg-emerald-500' },
      orchestrator_routing_complete: { label: 'Routing Complete', dotColor: 'bg-emerald-500' },
      orchestrator_complete: { label: 'Orchestrator Done', dotColor: 'bg-emerald-500' },
      orchestrator_error: { label: 'Orchestrator Error', dotColor: 'bg-rose-500' },

      // Legacy intent classification (for backward compat)
      intent_classification_started: { label: 'Intent Classification', dotColor: 'bg-amber-500' },
      intent_classification_complete: { label: 'Intent Classified', dotColor: 'bg-emerald-500' },
      domain_routing: { label: 'Domain Routing', dotColor: 'bg-orange-500' },

      // Intent clarification
      intent_clarification_wait_started: { label: 'Intent Clarification', dotColor: 'bg-cyan-500' },
      intent_clarification_wait_complete: { label: 'Intent Clarified', dotColor: 'bg-cyan-600' },

      // Agent Execution (legacy)
      agent_execution_started: { label: 'Agent Executing', dotColor: 'bg-indigo-500' },
      agent_execution_complete: { label: 'Agent Complete', dotColor: 'bg-indigo-600' },

      // Terminate
      terminate_started: { label: 'Terminate', dotColor: 'bg-sky-500' },
      terminate_complete: { label: 'Terminated', dotColor: 'bg-sky-600' },

      // Agent Tool Execution (new - per agent)
      agent_tool_started: { label: 'Agent Started', dotColor: 'bg-indigo-500' },
      agent_tool_complete: { label: 'Agent Done', dotColor: 'bg-indigo-600' },

      // MCP Tool Calls (Remittance)
      mcp_tool_started: { label: 'MCP Tool Started', dotColor: 'bg-cyan-500' },
      mcp_tool_complete: { label: 'MCP Tool Complete', dotColor: 'bg-cyan-600' },
      mcp_tool_error: { label: 'MCP Tool Error', dotColor: 'bg-rose-500' },

      // Azure AI Search (FAQ)
      azure_search_started: { label: 'Azure Search Started', dotColor: 'bg-sky-500' },
      azure_search_complete: { label: 'Azure Search Complete', dotColor: 'bg-sky-600' },
      azure_search_error: { label: 'Azure Search Error', dotColor: 'bg-rose-500' },

      // Response
      response_ready: { label: 'Response Ready', dotColor: 'bg-emerald-500' },
      voice_response_ready: { label: 'Voice Response', dotColor: 'bg-emerald-500' },

      // Errors
      error: { label: 'Error', dotColor: 'bg-rose-500' },
      voice_error: { label: 'Voice Error', dotColor: 'bg-rose-500' },
    };
    return displays[event?.type!] || { label: event?.type?.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), dotColor: randomColor() };
  };

  // Get ALL agent names from run events (for multi-agent requests)
  const getAgentsFromRun = (run: TraceRun): string[] => {
    const agents = new Set<string>();

    for (const event of run.events) {
      // New per-agent events
      if (event.type === 'agent_tool_started' || event.type === 'agent_tool_complete') {
        if (event.data.agent) {
          agents.add(event.data.agent);
        }
      }
      // Legacy agent execution events
      if (event.type === 'agent_execution_started' || event.type === 'agent_execution_complete') {
        if (event.data.agent) {
          agents.add(event.data.agent);
        }
      }
    }

    // Fallback to domain if no agent events
    if (agents.size === 0) {
      for (const event of run.events) {
        if (event.data.domain && event.data.domain !== 'error' && event.data.domain !== 'unknown') {
          agents.add(`${event.data.domain.charAt(0).toUpperCase() + event.data.domain.slice(1)} Agent`);
        }
      }
    }

    return Array.from(agents);
  };

  // Legacy single agent getter (for backward compat)
  const getAgentFromRun = (run: TraceRun): string | null => {
    const agents = getAgentsFromRun(run);
    return agents.length > 0 ? agents[0] : null;
  };

  return (
    <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', background: '#f9fafb' }}>
      {/* Header */}
      <Box style={{ background: 'white', borderBottom: '1px solid #e5e7eb', padding: '8px 12px' }}>
        <Group justify="space-between" gap={0}>
          <Group gap={6}>
            <Text size="xs" c="dimmed" style={{ fontSize: 10 }}>Session</Text>
            <Text
              size="xs"
              c="dimmed"
              style={{ fontSize: 10, fontFamily: 'monospace', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {sessionId || '---'}
            </Text>
            <Box
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: connected ? '#10b981' : '#d1d5db',
                flexShrink: 0,
              }}
            />
          </Group>

          <SegmentedControl
            size="xs"
            value={viewMode}
            onChange={(v) => setViewMode(v as ViewMode)}
            data={[
              { label: 'Timeline', value: 'timeline' },
              { label: 'Flow', value: 'flow' },
            ]}
          />
        </Group>
      </Box>

      {/* Trace Content */}
      {viewMode == 'timeline' && (
        <Box style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
          {runs.length === 0 ? (
            <Box style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
              <Box
                style={{
                  width: 40,
                  height: 40,
                  background: 'white',
                  borderRadius: 8,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 8,
                  boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
                }}
              >
                <svg width="20" height="20" fill="none" stroke="#9ca3af" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </Box>
              <Text size="xs" fw={500} c="dimmed">No trace events yet</Text>
              <Text style={{ fontSize: 10 }} c="dimmed" mt={2}>Send a message to see the pipeline</Text>
            </Box>
          ) : (
            <Stack gap={8}>
              {runs.map((run) => {
                const isCollapsed = collapsedRuns.has(run.id);
                const agents = getAgentsFromRun(run);

                return (
                  <Paper key={run.id} withBorder radius="md" shadow="xs" style={{ overflow: 'hidden' }}>
                    {/* Run Header */}
                    <UnstyledButton
                      onClick={() => toggleRun(run.id)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px' }}
                    >
                      {/* Expand Arrow */}
                      <svg
                        width="12"
                        height="12"
                        fill="#9ca3af"
                        viewBox="0 0 20 20"
                        style={{
                          flexShrink: 0,
                          transition: 'transform 0.15s',
                          transform: !isCollapsed ? 'rotate(90deg)' : 'rotate(0deg)',
                        }}
                      >
                        <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                      </svg>

                      {/* Icon */}
                      <ThemeIcon size={16} radius="sm" color="violet" variant="light">
                        <svg width="10" height="10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                        </svg>
                      </ThemeIcon>

                      {/* Message */}
                      <Box style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          size="xs"
                          fw={500}
                          style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        >
                          {run.userMessage || 'System Event'}
                        </Text>
                      </Box>

                      {/* Agent Badges - show all agents for multi-agent requests */}
                      {agents.length > 0 && (
                        <Group gap={4} style={{ flexShrink: 0 }}>
                          {agents.map((agent, idx) => (
                            <Badge
                              key={idx}
                              size="xs"
                              variant="light"
                              color={
                                agent.includes('FAQ') ? 'cyan' :
                                  agent.includes('Remittance') ? 'cyan' :
                                    'indigo'
                              }
                            >
                              {agent.replace(' Agent', '')}
                            </Badge>
                          ))}
                        </Group>
                      )}

                      {/* Duration */}
                      {run.totalDuration !== undefined && run.totalDuration > 0 && (
                        <Badge variant="light" color="gray" size="xs" style={{ flexShrink: 0 }}>
                          {formatDuration(run.totalDuration)}
                        </Badge>
                      )}
                    </UnstyledButton>

                    {/* Expanded Content - Default visible */}
                    {!isCollapsed && (
                      <Box style={{ borderTop: '1px solid #f3f4f6' }}>
                        {/* Events */}
                        <Box style={{ paddingTop: 2, paddingBottom: 2 }}>
                          {groupConsecutiveEvents(run.events).map((group, gIdx, allGroups) => {
                            const isLast = gIdx === allGroups.length - 1;

                            if (!group.isGroup) {
                              const event = group.events[0];
                              const display = getEventDisplay(event);
                              const dotHex = resolveDotColor(display.dotColor);
                              const content = event.data.response || event.data.message || '';

                              return (
                                <Box key={gIdx} style={{ position: 'relative' }}>
                                  {!isLast && (
                                    <Box
                                      style={{
                                        position: 'absolute',
                                        left: 18,
                                        top: 16,
                                        bottom: 0,
                                        width: 1,
                                        background: '#e5e7eb',
                                      }}
                                    />
                                  )}
                                  <Box
                                    style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '4px 10px' }}
                                    onMouseEnter={(e) => (e.currentTarget.style.background = '#f9fafb')}
                                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                                  >
                                    <Box
                                      style={{
                                        width: 8,
                                        height: 8,
                                        borderRadius: '50%',
                                        background: dotHex,
                                        outline: '2px solid white',
                                        flexShrink: 0,
                                        marginTop: 2,
                                      }}
                                    />
                                    <Box style={{ flex: 1, minWidth: 0 }}>
                                      <Group gap={6} style={{ flexWrap: 'wrap' }}>
                                        <Text size="xs" fw={500} c="dark.3" style={{ fontSize: 11 }}>
                                          {display.label}
                                        </Text>
                                        {event.type === 'routing_decision_complete' && event.data.first_tool && (
                                          <Badge size="xs" variant="light" color="yellow">→ {event.data.first_tool}</Badge>
                                        )}
                                        {event.type === 'orchestrator_routing_complete' && event.data.agent_tool && (
                                          <Badge size="xs" variant="light" color="yellow">→ {event.data.agent_tool}</Badge>
                                        )}
                                        {(event.type === 'agent_execution_started' || event.type === 'agent_execution_complete') && event.data.agent && (
                                          <Badge size="xs" variant="light" color="indigo">{event.data.agent}</Badge>
                                        )}
                                        {(event.type === 'agent_tool_started' || event.type === 'agent_tool_complete') && event.data.agent && (
                                          <Badge size="xs" variant="light" color={event.data.agent.includes('FAQ') || event.data.agent.includes('Remittance') ? 'cyan' : 'indigo'}>
                                            {event.data.agent}
                                          </Badge>
                                        )}
                                        {(event.type === 'mcp_tool_started' || event.type === 'mcp_tool_complete' || event.type === 'mcp_tool_error') && event.data.tool && (
                                          <Badge size="xs" variant="light" color="cyan">{event.data.tool}</Badge>
                                        )}
                                        {event.type === 'azure_search_started' && event.data.query && (
                                          <Badge size="xs" variant="light" color="blue" style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            "{event.data.query.substring(0, 30)}{event.data.query.length > 30 ? '...' : ''}"
                                          </Badge>
                                        )}
                                        {event.type === 'azure_search_complete' && event.data.results_count !== undefined && (
                                          <Badge size="xs" variant="light" color="blue">{event.data.results_count} results</Badge>
                                        )}
                                        {event.type === 'domain_routing' && (event.data.routed_agent || event.data.domain) && (
                                          <Badge size="xs" variant="light" color="orange">→ {event.data.routed_agent || `${event.data.domain} Agent`}</Badge>
                                        )}
                                        {event.data.output && (
                                          <Badge size="xs" variant="light" color="yellow">{event.data.output}</Badge>
                                        )}
                                        {event.type === 'guardrails_complete' && event.data.result && (
                                          <Badge size="xs" variant="light" color={event.data.result === 'allowed' ? 'green' : 'red'}>{event.data.result}</Badge>
                                        )}
                                        {event.type === 'orchestrator_complete' && event.data.domain && (
                                          <Badge size="xs" variant="light" color="green">{event.data.domain}</Badge>
                                        )}
                                      </Group>
                                      {content && typeof content === 'string' && content.length > 0 && (
                                        <Text style={{ fontSize: 10, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical' } as any} c="dimmed" mt={2}>
                                          {content.substring(0, 80)}{content.length > 80 ? '...' : ''}
                                        </Text>
                                      )}
                                      {event.type === 'mcp_tool_complete' && event.data.timing_breakdown && (
                                        <Group gap={8} mt={2}>
                                          <Text style={{ fontSize: 8 }} c="dimmed">connect: {event.data.timing_breakdown.connect_ms}ms</Text>
                                          <Text style={{ fontSize: 8 }} c="dimmed">init: {event.data.timing_breakdown.init_ms}ms</Text>
                                          <Text style={{ fontSize: 8 }} c="dimmed">call: {event.data.timing_breakdown.call_ms}ms</Text>
                                        </Group>
                                      )}
                                      {(event.type === 'mcp_tool_error' || event.type === 'azure_search_error') && event.data.error && (
                                        <Text style={{ fontSize: 10 }} c="red" mt={2}>{event.data.error}</Text>
                                      )}
                                    </Box>
                                    {(event.data.latency_ms || event.data.time_ms) && (
                                      <Badge size="xs" variant="light" color="grape" style={{ flexShrink: 0, fontFamily: 'monospace' }}>
                                        ⏱ {formatDuration(event.data.latency_ms || event.data.time_ms)}
                                      </Badge>
                                    )}
                                  </Box>
                                </Box>
                              );
                            }

                            // Grouped events (type contains ':')
                            const groupLabel = group.key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
                            const groupDotHex = resolveDotColor(getEventDisplay(group.events[0]).dotColor);

                            return (
                              <Box key={gIdx} style={{ position: 'relative' }}>
                                {!isLast && (
                                  <Box
                                    style={{
                                      position: 'absolute',
                                      left: 18,
                                      top: 16,
                                      bottom: 0,
                                      width: 1,
                                      background: '#e5e7eb',
                                    }}
                                  />
                                )}
                                <Box
                                  style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '4px 10px' }}
                                  onMouseEnter={(e) => (e.currentTarget.style.background = '#f9fafb')}
                                  onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                                >
                                  <Box
                                    style={{
                                      width: 8,
                                      height: 8,
                                      borderRadius: '50%',
                                      background: groupDotHex,
                                      outline: '2px solid white',
                                      flexShrink: 0,
                                      marginTop: 6,
                                    }}
                                  />
                                  <Box style={{ flex: 1, minWidth: 0 }}>
                                    <Text size="xs" fw={500} c="dark.4" style={{ fontSize: 11 }}>
                                      {groupLabel}
                                    </Text>
                                    {group.events.map((event, eIdx) => {
                                      const suffix = (event.type || '').substring((event.type || '').indexOf(':') + 1)?.replace(/_/g, ' ')?.replace(/\b\w/g, c => c.toUpperCase());
                                      const dotHex = resolveDotColor(getEventDisplay(event).dotColor);
                                      const content = event.data.response || event.data.message || '';
                                      return (
                                        <Box key={eIdx} style={{ display: 'flex', alignItems: 'flex-start', gap: 5, paddingLeft: 4, marginTop: 3 }}>
                                          <Box style={{ width: 6, height: 6, borderRadius: '50%', background: dotHex, flexShrink: 0, marginTop: 3 }} />
                                          <Box style={{ flex: 1, minWidth: 0 }}>
                                            <Group gap={5} style={{ flexWrap: 'wrap' }}>
                                              <Text size="xs" c="dark.3" style={{ fontSize: 10 }}>
                                                {suffix}
                                              </Text>
                                              {event.data.tool && <Badge size="xs" variant="light" color="cyan">{event.data.tool}</Badge>}
                                              {event.data.agent && (
                                                <Badge size="xs" variant="light" color={event.data.agent.includes('FAQ') || event.data.agent.includes('Remittance') ? 'cyan' : 'indigo'}>
                                                  {event.data.agent}
                                                </Badge>
                                              )}
                                              {event.data.query && (
                                                <Badge size="xs" variant="light" color="blue" style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                  "{event.data.query.substring(0, 30)}{event.data.query.length > 30 ? '...' : ''}"
                                                </Badge>
                                              )}
                                              {event.data.results_count !== undefined && (
                                                <Badge size="xs" variant="light" color="blue">{event.data.results_count} results</Badge>
                                              )}
                                              {event.data.result && (
                                                <Badge size="xs" variant="light" color={event.data.result === 'allowed' ? 'green' : 'red'}>{event.data.result}</Badge>
                                              )}
                                              {event.data.output && <Badge size="xs" variant="light" color="yellow">{event.data.output}</Badge>}
                                            </Group>
                                            {event.data.timing_breakdown && (
                                              <Group gap={8} mt={1}>
                                                <Text style={{ fontSize: 8 }} c="dimmed">connect: {event.data.timing_breakdown.connect_ms}ms</Text>
                                                <Text style={{ fontSize: 8 }} c="dimmed">init: {event.data.timing_breakdown.init_ms}ms</Text>
                                                <Text style={{ fontSize: 8 }} c="dimmed">call: {event.data.timing_breakdown.call_ms}ms</Text>
                                              </Group>
                                            )}
                                            {event.data.error && <Text style={{ fontSize: 10 }} c="red" mt={1}>{event.data.error}</Text>}
                                            {content && typeof content === 'string' && content.length > 0 && (
                                              <Text style={{ fontSize: 10, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical' } as any} c="dimmed">
                                                {content.substring(0, 80)}{content.length > 80 ? '...' : ''}
                                              </Text>
                                            )}
                                          </Box>
                                          {(event.data.latency_ms || event.data.time_ms) && (
                                            <Badge size="xs" variant="light" color="grape" style={{ flexShrink: 0, fontFamily: 'monospace' }}>
                                              ⏱ {formatDuration(event.data.latency_ms || event.data.time_ms)}
                                            </Badge>
                                          )}
                                        </Box>
                                      );
                                    })}
                                  </Box>
                                </Box>
                              </Box>
                            );
                          })}
                        </Box>

                        {/* Response Summary */}
                        {run.responseText && (
                          <Box
                            style={{
                              margin: '0 10px 6px',
                              padding: 6,
                              background: '#ecfdf5',
                              borderRadius: 4,
                              border: '1px solid #d1fae5',
                            }}
                          >
                            <Group gap={6} align="flex-start">
                              <svg width="12" height="12" fill="none" stroke="#059669" viewBox="0 0 24 24" style={{ flexShrink: 0, marginTop: 1 }}>
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                              </svg>
                              <Text
                                style={{ fontSize: 10, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical' } as any}
                                c="green.8"
                              >
                                {run.responseText.substring(0, 100)}{run.responseText.length > 100 ? '...' : ''}
                              </Text>
                            </Group>
                          </Box>
                        )}
                      </Box>
                    )}
                  </Paper>
                );
              })}
              <div ref={bottomRef} />
            </Stack>
          )}
        </Box>
      )}


      {/* Flow View */}
      {viewMode === 'flow' && (
        <Box flex={1} style={{ overflowY: 'auto' }} >
          <TraceFlow graph={graph} />
        </Box>
      )}

      {/* Footer */}
      <Box style={{ background: 'white', borderTop: '1px solid #e5e7eb', padding: '6px 12px' }}>
        <Group justify="space-between">
          <Group gap={8}>
            {/* Request */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#8b5cf6' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">Request</Text>
            </Group>
            {/* Guardrails */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#fb7185' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">Guardrails</Text>
            </Group>
            {/* Routing */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#f97316' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">Routing</Text>
            </Group>
            {/* Orchestrator */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#f59e0b' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">Orchestrator</Text>
            </Group>
            {/* Agent */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#6366f1' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">Agent</Text>
            </Group>
            {/* MCP */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#06b6d4' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">MCP</Text>
            </Group>
            {/* Skills / Search */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#0ea5e9' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">Skills</Text>
            </Group>
            {/* Done */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">Done</Text>
            </Group>
            {/* Error / Blocked */}
            <Group gap={4}>
              <Box style={{ width: 6, height: 6, borderRadius: '50%', background: '#e11d48' }} />
              <Text style={{ fontSize: 10 }} c="dimmed">Error</Text>
            </Group>
            {/* Timer icon */}
            <Text style={{ fontSize: 10 }} c="grape">⏱</Text>
          </Group>

          <UnstyledButton
            onClick={handleClearTrace}
            style={{ fontSize: 10, color: '#9ca3af' }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.color = '#4b5563')}
            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.color = '#9ca3af')}
          >
            Clear
          </UnstyledButton>
        </Group>
      </Box>
    </Box>
  );
}
