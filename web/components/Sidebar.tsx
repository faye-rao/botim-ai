'use client';

import { useState } from 'react';
import { Box, Stack, Text, UnstyledButton } from '@mantine/core';

type NavItem = 'playground' | 'analysis' | 'evaluation' | 'traces';
type AnalysisSubItem = 'dashboard' | 'sessions' | 'traces';

interface SidebarProps {
  activeNav: NavItem;
  onNavChange: (nav: NavItem) => void;
  activeAnalysisTab?: AnalysisSubItem;
  onAnalysisTabChange?: (tab: AnalysisSubItem) => void;
}

export default function Sidebar({ activeNav, onNavChange, activeAnalysisTab, onAnalysisTabChange }: SidebarProps) {
  const [analyticsExpanded, setAnalyticsExpanded] = useState(activeNav === 'analysis');

  const handleAnalyticsClick = () => {
    if (activeNav !== 'analysis') {
      onNavChange('analysis');
    }
    setAnalyticsExpanded(!analyticsExpanded);
  };

  const handleSubItemClick = (tab: AnalysisSubItem) => {
    onNavChange('analysis');
    onAnalysisTabChange?.(tab);
  };

  return (
    <Box
      style={{
        width: 192,
        background: '#1e1b4b',
        color: 'white',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Logo/Header */}
      <Box style={{ padding: '12px', borderBottom: '1px solid rgba(49, 46, 129, 0.5)' }}>
        <Box style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Box
            style={{
              width: 24,
              height: 24,
              borderRadius: 8,
              background: 'linear-gradient(135deg, #8b5cf6, #4f46e5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <svg
              style={{ width: 12, height: 12, color: 'white' }}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </Box>
          <Box>
            <Text
              style={{
                fontWeight: 600,
                fontSize: 12,
                color: 'white',
                lineHeight: 1.2,
              }}
            >
              Agentic Apps
            </Text>
          </Box>
        </Box>
      </Box>

      {/* Navigation */}
      <Box
        component="nav"
        style={{
          flex: 1,
          paddingTop: 12,
          paddingBottom: 12,
          overflowY: 'auto',
        }}
      >
        {/* Playground */}
        <NavButton
          icon={PlaygroundIcon}
          label="Playground"
          active={activeNav === 'playground'}
          onClick={() => onNavChange('playground')}
        />

        {/* Tools */}
        {/* <NavButton icon={ToolsIcon} label="Tools" active={false} /> */}

        {/* Analytics Section */}
        <Box style={{ marginTop: 4 }}>
          {/* <NavButton
            icon={AnalyticsIcon}
            label="Analytics"
            active={activeNav === 'analysis'}
            onClick={handleAnalyticsClick}
            hasChevron
            expanded={analyticsExpanded}
          /> */}

          {/* Sub-items */}
          {analyticsExpanded && (
            <Box
              style={{
                marginLeft: 16,
                borderLeft: '1px solid rgba(55, 48, 163, 0.5)',
              }}
            >
              <SubNavButton
                label="Dashboard"
                active={activeNav === 'analysis' && activeAnalysisTab === 'dashboard'}
                onClick={() => handleSubItemClick('dashboard')}
              />
              <SubNavButton
                label="Sessions"
                active={activeNav === 'analysis' && activeAnalysisTab === 'sessions'}
                onClick={() => handleSubItemClick('sessions')}
              />
              <SubNavButton
                label="Traces"
                active={activeNav === 'analysis' && activeAnalysisTab === 'traces'}
                onClick={() => handleSubItemClick('traces')}
              />
            </Box>
          )}
        </Box>

        {/* Evaluation */}
        {/* <NavButton
          icon={EvaluationIcon}
          label="Evaluation"
          active={activeNav === 'evaluation'}
          onClick={() => onNavChange('evaluation')}
        /> */}

        {/* Traces */}
        {/* <NavButton
          icon={TracesIcon}
          label="Traces"
          active={activeNav === 'traces'}
          onClick={() => onNavChange('traces')}
        /> */}
      </Box>
    </Box>
  );
}

// Navigation Button Component
interface NavButtonProps {
  icon: React.FC<{ style?: React.CSSProperties }>;
  label: string;
  active?: boolean;
  onClick?: () => void;
  hasChevron?: boolean;
  expanded?: boolean;
  highlighted?: boolean;
}

function NavButton({ icon: Icon, label, active, onClick, hasChevron, expanded, highlighted }: NavButtonProps) {
  const isActive = active || highlighted;

  return (
    <UnstyledButton
      onClick={onClick}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 6,
        paddingBottom: 6,
        fontSize: 12,
        transition: 'background 150ms ease, color 150ms ease',
        background: isActive ? 'rgba(79, 70, 229, 0.3)' : 'transparent',
        color: isActive ? 'white' : 'rgb(199, 210, 254)',
        borderLeft: isActive ? '2px solid #a78bfa' : '2px solid transparent',
        cursor: onClick ? 'pointer' : 'default',
      }}
      onMouseEnter={(e) => {
        if (!isActive) {
          (e.currentTarget as HTMLButtonElement).style.background = 'rgba(55, 48, 163, 0.3)';
          (e.currentTarget as HTMLButtonElement).style.color = 'white';
        }
      }}
      onMouseLeave={(e) => {
        if (!isActive) {
          (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
          (e.currentTarget as HTMLButtonElement).style.color = 'rgb(199, 210, 254)';
        }
      }}
    >
      <Icon style={{ width: 14, height: 14, flexShrink: 0 }} />
      <Text
        component="span"
        style={{
          fontWeight: 500,
          flex: 1,
          textAlign: 'left',
          fontSize: 12,
        }}
      >
        {label}
      </Text>
      {hasChevron && (
        <svg
          style={{
            width: 12,
            height: 12,
            transition: 'transform 200ms ease',
            transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
          }}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
      )}
    </UnstyledButton>
  );
}

// Sub Navigation Button
interface SubNavButtonProps {
  label: string;
  active?: boolean;
  onClick?: () => void;
}

function SubNavButton({ label, active, onClick }: SubNavButtonProps) {
  return (
    <UnstyledButton
      onClick={onClick}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 4,
        paddingBottom: 4,
        fontSize: 10,
        transition: 'background 150ms ease, color 150ms ease',
        background: active ? 'rgba(79, 70, 229, 0.2)' : 'transparent',
        color: active ? 'white' : 'rgb(165, 180, 252)',
        cursor: 'pointer',
      }}
      onMouseEnter={(e) => {
        if (!active) {
          (e.currentTarget as HTMLButtonElement).style.background = 'rgba(55, 48, 163, 0.2)';
          (e.currentTarget as HTMLButtonElement).style.color = 'white';
        }
      }}
      onMouseLeave={(e) => {
        if (!active) {
          (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
          (e.currentTarget as HTMLButtonElement).style.color = 'rgb(165, 180, 252)';
        }
      }}
    >
      <Box
        style={{
          width: 4,
          height: 4,
          borderRadius: '50%',
          background: active ? '#a78bfa' : '#4f46e5',
          flexShrink: 0,
        }}
      />
      <Text
        component="span"
        style={{ fontWeight: 500, fontSize: 10 }}
      >
        {label}
      </Text>
    </UnstyledButton>
  );
}

// Icons
function ToolsIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function PlaygroundIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
  );
}

function AnalyticsIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
  );
}

function EvaluationIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function TracesIcon({ style }: { style?: React.CSSProperties }) {
  return (
    <svg style={style} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}
