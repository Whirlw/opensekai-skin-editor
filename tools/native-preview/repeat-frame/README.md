# OpenSekai 同素材连续两拍

目标是在同一次 Library Play Mode 内，连续两次请求同一份原始包、同一张谱和单时间点 9.050 秒，比较 A/B 与独立原版基准的 RGBA 和运行状态。两次之间由原版截图驱动退出打歌场景回到 Library。

## 在原版机运行

1. 使用上次联调的 OpenSekai `d0924f7` 工程、Unity 6000.6.7f1 和相同的 OpenGL Core / llvmpipe 设置。沿用上次的 `opensekai-editor-preview.patch` 和 `PackEditorTimeline.cs`。干净工作副本可从交接包 `setup/` 取得这两个文件。
2. 在 OpenSekai 工程根目录运行 `git apply --check /path/to/trace.patch`，再运行 `git apply /path/to/trace.patch`。复制 `RepeatFrameTrace.cs` 到 `Assets/Game/Editor/OpenSekai/Screenshots/`，和 `PackEditorTimeline.cs` 放在一起，等待编译。
3. 进入 Library 的 Play Mode，选择 **OpenSekai → Screenshots → Connect Pack Editor** 指向一个专用空目录。让 Unity 保持运行。
4. 在解压后的交接包目录运行以下命令。Python 需已安装 Pillow，输出目录使用一个新路径。

```sh
python repeat_frame.py --bridge /path/to/exchange --out /path/to/results
```

脚本只写入一次曲包和资源包。两次请求共用该副本，使用不同的任务 ID。先收到 A 的终态回执、截图与状态记录，再发布 B。任何中断都会保留交换目录并输出其路径。运行成功后请返回整个输出目录，包括 A、B 的 PNG、请求、回执、`trace.json` 和根目录的 `comparison.json`。

## 阅读结果

- `A_vs_reference`、`B_vs_reference` 对应包内新进程原始素材单帧基准。`A_vs_B` 检查连续两局能否重现相同像素。逐像素比较包含 Alpha，并单列加分区、轨道区及上述区域以外的差异数。两张恰好相同仍可能与独立基准不同。
- `hit` 记录原版传给加分动画的增量、Unity 帧号和实际音乐毫秒；`beforeMotion`、`afterMotion` 标出首次加分之后手动时钟每次推进的位置；`animation` 记录回调的 elapsed 和实际 x 坐标。`sample` 与截图在同一帧，记录加分根节点变换和字形渲染器。比较事件顺序时脚本以各自截图帧为零点。
- `laneSetup` 在原版写入轨道底板、分隔线和判定线之后取样；`sample.lane` 保存截图帧的对应状态。可核对精灵、颜色、变换、材质、渲染队列与排序层。若记录一致而像素仍不同，应继续核对遮挡、相机或实际渲染顺序。单凭差异图不能确认这些因素中的哪一项是原因。
- 这次只测 Unity 收到任务到完成回执的过程。源码中的诊断回调只在 Editor 编译，只有请求显式设置 `editorPreview.traceFrameState` 才收集状态。本轮用相同输入诊断复现性，不直接测量编辑器拖动时间轴的延迟。
