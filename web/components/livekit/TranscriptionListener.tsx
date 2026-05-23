"use client";
import { useEffect } from "react";
import { RoomEvent } from "livekit-client";
import { useRoomContext } from "@livekit/components-react";

export function TranscriptionListener({
  onSegment,
}: {
  onSegment: (id: string, text: string, isFinal: boolean, isAgent: boolean) => void;
}) {
  const room = useRoomContext();
  useEffect(() => {
    const handler = (segments: any[], participant?: any) => {
      const isAgent = participant?.isAgent === true;
      segments.forEach((seg) => onSegment(seg.id, seg.text, seg.final, isAgent));
    };
    room.on(RoomEvent.TranscriptionReceived, handler);
    return () => {
      room.off(RoomEvent.TranscriptionReceived, handler);
    };
  }, [room, onSegment]);
  return null;
}
