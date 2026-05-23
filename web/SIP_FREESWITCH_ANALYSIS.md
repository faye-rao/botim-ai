# SIP over WebSocket (FreeSWITCH) 接入 Playground — 技术分析

---

## 1. 现有语音栈 vs 新方案对比

| 维度      | 现有 (LiveKit)                       | 新增 (SIP/FreeSWITCH)                  |
| --------- | ------------------------------------ | -------------------------------------- |
| 传输协议  | WebRTC via LiveKit Room              | SIP over WebSocket (RFC 7118)          |
| 信令      | LiveKit 私有协议                     | 标准 SIP (REGISTER / INVITE / BYE)     |
| 媒体      | LiveKit 管理 DTLS-SRTP               | 浏览器直接协商 WebRTC + ICE            |
| 服务端    | LiveKit Server + Python Agent        | FreeSWITCH (`mod_verto` / `mod_sofia`) |
| STT / TTS | ElevenLabs / Azure via LiveKit Agent | 需要 MRCP 或 ESL 桥接                  |
| AI 对接   | LangGraph via DataChannel 事件       | ESL 事件监听 + 桥接现有 FastAPI        |
| 前端库    | `@livekit/components-react`          | `jssip`（22 KB，无额外依赖）           |

---

## 2. 完整架构

```
┌──────────────────────────────────────────────┐
│  Browser — Playground (Next.js)              │
│                                              │
│  SipPhone component (JsSIP)                  │
│  ├── SIP 信令  wss://freeswitch:7443         │
│  └── 音频媒体  WebRTC DTLS-SRTP              │
└───────────────────┬──────────────────────────┘
                    │
                    ▼
┌──────────────────────────────────────────────┐
│  FreeSWITCH                                  │
│  ├── mod_verto / mod_sofia (WebSocket 接入)  │
│  ├── Dialplan (路由通话 → AI 分机)           │
│  └── ESL Event Socket (事件推送)             │
└───────────────────┬──────────────────────────┘
                    │ ESL events + audio fork
                    ▼
┌──────────────────────────────────────────────┐
│  ESL Bridge（新建服务，Node.js / Python）     │
│  ├── 接收音频流 → STT (ElevenLabs / Azure)   │
│  ├── 调用现有 FastAPI /agent/chat/stream     │
│  ├── TTS 结果 → uuid_broadcast 回注通话      │
│  └── SSE 推 token / node_end → Playground UI │
└──────────────────────────────────────────────┘
```

---

## 3. 需要新建 / 改动的模块

### 3.1 前端 `web/` — 可独立交付

| 文件                               | 改动内容                                           |
| ---------------------------------- | -------------------------------------------------- |
| `web/pages/api/sip/credentials.ts` | 新 API 路由，返回 `{ sipUri, password, wsServer }` |
| `web/components/SipPhone.tsx`      | JsSIP 状态机封装组件                               |
| `web/pages/playground.tsx`         | Voice tab 增加 SIP Call 按钮，渲染 SipPhone        |

**SipPhone 状态机：**

```
idle
 └─ 点击"SIP Call" ──▶ registering
                           └─ 注册成功 ──▶ registered
                                              └─ 点击拨号 ──▶ calling
                                                                 └─ 对方接听 ──▶ in-call
                                                                                   └─ 挂断 ──▶ ended ──▶ idle
```

**前端关键实现：**

- `getUserMedia({ audio: true })` 获取麦克风
- `JsSIP.UA` 配置 `sockets: [new JsSIP.WebSocketInterface("wss://host:7443")]`
- `session.connection`（RTCPeerConnection）绑定本地音频轨道
- 远端音频流挂载到 `<audio autoplay>` 元素
- 通话计时器、挂断、DTMF（可选）

### 3.2 FreeSWITCH 配置 — 基础设施

```xml
<!-- mod_sofia: 开启 WebSocket transport -->
<param name="ws-binding" value=":5066"/>
<param name="wss-binding" value=":7443"/>

<!-- SIP 账号示例 (directory/default/playground_user.xml) -->
<user id="playground">
  <params>
    <param name="password" value="playground123"/>
  </params>
  <variables>
    <variable name="user_context" value="default"/>
  </variables>
</user>

<!-- Dialplan: 拨打 9000 → 转接 AI bridge -->
<extension name="ai-agent">
  <condition field="destination_number" expression="^9000$">
    <action application="socket" data="localhost:8084 async full"/>
  </condition>
</extension>
```

**docker-compose 端口暴露：**

