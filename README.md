# OpenSekai Atlas 资源包编辑器

在原编辑器的打歌画面里编辑 Atlas v1 资源包。主页沿用原有的画布、谱面播放器、时间轴、详细设置窗口和贴图编辑器。

## 在画面中编辑

1. 解压发布包后，直接打开 `index.html`。首页可以选择「导入谱面」「导入资源包」或「从默认资源包开始」。先选谱面时可以再选资源包。先选资源包时，播放器会配上演示谱，也可从「文件」菜单更换。默认入口使用内置演示谱和可编辑的判定贴图。谱面支持 Atlas 曲包 ZIP 和独立谱面 JSON。导入曲包时，播放器使用包内的音乐和封面。
2. 播放或拖动底部时间轴，检查音符、长条、判定、连击和击打特效。左栏「横屏比例」可选择 16:9、18:9、19.5:9 或 20:9，窗口和全屏都按所选比例显示。切换到「结算演出」后，播放可试听 CLEAR、FULL COMBO 和 ALL PERFECT 的结算音效；LIVE FINISH 和 FAILED 使用资源包提供的结束语音。流速、音量和背景亮度沿用原播放器控件。
3. 点画面中的贴图可以定位对应资源槽。暂停后拖动支持位置参数的贴图，可以直接调整坐标。「详细设置」里可以切换资源组、选择槽位、编辑切片与布局、管理素材和修改清单。切换资源组会在画布上试用该组，左栏「按包内预设预览」可恢复包作者指定的组合。
4. 用「素材与贴图」打开 PNG，在原贴图编辑器中裁切或调色，画布会显示编辑中的效果。保存、撤销和重做均会更新游戏预览。
5. 点「导出资源包」取得可导入 Atlas 的 ZIP。默认保留随包预设中的逐槽音效指定。使用旧版 Atlas 时，可在「文件」菜单选择兼容导出。仅用于预览的内置素材和谱面不会写入资源包。

需要核对原版像素时，使用 Unity 6000.6.7f1 打开 Atlas 提交 `d0924f7` 的工程，按联调说明应用完整补丁并安装 `PackEditorTimeline.cs`。使用 Chromium 打开编辑器，可以用「文件 → 连接实机时间轴…」选择共用目录。暂停、松开时间轴、应用贴图或撤销时，原画布会自动显示 Unity 返回的定帧。

用「文件 → 导出实机定帧任务」可将当前资源包、试听组合和完整 Atlas 曲包交给原版截图工具。用「文件 → 打开实机截图目录」可在预览区查看返回的帧。[原版绘制路径与联调说明](tools/native-preview/原版绘制与联调.md)

## 绘制与格式

画布依据 Atlas `dev` 的 `d0924f7` 实现轨道投影、音符切片、长条纹理、HUD 锚点、数字排版、分层封面和结算动画。内置贴图与音效用于预览资源包缺省的槽位。击中特效使用两套上游预制体的发射形状、粒子曲线和特效相机投影。拖动时间轴可以逐帧查看光圈、光柱和空中的粒子。分数以自动演示进度计算。浏览器未运行 Unity 客户端，复杂谱面中的 NextRUSH 专属效果和视频背景仍有差异。[Live 绘制源码](https://github.com/Whirlw/opensekai-atlas/tree/d0924f7a55f40dd9b8ff902dc3b37ef7987283b5/Assets/Game/Runtime/OpenSekai.Game/Live) · [FrontUIView 布局](https://github.com/Whirlw/opensekai-atlas/blob/d0924f7a55f40dd9b8ff902dc3b37ef7987283b5/Assets/Graphics/Resources/live/view/FrontUIView.prefab)

支持音符、轨道、判定、连击、音效、打击特效、游戏界面、结算特效和背景九类资源组。ZIP 根目录包含 UTF-8 编码的 `pack.json`。可导入每边最多 2048 像素的 PNG，以及 44.1 或 48 kHz、16 位、单声道或双声道 PCM WAV。[上游导入规范](https://github.com/Whirlw/opensekai-atlas/blob/d0924f7a55f40dd9b8ff902dc3b37ef7987283b5/docs/operations/material-pack-import.md) · [素材来源](THIRD_PARTY_NOTICES.md)

## 运行与验证

安装依赖后，运行 `npm run serve` 并打开 <http://127.0.0.1:8765/>。运行 `npm run desktop` 启动 Electron，或运行 `npm run build:site` 生成可分发的静态站点。使用 `npm run check` 检查构建产物，使用 `npm run test:e2e` 验证资源包操作、预览联动和本地静态服务。
