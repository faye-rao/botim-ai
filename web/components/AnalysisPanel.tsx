'use client';

import { useState, useEffect, useRef } from 'react';
import {
  Box,
  Stack,
  Group,
  Text,
  UnstyledButton,
  ScrollArea,
  Paper,
  Table,
  Progress,
} from '@mantine/core';

type AnalysisTab = 'dashboard' | 'sessions' | 'traces';

interface TraceEvent {
  timestamp: string;
  channel: 'text' | 'voice' | 'system' | 'pipeline';
  type: string;
  data: Record<string, any>;
}

interface SessionData {
  id: string;
  started: string;
  messages: number;
  blocked: number;
  lastActivity: string;
}

interface TraceEventData {
  type: string;
  time_ms: number;
  result?: string;
  agent?: string;
  tool?: string;
  latency_ms?: number;
  layer?: string;
  category?: string;
  [key: string]: any;
}

interface SessionMessage {
  message: string;
  response: string;
  domain: string;
  intent: string;
  timestamp: string;
  trace?: TraceEventData[];
}

interface SessionDetail {
  session_id: string;
  message_count: number;
  last_domain: string;
  created_at: string;
  history: SessionMessage[];
}

interface AnalysisPanelProps {
  activeTab?: AnalysisTab;
  onTabChange?: (tab: AnalysisTab) => void;
}

export default function AnalysisPanel({ activeTab: externalTab, onTabChange }: AnalysisPanelProps) {
  const [internalTab, setInternalTab] = useState<AnalysisTab>('dashboard');
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const activeTab = externalTab ?? internalTab;

  // Connect to WebSocket for real-time trace data
  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';
    const wsUrl = apiUrl.replace('http://', 'ws://').replace('https://', 'wss://') + '/trace/ws';

    const connect = () => {
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        setConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const traceEvent = JSON.parse(event.data) as TraceEvent;
          if (traceEvent.type === 'ping') return;
          setEvents((prev) => [...prev.slice(-500), traceEvent]); // Keep last 500 events
        } catch (e) {
          console.error('Failed to parse trace event:', e);
        }
      };

      ws.onclose = () => {
        setConnected(false);
        setTimeout(connect, 2000);
      };

      ws.onerror = () => {
        console.error('Analytics WebSocket error');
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

  const handleTabChange = (tab: AnalysisTab) => {
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setInternalTab(tab);
    }
  };

  // Compute stats from events
  const stats = computeStats(events);
  const sessions = computeSessions(events);
  const traces = computeTraces(events);

  const tabs = [
    { id: 'dashboard' as AnalysisTab, label: 'Dashboard', icon: DashboardIcon },
    { id: 'sessions' as AnalysisTab, label: 'Sessions', icon: SessionsIcon },
    { id: 'traces' as AnalysisTab, label: 'Traces', icon: TracesIcon },
  ];

  return (
    <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: '#f9fafb', width: '100%' }}>
      {/* Header */}
      <Box style={{ backgroundColor: 'white', borderBottom: '1px solid #e5e7eb', padding: '8px 16px' }}>
        <Group justify="space-between">
          <Group gap={8}>
            <Box
              style={{
                width: 28, height: 28, borderRadius: 8,
                background: 'linear-gradient(135deg, #7c3aed, #4f46e5)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <svg style={{ width: 14, height: 14, color: 'white' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
            </Box>
            <Stack gap={0}>
              <Text size="sm" fw={600} c="#1f2937">Analytics</Text>
              <Text size="xs" c="dimmed" style={{ fontSize: 10 }}>Monitor guardrails, sessions, and traces</Text>
            </Stack>
          </Group>
          <Group gap={6}>
            <Box
              style={{
                width: 6, height: 6, borderRadius: '50%',
                backgroundColor: connected ? '#10b981' : '#d1d5db',
              }}
            />
            <Text style={{ fontSize: 10 }} c="dimmed">{connected ? 'Live' : 'Connecting...'}</Text>
          </Group>
        </Group>
      </Box>

      {/* Tab Navigation */}
      <Box style={{ backgroundColor: 'white', borderBottom: '1px solid #e5e7eb', padding: '0 16px' }}>
        <Group gap={2}>
          {tabs.map((tab) => (
            <UnstyledButton
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                padding: '8px 12px',
                fontSize: 11, fontWeight: 500,
                borderBottom: activeTab === tab.id ? '2px solid #7c3aed' : '2px solid transparent',
                color: activeTab === tab.id ? '#7c3aed' : '#6b7280',
                transition: 'color 0.15s',
              }}
            >
              <tab.icon style={{ width: 14, height: 14 }} />
              {tab.label}
            </UnstyledButton>
          ))}
        </Group>
      </Box>

      {/* Tab Content */}
      <Box style={{ flex: 1, overflow: 'auto' }}>
        {activeTab === 'dashboard' && <DashboardView stats={stats} events={events} />}
        {activeTab === 'sessions' && <SessionsView sessions={sessions} />}
        {activeTab === 'traces' && <TracesView traces={traces} onClear={() => setEvents([])} />}
      </Box>
    </Box>
  );
}

// Compute stats from events
function computeStats(events: TraceEvent[]) {
  let totalRequests = 0;
  let blockedRequests = 0;
  let passedRequests = 0;
  let totalLatency = 0;
  let latencyCount = 0;

  events.forEach((event) => {
    if (event.type === 'request_received' || event.type === 'voice_request_received') {
      totalRequests++;
    }
    if (event.type === 'request_blocked' || event.type === 'voice_request_blocked') {
      blockedRequests++;
    }
    if (event.type === 'guardrails_complete' && event.data.result === 'passed') {
      passedRequests++;
    }
    // Check for latency in different field names (latency_ms, time_ms)
    const latency = event.data.latency_ms || event.data.time_ms;
    if (latency) {
      totalLatency += latency;
      latencyCount++;
    }
  });

  return {
    totalRequests,
    blockedRequests,
    passedRequests,
    avgLatency: latencyCount > 0 ? Math.round(totalLatency / latencyCount) : 0
  };
}

