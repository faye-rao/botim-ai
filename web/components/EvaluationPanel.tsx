'use client';

/**
 * EvaluationPanel - Agent-as-Tool Pattern Evaluation UI
 *
 * Tests the Orchestrator's ability to correctly route user messages
 * to the appropriate agent-tools:
 * - handle_remittance() -> Remittance Agent
 * - handle_faq() -> FAQ Agent
 * - handle_general() -> General Agent
 *
 * Metrics measured:
 * - Routing Accuracy: Did Orchestrator select correct agent-tool?
 * - Latency: Time from request to response
 * - Guardrail Rate: % blocked by safety filters
 */

import { useState, useEffect, useCallback } from 'react';
import {
  Box,
  Stack,
  Group,
  Flex,
  Text,
  Badge,
  Button,
  ScrollArea,
  Paper,
  Slider,
  Progress,
  Table,
  SegmentedControl,
  Alert,
} from '@mantine/core';

interface EvaluationConfig {
  domain: 'all' | 'general' | 'remittance' | 'faq';
  mode: 'chat' | 'voice' | 'both';
  sampleSize: number;
}

/**
 * TestResult - Result of a single routing test
 *
 * In Agent-as-Tool pattern, intent and domain represent the same thing:
 * which agent-tool the Orchestrator should route to.
 */
interface TestResult {
  id: string;
  prompt: string;
  expected_intent: string;    // Expected agent-tool (from test data)
  actual_intent: string;      // Agent-tool Orchestrator routed to
  expected_domain: string;    // Same as expected_intent
  actual_domain: string;      // Same as actual_intent
  response: string;
  latency_ms: number;
  intent_match: boolean;      // Did Orchestrator route correctly?
  domain_match: boolean;      // Same as intent_match
  guardrail_triggered: boolean;
  timestamp: string;
  mode: 'chat' | 'voice';
  // Detailed timing breakdown
  timing_details?: {
    orchestrator_routing_ms?: number;
    agent_execution_ms?: number;
    response_generation_ms?: number;
    total_ms?: number;
  };
  orchestrator_ms?: number;           // Orchestrator routing time
  agent_execution_ms?: number;        // Agent execution time (includes tools)
  response_generation_ms?: number;    // Response generation time (after agent returns)
  tools_used?: string[];              // List of tools called
}

/**
 * EvaluationMetrics - Aggregate metrics for Agent-as-Tool routing evaluation
 */
interface EvaluationMetrics {
  total_tests: number;
  completed: number;
  intent_accuracy: number;      // Routing accuracy (% correctly routed)
  domain_accuracy: number;      // Same as intent_accuracy in Agent-as-Tool
  guardrail_rate: number;       // % blocked by safety filters
  avg_latency_ms: number;
  by_domain: {                  // Per agent-tool breakdown
    [key: string]: {
      total: number;
      intent_correct: number;   // Routing correct count
      domain_correct: number;   // Same as intent_correct
      avg_latency: number;
    };
  };
}

interface EvaluationRun {
  run_id: string;
  status: 'running' | 'completed' | 'failed';
  config: EvaluationConfig;
  metrics: EvaluationMetrics;
  results: TestResult[];
  started_at: string;
  completed_at?: string;
}

