import { NextResponse } from 'next/server';

const BACKEND_URL = process.env.NEXT_PUBLIC_API_URL || '';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get('session_id');
  const userId = searchParams.get('user_id');

  if (!sessionId) {
    return NextResponse.json({ error: 'session_id is required' }, { status: 400 });
  }

  const backendUrl = new URL(`${BACKEND_URL}/sessions/detail`);
  backendUrl.searchParams.set('session_id', sessionId);
  if (userId) backendUrl.searchParams.set('user_id', userId);

  try {
    const response = await fetch(backendUrl.toString(), {
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: 'Session not found' },
        { status: response.status },
      );
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('Error fetching session detail:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
