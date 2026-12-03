# CookMate 2.1 baseline audit and evaluation plan

The parent is `001bf088ab000f0a444bedae618dcedeefbcc8d7`. The development ref is `cookmate-2.1/production-hardening`. The original `stable` import and `cookmate-2.0/realtime-agent` are retained as baseline refs.

## Runtime audit

| Surface | What actually runs in 2.0 | Reliability question for 2.1 |
| --- | --- | --- |
| Vision | Canvas JPEG + RGB thumbnail. Actual SmolVLM-256M via local PyTorch/CUDA. Ollama-compatible transport exists and the original study uses SmolVLM. | Flat-frame guard and two repeated outputs suppress some errors. No model confidence, explicit age boundary, semantic sampling comparison or uncertainty feedback beyond unclear. |
| Voice | Vosk WASM worker sees mono 20 ms audio blocks. Energy VAD is numerical logic. Piper produces real streaming PCM. The browser OS fallback can use installed local voices. | Echo behavior is device-dependent. Distinguish recognition and tool time from transport and playout. Browser screenshot and fake microphone transport cannot validate an acoustic room. |
| Agent runtime | English intent rules, fixed cooking tools and typed parameter checks. No LLM plans tool calls. Vision is advisory and has no access to tools. | Keep command and confirmation semantics deterministic. Record which side effects survived a reload. A timeout must not rerun a mutation. |
| Memory | Version 1 browser-local snapshot of step, timer and serving preference. Separate localStorage keys are possible. | Preference is a single number. Evaluate whether it changes observable quantities. A pending confirmation must not survive a reload. Cross-device syncing is outside the source. |
| RAG | None. The active recipe is indexed synchronously by step. | Evaluate small source-linked recipe lookup with a matched disabled condition. Avoid claiming embedding search or an LLM generation pipeline. |
| Tests | Baseline Node test run passed 17/17. Unit test adapters substitute VLM or ASR/TTS behaviors in specific cases. Browser smoke feeds media fixtures through real components. | Add malformed model output, network retry, stale state and consecutive interruption tests. Keep fault injection out of observational quality denominators. |
| Deployment | Two Dockerfiles, three Compose configurations and CI workflow. 2.0 records Compose validation without an engine build. | Verify actual local engine and CI availability before claiming runtime deployment. |

## What the predecessor benchmark measured

Five synthetic Piper commands were repeated three times per VAD setting. The real Vosk and Piper adapters were exercised, with clean waveforms, one synthetic voice and scripted setup states. Three LibriSpeech excerpts all came from speaker 1272. Repeats do not add speakers. The vision study replays three project photos and a flat frame. The gate changes the attempted-image mix, so per-request accuracy can rise without improved accuracy on the same frames. Its fair common denominator is first frame per scene. The keyboard/demo smoke and injected outage measure control behavior. VLM I/O tokens, acoustic-end to first buffer enqueue and cited software timings are actual measurements under that procedure. They exclude capture/speaker latency and cannot establish kitchen safety.

## Frozen evaluation decisions

- Use official Open Images validation images for development and official test images for an untouched evaluation cohort. Choose deterministically by class and occlusion strata before loading predictions. Enforce unique raw image ID, preserve reference labels/bounding attributes, and include full images at the same resize for both models. Score top-label membership among target annotations and report target-label and class slices. Darkness is measured from pixels and is reported as an exposure proxy.
- Compare SmolVLM 256M and 500M under FP16 on the same RTX 4060. Run both the shipped tiled preprocessing and a no-tiling optimization on development images. Choose a prospective deployment preset based on development evidence, then report model comparisons on held-out images. Collect synchronized inference timing, allocator high-water marks, weights revision and sample-level results.
- Run fixed, pixel-change, semantic-probe and motion-adaptive policies on one common ordered replay. Use the same prediction for any identical frame in a policy replay. Count all model probes and distinguish policy simulation from live throughput. Require useful coverage before interpreting token savings. Report abstention, selection coverage and time to first stable event.
- Use MINDS-14 transcribed phone utterances for locale slices and Speech Commands for task-compatible human controls. Where the source lacks speaker identifiers, report recording count only. Controlled additive noise and waveform replay are experimental manipulations. Separate task WER/success from general-speech WER. Compare two endpoint strategies on the same backend and record time origins.
- Scope visual judgment to descriptive item cues. Cooking temperature, doneness and hazard decisions are outside model authority.

Public sources: [Open Images V7](https://storage.googleapis.com/openimages/web/factsfigures_v7.html), [MINDS-14](https://huggingface.co/datasets/PolyAI/minds14), [Speech Commands](https://www.tensorflow.org/datasets/catalog/speech_commands), [SmolVLM 500M](https://huggingface.co/HuggingFaceTB/SmolVLM-500M-Instruct).
