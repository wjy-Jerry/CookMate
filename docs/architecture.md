# Architecture

```mermaid
flowchart LR
  subgraph Browser
    C[Camera or sample video] --> F[Frame resize and RGB thumbnail]
    F --> G[Cooldown, change detection and single flight]
    M[Microphone] --> W[AudioWorklet 20 ms PCM]
    W --> V[Energy VAD and pre-roll]
    V --> A[Vosk Web Worker]
    V -->|speech onset| T[Abort controller and audio queue]
    A -->|final transcript| I[Intent parser]
    U[Touch and typed commands] --> I
    I --> S[Allowlisted cooking tools and state machine]
    S <--> P[Versioned local storage]
    S --> T
    G -->|confirmed cue| D[Read-only scene hint]
    T --> O[Web Audio or local OS voice]
  end
  G -->|JPEG when enabled| H[Loopback Node HTTP gateway]
  H --> L[SmolVLM or local Ollama]
  L -->|label and token counts| G
  T -->|sentence| H
  H --> R[Piper sidecar]
  R -->|PCM chunks| O
```

## Runtime contracts

- **Video.** The browser requests 640×480 video, resizes the longest edge to at most 512 pixels and computes a 24×16 RGB thumbnail. The continuous loop samples every 650 ms. Its provider cooldown is 3 s and its stable-scene refresh interval is 15 s. A near-uniform frame returns unclear locally before JPEG encoding. A candidate gets a second observation before generating a changed event. Manual inspection bypasses cooldown but respects single flight. Cancelled work has a generation guard. The VLM uses a small item vocabulary, and its output can display a possible ingredient cue. Every task mutation flows through the cooking tools.
- **Audio.** An AudioWorklet sends mono 20 ms blocks in an explicitly 16 kHz browser context. The gate uses 60 ms onset, 360 ms end silence, up to 200 ms pre-roll and a 12 s maximum segment. A Vosk Web Worker provides partial and final results. Playback can stop at VAD onset using an abort signal and the set of scheduled audio nodes. Operating-system speech synthesis uses an installed English voice only. Piper runs sentence-wise inference and streams signed 16-bit PCM chunks through the gateway.
- **Tools.** English intents route to an explicit allowlist for step navigation, status, timers and serving preferences. Setting or cancelling a timer requires a confirmation within 15 seconds. Unknown commands return a recovery hint. Recipe changes preserve an active timer. Advice comes from the original recipes and visual cues do not infer temperature, doneness or allergens.
- **Persistence.** A single versioned record per browser profile stores the current recipe, step, elapsed/paused/running timer state and serving preference. Running timers use a wall-clock deadline to recover after reload. Pending confirmations are in memory only. A browser-storage error leaves in-page controls usable. Separate open tabs share the local-storage namespace, so the most recent write wins.
- **Transport.** The gateway has size limits, a same-origin check for model posts, local-only model endpoints and provider timeouts. Raw frames, audio and transcripts have no application-level persistence. Audio recognition stays in the browser. The studio is served on loopback by default. Camera/microphone access depends on browser secure-context and permission rules.
