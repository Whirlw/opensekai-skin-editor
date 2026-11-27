# FULL COMBO 字母交叠复拍

上次原版与时间轴在末音后 +1.500 秒相差 7,714 个 RGB 像素，最大通道差 18，Alpha 差为 0。差异图的亮区落在字母交叠处。原版 d0924f7 的 LiveResultView.ShowResult 实例化 fx_result_full_combo_v2，对各 renderer 的 sortingOrder 加 220。预制体 root/Text 的十个字母默认 order 5、局部 z = 1，另一个 add 子对象为 order 6。时间和素材设置相同仍可能出现透明绘制顺序差异，也需核对动画姿态和颜色。

## 交给《OpenSekai开发》

沿用四种结算验收时的两份 Unity 6000.6.7f1 工程、玩家设置、素材、图形后端和 Game View 分辨率。将 KIT 设为本包解压目录绝对路径。在原版工程和带常驻时间轴的工程中分别应用包内可选诊断补丁，等待编译完成。在带时间轴的工程进入 Library 的 Play Mode，重新连接交换目录。保留独立原版工程给脚本逐次启动。

```sh
git apply --check "$KIT/fullcombo-glyph-probe.patch" && git apply "$KIT/fullcombo-glyph-probe.patch"
```

```sh
python "$KIT/fullcombo_probe.py" --unity /path/to/Unity --project /path/to/original --bridge /path/to/exchange --out "$KIT/results"
```

脚本先拍一张 CLEAR，使常驻端按上轮的顺序进入 FULL COMBO。随后分别拍摄完整十个字母、仅序号 0/2/4/6/8、仅序号 1/3/5/7/9 的原版与常驻画面。按 F、U、L1、L2、C、O1、M、B、O2、! 编号。分组仅隐藏互补字母，保留原动画、add、光环和粒子。每张图同时记录每个字母的矩阵、颜色、排序值、精灵名和材质名。返还 results 中的 PNG、JSON 与原版 Unity 日志。

先读 glyph-comparison.json 的 all.referenceVsPrior，确认原版完整帧能否独立复现。若完整帧仍有差异而两组隔字画面都归零，并且字母状态相同，请用 Unity Frame Debugger 或等价图形捕获确认这十个 SpriteRenderer 的真实绘制次序，注意批处理。若某个隔字组仍有差异，则沿该组的动画、材质和混合状态继续定位。两组诊断画面均不能代替完整原版帧验收。
