# CookMate 2.1 reproducibility

Run from the repository root with Node 22+, Python 3.11–3.13, the model requirements in the main README, and a Chromium browser. Use `python -m pip install -r benchmark/hardening/requirements-eval.txt` to match the additional Python evaluation library versions. The archived run files are in `benchmark/hardening/results/`.

## Image provenance

The committed `vision-manifest.json` contains 32 Open Images validation images used as development inputs and 112 Open Images test images used for evaluation. There are eight designated classes with 14 held-out images each. Class and box flags come from upstream human-drawn or human-verified annotations. Occlusion quotas fall back to additional non-occluded images in the same class when a stratum is sparse. The frozen rows include candidate labels, dimensions in normalized coordinates, the target occlusion flag, official image ID, source URL, and normalized JPEG checksum. A central-crop assumption was avoided by resizing the whole image.

The cohort contains ingredients, utensils, gas stoves, ovens, and real scenes with person annotations. Person co-occurrence is a context marker. It does not establish an annotated cooking action. Mean decoded grayscale below 100 defines a lower-luma slice. This is a pixel measurement and does not identify capture lighting. Image binaries stay in a user-specified cache. Follow upstream per-image license and attribution before redistributing them. [Open Images source and licenses](https://storage.googleapis.com/openimages/web/factsfigures_v7.html#licenses).

```sh
python benchmark/hardening/prepare_vision.py --cache models/open-images
python benchmark/hardening/prepare_thumbnails.py models/open-images vision-thumbs.json
python benchmark/hardening/fetch_500m.py models/smolvlm500
python benchmark/hardening/profile_vision.py --phase dev --cache models/open-images --models models --out vision-dev.json --selection selection.json
python benchmark/hardening/profile_vision.py --phase test --cache models/open-images --models models --out vision-test.json --selection selection.json
node benchmark/hardening/policy-replay.mjs vision-test.json vision-thumbs.json selection.json policy-run.json
python benchmark/hardening/profile_mobileclip.py --fetch --model models/mobileclip --cache models/open-images --out mobileclip.json
python benchmark/hardening/lighting_stress.py --model models/smolvlm --cache models/open-images --out lighting.json
```

Add `--model 256m` to both SmolVLM runs to reproduce that candidate alone. The Hugging Face 500M download can resume verified byte ranges. CPU execution uses `--device cpu`. Each image is scored once per configuration; a designated development image supplies the separate first-request timing. MobileCLIP is a contrastive model with cached text embeddings and an INT8 CPU image encoder. Its prompt list is fixed and has no generation/token budget. [Apple MobileCLIP](https://github.com/apple-aiml-research/ml-mobileclip) · [ONNX export](https://huggingface.co/Xenova/mobileclip_s0).

The policy replay applies real cached outputs and captured model-service times to a common artificial 500 ms scheduler. It introduces repeated identical inputs and uses no hidden labels to choose requests. It measures request budget and scene event behavior, not live video throughput. For measured sequential VLM service throughput use the corresponding Python profiling run. Score cutoff 0.45 applies only to the generative model as an uncalibrated abstention heuristic. Separate raw membership accuracy from precision among answered predictions.

The release records two separate SmolVLM selections, one per checkpoint. To replay the archived 256M and 500M policy suites, pass the matching `results/vision-test-256m.json` / `results/selection-256m.json` or `results/vision-test-500m.json` / `results/selection-500m.json` files alongside the generated thumbnail data. Prefix these paths with `benchmark/hardening/` when running from the repository root.

The lighting replay uses the first two frozen test IDs per designated class and repeats the original and brightness multipliers 0.55 and 1.35. It preserves image-level reference labels and adds per-variant JPEG digests. The sixteen underlying photos are a diagnostic subset rather than new independent samples.

## Human-speech provenance

- 24 [MINDS-14](https://huggingface.co/datasets/PolyAI/minds14) phone recordings with supplied transcripts under CC BY 4.0. Eight clips each use the en-AU, en-GB and en-US subsets. Groups describe the corpus locale and speaker IDs are unavailable. Rate can be derived in words per recorded minute.
- 18 [Speech Commands v0.02](https://www.tensorflow.org/datasets/catalog/speech_commands) held-out yes/no/stop recordings from 18 distinct contributor identifiers. Six official noise/silence files supply no-speech controls and additive mixtures. The corpus is CC BY 4.0 and was released by Google and contributor volunteers. [Dataset paper](https://arxiv.org/abs/1804.03209).
- WAVs in `audio/` retain source bytes. SHA-256 and selection coordinates are in the manifest. The evaluation decodes all sources to 16 kHz. Mixed audio applies a nominal 12 dB RMS speech-to-noise ratio before clipping. This creates a controlled replay and is not a kitchen field recording.
- WER is micro word edits across received sentences, with documented token normalization. MINDS inputs use unpaced buffered fixture transfer for accuracy; their timing fields measure software replay/decoding execution, not real-time acquisition. Keyword inputs use paced replay and include 100 ms preroll. Paired batch runs wait for the clip and 700 ms tail, decode with Vosk and buffer the complete Piper response. The single backend comparison includes both endpoint and playback policy changes. Buffer scheduling time excludes physical sound-device latency. Keyword dispatch starts from fixed preconditions. The real playback barge-in check is measured separately.

```sh
python benchmark/hardening/download_speech_archive.py models/speech-commands-test.tar.gz
python benchmark/hardening/prepare_speech.py --archive models/speech-commands-test.tar.gz
node scripts/browser-run.mjs --suite speech21 --audio-set minds --output minds.json
node scripts/browser-run.mjs --suite speech21 --audio-set commands --output commands.json
node benchmark/hardening/runtime-ablation.mjs runtime.json
```

Set `COOKMATE_TTS_URL` for keyword and barge-in trials with the real Piper sidecar. The runtime ablation is deterministic and contains no model inference. For recorded Docker and browser checks see the final report.
