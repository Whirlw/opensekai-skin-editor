# OpenSekai Atlas 资源包编辑器

在浏览器里制作和修改 OpenSekai Atlas v1 资源包。你可以一边播放谱面，一边查看音符、判定文字和打击特效的效果，改好后导出 ZIP，直接导入游戏。谱面、贴图和音效都在本地处理。

[在线使用](https://opensekai-skin-editor.pages.dev/) · [反馈问题](https://github.com/Whirlw/opensekai-skin-editor/issues)

## 快速上手

第一次使用，可以先试着改一张判定贴图。

1. 打开在线编辑器，点 **从默认资源包开始**。编辑器会载入演示谱面和完整的默认资源包（音符、轨道、判定、连击、音效、打击特效、游戏界面、结算特效和背景各一个资源组），每个槽位都可直接修改。如果手头已有资源包，直接点 **导入资源包**，选择 ZIP 即可。在线版默认下载体积小得多的有损素材；需要预览与游戏逐像素一致时，先勾选 **下载无损原版素材**。
2. 点 **播放**，看到 PERFECT 时暂停。也可以拖动底部时间轴，找到判定文字出现的那一帧。
3. 点画面中的 PERFECT，编辑器会选中它使用的贴图。打开 **素材与贴图**，试着裁切或调色，满意后点 **保存到资源包**。
4. 点 **导出资源包**，勾选要导出的资源组后下载 ZIP，就可以在 OpenSekai Atlas 里使用了。默认资源包里没改过的组默认不勾选，游戏会直接使用内置资源。

想用自己的歌预览，可以从 **文件 → 导入谱面** 打开 Atlas 曲包 ZIP 或独立谱面 JSON。导入完整曲包时，播放器会使用包内的音乐和封面。

## 主要功能

- **打歌与结算预览**　调整流速、音量和背景亮度，在左栏选择 4:3 等横屏比例，或切换到 FULL COMBO 等结算演出并试听音效。歌曲和结算各有一条进度条，切换时从头开始。结算播放一次，淡出后停在黑屏。自动游玩时可切换判定文字，查看资源包里的 GREAT、GOOD、BAD 和 MISS 贴图。
- **动态舞台预览**　左栏预览场景选「动态舞台」，从 Next SEKAI 引擎的八个测试关卡中选一个（Arc Test 为默认，与游戏的动态舞台 PlayMode 测试相同）。编辑器在浏览器里运行移植的 Next SEKAI 引擎并自动游玩，用资源包的音符与 `lane.stage.*` 舞台贴图绘制舞台。打击特效按游戏的做法还原：引擎的粒子事件读回成音符的车道、宽度和类型，播放资源包自己的打击特效，再随舞台的移动、旋转和倾斜投影到击中位置。粒子细节仍是近似，逐像素一致的画面请导出实机定帧任务。
- **在画面里调整位置**　暂停后，直接拖动支持移动的贴图。要精确填写坐标、修改尺寸，或指定图集里的哪一块用作音符，可以打开「详细设置」。改动支持撤销和重做。
- **管理资源组**　同一个包可以包含多套音符、轨道、判定、连击、音效、打击特效、游戏界面、结算特效和背景。切换资源组即可试用。点「按包内预设预览」可恢复作者搭配好的组合。除背景的图层可以自由增删外，每类的槽位都是游戏固定的：槽位列表列出全部槽位，未提供的标为「内置」，选中后点「改用自定义素材」，可以复制内置素材作为起点、从电脑选择文件或引用包内已有素材；点「恢复为内置」则交回游戏内置资源。

轨道组另有六个动态舞台槽位：`lane.stage.floor`（32×256）、`lane.stage.divider`（16×256）、`lane.stage.border`（32×256）、`lane.stage.judgeLine`（352×95）、`lane.stage.judgeTick`（16×64）和 `lane.stage.judgeEdge`（16×16，内置图集留空）。游戏把整张贴图（或 `rect` 指定的切片）缩放进 next_sekai 图集的对应格子，因此这些槽位只开放切片设置。默认资源包的前五个槽位指向内置的 next_sekai 图集。

音符组的滑键箭头按普通／Critical、直向／斜向和 1–6 轨宽度选图。需要单独绘制下滑时，选中名称带 `_down` 的对应槽位并改用自定义素材，例如四轨普通左下是 `notes.notes_flick_arrow_04_diagonal_down`。右下水平镜像左下图。省略下滑槽位时，预览会翻转同宽度、同角度的上滑图。

## 支持的文件

| 文件 | 格式 |
| --- | --- |
| 资源包 | ZIP，根目录包含 UTF-8 编码的 `pack.json`，ZIP 不超过 65 MiB，解压后不超过 64 MiB |
| 谱面 | Atlas 曲包 ZIP 或独立谱面 JSON |
| 贴图 | PNG，宽和高各不超过 2048 像素 |
| 音效 | 16 位 PCM WAV，44.1 或 48 kHz，单声道或双声道 |

默认导出会保留包内预设为各项音效指定的素材。[Atlas 资源包格式说明](https://github.com/Whirlw/opensekai-atlas/blob/d0924f7/docs/operations/material-pack-import.md)

## 实机画面对照

日常编辑可以直接看网页预览。NextRUSH 专属效果和视频背景在网页上与游戏有差异。需要核对某一帧时，可以连接本机 Unity，让编辑器在暂停时显示 Atlas 实际渲染的画面。动态舞台场景用「文件 → 导出实机定帧任务」，任务内含所选关卡的曲包。[实机预览配置与使用说明](tools/native-preview/原版绘制与联调.md)

## 本地运行

使用已构建的离线包时，解压后打开 `index.html` 即可。从源码启动则需要 Node.js，在仓库目录运行以下命令。

```sh
npm install
npm run serve
```

在浏览器打开 <http://127.0.0.1:8765/>。用 `npm run desktop` 可启动桌面版，用 `npm run build:site` 可生成静态网站。开发时可运行 `npm run check` 和 `npm run test:e2e` 检查改动。

修改 `assets/atlas` 里的内置 PNG 或 WAV 后，需运行 `python tools/build-lossy-assets.py` 重新生成在线版下载的有损副本（需要 Pillow 和 soundfile），否则 `npm run check` 会报错。

## 来源与许可

编辑器改编自 osu!mania 皮肤编辑器，打歌预览参考 OpenSekai Atlas 的绘制实现。[原编辑器](https://github.com/BJZM/osu-mania-skin-editor) · [OpenSekai Atlas](https://github.com/Whirlw/opensekai-atlas)

编辑器源码采用 MIT 许可。游戏素材和第三方组件的来源与许可见项目声明。[MIT 许可证](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)

## 无界面打歌渲染器

运行 `npm run build:live` 可构建供其他网页导入的 `dist/live/atlas-live.js`、内置贴图与 PNG 序列示例。见[接口与分层合成说明](src/live/README.md)。
