# CookMate 2.1 源码面试题与参考答案

源码位置对应 2.1 候选分支。问题覆盖多模态 AI、Agent、AI 全栈和模型部署。

| # | 面试问题 | 参考答案 | 源码位置 |
| ---: | --- | --- | --- |
| 1 | 摄像头到 VLM 的路径是什么？ | 视频帧最长边缩到 512 像素，24×16 RGB 缩略图服务于门控。实际 JPEG 仅在需要推理时编码。 | `realtime/perception.mjs:31` |
| 2 | 为什么先过滤近乎纯色帧？ | 检查各颜色通道的像素跨度。纯色输入本地返回 unclear，避免浪费推理并减少模型对空帧猜标签。 | `realtime/perception.mjs:20` |
| 3 | 四种抽帧策略的区别？ | 固定策略按间隔探测。场景策略比较 RGB 缩略图。语义策略依赖模型候选标签来控制再次探测的频率。自适应策略按运动 EMA 调整间隔。 | `realtime/vision-policy.mjs:15` |
| 4 | 为什么语义门控仍会消耗模型调用？ | 对场景是否变化的语义判断来自定期模型探测。回放会把每次探测都算入请求和 token。 | `realtime/vision-policy.mjs:15`、`benchmark/hardening/policy-replay.mjs` |
| 5 | 怎样防止一次视觉误判立即变成事件？ | 两次相同的有效候选才能建立或改变稳定标签。低分先弃答，连续两次无法识别会清除稳定标签。 | `realtime/vision-policy.mjs:56` |
| 6 | 停止摄像头时已有请求怎么处理？ | 对浏览器请求发送 AbortSignal，并改变 generation。已经在服务端执行的推理可能结束，旧结果会被丢弃。 | `realtime/perception.mjs:49` |
| 7 | 模型分数是准确率概率吗？ | 分数是输出内容 token 条件概率的几何均值。阈值用于保守弃答，需要另行校准才能作概率解释。 | `providers/local_models.py:35` |
| 8 | 为什么会保留较慢的图像切片？ | 先固定开发集，再比较速度和正确数。256M 关闭切片后跑得更快，但开发集命中下降，按预定规则不能采用。 | `benchmark/hardening/profile_vision.py:111` |
| 9 | 模型显存如何读取？ | 同步 CUDA 后读 PyTorch allocator 的 peak allocated 和 reserved，同时分别计初始化、首请求和后续分位数。驱动级显存需要额外测量。 | `benchmark/hardening/profile_vision.py:48` |
| 10 | 怎样判断厨房照片的正确标签？ | 使用官方人工或人工复核框，预测若落在图中允许的目标标注集合即命中。另保留指定类别、遮挡与亮度代理字段。 | `benchmark/hardening/prepare_vision.py:50` |
| 11 | 为什么结果不能当作真实视频准确率？ | 原始照片有真实标注，时间顺序、重复帧和帧率由回放脚本控制，覆盖的是策略行为。 | `benchmark/hardening/policy-replay.mjs` |
| 12 | 浏览器怎样向语音模型提供数据？ | AudioWorklet 按 20 ms 产生 Float32 单声道，送 Vosk Worker。生产浏览器上下文请求 16 kHz。 | `realtime/mic-worklet.mjs:1`、`realtime/speech.mjs:117` |
| 13 | VAD 怎样区分开始和结束？ | 独立起止阈值与连续帧计数提供滞后，并保留预卷音频。超过最长片段会强制结束。 | `realtime/vad.mjs:1` |
| 14 | 为什么只让最终转录触发工具？ | 部分结果会回滚或改词，提前执行可能产生重复副作用。Vosk flush 之后才交付最终词序列。 | `realtime/speech.mjs:33`、`realtime/studio.mjs:120` |
| 15 | 实时打断停在哪一层？ | VAD onset 触发播放器 abort，立即停止已调度的 Web Audio 音源。已在运行的 TTS 合成计算未必立刻停止。 | `realtime/speech.mjs:138` |
| 16 | 如何给端到端延迟拆阶段？ | 以单调时钟记录识别、规则调用、Piper 首段合成、HTTP 响应首块及 Web Audio 调度时间。调度时钟无法测量声卡实际出声。 | `benchmark/hardening/audio.mjs:126`、`providers/local_models.py:160` |
| 17 | 流式与非流式对照改了什么？ | 同一个 Vosk 模型，流式按帧输入并走 VAD。批处理整段输入和 flush。命令对照同时比较 Piper 首块播放和全缓冲播放。 | `benchmark/hardening/audio.mjs:48`、`benchmark/hardening/audio.mjs:84` |
| 18 | 如何报告有噪声的结果？ | 真人语音叠加公开实录背景片段，报告目标 SNR。源录音、合成混音和噪声单独测试都保留来源。 | `benchmark/hardening/audio.mjs:43` |
| 19 | WER 怎样算，为什么可能大于 100%？ | 对归一化词序列计算最少插入、删除、替换，再除参考词数。大量插入可使误差超过词数。 | `benchmark/hardening/audio.mjs:13` |
| 20 | 「yes」什么时候能启动计时器？ | 只有前一个有效定时器请求仍待确认。确认成功后收据与状态共同写入，过期或刷新后提议不会重放。 | `realtime/agent.mjs:116`、`realtime/agent.mjs:144` |
| 21 | 工具如何防止重试双执行？ | 对有状态变更的请求保留最近 16 个标识，与状态一次写入。重载后命中标识直接返回重复结果。 | `realtime/agent.mjs:129` |
| 22 | 存储失败后是否继续工作？ | 允许当页状态更新，并通过 durable 标记和界面反馈说明它可能不能恢复。当页仍可用内存收据去重。 | `realtime/agent.mjs:100`、`realtime/agent.mjs:129` |
| 23 | 持久计时器与延时分析为什么用不同的时钟？ | 绝对 wall clock deadline 能跨刷新；单次阶段延时用单调时钟，避免系统时钟调整。 | `realtime/agent.mjs:116`、`realtime/trace.mjs:1` |
| 24 | 何时重试 HTTP？ | 幂等视觉读取只对网络错误和指定瞬时状态重试一次。4xx 参数错误不重试。工具副作用走本地收据。 | `realtime/perception.mjs:102` |
| 25 | Recipe lookup 如何提供证据？ | 从活动配方里匹配词，数量按记忆份数缩放，返回配方索引与原料或步骤号。没有 embedding 向量库或生成式 LLM。 | `realtime/recipe-lookup.mjs:10` |
| 26 | Memory 与检索的消融分别证明了什么？ | 关闭检索测是否还能自动答配方问题。关闭记忆测重载后是否仍按偏好缩放。两者都是确定性模块的功能测试。 | `benchmark/hardening/runtime-ablation.mjs` |
| 27 | 视觉服务凭什么不能回答食物熟度？ | VLM 输出只进提示层。熟度或安全类请求走固定答复，不会以画面预测驱动计时器或安全判断。 | `realtime/agent.mjs:37`、`realtime/agent.mjs:144` |
| 28 | 日志如何支持调试且避免暴露输入？ | 浏览器与网关共享 trace ID，记录阶段、耗时和状态。环形记录容量有限且不把媒体和原始转录放进导出。 | `realtime/trace.mjs:1`、`server.mjs:49` |
| 29 | 怎样验证模型故障恢复？ | 在本地 HTTP 真实建立连接，用故障测试服务依次断开 socket、返回非法 schema，再返回有效输出。测的是网关行为。 | `scripts/check-recovery.mjs` |
| 30 | 哪些部署声明可以签字？ | 可复现的原生和浏览器运行，以及实际执行过的 Compose 校验可签字。镜像或托管 CI 需要独立运行日志才能声称通过。 | `Dockerfile`、`compose.models.yaml`、`.github/workflows/verify.yml` |