// Compute sessions from events
function computeSessions(events: TraceEvent[]): SessionData[] {
  const sessionMap = new Map<string, SessionData>();

  events.forEach((event) => {
    const sessionId = event.data.session_id;
    if (!sessionId) return;

    if (!sessionMap.has(sessionId)) {
      sessionMap.set(sessionId, {
        id: sessionId,
        started: event.timestamp,
        messages: 0,
        blocked: 0,
        lastActivity: event.timestamp
      });
    }

    const session = sessionMap.get(sessionId)!;
    session.lastActivity = event.timestamp;

    if (event.type === 'request_received' || event.type === 'voice_request_received') {
      session.messages++;
    }
    if (event.type === 'request_blocked' || event.type === 'voice_request_blocked') {
      session.blocked++;
    }
  });

  return Array.from(sessionMap.values()).sort((a, b) =>
    new Date(b.lastActivity).getTime() - new Date(a.lastActivity).getTime()
  );
}

// Compute traces from events
function computeTraces(events: TraceEvent[]) {
  return events
    .filter((e) =>
      e.type === 'guardrails_complete' ||
      e.type === 'guardrails_skipped' ||
      e.type === 'request_blocked' ||
      e.type === 'response_ready'
    )
    .map((event) => ({
      timestamp: event.timestamp,
      message: event.data.message || event.data.response || 'N/A',
      blocked: event.type === 'request_blocked' || event.data.result === 'blocked',
      layer: event.data.layer || 'N/A',
      reason: event.data.reason || event.data.category || 'N/A',
      latency: event.data.latency_ms || 0,
      result: event.data.result || (event.type === 'guardrails_skipped' ? 'skipped' : 'passed')
    }))
    .reverse();
}

// Icons
function DashboardIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
    </svg>
  );
}

function SessionsIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
    </svg>
  );
}

function TracesIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M13 10V3L4 14h7v7l9-11h-7z" />
    </svg>
  );
}

// Dashboard View
type StatFilter = 'total' | 'blocked' | 'passed' | 'latency' | null;

interface DashboardViewProps {
  stats: {
    totalRequests: number;
    blockedRequests: number;
    passedRequests: number;
    avgLatency: number;
  };
  events: TraceEvent[];
}