```yaml
freeswitch:
  image: freeswitch/freeswitch:latest
  ports:
    - "7443:7443" # WSS SIP
    - "5060:5060/udp" # SIP UDP
    - "16384-16484:16384-16484/udp" # RTP media
```

### 3.3 ESL Bridge — 新后端服务（主要工作量）

**技术选型：** Node.js + `esl` 包，或 Python + `greenswitch`

**核心流程：**

```
FreeSWITCH ESL 事件
  CHANNEL_ANSWER
    └── 建立与 FastAPI 的 SSE 连接
  DETECTED_SPEECH (或 uuid_record 音频分叉)
    └── 调用 STT API → 得到文字
         └── POST /agent/chat/stream → 流式响应
              └── TTS → WAV → uuid_broadcast 回注
                   └── token/node_end 事件 → SSE → Playground
  CHANNEL_HANGUP
    └── 清理资源，推 batch.completed 事件
```

---

## 4. 风险矩阵

| 风险                                    | 等级  | 说明                          | 缓解方案                                        |
| --------------------------------------- | ----- | ----------------------------- | ----------------------------------------------- |
| FreeSWITCH 不在现有 docker-compose      | 🔴 高 | 必须新增基础设施              | 提供完整 compose 片段                           |
| AI Agent 需要重新对接（非 LiveKit SDK） | 🔴 高 | ESL Bridge 是全新工作量       | Phase 2 独立交付                                |
| WSS TLS 证书                            | 🟡 中 | 浏览器强制要求 HTTPS 下用 WSS | Dev 用自签名 + `NODE_TLS_REJECT_UNAUTHORIZED=0` |
| 音频转写延迟（round-trip > LiveKit）    | 🟡 中 | SIP 无内建流式 VAD            | 用 ElevenLabs Scribe 实时版降低延迟             |
| ICE/NAT 穿透（无 TURN）                 | 🟡 中 | 跨网段通话可能失败            | Dev 局域网跳过；生产配 coturn                   |
| 浏览器 WebRTC 兼容性                    | 🟢 低 | JsSIP 支持所有现代浏览器      | —                                               |
| DTLS-SRTP 协商失败                      | 🟢 低 | FreeSWITCH 默认支持           | 检查 `rtp-secure-media` 配置                    |

---

## 5. 工作量估算

| 阶段         | 内容                                                  | 估时   | 依赖                   |
| ------------ | ----------------------------------------------------- | ------ | ---------------------- |
| **Phase 1**  | 前端 softphone UI（JsSIP + 状态机 + credentials API） | 1 天   | FreeSWITCH 测试账号    |
| **Phase 2**  | ESL Bridge + STT/TTS 桥接现有 FastAPI                 | 2–3 天 | FS 已运行 + ESL 可访问 |
| **Phase 3**  | 流式字幕 + trace 事件 + MetricsPanel 联动             | 1–2 天 | Phase 2 完成           |
| **基础设施** | FreeSWITCH docker-compose + 账号 + Dialplan           | 0.5 天 | 运维权限               |

---

## 6. Phase 1 前端交付物详细设计

### credentials API

```typescript
// GET /api/sip/credentials?sessionId=xxx
// Response
{
  sipUri: "sip:playground@fs.botim.internal",
  password: "xxx",
  wsServer: "wss://fs.botim.internal:7443",
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
}
```

### SipPhone 组件 props

```typescript
interface SipPhoneProps {
  credentials: SipCredentials;
  destination: string; // 拨打号码，如 "9000"
  onCallStart: () => void;
  onCallEnd: (durationMs: number) => void;
  onTranscription: (text: string, isFinal: boolean, isAgent: boolean) => void;
}
```

### playground.tsx 改动范围

- Voice tab 新增"协议"切换：`LiveKit` / `SIP`
- SIP 模式下渲染 `SipPhone` 替换现有 LiveKit 按钮
- `voiceMetrics.callDurationMs` 由 `onCallEnd` 回调填充（不再依赖 `stopRecording`）

---

## 7. 待确认事项（开始写代码前）

- [ ] **是否已有 FreeSWITCH 实例？** 提供 IP / WSS 端口 / 测试 SIP 账号
- [ ] **交付范围：** Phase 1 纯 UI，还是同步做 Phase 2 ESL Bridge？
- [ ] **STT 选型：** 继续用 ElevenLabs Scribe，还是 Azure Speech？
- [ ] **目标分机号：** 拨打什么号码触发 AI Agent？（示例用 `9000`）
- [ ] **部署环境：** Dev 本地局域网，还是需要考虑 TURN / 公网 TLS？
