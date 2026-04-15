'use client';

import { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react';
import { Box, Flex, Text, Button, UnstyledButton, Badge, Loader, Paper, ScrollArea, Group, Stack, Menu } from '@mantine/core';
import Chat, { QUICK_ACTIONS } from '@/components/Chat';
import VoiceChat from '@/components/VoiceChat';
import TracePanel, { TraceEvent } from '@/components/TracePanel';
import Sidebar from '@/components/Sidebar';
import AnalysisPanel from '@/components/AnalysisPanel';
import EvaluationPanel from '@/components/EvaluationPanel';
import GuardrailControls from '@/components/GuardrailControls';
import ReactMarkdown from 'react-markdown';

type Mode = 'text' | 'voice';
type NavItem = 'playground' | 'analysis' | 'evaluation' | 'traces';
type AnalysisTab = 'dashboard' | 'sessions' | 'traces';
type PlaygroundTab = 'playground' | 'history';

interface Session {
  session_id: string;
  created_at: string;
  expires_at: string;
  message_count: number;
  last_domain: string;
  last_intent: string;
  title: string
}

interface SessionMessage {
  content: string;
  type: SessionMessageType
  domain: string;
  intent: string;
  timestamp: string;
}

enum SessionMessageType {
  USER = 'user',
  AGENT = 'agent'
}

interface SessionDetail extends Session {
  messages: SessionMessage[];
}

export type Graph = {
  mermaid: string;
  message: string
};


function getDomainBadgeColor(domain: string): string {
  if (domain === 'remittance') return 'green';
  if (domain === 'customer_service') return 'blue';
  return 'gray';
}

export default function Home() {
  const [mode, setMode] = useState<Mode>('text');
  const [showTrace, setShowTrace] = useState(true);
  const [activeNav, setActiveNav] = useState<NavItem>('playground');
  const [activeAnalysisTab, setActiveAnalysisTab] = useState<AnalysisTab>('dashboard');
  const [playgroundTab, setPlaygroundTab] = useState<PlaygroundTab>('playground');
  const [sessionKey, setSessionKey] = useState(0);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string>('u1');
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [selectedSession, setSelectedSession] = useState<SessionDetail | null>(null);
  const [loadingSessionDetail, setLoadingSessionDetail] = useState(false);
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [connected, setConnected] = useState<boolean>(false);
  const [graph, setGraph] = useState<Graph[]>([])


  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const response = await fetch(`/api/sessions?user_id=${encodeURIComponent(selectedUserId)}`);
      if (response.ok) {
        const data = await response.json();
        setSessions(data.sessions || []);
      }
    } catch (error) {
      console.error('Error fetching sessions:', error);
    } finally {
      setLoadingSessions(false);
    }
  }, [selectedUserId]);

  useEffect(() => {
    if (playgroundTab === 'history') {
      fetchSessions();
    }
  }, [playgroundTab, fetchSessions]);

  const handleClearTrace = () => {
    setEvents([]);
    setGraph([])
  }

  const handleNewSession = (userId?: string) => {
    setSessionKey(prev => prev + 1);
    setSessionId(null);
    setPlaygroundTab('playground');
    setSelectedSession(null);
    handleClearTrace();
    if (userId) setSelectedUserId(userId);
  };

  const fetchSessionDetail = async (sessionId: string) => {
    setLoadingSessionDetail(true);
    try {
      const params = new URLSearchParams({ session_id: sessionId, user_id: selectedUserId });
      const response = await fetch(`/api/sessions/detail?${params.toString()}`);
      if (response.ok) {
        const data = await response.json();
        setSelectedSession(data);
      }
    } catch (error) {
      console.error('Error fetching session detail:', error);
    } finally {
      setLoadingSessionDetail(false);
    }
  };

  const handleBackToList = () => {
    setSelectedSession(null);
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

  const handleHistoryClick = () => {
    setSelectedSession(null);
    setSessions([])
    handleClearTrace()
    setPlaygroundTab('history')
  }

  return (
    <Box style={{ height: '100vh', display: 'flex', overflow: 'hidden', background: '#f3f4f6' }}>
      {/* Sidebar Navigation */}
      <Sidebar
        activeNav={activeNav}
        onNavChange={setActiveNav}
        activeAnalysisTab={activeAnalysisTab}
        onAnalysisTabChange={setActiveAnalysisTab}
      />

      {/* Main Content Area */}
      <Box style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>

        {/* Playground View */}
        <Box style={{ flex: 1, display: activeNav === 'playground' ? 'flex' : 'none', overflow: 'hidden' }}>

          {/* Left Side - Chat Interface (Playground) */}
          <Box
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: showTrace ? '50%' : '100%',
              transition: 'width 300ms',
              background: '#ffffff',
            }}
          >
            {/* Header with tabs */}
            <Box
              style={{
                background: '#ffffff',
                borderBottom: '1px solid #e5e7eb',
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 4,
                paddingBottom: 4,
              }}
            >
              <Flex align="center" justify="space-between" gap={6}>
                <Flex align="center" gap={6} style={{ flexShrink: 0 }}>
                  {/* Tabs */}
                  <Flex align="center">
                    <UnstyledButton
                      onClick={() => setPlaygroundTab('playground')}
                      style={{
                        padding: '2px 8px',
                        fontSize: 10,
                        fontWeight: 500,
                        color: playgroundTab === 'playground' ? '#7c3aed' : '#6b7280',
                        borderBottom: playgroundTab === 'playground' ? '2px solid #7c3aed' : '2px solid transparent',
                        transition: 'color 150ms',
                      }}
                    >
                      Playground
                    </UnstyledButton>
                    <UnstyledButton
                      onClick={handleHistoryClick}
                      style={{
                        padding: '2px 8px',
                        fontSize: 10,
                        fontWeight: 500,
                        color: playgroundTab === 'history' ? '#7c3aed' : '#6b7280',
                        borderBottom: playgroundTab === 'history' ? '2px solid #7c3aed' : '2px solid transparent',
                        transition: 'color 150ms',
                      }}
                    >
                      History
                    </UnstyledButton>
                  </Flex>

                  <Menu shadow="md" width={160} position="bottom-start" withArrow arrowSize={8}>
                    <Menu.Target>
                      <UnstyledButton
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '2px 6px',
                          fontSize: 10,
                          fontWeight: 500,
                          color: '#4b5563',
                          borderRadius: 4,
                          transition: 'color 150ms, background 150ms',
                        }}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLButtonElement).style.color = '#7c3aed';
                          (e.currentTarget as HTMLButtonElement).style.background = '#f5f3ff';
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLButtonElement).style.color = '#4b5563';
                          (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                        }}
                      >
                        <svg width={10} height={10} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        New Session
                        <svg width={8} height={8} fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ marginLeft: 2 }}>
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </UnstyledButton>
                    </Menu.Target>
                    <Menu.Dropdown>
                      {QUICK_ACTIONS.map((action) => (
                        <Menu.Item
                          key={action.user_id}
                          onClick={() => handleNewSession(action.user_id)}
                          style={{ fontSize: 11 }}
                        >
                          {action.label}
                        </Menu.Item>
                      ))}
                    </Menu.Dropdown>
                  </Menu>
                </Flex>

                <Flex align="center" gap={4} style={{ flexShrink: 0 }}>
                  {/* Guardrail Controls */}
                  {/* <GuardrailControls compact /> */}

                  {/* Trace Toggle */}
                  <UnstyledButton
                    onClick={() => setShowTrace(!showTrace)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 6px',
                      borderRadius: 4,
                      fontSize: 10,
                      fontWeight: 500,
                      background: showTrace ? '#ede9fe' : '#f3f4f6',
                      color: showTrace ? '#6d28d9' : '#4b5563',
                      transition: 'background 200ms, color 200ms',
                    }}
                  >
                    <svg width={10} height={10} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    Trace
                  </UnstyledButton>
                </Flex>
              </Flex>
            </Box>

            {/* Main Interface - Switch between playground/history and text/voice */}
            <Box style={{ flex: 1, background: '#f9fafb', overflow: 'hidden' }}>
              {playgroundTab === 'playground' ? (
                mode === 'text' ? (
                  <Chat key={sessionKey}
                    sessionId={sessionId}
                    onSessionIdChange={setSessionId}
                    setEvents={setEvents}
                    setConnected={setConnected}
                    setGraph={setGraph}
                    initialUserId={selectedUserId}
                  />
                ) : (
                  <VoiceChat onBackToText={() => setMode('text')} sessionId={sessionId} onSessionIdChange={setSessionId} />
                )
              ) : (
                /* History View */
                <ScrollArea style={{ height: '100%' }} p="md">
                  {selectedSession ? (
                    /* Session Detail View */
                    <Stack style={{ height: '100%' }} gap="md">
                      <Flex align="center" gap={8}>
                        <UnstyledButton
                          onClick={handleBackToList}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 10,
                            padding: '4px 8px',
                            color: '#4b5563',
                            borderRadius: 4,
                            transition: 'color 150ms, background 150ms',
                          }}
                          onMouseEnter={e => {
                            (e.currentTarget as HTMLButtonElement).style.color = '#7c3aed';
                            (e.currentTarget as HTMLButtonElement).style.background = '#f5f3ff';
                          }}
                          onMouseLeave={e => {
                            (e.currentTarget as HTMLButtonElement).style.color = '#4b5563';
                            (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                          }}
                        >
                          <svg width={12} height={12} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                          </svg>
                          Back
                        </UnstyledButton>

                        <Box style={{ flex: 1 }}>
                          <Flex align="center" gap={8}>
                            <Text style={{ fontSize: 10, fontFamily: 'monospace', color: '#9ca3af' }}>
                              {selectedSession.session_id.slice(0, 12)}...
                            </Text>
                            <Badge
                              size="xs"
                              color={getDomainBadgeColor(selectedSession.last_domain)}
                              variant="light"
                            >
                              {selectedSession.last_domain || 'general'}
                            </Badge>
                          </Flex>
                        </Box>

                        <Text style={{ fontSize: 10, color: '#9ca3af' }}>
                          {selectedSession.message_count} messages
                        </Text>
                      </Flex>

                      {loadingSessionDetail ? (
                        <Flex align="center" justify="center" style={{ flex: 1 }}>
                          <Loader size="sm" color="violet" />
                        </Flex>
                      ) : (
                        <Stack gap={12}>
                          {selectedSession.messages?.map((msg, idx) => {
                            if (!Object.values(SessionMessageType).includes(msg.type) || !msg.content.length) return

                            return <Stack key={idx} gap={8}>
                              {/* User Message */}
                              {msg.type === SessionMessageType.USER && (
                                <Flex justify="flex-end">
                                  <Box style={{ maxWidth: '80%' }}>
                                    <Flex align="center" gap={6} mb={2} justify="flex-end">
                                      <Text style={{ fontSize: 10, fontWeight: 500, color: '#374151' }}>You</Text>
                                      <Text style={{ fontSize: 10, color: '#9ca3af' }}>{formatDate(msg.timestamp)}</Text>
                                    </Flex>
                                    <Box
                                      style={{
                                        padding: '8px 12px',
                                        background: '#f3f4f6',
                                        color: '#1f2937',
                                        borderRadius: '12px 12px 2px 12px',
                                      }}
                                    >
                                      <Text style={{ fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                                        {msg.content}
                                      </Text>
                                    </Box>
                                  </Box>
                                </Flex>
                              )}

                              {/* Agent Response */}
                              {msg.type === SessionMessageType.AGENT && (
                                <Flex justify="flex-start">
                                  <Box style={{ maxWidth: '80%' }}>
                                    <Flex align="center" gap={6} mb={2}>
                                      <Badge
                                        size="xs"
                                        color={getDomainBadgeColor(msg.domain)}
                                        variant="light"
                                      >
                                        {msg.domain}
                                      </Badge>
                                      <Text style={{ fontSize: 10, color: '#9ca3af' }}>{msg.intent}</Text>
                                    </Flex>
                                    <Box
                                      style={{
                                        padding: '8px 12px',
                                        background: '#f5f3ff',
                                        color: '#1f2937',
                                        borderRadius: '12px 12px 12px 2px',
                                        border: '1px solid #ede9fe',
                                      }}
                                    >
                                      <Text style={{ fontSize: 12, lineHeight: 1.6, wordBreak: 'break-word' }} className="markdown-body">
                                        <ReactMarkdown>{msg.content}</ReactMarkdown>
                                      </Text>
                                    </Box>
                                  </Box>
                                </Flex>
                              )}
                            </Stack>
                          })}
                        </Stack>
                      )}
                    </Stack>
                  ) : (
                    /* Session List View */
                    <Stack gap="md">
                      <Flex align="center" justify="space-between">
                        <Text size="sm" fw={600} c="dark.4">Session History</Text>
                        <Button
                          onClick={fetchSessions}
                          disabled={loadingSessions}
                          size="xs"
                          variant="light"
                          color="violet"
                          style={{ fontSize: 10 }}
                        >
                          {loadingSessions ? 'Loading...' : 'Refresh'}
                        </Button>
                      </Flex>

                      {loadingSessions && sessions.length === 0 ? (
                        <Flex align="center" justify="center" style={{ height: 128 }}>
                          <Loader size="sm" color="violet" />
                        </Flex>
                      ) : sessions.length === 0 ? (
                        <Flex direction="column" align="center" justify="center" style={{ height: 128 }} gap={8}>
                          <svg width={32} height={32} fill="none" stroke="#d1d5db" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                          </svg>
                          <Text size="xs" c="dimmed">No sessions yet</Text>
                          <Button
                            onClick={() => handleNewSession()}
                            size="xs"
                            color="violet"
                            style={{ fontSize: 10 }}
                          >
                            Start New Session
                          </Button>
                        </Flex>
                      ) : (
                        <Stack gap={8}>
                          {sessions.map((session) => (
                            <Paper
                              key={session.session_id}
                              withBorder
                              p="sm"
                              radius="md"
                              onClick={() => fetchSessionDetail(session.session_id)}
                              style={{
                                cursor: 'pointer',
                                transition: 'border-color 150ms, box-shadow 150ms',
                              }}
                              onMouseEnter={e => {
                                (e.currentTarget as HTMLDivElement).style.borderColor = '#c4b5fd';
                                (e.currentTarget as HTMLDivElement).style.boxShadow = '0 1px 3px rgba(0,0,0,0.08)';
                              }}
                              onMouseLeave={e => {
                                (e.currentTarget as HTMLDivElement).style.borderColor = '';
                                (e.currentTarget as HTMLDivElement).style.boxShadow = '';
                              }}
                            >
                              <Flex align="flex-start" justify="space-between">
                                <Box style={{ flex: 1, minWidth: 0 }}>
                                  <Flex align="center" gap={8}>
                                    <Text style={{ fontSize: 10, fontFamily: 'monospace', color: '#9ca3af', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {session.session_id.slice(0, 8)}...
                                    </Text>
                                    <Badge
                                      size="xs"
                                      color={getDomainBadgeColor(session.last_domain)}
                                      variant="light"
                                    >
                                      {session.last_domain || 'general'}
                                    </Badge>
                                  </Flex>
                                  <Text size="xs" c="dimmed" mt={4} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {session.title || 'No messages'}
                                  </Text>
                                </Box>
                                <Box style={{ textAlign: 'right', flexShrink: 0, marginLeft: 8 }}>
                                  <Text style={{ fontSize: 10, color: '#9ca3af' }}>
                                    {formatDate(session.created_at)}
                                  </Text>
                                  <Text style={{ fontSize: 10, color: '#7c3aed', fontWeight: 500 }}>
                                    {session.message_count} msg{session.message_count !== 1 ? 's' : ''}
                                  </Text>
                                </Box>
                              </Flex>
                            </Paper>
                          ))}
                        </Stack>
                      )}
                    </Stack>
                  )}
                </ScrollArea>
              )}
            </Box>
          </Box>

          {/* Right Side - Trace Panel */}
          {showTrace && (
            <Box style={{ width: '50%', borderLeft: '1px solid #e5e7eb', background: '#ffffff' }}>
              <TracePanel
                events={events}
                sessionId={sessionId}
                connected={connected}
                graph={graph}
                handleClearTrace={handleClearTrace}
              />
            </Box>
          )}
        </Box>

        {/* Analysis Panel - Always mounted to collect events */}
        <Box style={{ flex: 1, display: activeNav === 'analysis' ? 'flex' : 'none' }}>
          <AnalysisPanel activeTab={activeAnalysisTab} onTabChange={setActiveAnalysisTab} />
        </Box>

        {/* Evaluation Panel */}
        <Box style={{ flex: 1, display: activeNav === 'evaluation' ? 'flex' : 'none' }}>
          <EvaluationPanel />
        </Box>

        {/* Traces Panel */}
        <Box style={{ flex: 1, display: activeNav === 'traces' ? 'flex' : 'none' }}>
          <Box style={{ height: '100%', background: '#ffffff' }}>
            <TracePanel
              events={events}
              sessionId={sessionId}
              connected={connected}
              graph={graph}
              handleClearTrace={handleClearTrace}
            />
          </Box>
        </Box>

      </Box>
    </Box>
  );
}
