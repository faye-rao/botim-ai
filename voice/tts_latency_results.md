
## End-to-end TTFA (seconds) — prompt sent → first audio byte

| pipeline | length | n | median | p95 | min | max | median LLM ttft | median LLM total |
|---|---|---|---|---|---|---|---|---|
| A_ws_multilingual_v2 | short | 5 | 1.514 | 2.344 | 1.417 | 2.344 | 0.993 | 1.722 |
| A_ws_multilingual_v2 | medium | 5 | 2.200 | 2.320 | 2.116 | 2.320 | 1.115 | 2.388 |
| A_ws_multilingual_v2 | long | 5 | 2.175 | 2.576 | 2.143 | 2.576 | 1.168 | 3.056 |
| B_http_multilingual_v2 | short | 5 | 2.105 | 2.358 | 1.759 | 2.358 | 0.889 | 0.890 |
| B_http_multilingual_v2 | medium | 5 | 4.598 | 4.681 | 3.979 | 4.681 | 0.931 | 1.349 |
| B_http_multilingual_v2 | long | 5 | 5.427 | 5.783 | 5.391 | 5.783 | 1.031 | 2.758 |
| C_http_eleven_v3 | short | 5 | 1.733 | 2.181 | 1.538 | 2.181 | 0.827 | 0.846 |
| C_http_eleven_v3 | medium | 5 | 2.252 | 2.318 | 2.016 | 2.318 | 0.939 | 1.343 |
| C_http_eleven_v3 | long | 5 | 3.564 | 3.865 | 3.430 | 3.865 | 0.896 | 2.677 |