# 9.050 秒的连续定帧复验

本页记录提交 `1ad947f` 的四拍诊断及对应交接包。重现此实验时使用该提交随包的 setup 基础补丁。当前正式补丁的验收见[正式时间轴验收](正式时间轴验收.md)。

用同一份原始素材和谱面在同一次 Library Play Mode 请求四次。A、B 保留原版轨道排序，用来复验加分动画时钟。C 将分隔线绘制在判定线前，D 将判定线绘制在分隔线前。C、D 只用于查明覆盖关系。

## 已有实拍

上一轮第一拍的 1920 × 1080 RGBA 与独立基准完全相同。第二拍在加分区有 2,634 个像素不同，在轨道区有 2,749 个像素不同，其他区域及 Alpha 均相同。两拍均在 9000 ms 依次加 4785、4784 分。A 在当帧首次手动推进时已到达加分动画的 0.700 秒终点。B 在 9050 ms 时仅推进至 0.067 秒。

OpenSekai 的 ScreenshotDriver 在定帧之间复用 ManualMotionDispatcher。工程锁定的 LitMotion 2.0.2（0b4c588）在 GetOrCreateRunner 时将前次时间初始化为零。Reset 清零时间和动画存储，保留 runners 字典。第二局中，已有 runner 在命中之前已经接收空更新。候选修正按 LitMotion 的值、选项和适配器类型复用存储，在每局首次调度对应类型后才将该 runner 接入截图时钟。这样可重现独立基准的首次推进，且无需逐次向 MotionManager 注册新存储。

LaneView.Setup 设置的底板、分隔线、判定线在两拍中的精灵、世界矩阵、颜色、启用状态与排序均一致。分隔线与判定线同为排序值 −100。色差集中于两层图案的交叉处。复验会单独提高其中一层的排序值，并记录实际值。

## 在原版机运行

1. 使用上轮相同的 d0924f7、Unity 6000.6.7f1、OpenGL Core / llvmpipe 和独立工作副本。以已装基础预览补丁、未装旧 trace 的状态开始。干净的 d0924f7 可先应用包内 setup/opensekai-editor-preview.patch。
2. 在该工作副本根目录按下面次序安装。KIT 指向本包解压后的绝对路径。上轮诊断的 UnityEngine 引用修正已合并。

```sh
git apply --check "$KIT/capture-clock.patch" && git apply "$KIT/capture-clock.patch"
git apply --check "$KIT/trace.patch" && git apply "$KIT/trace.patch"
cp "$KIT/setup/PackEditorTimeline.cs" "$KIT/PreviewMotionClock.cs" "$KIT/RepeatFrameTrace.cs" Assets/Game/Editor/OpenSekai/Screenshots/
```

3. 编译完成后进入 Library 的 Play Mode，选择 **OpenSekai → Screenshots → Connect Pack Editor**，指向专用空交换目录。安装补丁后从首次请求开始记录，在四次请求之间保持此次 Play Mode。
4. 使用安装了 Pillow 的 Python 运行以下命令。输出目录使用新路径。

```sh
python "$KIT/repeat_frame.py" --bridge /path/to/exchange --out /path/to/results --lane-orders
```

请回传完整 results。脚本保留 A–D 的请求、回执、截图和 trace，比较解码后包括 Alpha 的四个通道。comparison.json 记录每次从请求发布到收到回执的时间。中断时保留交换目录供检查。

## 验收

- 先看 A_vs_reference 和 B_vs_reference 的 scoreRegion，二者都应为零。scoreTraceDifferencesVsCold 对 A、B 均应为空，表示加分事件、时钟推进、截帧时字形和根节点与上一轮 A 相同。独立基准是 reference-base，prior-warm 是上轮真实第二拍。
- 分别查看 C_vs_reference、D_vs_reference、C_vs_priorB 和 D_vs_priorB 的 laneRegion。如果两种强制排序各自逐像素复现一种已有轨道画面，再检查 C_vs_D 的 outsideRegions、scoreRegion 和 alphaDifferences 均为零。若与任一版本仍有差异，可用 Unity Frame Debugger 查看图像坐标 (959, 850) 附近相机的透明绘制事件，记录首个造成颜色分叉的 draw call 与材质。
- A、B 均与独立基准的全图 differentPixels 为零时，才判定本素材在此时间点通过连续两拍。C、D 的排序只在诊断请求期间生效。资源包改色、撤销、重做及结算演出的验收仍使用各自的实机基准。
