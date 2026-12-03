# CookMate 2.1 architecture

```mermaid
flowchart LR
  subgraph Browser
    CAM[Camera or replay track] --> FR[Resize, RGB features and sampling policy]
    FR --> OBS[Temporal scene state and abstention]
    AUD[Microphone] --> WORK[AudioWorklet 20 ms PCM]
    WORK --> VAD[Energy VAD]
    VAD --> ASR[Vosk worker]
    VAD --> PLAY[Abortable audio player]
    ASR --> INT[Final transcript and deterministic intent parser]
    UI[Touch and typed input] --> INT
    OBS --> CUE[Read-only visual cue]
    INT --> TOOLS[Cooking tools and explicit confirmation]
    TOOLS --> STATE[Versioned snapshot and bounded receipts]
    TOOLS --> REC[Active-recipe lexical lookup with source positions]
    TOOLS --> PLAY
    OBS --> PERF[Local timing panel and trace export]
    TOOLS --> PERF
    PLAY --> PERF
  end
  FR -->|JPEG and trace ID| NODE[Loopback Node gateway]
  NODE -->|Bounded local request| VLM[Local SmolVLM or Ollama]
  VLM -->|Label, score and token usage| OBS
  PLAY -->|Text and trace ID| NODE
  NODE -->|Local synthesis| PIPER[Piper sidecar]
  PIPER -->|Signed 16-bit PCM| PLAY
```

## Boundaries

- **Vision.** Manual inspection overrides time gating. Continuous sampling uses a fixed, scene, semantic-probe or adaptive policy. Only one request remains in flight per browser loop. The gateway also limits vision concurrency. Blank frames stay in the browser and stale responses have a generation check. The conditional token score is an abstention signal. It is neither safety evidence nor calibrated probability.
- **Audio.** Web Audio produces nominal 20 ms input blocks. VAD onset cancels fetch and scheduled audio nodes independently of the eventual transcript. Vosk returns final text before an intent may mutate state. Piper streams network PCM; the benchmark can buffer its entire response without changing the TTS provider.
- **Tools.** State transitions are deterministic. A committed request ID is written atomically with the updated version 1 browser snapshot. The ring holds the latest sixteen IDs and is scoped to the browser profile. A storage failure preserves current in-page behavior without promising recovery. Pending timer approvals are volatile. Browser tabs share storage and still use last-writer-wins for unrelated concurrent updates.
- **Lookup and memory.** The active recipe supplies the lexical index and references. The lookup templates use the remembered serving count. There is no LLM or vector database in the query path. Visual labels cannot call tools or evaluate temperature, doneness or danger.
- **Tracing.** The browser retains bounded stage metadata and exports it on request. Gateway JSON events correlate requests by UUID. Logs omit frame bytes, utterances, prompts and recipe answers. Server-side computation may continue after its browser request is cancelled.