export default function EvaluationPanel() {
  const [config, setConfig] = useState<EvaluationConfig>({
    domain: 'all',
    mode: 'chat',
    sampleSize: 100,
  });
  const [isRunning, setIsRunning] = useState(false);
  const [currentRun, setCurrentRun] = useState<EvaluationRun | null>(null);
  const [pastRuns, setPastRuns] = useState<EvaluationRun[]>([]);
  const [selectedTab, setSelectedTab] = useState<'config' | 'results' | 'history'>('config');
  const [error, setError] = useState<string | null>(null);

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

  const fetchPastRuns = useCallback(async () => {
    try {
      const response = await fetch(`${apiUrl}/evaluation/runs`);
      if (response.ok) {
        const data = await response.json();
        setPastRuns(data.runs || []);
      }
    } catch (err) {
      console.error('Error fetching past runs:', err);
    }
  }, [apiUrl]);

  // useEffect(() => {
  //   fetchPastRuns();
  // }, [fetchPastRuns]);

  // Poll for updates while running
  useEffect(() => {
    if (!isRunning || !currentRun?.run_id) return;

    const pollInterval = setInterval(async () => {
      try {
        const response = await fetch(`${apiUrl}/evaluation/runs/${currentRun.run_id}`);
        if (response.ok) {
          const data = await response.json();
          setCurrentRun(data);
          if (data.status === 'completed' || data.status === 'failed') {
            setIsRunning(false);
            fetchPastRuns();
          }
        }
      } catch (err) {
        console.error('Error polling evaluation status:', err);
      }
    }, 2000);

    return () => clearInterval(pollInterval);
  }, [isRunning, currentRun?.run_id, apiUrl, fetchPastRuns]);

  const startEvaluation = async () => {
    setError(null);
    setIsRunning(true);
    setSelectedTab('results');

    try {
      const response = await fetch(`${apiUrl}/evaluation/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });

      if (!response.ok) {
        throw new Error('Failed to start evaluation');
      }

      const data = await response.json();
      setCurrentRun(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start evaluation');
      setIsRunning(false);
    }
  };

  const stopEvaluation = async () => {
    if (!currentRun?.run_id) return;

    try {
      await fetch(`${apiUrl}/evaluation/runs/${currentRun.run_id}/stop`, {
        method: 'POST',
      });
      setIsRunning(false);
    } catch (err) {
      console.error('Error stopping evaluation:', err);
    }
  };

  const loadRun = (run: EvaluationRun) => {
    setCurrentRun(run);
    setSelectedTab('results');
  };

  return (
    <Box style={{ height: '100%', display: 'flex', flexDirection: 'column', background: '#f9fafb' }}>
      {/* Header */}
      <Box style={{ background: 'white', borderBottom: '1px solid #e5e7eb', padding: '12px 16px' }}>
        <Group justify="space-between">
          <Group gap={12}>
            <Box
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: 'linear-gradient(135deg, #10b981, #0d9488)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width={16} height={16} fill="none" stroke="white" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </Box>
            <Box>
              <Text size="sm" fw={600} c="dark.8">Agent-as-Tool Evaluation</Text>
              <Text size="xs" c="dimmed" style={{ fontSize: 10 }}>Test Orchestrator routing to agent-tools</Text>
            </Box>
          </Group>

          {/* Tabs */}
          <SegmentedControl
            size="xs"
            value={selectedTab}
            onChange={(v) => setSelectedTab(v as 'config' | 'results' | 'history')}
            data={[
              { label: 'Config', value: 'config' },
              { label: 'Results', value: 'results' },
              { label: 'History', value: 'history' },
            ]}
          />
        </Group>
      </Box>

      {/* Content */}
      <Box style={{ flex: 1, overflow: 'auto', padding: 16 }}>
        {selectedTab === 'config' && (
          <ConfigView
            config={config}
            setConfig={setConfig}
            onStart={startEvaluation}
            isRunning={isRunning}
            error={error}
          />
        )}

        {selectedTab === 'results' && (
          <ResultsView
            run={currentRun}
            isRunning={isRunning}
            onStop={stopEvaluation}
          />
        )}

        {selectedTab === 'history' && (
          <HistoryView runs={pastRuns} onLoadRun={loadRun} onRefresh={fetchPastRuns} />
        )}
      </Box>
    </Box>
  );
}

// Configuration View
interface ConfigViewProps {
  config: EvaluationConfig;
  setConfig: React.Dispatch<React.SetStateAction<EvaluationConfig>>;
  onStart: () => void;
  isRunning: boolean;
  error: string | null;
}

function ConfigView({ config, setConfig, onStart, isRunning, error }: ConfigViewProps) {
  return (
    <Stack gap="lg" style={{ maxWidth: 672, margin: '0 auto' }}>
      {/* Agent-Tool Selection */}
      <Paper withBorder p="md" radius="md">
        <Text size="xs" fw={600} c="dark.4" mb={12}>Target Agent-Tool</Text>
        <Flex gap={8}>
          {[
            { value: 'all', label: 'All Agents', count: '1000+' },
            { value: 'general', label: 'handle_general', count: '300' },
            { value: 'remittance', label: 'handle_remittance', count: '400' },
            { value: 'faq', label: 'handle_faq', count: '300' },
          ].map((opt) => (
            <Paper
              key={opt.value}
              withBorder
              p="xs"
              radius="md"
              style={{
                flex: 1,
                borderColor: config.domain === opt.value ? '#10b981' : '#e5e7eb',
                background: config.domain === opt.value ? '#f0fdf4' : 'white',
                cursor: 'pointer',
                borderWidth: 2,
                transition: 'all 0.15s',
              }}
              onClick={() => setConfig((c) => ({ ...c, domain: opt.value as EvaluationConfig['domain'] }))}
            >
              <Text size="xs" fw={500} c="dark.8">{opt.label}</Text>
              <Text style={{ fontSize: 10 }} c="dimmed" mt={2}>{opt.count} prompts</Text>
            </Paper>
          ))}
        </Flex>
      </Paper>

      {/* Mode Selection */}
      <Paper withBorder p="md" radius="md">
        <Text size="xs" fw={600} c="dark.4" mb={12}>Test Mode</Text>
        <Flex gap={8}>
          {[
            { value: 'chat', label: 'Chat Only', icon: ChatIcon },
            { value: 'voice', label: 'Voice Only', icon: VoiceIcon },
            { value: 'both', label: 'Both', icon: BothIcon },
          ].map((opt) => (
            <Paper
              key={opt.value}
              withBorder
              p="xs"
              radius="md"
              style={{
                flex: 1,
                borderColor: config.mode === opt.value ? '#10b981' : '#e5e7eb',
                background: config.mode === opt.value ? '#f0fdf4' : 'white',
                cursor: 'pointer',
                borderWidth: 2,
                transition: 'all 0.15s',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
              onClick={() => setConfig((c) => ({ ...c, mode: opt.value as EvaluationConfig['mode'] }))}
            >
              <opt.icon style={{ width: 16, height: 16, color: '#4b5563' }} />
              <Text size="xs" fw={500} c="dark.8">{opt.label}</Text>
            </Paper>
          ))}
        </Flex>
      </Paper>

      {/* Sample Size */}
      <Paper withBorder p="md" radius="md">
        <Text size="xs" fw={600} c="dark.4" mb={12}>Sample Size</Text>
        <Group gap={16} align="center">
          <Box style={{ flex: 1 }}>
            <Slider
              min={10}
              max={1000}
              step={10}
              value={config.sampleSize}
              onChange={(v) => setConfig((c) => ({ ...c, sampleSize: v }))}
              color="green"
            />
          </Box>
          <Box style={{ width: 80, textAlign: 'center' }}>
            <Text size="sm" fw={600} c="dark.8" span>{config.sampleSize}</Text>
            <Text style={{ fontSize: 10 }} c="dimmed" span ml={4}>prompts</Text>
          </Box>
        </Group>
        <Group justify="space-between" mt={4}>
          <Text style={{ fontSize: 10 }} c="dimmed">Quick (10)</Text>
          <Text style={{ fontSize: 10 }} c="dimmed">Full (1000)</Text>
        </Group>
      </Paper>

      {/* Metrics Preview */}
      <Paper withBorder p="md" radius="md">
        <Text size="xs" fw={600} c="dark.4" mb={12}>Metrics to Measure</Text>
        <Flex gap={8} wrap="wrap">
          {[
            { label: 'Routing Accuracy', desc: 'Orchestrator routes to correct agent-tool' },
            { label: 'Agent Selection', desc: 'handle_remittance / handle_faq / handle_general' },
            { label: 'Guardrail Triggers', desc: 'Safety filter activations' },
            { label: 'Response Latency', desc: 'Average response time' },
          ].map((metric) => (
            <Box
              key={metric.label}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                padding: 8,
                background: '#f9fafb',
                borderRadius: 6,
                flex: '1 1 calc(50% - 4px)',
              }}
            >
              <svg width={14} height={14} fill="#10b981" viewBox="0 0 20 20" style={{ marginTop: 2, flexShrink: 0 }}>
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
              <Box>
                <Text style={{ fontSize: 11 }} fw={500} c="dark.6">{metric.label}</Text>
                <Text style={{ fontSize: 10 }} c="dimmed">{metric.desc}</Text>
              </Box>
            </Box>
          ))}
        </Flex>
      </Paper>

      {/* Error Display */}
      {error && (
        <Alert
          color="red"
          icon={
            <svg width={16} height={16} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          }
        >
          <Text size="xs">{error}</Text>
        </Alert>
      )}

      {/* Start Button */}
      <Button
        fullWidth
        color="green"
        size="md"
        onClick={onStart}
        disabled={isRunning}
      >
        {isRunning ? 'Running...' : 'Start Evaluation'}
      </Button>
    </Stack>
  );
}

// Results View
interface ResultsViewProps {
  run: EvaluationRun | null;
  isRunning: boolean;
  onStop: () => void;
}

function ResultsView({ run, isRunning, onStop }: ResultsViewProps) {
  if (!run) {
    return (
      <Flex direction="column" align="center" justify="center" style={{ height: '100%' }} gap={4}>
        <svg width={48} height={48} fill="none" stroke="#9ca3af" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
        <Text size="sm" c="dimmed">No evaluation running</Text>
        <Text style={{ fontSize: 10 }} c="dimmed">Start an evaluation from the Config tab</Text>
      </Flex>
    );
  }

  const { metrics, results } = run;
  const progress = metrics.total_tests > 0 ? (metrics.completed / metrics.total_tests) * 100 : 0;

  return (
    <Stack gap={16}>
      {/* Progress Header */}
      <Paper withBorder p="md" radius="md">
        <Group justify="space-between" mb={12}>
          <Group gap={8}>
            <Box
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: isRunning
                  ? '#10b981'
                  : run.status === 'completed'
                  ? '#10b981'
                  : '#ef4444',
              }}
            />
            <Text size="xs" fw={500} c="dark.6">
              {isRunning ? 'Running' : run.status === 'completed' ? 'Completed' : 'Failed'}
            </Text>
          </Group>
          {isRunning && (
            <Button
              size="xs"
              color="red"
              variant="light"
              onClick={onStop}
            >
              Stop
            </Button>
          )}
        </Group>

        {/* Progress Bar */}
        <Progress value={progress} color="green" size="sm" radius="xl" />
        <Group justify="space-between" mt={4}>
          <Text style={{ fontSize: 10 }} c="dimmed">{metrics.completed} / {metrics.total_tests} tests</Text>
          <Text style={{ fontSize: 10 }} c="dimmed">{progress.toFixed(1)}%</Text>
        </Group>
      </Paper>

      {/* Metrics Grid */}
      <Flex gap={12}>
        <MetricCard
          label="Routing Accuracy"
          value={`${(metrics.intent_accuracy * 100).toFixed(1)}%`}
          color="emerald"
          icon={TargetIcon}
        />
        <MetricCard
          label="Agent-Tool Match"
          value={`${(metrics.domain_accuracy * 100).toFixed(1)}%`}
          color="blue"
          icon={DomainIcon}
        />
        <MetricCard
          label="Guardrail Rate"
          value={`${(metrics.guardrail_rate * 100).toFixed(1)}%`}
          color="amber"
          icon={ShieldIcon}
        />
        <MetricCard
          label="Avg Latency"
          value={`${metrics.avg_latency_ms.toFixed(0)}ms`}
          color="purple"
          icon={ClockIcon}
        />
      </Flex>

      {/* Agent-Tool Breakdown */}
      {Object.keys(metrics.by_domain).length > 0 && (
        <Paper withBorder p="md" radius="md">
          <Text size="xs" fw={600} c="dark.4" mb={12}>By Agent-Tool</Text>
          <Stack gap={12}>
            {Object.entries(metrics.by_domain).map(([domain, stats]) => (
              <Group key={domain} gap={12}>
                <Box style={{ width: 80 }}>
                  <Badge
                    size="xs"
                    color={domain === 'remittance' ? 'green' : domain === 'faq' ? 'blue' : 'gray'}
                    variant="light"
                  >
                    {domain}
                  </Badge>
                </Box>
                <Group gap={8} style={{ flex: 1 }}>
                  <Text style={{ fontSize: 10 }} c="dimmed">{stats.total} tests</Text>
                  <Text style={{ fontSize: 10 }} c="green.7">{((stats.intent_correct / stats.total) * 100).toFixed(1)}% routing</Text>
                  <Text style={{ fontSize: 10 }} c="blue.7">{((stats.domain_correct / stats.total) * 100).toFixed(1)}% agent</Text>
                  <Text style={{ fontSize: 10 }} c="violet.7">{stats.avg_latency.toFixed(0)}ms</Text>
                </Group>
              </Group>
            ))}
          </Stack>
        </Paper>
      )}

      {/* Results Table */}
      <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
        <Box style={{ padding: '8px 16px', borderBottom: '1px solid #f3f4f6' }}>
          <Text size="xs" fw={600} c="dark.4">Test Results</Text>
        </Box>
        <ScrollArea style={{ maxHeight: 300 }}>
          <Table striped highlightOnHover style={{ fontSize: 10 }}>
            <Table.Thead style={{ background: '#f9fafb', position: 'sticky', top: 0 }}>
              <Table.Tr>
                <Table.Th style={{ textAlign: 'center', fontWeight: 500, color: '#6b7280', padding: '8px' }}>Mode</Table.Th>
                <Table.Th style={{ fontWeight: 500, color: '#6b7280', padding: '8px' }}>Prompt</Table.Th>
                <Table.Th style={{ fontWeight: 500, color: '#6b7280', padding: '8px' }}>Expected Agent</Table.Th>
                <Table.Th style={{ fontWeight: 500, color: '#6b7280', padding: '8px' }}>Routed To</Table.Th>
                <Table.Th style={{ textAlign: 'center', fontWeight: 500, color: '#6b7280', padding: '8px' }}>Match</Table.Th>
                <Table.Th style={{ fontWeight: 500, color: '#6b7280', padding: '8px' }}>Expected Tool</Table.Th>
                <Table.Th style={{ fontWeight: 500, color: '#6b7280', padding: '8px' }}>Actual Tool</Table.Th>
                <Table.Th style={{ textAlign: 'center', fontWeight: 500, color: '#6b7280', padding: '8px' }}>Tool</Table.Th>
                <Table.Th style={{ textAlign: 'right', fontWeight: 500, color: '#6b7280', padding: '8px' }}>Orchestrator</Table.Th>
                <Table.Th style={{ textAlign: 'right', fontWeight: 500, color: '#6b7280', padding: '8px' }}>Agent</Table.Th>
                <Table.Th style={{ textAlign: 'right', fontWeight: 500, color: '#6b7280', padding: '8px' }}>Response Gen</Table.Th>
                <Table.Th style={{ textAlign: 'right', fontWeight: 500, color: '#6b7280', padding: '8px' }}>Total</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {results.slice(-50).reverse().map((result) => (
                <Table.Tr
                  key={result.id}
                  style={!result.domain_match ? { background: 'rgba(254,226,226,0.5)' } : undefined}
                >
                  <Table.Td style={{ textAlign: 'center', padding: '8px' }}>
                    <Badge
                      size="xs"
                      color={result.mode === 'voice' ? 'violet' : 'cyan'}
                      variant="light"
                    >
                      {result.mode === 'voice' ? '🎤' : '💬'}
                    </Badge>
                  </Table.Td>
                  <Table.Td style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#374151', padding: '8px' }}>
                    {result.prompt}
                  </Table.Td>
                  <Table.Td style={{ maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#6b7280', padding: '8px' }}>
                    {result.expected_intent}
                  </Table.Td>
                  <Table.Td style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#374151', padding: '8px' }}>
                    {result.actual_intent}
                  </Table.Td>
                  <Table.Td style={{ textAlign: 'center', padding: '8px' }}>
                    {result.intent_match ? (
                      <Text span c="green.7">✓</Text>
                    ) : (
                      <Text span c="red.6">✗</Text>
                    )}
                  </Table.Td>
                  <Table.Td style={{ padding: '8px' }}>
                    <Badge
                      size="xs"
                      color={result.expected_domain === 'remittance' ? 'green' : result.expected_domain === 'faq' ? 'blue' : 'gray'}
                      variant="light"
                    >
                      {result.expected_domain}
                    </Badge>
                  </Table.Td>
                  <Table.Td style={{ padding: '8px' }}>
                    <Badge
                      size="xs"
                      color={result.actual_domain === 'remittance' ? 'green' : result.actual_domain === 'faq' ? 'blue' : 'gray'}
                      variant="light"
                    >
                      {result.actual_domain}
                    </Badge>
                  </Table.Td>
                  <Table.Td style={{ textAlign: 'center', padding: '8px' }}>
                    {result.domain_match ? (
                      <Text span c="green.7">✓</Text>
                    ) : (
                      <Text span c="red.6">✗</Text>
                    )}
                  </Table.Td>
                  <Table.Td style={{ textAlign: 'right', color: '#2563eb', padding: '8px' }}>
                    {result.orchestrator_ms ? `${Math.round(result.orchestrator_ms)}ms` : '-'}
                  </Table.Td>
                  <Table.Td style={{ textAlign: 'right', color: '#7c3aed', padding: '8px' }}>
                    {result.agent_execution_ms ? `${Math.round(result.agent_execution_ms)}ms` : '-'}
                  </Table.Td>
                  <Table.Td style={{ textAlign: 'right', color: '#ea580c', padding: '8px' }}>
                    {result.response_generation_ms ? `${Math.round(result.response_generation_ms)}ms` : '-'}
                  </Table.Td>
                  <Table.Td style={{ textAlign: 'right', color: '#6b7280', padding: '8px' }}>
                    {Math.round(result.latency_ms)}ms
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Paper>
    </Stack>
  );
}

// History View
interface HistoryViewProps {
  runs: EvaluationRun[];
  onLoadRun: (run: EvaluationRun) => void;
  onRefresh: () => void;
}

function HistoryView({ runs, onLoadRun, onRefresh }: HistoryViewProps) {
  if (runs.length === 0) {
    return (
      <Flex direction="column" align="center" justify="center" style={{ height: '100%' }} gap={4}>
        <svg width={48} height={48} fill="none" stroke="#9ca3af" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <Text size="sm" c="dimmed">No evaluation history</Text>
        <Text style={{ fontSize: 10 }} c="dimmed">Run your first evaluation to see results here</Text>
      </Flex>
    );
  }

  return (
    <Stack gap={12}>
      <Group justify="space-between">
        <Text size="xs" fw={600} c="dark.4">Past Evaluations</Text>
        <Button size="xs" variant="subtle" color="gray" onClick={onRefresh}>
          Refresh
        </Button>
      </Group>

      <Stack gap={8}>
        {runs.map((run) => (
          <Paper
            key={run.run_id}
            withBorder
            p="sm"
            radius="md"
            style={{ cursor: 'pointer', transition: 'all 0.15s' }}
            onClick={() => onLoadRun(run)}
          >
            <Group justify="space-between">
              <Group gap={8}>
                <Box
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background:
                      run.status === 'completed'
                        ? '#10b981'
                        : run.status === 'running'
                        ? '#f59e0b'
                        : '#ef4444',
                  }}
                />
                <Text style={{ fontSize: 10, fontFamily: 'monospace' }} c="dimmed">
                  {run.run_id.slice(0, 8)}
                </Text>
              </Group>
              <Text style={{ fontSize: 10 }} c="dimmed">
                {new Date(run.started_at).toLocaleString()}
              </Text>
            </Group>
            <Group gap={16} mt={8}>
              <Text style={{ fontSize: 10 }} c="dimmed">{run.metrics.total_tests} tests</Text>
              <Text style={{ fontSize: 10 }} c="green.7">{(run.metrics.intent_accuracy * 100).toFixed(1)}% routing</Text>
              <Text style={{ fontSize: 10 }} c="blue.7">{(run.metrics.domain_accuracy * 100).toFixed(1)}% agent</Text>
              <Text style={{ fontSize: 10 }} c="violet.7">{run.metrics.avg_latency_ms.toFixed(0)}ms avg</Text>
            </Group>
          </Paper>
        ))}
      </Stack>
    </Stack>
  );
}

// Metric Card Component
interface MetricCardProps {
  label: string;
  value: string;
  color: 'emerald' | 'blue' | 'amber' | 'purple';
  icon: React.FC<{ style?: React.CSSProperties }>;
}

const metricColorMap = {
  emerald: { bg: '#f0fdf4', border: '#bbf7d0', text: '#065f46' },
  blue:    { bg: '#eff6ff', border: '#bfdbfe', text: '#1e40af' },
  amber:   { bg: '#fffbeb', border: '#fde68a', text: '#92400e' },
  purple:  { bg: '#f5f3ff', border: '#ddd6fe', text: '#5b21b6' },
};

function MetricCard({ label, value, color, icon: Icon }: MetricCardProps) {
  const colors = metricColorMap[color];

  return (
    <Box
      style={{
        flex: 1,
        background: colors.bg,
        border: `1px solid ${colors.border}`,
        borderRadius: 8,
        padding: 12,
        color: colors.text,
      }}
    >
      <Group gap={8} mb={4}>
        <Icon style={{ width: 14, height: 14 }} />
        <Text style={{ fontSize: 10, fontWeight: 500, opacity: 0.8 }}>{label}</Text>
      </Group>
      <Text size="lg" fw={700}>{value}</Text>
    </Box>
  );
}

// Icons
function ChatIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
    </svg>
  );
}

function VoiceIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
    </svg>
  );
}

function BothIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
    </svg>
  );
}

function TargetIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function DomainIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
    </svg>
  );
}

function ShieldIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  );
}

function ClockIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}
