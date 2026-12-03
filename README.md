# CookMate · Kitchen Studio

本地运行的多模态烹饪演示。桌面左侧是按 Design A 制作的英文手机 App，右侧显示镜像摄像头、手部骨架和交互记录。窄屏会将摄像头工作区移到手机下方。

## 启动

1. 如果拿到压缩包，先完整解压。
2. Windows 安装 Python 3 后，双击同目录的 **Start CookMate.cmd**，默认浏览器会自动打开。推荐使用桌面 Edge 或 Chrome。
3. 启动时会自动选择空闲端口并打开网页。请使用本次启动窗口里打印的完整地址（包括冒号后的端口）。保留该窗口，演示结束后按 Ctrl+C 关闭服务。

也可以在本目录运行 `python serve.py`。项目只使用 Python 标准库提供静态文件。浏览器通过 localhost 获取摄像头和麦克风权限。所有识别模型均随包提供，运行期间可断网。

## 一次完整的课堂演示

1. 点 **Greek Lemon Chicken**，修改份量，查看原料和六个步骤。点 **Start Cooking**。
2. 完成触控练习。开启 **Enable microphone**，等待本地模型加载后说 **Hey CookMate**。点 **Next** 进入手势练习。选择 **Use tap instead** 跳过语音时，仍会进入手势检查。
3. 点 **Enable camera**，在右侧镜像画面内横向挥手，再点 **Next → Let’s cook**。进入烹饪后，向右划进入下一步，向左划返回上一步。双手无需同时入镜。
4. 在第三步 **Sauté the garlic** 可以对照原稿。点 **Repeat** 朗读当前指令。点时间数字打开时、分、秒设置。旁边的 **Start** 直接启动当前步骤的默认时长。
5. 说 **Hey CookMate, set a timer for ten seconds**。确认文字后说 **Confirm**。倒计时可暂停、恢复或修改。到时可进入下一步、增加一分钟，或在镜头前把张开的手掌稳定保持约一秒来关闭闹钟。
6. 用 **Demo inputs → High noise** 展示噪声状态，或在真实麦克风输入下持续制造背景声。Audio 会提示 High Noise，触控和手势仍可用。再次点击可清除模拟噪声。关闭摄像头时，Gesture 会显示 Camera Off。
7. 点击手机左上角返回键，可确认结束或继续烹饪。第六步可完成食谱。

### 英语语音命令

用 **Hey CookMate** 唤醒，可在同一句或接下来的 15 秒内说命令。听到系统朗读时，请等朗读结束再开口。支持 Next step、Previous step、Repeat、Set a timer for ten minutes、Change the timer to fifteen minutes、Pause the timer、Resume the timer、Cancel the timer。修改时长或取消计时器需要确认。遇到不明确指令可选 Confirm、Retry 或 Cancel。朗读使用系统已安装语音。

### 无设备演示

右侧 **Demo inputs** 中的文字和按钮模拟输入，真实设备入口在摄像头下方。语音练习时输入 `Hey CookMate`，手势练习时点 **Swipe right**。烹饪时可输入 `Hey CookMate, set a timer for five seconds`，接着输入 `confirm`。计时结束点 **Hold palm**。输入 `Hey CookMate, next or previous step` 可展示歧义恢复。模拟命令和真实识别共享烹饪状态与计时器。

### 设计和实现

- 按 detail design 的最终 Design A 实现。手势用于步骤导航和关闭闹钟。时长通过触控或语音设置。
- 两个食谱都可以完成六步烹饪。原稿明确提供的菜品照片、头像、煎锅图来自项目素材，其余步骤补了食谱文字和动作插图。
- 摄像头使用本地 MediaPipe Hands 追踪手部关键点。麦克风同时驱动本地 Vosk 英语识别和 Web Audio 噪声检测。设备需主动开启，收藏保存在本机浏览器中。
- 浏览器测试覆盖触控流程、模拟输入、实际合成语音解码、手部样图识别和翻步、计时器到时、语音确认及会话退出。真机识别效果取决于收音、光照和拍摄距离。

### 项目文件

`index.html` 和 `style.css` 实现分屏与手机界面。`app.js`、`actions.js` 管理页面、弹层和交互。`recipes.js` 保存食谱与步骤插图。`sensors.js`、`voice.js` 处理设备输入。`assets/` 保存 UI 图像，`vendor/` 保存模型、运行库和许可。
