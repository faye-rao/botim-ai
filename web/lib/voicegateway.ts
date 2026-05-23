export interface VoiceGatewayConfig {
  wsUrl: string;
}

export function getVoiceGatewayConfig(): VoiceGatewayConfig {
  const baseUrl = process.env.NEXT_PUBLIC_VOICEGATEWAY_URL ?? "http://localhost:8080";
  const wsUrl = baseUrl.replace(/^http:/, "ws:").replace(/^https:/, "wss:");
  return { wsUrl: `${wsUrl}/audio` };
}
