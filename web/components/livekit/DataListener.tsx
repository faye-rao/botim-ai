"use client";
import { useEffect } from "react";
import { RoomEvent } from "livekit-client";
import { useRoomContext } from "@livekit/components-react";

export function DataListener({ onData }: { onData: (data: any) => void }) {
  const room = useRoomContext();
  useEffect(() => {
    const handler = (payload: Uint8Array, _p?: any, _k?: any, topic?: string) => {
      if (topic !== "agent_events") return;
      try {
        onData(JSON.parse(new TextDecoder().decode(payload)));
      } catch {
        console.warn("[DataReceived] Failed to parse JSON");
      }
    };
    room.on(RoomEvent.DataReceived, handler);
    return () => {
      room.off(RoomEvent.DataReceived, handler);
    };
  }, [room, onData]);
  return null;
}
