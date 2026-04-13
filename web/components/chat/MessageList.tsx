'use client';
import { useRef, useEffect } from 'react';
import { Box, Group, Text, ScrollArea, Loader } from '@mantine/core';
import ReactMarkdown from 'react-markdown';
import { Message } from '@/lib/types';

const formatTime = (date: Date) =>
  date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

const AgentAvatar = () => (
  <Box style={{ width: 24, height: 24, borderRadius: '50%', background: 'linear-gradient(135deg, #8b5cf6, #4f46e5)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginRight: 8 }}>
    <svg width="12" height="12" fill="none" stroke="white" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  </Box>
);

const UserAvatar = () => (
  <Box style={{ width: 24, height: 24, borderRadius: '50%', background: '#e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginLeft: 8 }}>
    <svg width="12" height="12" fill="none" stroke="#4b5563" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
    </svg>
  </Box>
);

function MessageBubble({ message }: { message: Message }) {
  const isUser = message.type === 'user';
  return (
    <Box style={{ display: 'flex', justifyContent: isUser ? 'flex-end' : 'flex-start' }}>
      {!isUser && <AgentAvatar />}
      <Box style={{ maxWidth: '75%', display: 'flex', flexDirection: 'column', alignItems: isUser ? 'flex-end' : 'flex-start' }}>
        {!isUser && message.agent && (
          <Group gap={6} mb={2}>
            <Text size="xs" fw={500} style={{ fontSize: 10, color: '#374151' }}>{message.agent}</Text>
            <Text suppressHydrationWarning style={{ fontSize: 10, color: '#9ca3af' }}>{formatTime(message.timestamp)}</Text>
          </Group>
        )}
        {isUser && (
          <Group gap={6} mb={2} justify="flex-end">
            <Text size="xs" fw={500} style={{ fontSize: 10, color: '#374151' }}>You</Text>
            <Text suppressHydrationWarning style={{ fontSize: 10, color: '#9ca3af' }}>{formatTime(message.timestamp)}</Text>
          </Group>
        )}
        {isUser ? (
          <Box style={{ padding: '8px 12px', borderRadius: 12, borderTopRightRadius: 2, background: '#f3f4f6', color: '#1f2937' }}>
            <Text size="xs" style={{ lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{message.content}</Text>
          </Box>
        ) : (
          <Box style={{ padding: '8px 12px', borderRadius: 12, borderTopLeftRadius: 2, background: '#f5f3ff', color: '#1f2937', border: '1px solid #ede9fe' }}>
            <Box style={{ fontSize: 12, lineHeight: 1.6, wordBreak: 'break-word' }} className="markdown-body">
              <ReactMarkdown>{message.content}</ReactMarkdown>
            </Box>
          </Box>
        )}
      </Box>
      {isUser && <UserAvatar />}
    </Box>
  );
}

export function MessageList({ messages, isLoading }: { messages: Message[]; isLoading: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages]);

  return (
    <ScrollArea style={{ flex: 1 }}>
      <Box ref={scrollRef} style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} />
        ))}
        {isLoading && (
          <Box style={{ display: 'flex', justifyContent: 'flex-start' }}>
            <AgentAvatar />
            <Box style={{ padding: '8px 12px', borderRadius: 12, borderTopLeftRadius: 2, background: '#f5f3ff', border: '1px solid #ede9fe', display: 'flex', alignItems: 'center' }}>
              <Loader size="xs" color="violet" />
            </Box>
          </Box>
        )}
      </Box>
    </ScrollArea>
  );
}
