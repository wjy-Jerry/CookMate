# 面试知识点与简历描述

## 面试可以展开的问题

1. **实时链路如何划分？** 摄像头 JPEG 送本地 VLM，20 ms PCM 音频帧本地送 Vosk，VAD 负责分段和触发打断。视觉推理慢时，工具状态机和声音输入仍在各自的路径运行。
2. **如何避免视觉推理堆积？** 缩放后抽样，先比较 RGB 缩略图，设置最小调用间隔与静态场景刷新周期。最多保留一个在途请求，关停设备后用 generation 检查忽略过期输出。用同一视频轨比较开关触发门控时的请求数和 token 开销。
3. **部分转录能否调用工具？** UI 显示 Vosk 的部分结果，工具只消费最终转录。计时器创建和取消另有确认过期时间。视觉候选只进入提示层，无法执行工具。
4. **如何实现打断？** 能量门控积累三个 20 ms 帧后发出 onset。播放端 abort 当前 HTTP 流，停止已调度的 AudioBufferSourceNode。浏览器麦克风启用回声消除。报告里的打断延迟截止到软件停止动作。
5. **为什么恢复使用壁钟？** 计时器是跨浏览器刷新可恢复的绝对 deadline。延时测量使用单调时钟，以避免系统时间变化影响单次统计。恢复时读取配方、步骤、计时器和份量偏好，待确认操作只存内存。
6. **哪些指标不能写成真实厨房成功率？** 合成英文指令测端到端任务执行，三条公开真人语音测解码误差，静态照片用浏览器视频轨测视觉工具链。高噪声、多个麦克风、真人厨房任务、声学回声和真实设备间延迟需要专门数据与测试。
7. **如何实现失败恢复？** 视觉中断后保留输入通道和烹饪状态，后续同一帧可重试。浏览器存储出错时保持当前会话可用，恢复时丢弃不符合版本或字段约束的数据。用 HTTP 失败注入和实际重连验证这条路径。
8. **WASM、GPU 和 Docker 各自负责什么？** Vosk 在浏览器 Worker 运行，GPU 只用于 VLM，Piper 留在 CPU。Docker 打包网关和网页，可附加 CPU 模型侧车。Windows 上验证的是原生 CUDA 路径。

## 可直接使用的项目描述

**中文** — CookMate 2.0 实时多模态烹饪助手。实现摄像头抽帧与本地视觉模型接入、Vosk 流式 ASR、Piper PCM 播放和 VAD 语音打断。开发带确认机制的烹饪工具、可恢复计时器与本地偏好记忆。建立浏览器端可复现基准，独立记录合成命令任务、公开人声识别、实际模型 token、端到端软件延迟、故障恢复与消融对照。

**English** — Built CookMate 2.0, a local multimodal cooking agent with event-gated visual recognition, streaming Vosk ASR, interruptible Piper audio, and a persistent recipe and timer state machine. Built a reproducible Chromium benchmark for task completion, ASR errors, visual accuracy, token use, response latency, failure recovery, and feature ablations.

**可附加的指标** — 在 RTX 4060 的受控 Chromium 回放中，5 条固定合成语音命令共执行 15 次，15/15 达到预期状态。同一视觉回放开启场景门控后，模型调用由 48 次减至 18 次，首帧准确率保持 60%。这些结果适用于该组固定素材。
