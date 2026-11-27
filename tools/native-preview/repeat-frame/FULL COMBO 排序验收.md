# FULL COMBO 字母排序复验

原版和常驻预览都把十个字母合批。RenderDoc 的索引和 UV 记录显示，原版从 ! 向 F 混合，常驻预览从 F 向 ! 混合。末音后 1.500 秒的 7,714 个差异像素全部位于八对字母的交叠区。本次修改在常驻预览实例化原版 FULL COMBO 模板时，为 root/Text 设置 SortingGroup，并在组内指定原版实测的顺序。组对外使用原文字层 225，Text/add 在组内保留 226。动画仍绑定到原预制体路径。

## 在上轮常驻工程复拍

使用 Unity 6000.6.7f1、OpenGL Core / llvmpipe、1920 × 1080 和上轮正式 CLEAR 对照通过的 Library 种子。包内 reference 含原版的四种正常结算和两组隔字画面，job 含对应的曲目与资源包。验收指标为解码后 RGBA 差异像素数。Python 需要 Pillow。

1. 在上轮已经安装常驻时间轴和字母诊断补丁的工程中退出 Play Mode。将 KIT 设为本包解压目录的绝对路径，在工程根目录应用增量补丁。

   ```sh
   git apply --check "$KIT/fullcombo-order-fix.patch" && git apply "$KIT/fullcombo-order-fix.patch"
   ```

2. 编译完成后，从 Library 进入 Play Mode，通过 OpenSekai → Screenshots → Connect Pack Editor 连接交换目录。将 BRIDGE 设为该目录的绝对路径。运行第一轮。

   ```sh
   python "$KIT/accept_fullcombo.py" --bridge "$BRIDGE" --out "$KIT/results/resident"
   ```

   同一会话依次拍 CLEAR、完整 FULL COMBO、ALL PERFECT、LIVE FINISH、FULL COMBO 偶数组和奇数组。完整帧走正常截图入口。隔字帧另核对每个字母的可见性。CLEAR 偏离基准时先检查 Library 与素材配置，再用新输出目录复拍。

3. 退出并重新进入 Play Mode，确认交换目录已连接。把完整 FULL COMBO 作为新会话的第一张，再拍一次。

   ```sh
   python "$KIT/accept_fullcombo.py" --bridge "$BRIDGE" --after-restart "$KIT/results/resident" --out "$KIT/results/restarted"
   ```

脚本检查 Play 会话标识、请求 ID、素材摘要、实际取样时刻和尺寸。请回传 results 目录中的原始 PNG、请求、报告、回执和 comparison.json。七次采样均差 0 像素方可通过。若仍有差异，请保留本次环境和回片，优先核对新文字组与 Text/add 的实际提交次序。