function DashboardView({ stats, events }: DashboardViewProps) {
  const [selectedFilter, setSelectedFilter] = useState<StatFilter>(null);

  // Filter events based on selected stat
  const getFilteredEvents = () => {
    switch (selectedFilter) {
      case 'total':
        return events.filter(e =>
          e.type === 'request_received' || e.type === 'voice_request_received'
        );
      case 'blocked':
        return events.filter(e =>
          e.type === 'request_blocked' || e.type === 'voice_request_blocked'
        );
      case 'passed':
        return events.filter(e =>
          e.type === 'guardrails_complete' && e.data.result === 'passed'
        );
      case 'latency':
        return events.filter(e => e.data.latency_ms || e.data.time_ms);
      default:
        return [];
    }
  };

  const filteredEvents = getFilteredEvents();

  const getFilterTitle = () => {
    switch (selectedFilter) {
      case 'total': return 'All Requests';
      case 'blocked': return 'Blocked Requests';
      case 'passed': return 'Passed Requests';
      case 'latency': return 'Latency Details';
      default: return '';
    }
  };

  const formatTime = (timestamp: string) => {
    try {
      return new Date(timestamp).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return timestamp;
    }
  };

  const filterBadgeColor = (f: StatFilter) => {
    if (f === 'blocked') return { bg: '#fff1f2', text: '#be123c' };
    if (f === 'passed') return { bg: '#f0fdf4', text: '#15803d' };
    if (f === 'latency') return { bg: '#f5f3ff', text: '#6d28d9' };
    return { bg: '#eef2ff', text: '#4338ca' };
  };

  const passRate = stats.totalRequests > 0
    ? Math.round(((stats.totalRequests - stats.blockedRequests) / stats.totalRequests) * 100)
    : 0;

  return (
    <Box p="md">
      <Stack gap="md" style={{ maxWidth: 900, margin: '0 auto' }}>
        {/* Stats Cards */}
        <Box style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
          <StatCard
            label="Total Requests"
            value={stats.totalRequests || '--'}
            icon={<MessageIcon />}
            color="indigo"
            onClick={() => setSelectedFilter(selectedFilter === 'total' ? null : 'total')}
            isSelected={selectedFilter === 'total'}
          />
          <StatCard
            label="Blocked"
            value={stats.blockedRequests || '--'}
            icon={<BlockIcon />}
            color="rose"
            onClick={() => setSelectedFilter(selectedFilter === 'blocked' ? null : 'blocked')}
            isSelected={selectedFilter === 'blocked'}
          />
          <StatCard
            label="Passed"
            value={stats.passedRequests || '--'}
            icon={<CheckIcon />}
            color="emerald"
            onClick={() => setSelectedFilter(selectedFilter === 'passed' ? null : 'passed')}
            isSelected={selectedFilter === 'passed'}
          />
          <StatCard
            label="Avg Latency"
            value={stats.avgLatency || '--'}
            suffix="ms"
            icon={<ClockIcon />}
            color="violet"
            onClick={() => setSelectedFilter(selectedFilter === 'latency' ? null : 'latency')}
            isSelected={selectedFilter === 'latency'}
          />
        </Box>

        {/* Detail Panel - Shows when a stat is selected */}
        {selectedFilter && (
          <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
            <Box
              style={{
                padding: '10px 16px', borderBottom: '1px solid #e5e7eb',
                backgroundColor: '#f9fafb', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              }}
            >
              <Text size="xs" fw={600} c="#1f2937">{getFilterTitle()} ({filteredEvents.length})</Text>
              <UnstyledButton
                onClick={() => setSelectedFilter(null)}
                style={{ color: '#9ca3af', display: 'flex', alignItems: 'center' }}
              >
                <svg style={{ width: 16, height: 16 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </UnstyledButton>
            </Box>
            <ScrollArea h={300}>
              {filteredEvents.length > 0 ? (
                <Stack gap={0}>
                  {filteredEvents.slice().reverse().map((event, idx) => {
                    const colors = filterBadgeColor(selectedFilter);
                    return (
                      <Box
                        key={idx}
                        style={{
                          padding: '10px 16px', borderBottom: '1px solid #f3f4f6',
                        }}
                      >
                        <Group justify="space-between" align="flex-start" gap={12}>
                          <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                            <Group gap={8}>
                              <Box
                                style={{
                                  display: 'inline-flex', alignItems: 'center',
                                  padding: '1px 6px', fontSize: 9, fontWeight: 500,
                                  borderRadius: 4,
                                  backgroundColor: colors.bg, color: colors.text,
                                }}
                              >
                                {event.type.replace(/_/g, ' ').toUpperCase()}
                              </Box>
                              <Text style={{ fontSize: 10 }} c="dimmed">{formatTime(event.timestamp)}</Text>
                            </Group>
                            {event.data.message && (
                              <Text style={{ fontSize: 11 }} c="#374151" lineClamp={1}>{event.data.message}</Text>
                            )}
                            {selectedFilter === 'blocked' && event.data.reason && (
                              <Group gap={4}>
                                <svg style={{ width: 10, height: 10, color: '#e11d48', flexShrink: 0 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                </svg>
                                <Text style={{ fontSize: 10 }} c="#e11d48">{event.data.layer}: {event.data.reason}</Text>
                              </Group>
                            )}
                            {event.data.session_id && (
                              <Text style={{ fontSize: 10 }} c="dimmed">
                                Session: {event.data.session_id.substring(0, 12)}...
                              </Text>
                            )}
                          </Stack>
                          {(event.data.latency_ms || event.data.time_ms) && (
                            <Box
                              style={{
                                fontSize: 9, fontWeight: 500, color: '#6b7280',
                                backgroundColor: '#f3f4f6', padding: '2px 6px', borderRadius: 4,
                                flexShrink: 0,
                              }}
                            >
                              {(event.data.latency_ms || event.data.time_ms).toFixed(0)}ms
                            </Box>
                          )}
                        </Group>
                      </Box>
                    );
                  })}
                </Stack>
              ) : (
                <Box py={32} style={{ textAlign: 'center' }}>
                  <Text size="xs" c="#6b7280">No events to display</Text>
                  <Text style={{ fontSize: 10 }} c="dimmed" mt={2}>Send messages to see activity</Text>
                </Box>
              )}
            </ScrollArea>
          </Paper>
        )}

        {/* Protection Rate */}
        <Paper withBorder p="md" radius="md">
          <Text size="xs" fw={600} c="#1f2937" mb="sm">Protection Rate</Text>
          <Group gap="md">
            <Progress
              value={passRate}
              color="green"
              style={{ flex: 1 }}
              size="sm"
              radius="xl"
            />
            <Text size="xs" fw={500} c="#4b5563">
              {stats.totalRequests > 0 ? `${passRate}% passed` : 'No data'}
            </Text>
          </Group>
        </Paper>

        {/* Info - only show when no filter selected */}
        {!selectedFilter && (
          <Paper withBorder p="md" radius="md">
            <Text size="xs" fw={600} c="#1f2937" mb="sm">Real-time Monitoring</Text>
            <Box py={24} style={{ textAlign: 'center' }}>
              <Box
                style={{
                  width: 40, height: 40, margin: '0 auto 8px',
                  backgroundColor: '#f3f4f6', borderRadius: 8,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <svg style={{ width: 20, height: 20, color: '#9ca3af' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z" />
                </svg>
              </Box>
              <Text size="xs" fw={500} c="#6b7280">Click on any stat card to see details</Text>
              <Text style={{ fontSize: 10 }} c="dimmed" mt={2}>Stats update in real-time as you send messages</Text>
            </Box>
          </Paper>
        )}
      </Stack>
    </Box>
  );
}

// Stat Card Component
interface StatCardProps {
  label: string;
  value: string | number;
  suffix?: string;
  icon: React.ReactNode;
  color: 'indigo' | 'rose' | 'emerald' | 'violet';
  onClick?: () => void;
  isSelected?: boolean;
}

function StatCard({ label, value, suffix, icon, color, onClick, isSelected }: StatCardProps) {
  const colorMap = {
    indigo: { bg: '#eef2ff', text: '#4338ca', value: '#1f2937', ring: '#6366f1' },
    rose:   { bg: '#fff1f2', text: '#be123c', value: '#e11d48', ring: '#f43f5e' },
    emerald:{ bg: '#f0fdf4', text: '#15803d', value: '#059669', ring: '#10b981' },
    violet: { bg: '#f5f3ff', text: '#6d28d9', value: '#1f2937', ring: '#7c3aed' },
  };
  const c = colorMap[color];

  return (
    <Paper
      withBorder
      p={12}
      radius="md"
      onClick={onClick}
      style={{
        cursor: onClick ? 'pointer' : undefined,
        transition: 'box-shadow 0.2s, transform 0.2s',
        outline: isSelected ? `2px solid ${c.ring}` : undefined,
        borderColor: isSelected ? c.ring : undefined,
      }}
    >
      <Group justify="space-between" align="flex-start">
        <Stack gap={2}>
          <Text style={{ fontSize: 10 }} fw={500} c="dimmed">{label}</Text>
          <Text style={{ fontSize: 20, fontWeight: 700, color: c.value, lineHeight: 1.2 }}>
            {value}
            {suffix && <Text component="span" style={{ fontSize: 12, fontWeight: 400, color: '#9ca3af', marginLeft: 2 }}>{suffix}</Text>}
          </Text>
        </Stack>
        <Box
          style={{
            width: 32, height: 32, borderRadius: 8,
            backgroundColor: c.bg, color: c.text,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          {icon}
        </Box>
      </Group>
      {onClick && (
        <Text style={{ fontSize: 9, color: '#9ca3af', marginTop: 6, textAlign: 'center' }}>Click for details</Text>
      )}
    </Paper>
  );
}

// Sessions View
interface SessionsViewProps {
  sessions: SessionData[];
}

function SessionsView({ sessions }: SessionsViewProps) {
  const [selectedSession, setSelectedSession] = useState<SessionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [expandedTraces, setExpandedTraces] = useState<Set<number>>(new Set());

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

  const toggleTrace = (idx: number) => {
    setExpandedTraces(prev => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  const formatDuration = (ms: number | undefined) => {
    if (ms === undefined || ms === null) return '';
    if (ms < 1000) return `${ms.toFixed(0)}ms`;
    return `${(ms / 1000).toFixed(2)}s`;
  };

  const getEventDisplay = (type: string) => {
    const displays: Record<string, { label: string; dotColor: string }> = {
      // Connection
      connected: { label: 'Connected', dotColor: '#10b981' },

      // Request
      request_received: { label: 'Request Received', dotColor: '#7c3aed' },
      voice_request_received: { label: 'Voice Input', dotColor: '#7c3aed' },
      pipeline_started: { label: 'Pipeline Started', dotColor: '#3b82f6' },

      // Guardrails
      guardrails_started: { label: 'Guardrails Check', dotColor: '#f87171' },
      guardrails_complete: { label: 'Guardrails Passed', dotColor: '#10b981' },
      guardrails_skipped: { label: 'Guardrails Disabled', dotColor: '#9ca3af' },
      guardrail_check: { label: 'Guardrail Check', dotColor: '#ef4444' },
      guardrail_blocked: { label: 'Blocked', dotColor: '#ef4444' },
      request_blocked: { label: 'Request Blocked', dotColor: '#ef4444' },
      voice_request_blocked: { label: 'Voice Blocked', dotColor: '#ef4444' },

      // Orchestrator (Agent-as-Tool)
      orchestrator_started: { label: 'Orchestrator Started', dotColor: '#f59e0b' },
      orchestrator_routing_started: { label: 'Routing Decision', dotColor: '#f59e0b' },
      routing_decision_complete: { label: 'LLM Routing Done', dotColor: '#d97706' },
      orchestrator_routing_complete: { label: 'Routing Complete', dotColor: '#d97706' },
      orchestrator_complete: { label: 'Orchestrator Done', dotColor: '#10b981' },
      orchestrator_error: { label: 'Orchestrator Error', dotColor: '#ef4444' },

      // Legacy intent classification
      intent_classification_started: { label: 'Intent Classification', dotColor: '#f59e0b' },
      intent_classification_complete: { label: 'Intent Classified', dotColor: '#10b981' },
      domain_routing: { label: 'Domain Routing', dotColor: '#f97316' },

      // Agent Execution
      agent_execution_started: { label: 'Agent Executing', dotColor: '#6366f1' },
      agent_execution_complete: { label: 'Agent Complete', dotColor: '#4f46e5' },
      agent_tool_started: { label: 'Agent Started', dotColor: '#6366f1' },
      agent_tool_complete: { label: 'Agent Done', dotColor: '#4f46e5' },

      // MCP Tool Calls
      mcp_tool_started: { label: 'MCP Tool Started', dotColor: '#06b6d4' },
      mcp_tool_complete: { label: 'MCP Tool Complete', dotColor: '#0891b2' },
      mcp_tool_error: { label: 'MCP Tool Error', dotColor: '#ef4444' },

      // Azure AI Search
      azure_search_started: { label: 'Azure Search Started', dotColor: '#0ea5e9' },
      azure_search_complete: { label: 'Azure Search Complete', dotColor: '#0284c7' },
      azure_search_error: { label: 'Azure Search Error', dotColor: '#ef4444' },

      // Response
      response_ready: { label: 'Response Ready', dotColor: '#10b981' },
      voice_response_ready: { label: 'Voice Response', dotColor: '#10b981' },

      // Errors
      error: { label: 'Error', dotColor: '#ef4444' },
      voice_error: { label: 'Voice Error', dotColor: '#ef4444' },
    };
    return displays[type] || { label: type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), dotColor: '#9ca3af' };
  };

  const fetchSessionDetail = async (sessionId: string) => {
    setLoading(true);
    try {
      const response = await fetch(`${apiUrl}/sessions/${sessionId}`);
      if (response.ok) {
        const data = await response.json();
        setSelectedSession(data);
      }
    } catch (error) {
      console.error('Error fetching session detail:', error);
    } finally {
      setLoading(false);
    }
  };

  const formatTime = (timestamp: string) => {
    try {
      return new Date(timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return timestamp;
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const getDomainColors = (domain: string) => {
    if (domain === 'remittance') return { bg: '#f0fdf4', text: '#15803d' };
    if (domain === 'customer_service') return { bg: '#eff6ff', text: '#1d4ed8' };
    return { bg: '#f3f4f6', text: '#4b5563' };
  };

  // Session Detail View
  if (selectedSession) {
    return (
      <Box p="md">
        <Box style={{ maxWidth: 900, margin: '0 auto' }}>
          <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
            {/* Header */}
            <Box
              style={{
                padding: '10px 16px', borderBottom: '1px solid #e5e7eb',
                backgroundColor: '#f9fafb', display: 'flex', alignItems: 'center', gap: 12,
              }}
            >
              <UnstyledButton
                onClick={() => setSelectedSession(null)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 4,
                  fontSize: 10, padding: '4px 8px', color: '#4b5563',
                  borderRadius: 4, border: '1px solid #e5e7eb', backgroundColor: 'white',
                }}
              >
                <svg style={{ width: 12, height: 12 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                Back
              </UnstyledButton>
              <Box style={{ flex: 1 }}>
                <Group gap={8}>
                  <Text style={{ fontSize: 10, fontFamily: 'monospace' }} c="dimmed">
                    {selectedSession.session_id.slice(0, 16)}...
                  </Text>
                  {(() => {
                    const dc = getDomainColors(selectedSession.last_domain);
                    return (
                      <Box
                        style={{
                          fontSize: 9, padding: '2px 6px', borderRadius: 999,
                          backgroundColor: dc.bg, color: dc.text,
                        }}
                      >
                        {selectedSession.last_domain || 'general'}
                      </Box>
                    );
                  })()}
                </Group>
              </Box>
              <Text style={{ fontSize: 10 }} c="dimmed">{selectedSession.message_count} messages</Text>
            </Box>

            {/* Messages */}
            <ScrollArea style={{ maxHeight: 500 }} p="md">
              {loading ? (
                <Box style={{ display: 'flex', justifyContent: 'center', padding: '32px 0' }}>
                  <Group gap={4}>
                    {[0, 1, 2].map(i => (
                      <Box
                        key={i}
                        style={{
                          width: 8, height: 8, borderRadius: '50%',
                          backgroundColor: '#a78bfa',
                          animation: `bounce 1s infinite`,
                          animationDelay: i === 0 ? '-0.3s' : i === 1 ? '-0.15s' : '0s',
                        }}
                      />
                    ))}
                  </Group>
                </Box>
              ) : selectedSession.history?.length > 0 ? (
                <Stack gap="md">
                  {selectedSession.history.map((msg, idx) => (
                    <Stack key={idx} gap={8}>
                      {/* User Message */}
                      <Box style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <Box style={{ maxWidth: '75%' }}>
                          <Group gap={6} mb={2} justify="flex-end">
                            <Text style={{ fontSize: 10 }} fw={500} c="#374151">User</Text>
                            <Text style={{ fontSize: 10 }} c="dimmed">{formatDate(msg.timestamp)}</Text>
                          </Group>
                          <Box
                            style={{
                              padding: '8px 12px', backgroundColor: '#f3f4f6',
                              color: '#1f2937', borderRadius: '12px 12px 2px 12px',
                            }}
                          >
                            <Text size="xs" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.6 }}>
                              {msg.message}
                            </Text>
                          </Box>
                        </Box>
                      </Box>

                      {/* Agent Response */}
                      <Box style={{ display: 'flex', justifyContent: 'flex-start' }}>
                        <Box style={{ maxWidth: '85%' }}>
                          <Group gap={6} mb={2}>
                            {(() => {
                              const dc = getDomainColors(msg.domain);
                              return (
                                <Box style={{ fontSize: 9, padding: '2px 6px', borderRadius: 999, backgroundColor: dc.bg, color: dc.text }}>
                                  {msg.domain}
                                </Box>
                              );
                            })()}
                            <Text style={{ fontSize: 10 }} c="dimmed">{msg.intent}</Text>
                            {/* Trace toggle button */}
                            {msg.trace && msg.trace.length > 0 && (
                              <UnstyledButton
                                onClick={() => toggleTrace(idx)}
                                style={{
                                  display: 'flex', alignItems: 'center', gap: 2,
                                  fontSize: 9, padding: '2px 6px', borderRadius: 4,
                                  backgroundColor: expandedTraces.has(idx) ? '#ede9fe' : '#f3f4f6',
                                  color: expandedTraces.has(idx) ? '#6d28d9' : '#6b7280',
                                }}
                              >
                                <svg
                                  style={{
                                    width: 10, height: 10,
                                    transform: expandedTraces.has(idx) ? 'rotate(90deg)' : 'none',
                                    transition: 'transform 0.15s',
                                  }}
                                  fill="currentColor" viewBox="0 0 20 20"
                                >
                                  <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                                </svg>
                                Trace ({msg.trace.length})
                              </UnstyledButton>
                            )}
                          </Group>
                          <Box
                            style={{
                              padding: '8px 12px', backgroundColor: '#f5f3ff',
                              color: '#1f2937', borderRadius: '12px 12px 12px 2px',
                              border: '1px solid #ede9fe',
                            }}
                          >
                            <Text size="xs" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.6 }}>
                              {msg.response}
                            </Text>

                            {/* Expandable Trace Section */}
                            {msg.trace && msg.trace.length > 0 && expandedTraces.has(idx) && (
                              <Box mt={12} pt={12} style={{ borderTop: '1px solid #ddd6fe' }}>
                                <Group gap={4} mb={8}>
                                  <svg style={{ width: 12, height: 12, color: '#6d28d9' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                                  </svg>
                                  <Text style={{ fontSize: 10, fontWeight: 600, color: '#6d28d9' }}>Pipeline Trace</Text>
                                </Group>
                                <Box py={2}>
                                  {msg.trace.map((event, eventIdx) => {
                                    const display = getEventDisplay(event.type);
                                    const eventMessage = event.message || event.response || '';
                                    return (
                                      <Box key={eventIdx} style={{ position: 'relative' }}>
                                        {/* Vertical connector */}
                                        {eventIdx < msg.trace!.length - 1 && (
                                          <Box
                                            style={{
                                              position: 'absolute', left: 5, top: 16,
                                              bottom: 0, width: 1, backgroundColor: '#e5e7eb',
                                            }}
                                          />
                                        )}
                                        <Group
                                          align="flex-start"
                                          gap={8}
                                          style={{ padding: '4px 4px', borderRadius: 4 }}
                                        >
                                          {/* Dot */}
                                          <Box
                                            style={{
                                              width: 10, height: 10, borderRadius: '50%',
                                              backgroundColor: display.dotColor,
                                              marginTop: 2, flexShrink: 0,
                                              outline: '2px solid white',
                                            }}
                                          />
                                          {/* Content */}
                                          <Box style={{ flex: 1, minWidth: 0 }}>
                                            <Group gap={6} style={{ flexWrap: 'wrap' }}>
                                              <Text style={{ fontSize: 10, fontWeight: 500, color: '#374151' }}>
                                                {display.label}
                                              </Text>

                                              {event.type === 'routing_decision_complete' && event.first_tool && (
                                                <Box style={{ fontSize: 9, fontWeight: 500, color: '#d97706', backgroundColor: '#fffbeb', padding: '1px 4px', borderRadius: 4, border: '1px solid #fde68a' }}>
                                                  → {event.first_tool}
                                                </Box>
                                              )}

                                              {event.type === 'orchestrator_routing_complete' && event.agent_tool && (
                                                <Box style={{ fontSize: 9, fontWeight: 500, color: '#d97706', backgroundColor: '#fffbeb', padding: '1px 4px', borderRadius: 4, border: '1px solid #fde68a' }}>
                                                  → {event.agent_tool}
                                                </Box>
                                              )}

                                              {(event.type === 'agent_execution_started' || event.type === 'agent_execution_complete' ||
                                                event.type === 'agent_tool_started' || event.type === 'agent_tool_complete') && event.agent && (() => {
                                                const agentStyle = event.agent.includes('FAQ')
                                                  ? { color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' }
                                                  : event.agent.includes('Remittance')
                                                  ? { color: '#0e7490', bg: '#ecfeff', border: '#a5f3fc' }
                                                  : { color: '#4338ca', bg: '#eef2ff', border: '#c7d2fe' };
                                                return (
                                                  <Box style={{ fontSize: 9, fontWeight: 500, color: agentStyle.color, backgroundColor: agentStyle.bg, padding: '1px 4px', borderRadius: 4, border: `1px solid ${agentStyle.border}` }}>
                                                    {event.agent}
                                                  </Box>
                                                );
                                              })()}

                                              {(event.type === 'mcp_tool_started' || event.type === 'mcp_tool_complete' || event.type === 'mcp_tool_error') && event.tool && (
                                                <Box style={{ fontSize: 9, fontWeight: 500, color: '#0e7490', backgroundColor: '#ecfeff', padding: '1px 4px', borderRadius: 4, border: '1px solid #a5f3fc' }}>
                                                  {event.tool}
                                                </Box>
                                              )}

                                              {event.type === 'azure_search_started' && event.query && (
                                                <Box style={{ fontSize: 9, fontWeight: 500, color: '#0369a1', backgroundColor: '#f0f9ff', padding: '1px 4px', borderRadius: 4, border: '1px solid #bae6fd', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                  "{String(event.query).substring(0, 30)}{String(event.query).length > 30 ? '...' : ''}"
                                                </Box>
                                              )}

                                              {event.type === 'azure_search_complete' && event.results_count !== undefined && (
                                                <Box style={{ fontSize: 9, fontWeight: 500, color: '#0369a1', backgroundColor: '#f0f9ff', padding: '1px 4px', borderRadius: 4, border: '1px solid #bae6fd' }}>
                                                  {event.results_count} results
                                                </Box>
                                              )}

                                              {event.type === 'domain_routing' && (event.routed_agent || event.domain) && (
                                                <Box style={{ fontSize: 9, fontWeight: 500, color: '#c2410c', backgroundColor: '#fff7ed', padding: '1px 4px', borderRadius: 4, border: '1px solid #fed7aa' }}>
                                                  → {event.routed_agent || `${event.domain} Agent`}
                                                </Box>
                                              )}

                                              {event.type === 'intent_classification_complete' && event.intent && (
                                                <Box style={{ fontSize: 9, fontWeight: 500, color: '#d97706', backgroundColor: '#fffbeb', padding: '1px 4px', borderRadius: 4, border: '1px solid #fde68a' }}>
                                                  {event.intent}
                                                </Box>
                                              )}

                                              {event.type === 'guardrails_complete' && event.result && (() => {
                                                const isPass = event.result === 'allowed' || event.result === 'passed';
                                                return (
                                                  <Box style={{ fontSize: 9, fontWeight: 500, color: isPass ? '#15803d' : '#be123c', backgroundColor: isPass ? '#f0fdf4' : '#fff1f2', padding: '1px 4px', borderRadius: 4, border: `1px solid ${isPass ? '#bbf7d0' : '#fecdd3'}` }}>
                                                    {event.result}
                                                  </Box>
                                                );
                                              })()}

                                              {event.type === 'orchestrator_complete' && event.domain && (
                                                <Box style={{ fontSize: 9, fontWeight: 500, color: '#15803d', backgroundColor: '#f0fdf4', padding: '1px 4px', borderRadius: 4, border: '1px solid #bbf7d0' }}>
                                                  {event.domain}
                                                </Box>
                                              )}
                                            </Group>

                                            {eventMessage && typeof eventMessage === 'string' && eventMessage.length > 0 && (
                                              <Text style={{ fontSize: 9, color: '#6b7280', marginTop: 2 }} lineClamp={1}>
                                                {eventMessage.substring(0, 80)}{eventMessage.length > 80 ? '...' : ''}
                                              </Text>
                                            )}

                                            {event.type === 'mcp_tool_complete' && event.timing_breakdown && (
                                              <Group gap={8} mt={2}>
                                                <Text style={{ fontSize: 8, color: '#9ca3af' }}>connect: {event.timing_breakdown.connect_ms}ms</Text>
                                                <Text style={{ fontSize: 8, color: '#9ca3af' }}>init: {event.timing_breakdown.init_ms}ms</Text>
                                                <Text style={{ fontSize: 8, color: '#9ca3af' }}>call: {event.timing_breakdown.call_ms}ms</Text>
                                              </Group>
                                            )}

                                            {(event.type === 'mcp_tool_error' || event.type === 'azure_search_error') && event.error && (
                                              <Text style={{ fontSize: 9, color: '#e11d48', marginTop: 2 }}>{event.error}</Text>
                                            )}
                                          </Box>

                                          {/* Timing */}
                                          {(event.latency_ms !== undefined || event.time_ms !== undefined) && (
                                            <Box
                                              style={{
                                                fontSize: 9, fontFamily: 'monospace',
                                                color: '#7c3aed', backgroundColor: '#f5f3ff',
                                                padding: '2px 6px', borderRadius: 4,
                                                flexShrink: 0, border: '1px solid #ddd6fe',
                                              }}
                                            >
                                              ⏱ {formatDuration(event.latency_ms ?? event.time_ms)}
                                            </Box>
                                          )}
                                        </Group>
                                      </Box>
                                    );
                                  })}
                                </Box>

                                {/* Footer legend */}
                                <Box mt={8} pt={8} style={{ borderTop: '1px solid #ede9fe' }}>
                                  <Group gap={12}>
                                    {[
                                      { color: '#7c3aed', label: 'Request' },
                                      { color: '#f59e0b', label: 'Routing' },
                                      { color: '#6366f1', label: 'Agent' },
                                      { color: '#06b6d4', label: 'MCP' },
                                      { color: '#0ea5e9', label: 'Search' },
                                      { color: '#10b981', label: 'Done' },
                                    ].map(({ color, label }) => (
                                      <Group key={label} gap={4}>
                                        <Box style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: color }} />
                                        <Text style={{ fontSize: 9, color: '#6b7280' }}>{label}</Text>
                                      </Group>
                                    ))}
                                  </Group>
                                </Box>
                              </Box>
                            )}
                          </Box>
                        </Box>
                      </Box>
                    </Stack>
                  ))}
                </Stack>
              ) : (
                <Box style={{ textAlign: 'center' }} py={32}>
                  <Text size="xs" c="#6b7280">No messages in this session</Text>
                </Box>
              )}
            </ScrollArea>
          </Paper>
        </Box>
      </Box>
    );
  }

  // Session List View
  return (
    <Box p="md">
      <Box style={{ maxWidth: 900, margin: '0 auto' }}>
        <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
          {/* Header */}
          <Box
            style={{
              padding: '8px 12px', borderBottom: '1px solid #e5e7eb',
              backgroundColor: '#f9fafb', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            }}
          >
            <Text size="xs" fw={600} c="#1f2937">Active Sessions ({sessions.length})</Text>
            <Text style={{ fontSize: 10 }} c="dimmed">Click a session to view messages</Text>
          </Box>

          {/* Table */}
          <Box style={{ overflowX: 'auto' }}>
            <Table striped highlightOnHover>
              <Table.Thead style={{ backgroundColor: '#f9fafb' }}>
                <Table.Tr>
                  <Table.Th style={{ fontSize: 10, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Session ID</Table.Th>
                  <Table.Th style={{ fontSize: 10, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Started</Table.Th>
                  <Table.Th style={{ fontSize: 10, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Messages</Table.Th>
                  <Table.Th style={{ fontSize: 10, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Blocked</Table.Th>
                  <Table.Th style={{ fontSize: 10, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Status</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {sessions.length > 0 ? (
                  sessions.map((session, idx) => (
                    <Table.Tr
                      key={idx}
                      onClick={() => fetchSessionDetail(session.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <Table.Td style={{ fontSize: 11, fontFamily: 'monospace', color: '#4b5563', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {session.id.substring(0, 12)}...
                      </Table.Td>
                      <Table.Td style={{ fontSize: 11, color: '#4b5563' }}>{formatTime(session.started)}</Table.Td>
                      <Table.Td style={{ fontSize: 11, color: '#4b5563' }}>{session.messages}</Table.Td>
                      <Table.Td style={{ fontSize: 11, fontWeight: 500, color: '#e11d48' }}>{session.blocked}</Table.Td>
                      <Table.Td>
                        <Group gap={4} style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 999, backgroundColor: '#f0fdf4' }}>
                          <Box style={{ width: 4, height: 4, borderRadius: '50%', backgroundColor: '#10b981' }} />
                          <Text style={{ fontSize: 9, fontWeight: 500, color: '#15803d' }}>Active</Text>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))
                ) : (
                  <Table.Tr>
                    <Table.Td colSpan={5}>
                      <Box style={{ textAlign: 'center', padding: '32px 0' }}>
                        <Box
                          style={{
                            width: 40, height: 40, margin: '0 auto 8px',
                            backgroundColor: '#f3f4f6', borderRadius: 8,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}
                        >
                          <svg style={{ width: 20, height: 20, color: '#9ca3af' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                          </svg>
                        </Box>
                        <Text size="xs" fw={500} c="#6b7280">No sessions yet</Text>
                        <Text style={{ fontSize: 10 }} c="dimmed" mt={2}>Sessions appear when users send messages</Text>
                      </Box>
                    </Table.Td>
                  </Table.Tr>
                )}
              </Table.Tbody>
            </Table>
          </Box>
        </Paper>
      </Box>
    </Box>
  );
}

// Traces View
interface TraceData {
  timestamp: string;
  message: string;
  blocked: boolean;
  layer: string;
  reason: string;
  latency: number;
  result: string;
}

interface TracesViewProps {
  traces: TraceData[];
  onClear: () => void;
}

function TracesView({ traces, onClear }: TracesViewProps) {
  const [filter, setFilter] = useState('all');

  const filteredTraces = traces.filter((t) => {
    if (filter === 'all') return true;
    if (filter === 'blocked') return t.blocked;
    if (filter === 'passed') return !t.blocked && t.result !== 'skipped';
    if (filter === 'skipped') return t.result === 'skipped';
    return true;
  });

  const formatTime = (timestamp: string) => {
    try {
      return new Date(timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return timestamp;
    }
  };

  return (
    <Box p="md">
      <Stack gap={12} style={{ maxWidth: 900, margin: '0 auto' }}>
        {/* Filters */}
        <Group gap={6}>
          {['all', 'blocked', 'passed', 'skipped'].map((f) => (
            <UnstyledButton
              key={f}
              onClick={() => setFilter(f)}
              style={{
                padding: '4px 8px', borderRadius: 4,
                fontSize: 10, fontWeight: 500,
                backgroundColor: filter === f ? '#7c3aed' : 'white',
                color: filter === f ? 'white' : '#4b5563',
                border: filter === f ? '1px solid #7c3aed' : '1px solid #e5e7eb',
                transition: 'all 0.2s',
              }}
            >
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </UnstyledButton>
          ))}
        </Group>

        {/* Traces List */}
        <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
          <Box
            style={{
              padding: '8px 12px', borderBottom: '1px solid #e5e7eb',
              backgroundColor: '#f9fafb', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            }}
          >
            <Text size="xs" fw={600} c="#1f2937">Guardrail Traces ({filteredTraces.length})</Text>
            <UnstyledButton
              onClick={onClear}
              style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#6b7280', fontWeight: 500 }}
            >
              <svg style={{ width: 12, height: 12 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
              Clear
            </UnstyledButton>
          </Box>

          <ScrollArea style={{ maxHeight: 500 }}>
            {filteredTraces.length > 0 ? (
              <Stack gap={0}>
                {filteredTraces.map((trace, idx) => (
                  <Box key={idx} style={{ padding: 12, borderBottom: '1px solid #f3f4f6' }}>
                    <Group justify="space-between" align="flex-start" gap={8}>
                      <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                        <Group gap={8}>
                          <Box
                            style={{
                              display: 'inline-flex', alignItems: 'center',
                              padding: '1px 6px', fontSize: 9, fontWeight: 500, borderRadius: 4,
                              backgroundColor: trace.blocked ? '#fff1f2' : trace.result === 'skipped' ? '#f3f4f6' : '#f0fdf4',
                              color: trace.blocked ? '#be123c' : trace.result === 'skipped' ? '#4b5563' : '#15803d',
                            }}
                          >
                            {trace.blocked ? 'BLOCKED' : trace.result === 'skipped' ? 'SKIPPED' : 'PASSED'}
                          </Box>
                          <Text style={{ fontSize: 10 }} c="dimmed">{formatTime(trace.timestamp)}</Text>
                        </Group>
                        <Text style={{ fontSize: 11, color: '#374151' }} lineClamp={1}>{trace.message}</Text>
                        {trace.blocked && (
                          <Group gap={4}>
                            <svg style={{ width: 10, height: 10, color: '#e11d48', flexShrink: 0 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                            </svg>
                            <Text style={{ fontSize: 10, color: '#e11d48' }}>{trace.layer}: {trace.reason}</Text>
                          </Group>
                        )}
                      </Stack>
                      {trace.latency > 0 && (
                        <Box
                          style={{
                            fontSize: 9, fontWeight: 500, color: '#9ca3af',
                            backgroundColor: '#f3f4f6', padding: '2px 6px', borderRadius: 4, flexShrink: 0,
                          }}
                        >
                          {trace.latency.toFixed(0)}ms
                        </Box>
                      )}
                    </Group>
                  </Box>
                ))}
              </Stack>
            ) : (
              <Box style={{ textAlign: 'center' }} py={32}>
                <Box
                  style={{
                    width: 40, height: 40, margin: '0 auto 8px',
                    backgroundColor: '#f3f4f6', borderRadius: 8,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  <svg style={{ width: 20, height: 20, color: '#9ca3af' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                </Box>
                <Text size="xs" fw={500} c="#6b7280">No traces yet</Text>
                <Text style={{ fontSize: 10 }} c="dimmed" mt={2}>Send messages in the Playground to see traces</Text>
              </Box>
            )}
          </ScrollArea>
        </Paper>
      </Stack>
    </Box>
  );
}

// Icon Components
function MessageIcon() {
  return (
    <svg style={{ width: 16, height: 16 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
    </svg>
  );
}

function BlockIcon() {
  return (
    <svg style={{ width: 16, height: 16 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg style={{ width: 16, height: 16 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg style={{ width: 16, height: 16 }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}