## 四类岗位简历描述

| 岗位 | 中文 | English |
| --- | --- | --- |
| 多模态 AI | 实现本地视觉识别、跨帧状态和语音打断。基于 Open Images 独立测试集评测可见物品识别，并用真实人声测流式和整段识别。 | Built local visual perception and interruptible speech for CookMate, with temporal state, selective prediction, independent Open Images evaluation, and human-speech ASR replay. |
| AI Agent | 开发带确认、幂等收据和刷新恢复的工具运行时，将份量偏好用于菜谱问答，并通过来源可追踪的检索进行功能消融。 | Implemented a deterministic recipe agent with confirmed tools, durable idempotency receipts, restart recovery, preference-aware answers, and ablations for source-grounded retrieval and memory. |
| AI 全栈 | 连接 Chromium AudioWorklet、Vosk、Node 网关和 Python 推理侧车，加入跨层 Trace ID、阶段延迟面板和真实浏览器冒烟测试。 | Shipped a browser-to-local-model stack with AudioWorklet, Vosk, a Node gateway, Python inference, correlated traces, latency dashboards, and Chromium smoke tests. |
| 模型部署 | 在 RTX 4060 上测量 FP16 模型加载、批量顺序吞吐、显存及尾延迟，用开发集选择预处理设置并交付本地与 Docker Compose 配置。 | Profiled local FP16 vision inference on an RTX 4060 for cold start, sequential throughput, allocator memory, and tail latency, and delivered pinned native and Compose setups. |

**可附加的实测指标** — 在 112 张独立标注图片上比较两套 RTX 4060 推理配置。500M 无切片配置的 p50 为 169.7 ms、命中 52/112。256M 有切片配置为 594.0 ms、命中 56/112。

**Optional metric** — On 112 held-out annotated images, profiled two RTX 4060 configurations at 169.7 ms p50 with 52 correct predictions (500M, untiled) and 594.0 ms p50 with 56 correct predictions (256M, tiled).
