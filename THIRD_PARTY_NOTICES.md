# 第三方组件与许可声明

本项目（OpenSekai Atlas 资源包编辑器）包含、依赖或参考了以下第三方项目。本文件说明
各部分的版权归属与许可条件。

除本文件和各目录内 `NOTICE` / `README` 另有说明外，本项目自身编写的源码
（`src/`、`electron/`、`tools/`、`tests/`、`assets/favicon.svg`、
`assets/app-icon.*` 及根目录配置文件）按仓库根目录的 [LICENSE](LICENSE)
（MIT）授权。

---

## 1. 随程序分发的第三方资源与运行库

| 组件 | 版本 | 许可 | 用途 | 上游 |
| --- | --- | --- | --- | --- |
| JSZip | 3.10.1 | MIT（自 MIT / GPLv3 双许可中选择 MIT） | Atlas ZIP 压缩包读写 | https://github.com/Stuk/jszip |
| Feather Icons | 4.x | MIT | 顶栏、弹窗与播放器按钮的内联 SVG 图标 | https://github.com/feathericons/feather |

界面图标以内联 SVG 的形式写入 `src/html/` 与 `src/css/`，未引入额外依赖包。
其中 `settings`、`help-circle`、`download`、`star` 等图形的路径数据与
Feather Icons 一致，属于该图标集的衍生使用。

### JSZip

```
The MIT License

Copyright (c) 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

（JSZip 同时提供 GPLv3 选项；本项目选择并遵守 MIT 分支。）

### Feather Icons

```
The MIT License (MIT)

Copyright (c) 2013-2023 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. 构建与测试依赖（devDependencies）

这些依赖仅用于开发、构建与测试，不进入浏览器端源码；打包后的 Windows
便携版内含 Electron 运行时，按 Electron 自身许可分发。

| 组件 | 版本 | 许可 | 上游 |
| --- | --- | --- | --- |
| Electron | 44.7.0 | MIT | https://github.com/electron/electron |
| @electron/asar | 3.4.1 | MIT | https://github.com/electron/asar |
| @electron/get | 5.1.0 | MIT | https://github.com/electron/get |
| electron-builder | 26.15.3 | MIT | https://github.com/electron-userland/electron-builder |
| extract-zip | 2.0.1 | BSD-2-Clause | https://github.com/maxogden/extract-zip |
| @playwright/test | 1.64.0 | Apache-2.0 | https://github.com/microsoft/playwright |

各依赖的完整许可文本随 `node_modules/<包名>/LICENSE*` 一同由 npm 安装，
构建产物中若包含其代码，则相应许可同样适用。

## OpenSekai Atlas

预览使用 OpenSekai 的音符、背景、HUD 与特效图集、游戏音效、预制体布局和动画曲线。内置的图集由上游原图重新打包。默认舞台来自 Background2DView 预制体，演示谱封面来自上游 Tools/fixtures/baseline_tap/jacket.png。上游将随项目分发的美术与音频登记为自制或 CC0。音频的逐项来源见内置署名表。[绘制与素材基线 d0924f7](https://github.com/Whirlw/opensekai-atlas/tree/d0924f7a55f40dd9b8ff902dc3b37ef7987283b5) · [素材来源清单](https://github.com/Whirlw/opensekai-atlas/blob/d0924f7a55f40dd9b8ff902dc3b37ef7987283b5/docs/operations/asset-provenance.md) · [音效署名](assets/atlas/audio/CREDITS.md)

默认打歌背景「远光」的底图、封面框、封面暗纱及其倒影贴图来自 [OpenSekai Atlas 1e4c640](https://github.com/Whirlw/opensekai-atlas/tree/1e4c6409e63957efdd225433d14f9be84e783ed5)。

普通 COMBO 字样及数字 0–9 来自 [OpenSekai Atlas 1f1390b](https://github.com/Whirlw/opensekai-atlas/tree/1f1390bf559b21af4c8f80682441a84ee0f814cd)。

槽位标识及测试样包来自 [OpenSekai Atlas](https://github.com/Whirlw/opensekai-atlas/tree/e6a02b80f844eaeb5ad9a49b24732a4afdddaaf4)。

动态舞台的音符与舞台图集 `assets/atlas/next_sekai-1.png`、`next_sekai-2.png` 来自 [OpenSekai Atlas e3bbce2](https://github.com/Whirlw/opensekai-atlas/tree/e3bbce245336361e773af96f2f84b43f84d0e75a) 的 `Assets/Game/Resources/live/note/custom01|custom02/textures/next_sekai.png`。`src/atlas/next-sekai-layout.js` 及 `src/atlas/next-sekai/` 中的解释器移植自同一版本的 `OpenSekai.Core/NextSekai`。


```text
MIT License

Copyright (c) 2026 Open Sekai Community contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Next SEKAI 引擎与动态舞台测试关卡

`assets/next-sekai/` 中编译后的 Next SEKAI 游玩引擎（EnginePlay、EngineRom、EngineConfiguration）及 `assets/next-sekai/levels/` 的八个测试关卡，取自 OpenSekai Atlas 随附的上游副本（[sonolus-next-sekai-engine](https://github.com/Next-SEKAI/sonolus-next-sekai-engine/tree/bfe61449e20484fd403d5314aba61a740aab3486)），使用 MIT 许可：

```text
MIT License

Copyright (c) 2025 Kyle Chang

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
