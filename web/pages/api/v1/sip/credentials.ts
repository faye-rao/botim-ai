import type { NextApiRequest, NextApiResponse } from "next";

export type SipCredentialsResponse =
  | { configured: false }
  | {
      configured: true;
      wsServer: string;
      sipUri: string;
      password: string;
      destination: string;
      iceServers: RTCIceServer[];
    };

export default function handler(_req: NextApiRequest, res: NextApiResponse<SipCredentialsResponse>) {
  const wsServer = process.env.SIP_WS_SERVER;
  const domain = process.env.SIP_DOMAIN;
  const user = process.env.SIP_USER;
  const password = process.env.SIP_PASSWORD;
  const destExt = process.env.SIP_DESTINATION ?? "9000";

  if (!wsServer || !domain || !user || !password) {
    return res.json({ configured: false });
  }

  // Default: Cloudflare STUN (accessible in China, needed to get public srflx candidates)
  // Chrome mDNS privacy hides host IPs so FreeSWITCH can only use srflx candidates
  let iceServers: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];
  if (process.env.SIP_ICE_SERVERS) {
    try {
      iceServers = JSON.parse(process.env.SIP_ICE_SERVERS);
    } catch {}
  }

  return res.json({
    configured: true,
    wsServer,
    sipUri: `sip:${user}@${domain}`,
    password,
    destination: `sip:${destExt}@${domain}`,
    iceServers,
  });
}
