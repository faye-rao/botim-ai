# Time-to-first-audio (TTFA) Comparison

The following table compares the time-to-first-audio frame (TTFA) for 3 differnt pieplines:

- **Pipeline A**: Uses TTS model `multilingual_v2` and accesses it through the [ElevenLabs TTS Websocket endpoint](https://elevenlabs.io/docs/api-reference/text-to-speech/v-1-text-to-speech-voice-id-stream-input). This endpoint allows streaming LLM tokens to TTS directly as they come from the LLM. ElevenLabs handles the buffering of the text and streams audio frames back.
- **Pipeline B**: Uses TTS model `multilingual_v2` and accesses it through the [ElevenLabs TTS Stream Speech endpoint](https://elevenlabs.io/docs/api-reference/text-to-speech/stream). This endpoint requires sending the entire text and streams back audio frames, i.e., requires waiting for LLM generation to be completed before starting audio generation.
- **Pipeline C**: Same as pipeline B but uses the `eleven_v3` TTS model.

---

| pipeline               | LLM output length | n   | ttfa_median | ttfa_p95 | ttfa_min | ttfa_max | median LLM ttft | median LLM total | LLM Output Chars |
| ---------------------- | ----------------- | --- | ----------- | -------- | -------- | -------- | --------------- | ---------------- | ---------------- |
| A_ws_multilingual_v2   | short             | 5   | 1.186       | 1.198    | 1.163    | 1.198    | 0.273           | 1.327            | 31               |
| A_ws_multilingual_v2   | medium            | 5   | 1.292       | 1.341    | 1.277    | 1.341    | 0.355           | 1.473            | 446              |
| A_ws_multilingual_v2   | long              | 5   | 1.306       | 1.753    | 1.228    | 1.753    | 0.324           | 2.502            | 1821             |
| B_http_multilingual_v2 | short             | 5   | 1.495       | 1.563    | 1.478    | 1.563    | 0.269           | 0.285            | 31               |
| B_http_multilingual_v2 | medium            | 5   | 3.702       | 3.853    | 3.469    | 3.853    | 0.398           | 0.675            | 446              |
| B_http_multilingual_v2 | long              | 5   | 4.862       | 5.059    | 4.784    | 5.059    | 0.320           | 1.978            | 1821             |
| C_http_eleven_v3       | short             | 5   | 1.149       | 1.153    | 1.137    | 1.153    | 0.260           | 0.270            | 31               |
| C_http_eleven_v3       | medium            | 5   | 1.644       | 1.872    | 1.553    | 1.872    | 0.353           | 0.621            | 446              |
| C_http_eleven_v3       | long              | 5   | 2.865       | 2.958    | 2.850    | 2.958    | 0.313           | 1.961            | 1821             |

## Observations

As shown in the table above, the WebSocket endpoint (Pipeline A) TTFA is almost indifferent to the length of the LLM output, whereas the HTTP endpoint (Pipelines B & C) TTFA increases as the LLM output length increases. However, for short to medium LLM outputs, the `eleven_v3` TTFA values are relatively close to the `multilingual_v2` WebSocket TTFA values.
