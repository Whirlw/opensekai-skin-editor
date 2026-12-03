# OpenSekai Atlas 资源包编辑器

在浏览器里制作和修改 OpenSekai Atlas v1 资源包。你可以一边播放谱面，一边查看音符、判定文字和打击特效的效果，改好后导出 ZIP，直接导入游戏。谱面、贴图和音效都在本地处理。

[在线使用](https://opensekai-skin-editor.pages.dev/) · [反馈问题](https://github.com/Whirlw/opensekai-skin-editor/issues)

## 快速上手

第一次使用，可以先试着改一张判定贴图。

1. 打开在线编辑器，点 **从默认资源包开始**。编辑器会载入演示谱面和完整的默认资源包（音符、轨道、判定、连击、音效、打击特效、游戏界面、结算特效和背景各一个资源组），每个槽位都可直接修改。如果手头已有资源包，直接点 **导入资源包**，选择 ZIP 即可。
2. 点 **播放**，看到 PERFECT 时暂停。也可以拖动底部时间轴，找到判定文字出现的那一帧。
3. 点画面中的 PERFECT，编辑器会选中它使用的贴图。打开 **素材与贴图**，试着裁切或调色，满意后点 **保存到资源包**。
4. 点 **导出资源包** 下载 ZIP，就可以在 OpenSekai Atlas 里使用了。

想用自己的歌预览，可以从 **文件 → 导入谱面** 打开 Atlas 曲包 ZIP 或独立谱面 JSON。导入完整曲包时，播放器会使用包内的音乐和封面。

## 主要功能

- **打歌与结算预览**　调整流速、音量和背景亮度，在左栏选择 4:3 等横屏比例，或切换到 FULL COMBO 等结算演出并试听音效。歌曲和结算各有一条进度条，切换时从头开始。结算播放一次，淡出后停在黑屏。自动游玩时可切换判定文字，查看资源包里的 GREAT、GOOD、BAD 和 MISS 贴图。
- **在画面里调整位置**　暂停后，直接拖动支持移动的贴图。要精确填写坐标、修改尺寸，或指定图集里的哪一块用作音符，可以打开「详细设置」。改动支持撤销和重做。
- **管理资源组**　同一个包可以包含多套音符、轨道、判定、连击、音效、打击特效、游戏界面、结算特效和背景。切换资源组即可试用。点「按包内预设预览」可恢复作者搭配好的组合。

音符组的滑键箭头按普通／Critical、直向／斜向和 1–6 轨宽度选图。需要单独绘制下滑时，给对应槽位加 `_down`，例如四轨普通左下使用 `notes.notes_flick_arrow_04_diagonal_down`。右下水平镜像左下图。省略下滑槽位时，预览会翻转同宽度、同角度的上滑图。

## 支持的文件

| 文件 | 格式 |
| --- | --- |
| 资源包 | ZIP，根目录包含 UTF-8 编码的 `pack.json` |
| 谱面 | Atlas 曲包 ZIP 或独立谱面 JSON |
| 贴图 | PNG，宽和高各不超过 2048 像素 |
| 音效 | 16 位 PCM WAV，44.1 或 48 kHz，单声道或双声道 |

默认导出会保留包内预设为各项音效指定的素材。[Atlas 资源包格式说明](https://github.com/Whirlw/opensekai-atlas/blob/d0924f7/docs/operations/material-pack-import.md)

## 实机画面对照

日常编辑可以直接看网页预览。NextRUSH 专属效果和视频背景在网页上与游戏有差异。需要核对某一帧时，可以连接本机 Unity，让编辑器在暂停时显示 Atlas 实际渲染的画面。[实机预览配置与使用说明](tools/native-preview/原版绘制与联调.md)

## 本地运行

使用已构建的离线包时，解压后打开 `index.html` 即可。从源码启动则需要 Node.js，在仓库目录运行以下命令。

```sh
npm install
npm run serve
```

在浏览器打开 <http://127.0.0.1:8765/>。用 `npm run desktop` 可启动桌面版，用 `npm run build:site` 可生成静态网站。开发时可运行 `npm run check` 和 `npm run test:e2e` 检查改动。

## 来源与许可

编辑器改编自 osu!mania 皮肤编辑器，打歌预览参考 OpenSekai Atlas 的绘制实现。[原编辑器](https://github.com/BJZM/osu-mania-skin-editor) · [OpenSekai Atlas](https://github.com/Whirlw/opensekai-atlas)

编辑器源码采用 MIT 许可。游戏素材和第三方组件的来源与许可见项目声明。[MIT 许可证](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)

## 无界面打歌渲染器

运行 `npm run build:live` 可构建供其他网页导入的 `dist/live/atlas-live.js`、内置贴图与 PNG 序列示例。见[接口与分层合成说明](src/live/README.md)。
