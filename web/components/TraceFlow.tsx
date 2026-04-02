'use client';

import { useEffect, useRef, useState } from 'react';
import { Box, Text } from '@mantine/core';
import mermaid from 'mermaid';
import { Graph } from '@/app/page';

mermaid.initialize({
  startOnLoad: false,
});

let _mermaidCounter = 0;

function MermaidChart({ chart, id }: { chart: string; id: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current || !chart) return;
    const safeId = `mf-${id}-${++_mermaidCounter}`;
    let cancelled = false;

    const raf = requestAnimationFrame(() => {
      mermaid
        .render(safeId, chart)
        .then(({ svg }) => {
          if (cancelled || !ref.current) return;
          ref.current.innerHTML = svg;
          const svgEl = ref.current.querySelector('svg');
          if (svgEl) {
            svgEl.style.width = '100%';
            svgEl.style.height = 'auto';
            svgEl.removeAttribute('width');
          }
        })
        .catch((err) => console.error('Mermaid render error:', err));
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [chart, id]);

  return <div ref={ref} />;
}

interface TraceFlowProps {
  graph: Graph[];
}

export default function TraceFlow({ graph }: TraceFlowProps) {
  const [collapsedIndexes, setCollapsedIndexes] = useState<Set<number>>(new Set());

  const toggle = (idx: number) => {
    setCollapsedIndexes((prev) => {
      const next = new Set(prev);
      next.has(idx) ? next.delete(idx) : next.add(idx);
      return next;
    });
  };

  if (!graph || graph.length === 0) {
    return (
      <Box
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
        }}
      >
        <Box
          style={{
            width: 40,
            height: 40,
            background: '#fff',
            borderRadius: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 10,
          }}
        >
          <svg width="22" height="22" fill="none" stroke="#9ca3af" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" />
          </svg>
        </Box>
        <Text size="xs" fw={600} style={{ color: '#868e96', letterSpacing: '0.04em' }}>No flow data yet</Text>
        <Text style={{ fontSize: 10, color: '#4b5563', letterSpacing: '0.02em' }} mt={2}>Agent graph will appear here</Text>
      </Box>
    );
  }

  return (
    <Box style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 4px' }}>
      {graph.map((item, idx) => {
        const isCollapsed = collapsedIndexes.has(idx);
        return (
          <Box
            key={idx}
            style={{
              borderRadius: 10,
              border: '1px solid rgba(124,58,237,0.22)',
              overflow: 'hidden',
              boxShadow: '0 2px 12px rgba(0,0,0,0.3)',
            }}
          >
            {/* Header */}
            <Box
              onClick={() => toggle(idx)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 10px',
                cursor: 'pointer',
                userSelect: 'none',
              }}
            >
              {/* Chevron */}
              <svg
                width="11" height="11" fill="#6d28d9" viewBox="0 0 20 20"
                style={{
                  flexShrink: 0,
                  transition: 'transform 0.15s',
                  transform: isCollapsed ? 'rotate(0deg)' : 'rotate(90deg)',
                }}
              >
                <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
              </svg>

              {/* Icon */}
              <Box
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 5,
                  background: '#7950f21a',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <svg width="10" height="10" fill="none" stroke="#7950f2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7" />
                </svg>
              </Box>

              <Text
                size="xs"
                fw={500}
                style={{
                  flex: 1,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontSize: 11,
                }}
              >
                {item.message || `Flow #${idx + 1}`}
              </Text>
            </Box>

            {/* Mermaid diagram */}
            {!isCollapsed && (
              <Box
                style={{
                  padding: '10px 8px',
                  borderTop: '1px solid rgba(124,58,237,0.15)',
                  overflowX: 'auto',
                }}
              >
                <MermaidChart chart={item.mermaid} id={`${idx}`} />
              </Box>
            )}
          </Box>
        );
      })}
    </Box>
  );
}
