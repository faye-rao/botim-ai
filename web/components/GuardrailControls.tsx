'use client';

import { useState, useEffect } from 'react';
import {
  Box,
  Stack,
  Group,
  Text,
  Paper,
  Switch,
  Popover,
  Divider,
  ThemeIcon,
  Badge,
  UnstyledButton,
} from '@mantine/core';

interface GuardrailStatus {
  guardrails_enabled: boolean;
  layer1_regex_enabled: boolean;
  layer2_llm_enabled: boolean;
  effective_layer1: boolean;
  effective_layer2: boolean;
}

interface GuardrailControlsProps {
  compact?: boolean;
}

// Shield icon SVG
function ShieldIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  );
}

// Lightning bolt icon SVG
function BoltIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
    </svg>
  );
}

// Lightbulb icon SVG
function LightbulbIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
    </svg>
  );
}

// Chevron down icon SVG
function ChevronDownIcon({ flipped = false }: { flipped?: boolean }) {
  return (
    <svg
      width={8}
      height={8}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      style={{ transform: flipped ? 'rotate(180deg)' : 'none', transition: 'transform 200ms' }}
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
    </svg>
  );
}

export default function GuardrailControls({ compact = false }: GuardrailControlsProps) {
  const [guardrailStatus, setGuardrailStatus] = useState<GuardrailStatus | null>(null);
  const [popoverOpened, setPopoverOpened] = useState(false);

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

  useEffect(() => {
    // fetchGuardrailStatus();
    // const interval = setInterval(fetchGuardrailStatus, 5000);
    // return () => clearInterval(interval);
  }, []);

  const fetchGuardrailStatus = async () => {
    try {
      const res = await fetch(`${apiUrl}/guardrails/status`);
      const data = await res.json();
      setGuardrailStatus(data);
    } catch (error) {
      console.error('Failed to fetch guardrail status:', error);
    }
  };

  const toggleGuardrails = async (enabled: boolean) => {
    try {
      await fetch(`${apiUrl}/guardrails/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      fetchGuardrailStatus();
    } catch (error) {
      console.error('Failed to toggle guardrails:', error);
    }
  };

  const toggleLayer = async (layer: 'layer1' | 'layer2', enabled: boolean) => {
    try {
      await fetch(`${apiUrl}/guardrails/${layer}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      fetchGuardrailStatus();
    } catch (error) {
      console.error(`Failed to toggle ${layer}:`, error);
    }
  };

  if (!guardrailStatus) {
    return (
      <Box
        style={{
          padding: '6px 12px',
          backgroundColor: '#f1f5f9',
          borderRadius: 8,
          fontSize: 14,
          color: '#64748b',
        }}
      >
        Loading...
      </Box>
    );
  }

  // Compact view for Playground header
  if (compact) {
    const enabled = guardrailStatus.guardrails_enabled;

    return (
      <Popover
        opened={popoverOpened}
        onChange={setPopoverOpened}
        position="bottom-end"
        offset={8}
        shadow="xl"
        radius="md"
        width={288}
        withArrow={false}
      >
        <Popover.Target>
          <UnstyledButton
            onClick={() => setPopoverOpened((o) => !o)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              padding: '2px 6px',
              borderRadius: 4,
              fontSize: 10,
              fontWeight: 500,
              border: '1px solid',
              transition: 'background-color 200ms',
              backgroundColor: enabled ? '#ecfdf5' : '#fff1f2',
              color: enabled ? '#047857' : '#be123c',
              borderColor: enabled ? '#a7f3d0' : '#fecdd3',
              cursor: 'pointer',
            }}
          >
            <ShieldIcon size={10} />
            <span>Guardrail</span>
            <ChevronDownIcon flipped={popoverOpened} />
          </UnstyledButton>
        </Popover.Target>

        <Popover.Dropdown style={{ padding: 0, overflow: 'hidden' }}>
          {/* Dropdown Header */}
          <Box
            style={{
              padding: '12px 16px',
              backgroundColor: '#f8fafc',
              borderBottom: '1px solid #e2e8f0',
            }}
          >
            <Text fw={600} size="sm" c="#1e293b">
              Guardrail Settings
            </Text>
            <Text size="xs" c="#64748b" mt={2}>
              Configure protection layers
            </Text>
          </Box>

          <Stack gap="md" p="md">
            {/* Master Toggle */}
            <Group justify="space-between" wrap="nowrap">
              <Group gap="xs" wrap="nowrap">  
                <ThemeIcon
                  size={32}
                  radius="md"
                  color={guardrailStatus.guardrails_enabled ? 'green' : 'gray'}
                  variant="light"
                >
                  <ShieldIcon size={16} />
                </ThemeIcon>
                <Box>
                  <Text fw={500} size="sm" c="#1e293b">
                    Master
                  </Text>
                  <Text fz={11} c="#64748b">
                    All protection
                  </Text>
                </Box>
              </Group>
              <Switch
                checked={guardrailStatus.guardrails_enabled}
                onChange={(e) => toggleGuardrails(e.currentTarget.checked)}
                color="green"
                size="sm"
              />
            </Group>

            <Divider color="#f1f5f9" />

            {/* Layer 1 */}
            <Group justify="space-between" wrap="nowrap">
              <Group gap="xs" wrap="nowrap">
                <ThemeIcon
                  size={32}
                  radius="md"
                  color={guardrailStatus.effective_layer1 ? 'indigo' : 'gray'}
                  variant="light"
                >
                  <BoltIcon size={16} />
                </ThemeIcon>
                <Box>
                  <Text fw={500} size="sm" c="#1e293b">
                    Layer 1
                  </Text>
                  <Text fz={11} c="#64748b">
                    Regex • &lt;5ms
                  </Text>
                </Box>
              </Group>
              <Switch
                checked={guardrailStatus.layer1_regex_enabled}
                onChange={(e) => toggleLayer('layer1', e.currentTarget.checked)}
                color="indigo"
                size="sm"
              />
            </Group>

            {/* Layer 2 */}
            <Group justify="space-between" wrap="nowrap">
              <Group gap="xs" wrap="nowrap">
                <ThemeIcon
                  size={32}
                  radius="md"
                  color={guardrailStatus.effective_layer2 ? 'violet' : 'gray'}
                  variant="light"
                >
                  <LightbulbIcon size={16} />
                </ThemeIcon>
                <Box>
                  <Text fw={500} size="sm" c="#1e293b">
                    Layer 2
                  </Text>
                  <Text fz={11} c="#64748b">
                    LLM • ~200ms
                  </Text>
                </Box>
              </Group>
              <Switch
                checked={guardrailStatus.layer2_llm_enabled}
                onChange={(e) => toggleLayer('layer2', e.currentTarget.checked)}
                color="violet"
                size="sm"
              />
            </Group>
          </Stack>
        </Popover.Dropdown>
      </Popover>
    );
  }

  // Full view
  return (
    <Stack gap="sm">
      {/* Master Toggle */}
      <Paper
        withBorder
        radius="xl"
        style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0' }}
        p="md"
      >
        <Group justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <ThemeIcon
              size={40}
              radius="md"
              color={guardrailStatus.guardrails_enabled ? 'green' : 'gray'}
              variant="light"
            >
              <ShieldIcon size={20} />
            </ThemeIcon>
            <Box>
              <Text fw={500} c="#1e293b">
                Master Toggle
              </Text>
              <Text size="sm" c="#64748b">
                Enable or disable all guardrails
              </Text>
            </Box>
          </Group>
          <Switch
            checked={guardrailStatus.guardrails_enabled}
            onChange={(e) => toggleGuardrails(e.currentTarget.checked)}
            color="green"
            size="md"
          />
        </Group>
      </Paper>

      {/* Layer 1 */}
      <Paper
        withBorder
        radius="xl"
        style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0' }}
        p="md"
      >
        <Group justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <ThemeIcon
              size={40}
              radius="md"
              color={guardrailStatus.effective_layer1 ? 'indigo' : 'gray'}
              variant="light"
            >
              <BoltIcon size={20} />
            </ThemeIcon>
            <Box>
              <Text fw={500} c="#1e293b">
                Layer 1: Regex Patterns
              </Text>
              <Text size="sm" c="#64748b">
                Fast pattern matching (FREE, &lt;5ms)
              </Text>
            </Box>
          </Group>
          <Group gap="sm" wrap="nowrap">
            <Badge
              size="sm"
              radius="xl"
              color={guardrailStatus.effective_layer1 ? 'green' : 'gray'}
              variant="light"
            >
              {guardrailStatus.effective_layer1 ? 'Active' : 'Inactive'}
            </Badge>
            <Switch
              checked={guardrailStatus.layer1_regex_enabled}
              onChange={(e) => toggleLayer('layer1', e.currentTarget.checked)}
              color="indigo"
              size="md"
            />
          </Group>
        </Group>
      </Paper>

      {/* Layer 2 */}
      <Paper
        withBorder
        radius="xl"
        style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0' }}
        p="md"
      >
        <Group justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <ThemeIcon
              size={40}
              radius="md"
              color={guardrailStatus.effective_layer2 ? 'violet' : 'gray'}
              variant="light"
            >
              <LightbulbIcon size={20} />
            </ThemeIcon>
            <Box>
              <Text fw={500} c="#1e293b">
                Layer 2: LLM Classifier
              </Text>
              <Text size="sm" c="#64748b">
                AI-powered analysis (~$0.0005, ~200ms)
              </Text>
            </Box>
          </Group>
          <Group gap="sm" wrap="nowrap">
            <Badge
              size="sm"
              radius="xl"
              color={guardrailStatus.effective_layer2 ? 'green' : 'gray'}
              variant="light"
            >
              {guardrailStatus.effective_layer2 ? 'Active' : 'Inactive'}
            </Badge>
            <Switch
              checked={guardrailStatus.layer2_llm_enabled}
              onChange={(e) => toggleLayer('layer2', e.currentTarget.checked)}
              color="violet"
              size="md"
            />
          </Group>
        </Group>
      </Paper>
    </Stack>
  );
}
