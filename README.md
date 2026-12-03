# CookMate 2.0 — Real-time Multimodal Agent

CookMate guides a cooking session through recipe steps, timed actions and serving preferences. One browser tab handles camera frames and speech and runs the cooking tools. Local vision and speech synthesis providers are optional for basic use and required for the full benchmark.

## Run the studio

Use Node.js 22 or later and desktop Chrome or Edge.

```sh
npm start
```

Open **http://localhost:8080**. Choose a recipe, press **Next step**, type `set a timer for ten seconds`, confirm it, and reload to restore the running timer. **Play sample video** works without a camera. **Start microphone** loads the bundled Vosk model, which recognizes streaming English speech offline. **Read responses aloud** uses an installed browser-local English voice unless Piper is configured. The first Vosk load can take a few seconds and works without a network after the source archive is present.

Open **Original demo** for the course interface. A repository cloned from the delivery bundle has the source archive import on the `stable` branch and development on `cookmate-2.0/realtime-agent`.

## Start the local model provider

Use Python 3.11–3.13. These downloads are public and the service runs locally.

```sh
python -m venv .venv
# PowerShell: .venv\Scripts\Activate.ps1
# POSIX:      . .venv/bin/activate
python -m pip install torch==2.6.0 --index-url https://download.pytorch.org/whl/cpu
python -m pip install -r requirements-models.txt
python providers/fetch_models.py models
python providers/local_models.py --vision models/smolvlm --piper models/piper/en_US-lessac-medium.onnx
```

For a compatible NVIDIA driver, install `torch==2.6.0+cu126` from `https://download.pytorch.org/whl/cu126` in a separate environment and append `--device cuda` to the provider command. The pinned SmolVLM checkpoint consumes about 513 MB on disk before tokenizer files. The pinned Piper voice is about 63 MB. The CUDA PyTorch wheel is much larger. On Windows the sidecar stages eSpeak data into an ASCII temporary path when needed. `--espeak-data` accepts an explicit data directory if the system temp path contains non-ASCII characters.

In a second shell, configure the gateway and start it.

```powershell
$env:COOKMATE_VISION_URL = 'http://127.0.0.1:8091'
$env:COOKMATE_TTS_URL = 'http://127.0.0.1:8091'
npm start
```

POSIX equivalent:

```sh
COOKMATE_VISION_URL=http://127.0.0.1:8091 COOKMATE_TTS_URL=http://127.0.0.1:8091 npm start
```

For local Ollama vision, pull `qwen2.5vl:3b` and set `COOKMATE_VISION_URL=http://127.0.0.1:11434` plus `COOKMATE_VISION_MODEL=qwen2.5vl:3b`. Keep Piper pointed at the Python sidecar if you want PCM playback. You can start the sidecar with only `--piper`. Browser and gateway model traffic stays on loopback or the configured Docker host.

## Demonstrate a full session

1. Choose **Greek Lemon Chicken**. Click **Play sample video**, then **Analyze frame**. Optional continuous analysis can report a scene event after two matching observations. Observations remain in the studio and cannot advance the recipe or modify a timer.
2. Click **Read responses aloud** and **Start microphone**. Say “next step”. While a longer instruction is playing, start speaking. The VAD interrupts playback; the next recognized command is handled normally. Try headphones if loudspeaker echo is retriggering the microphone.
3. Say “set a timer for ten seconds”, then “confirm”. Try “pause the timer” and “resume the timer”. Waiting for the deadline raises a timer event.
4. Use **Remember servings**, then refresh. The saved preference and cook session return. **Clear** resets the stored serving preference.
5. Expand **Session events** to see tool results, video observations, and voice playback lifecycle events. Tap and typed controls work with microphone permissions declined.

## Tests and benchmark

```sh
npm test
npm run coverage
node scripts/browser-run.mjs --smoke --output smoke.json
node scripts/browser-run.mjs --smoke --voice-smoke --output voice-smoke.json
node scripts/browser-run.mjs --smoke --multimodal-smoke --output multimodal-smoke.json
node scripts/browser-run.mjs --repeats 3 --device-label "local CUDA" --output benchmark-run.json
```

The headless runner starts its own gateway and expects provider URLs in its environment for real inference. The voice smoke test feeds a fixed WAV through Chromium's microphone test transport. The multimodal smoke test generates “what do you see” with Piper, then checks Vosk transcription, a video frame, the live VLM response and spoken PCM playback. Set `CHROME_PATH` when Chrome is installed outside the default Windows location or `chromium` is unavailable on Linux. An open studio also links to the browser benchmark. Run the browser on mains power and avoid background jobs for timing comparisons.

Read [the benchmark protocol](benchmark/README.md), [the architecture](docs/architecture.md), [the baseline audit](docs/audit.md), [the technical report](docs/technical-report.md), and [the interview and résumé notes](docs/interview-and-resume.md).

## Docker

```sh
docker compose up --build
```

The studio binds to host loopback. It contains the original and updated interfaces and the bundled browser ASR. To include the CPU model sidecar, download the models into `./models` on the host first and run:

```sh
docker compose -f compose.yaml -f compose.models.yaml up --build
```

The CPU sidecar shares the studio container's network namespace and reads the model weights from the host mount. It can take several seconds to initialize after the studio starts. To use a host model endpoint, use `compose.host-models.yaml` with the base file and expose the sidecar to the Docker host interface at port 8091. For GPU use on the tested Windows setup, run the CUDA provider and the Node gateway natively via loopback.

## Evidence boundaries

The demo uses a small supported item list and deterministic kitchen tools. The benchmark includes fixed Piper command waveforms, three LibriSpeech clips from one speaker, project photos presented as a browser video track, and explicit fault injection. Its output reports case-by-case labels, actual provider token counts where available, and timing at software boundaries. Refer to the report for measured conditions and coverage.
