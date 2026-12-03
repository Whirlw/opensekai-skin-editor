# Atlas 无界面渲染器

在编辑器仓库执行 `npm run build:live`，将整个 `dist/live/` 通过 HTTP(S) 提供给合成器。打开其中的 `example.html` 可导出 [0, 10) 秒的 600 张透明 PNG。模块在浏览器页面中运行，可传入离屏 Canvas 的 2D 上下文。

```js
import {createAtlasLive} from './live/atlas-live.js';
const live = await createAtlasLive({assetsBase:'/live/', chart, pack:null, jacket:null, scrollSpeed:10.4});
live.draw(ctx, 3950.5, {layers:{background:false, jacket:false, hud:false, combo:false}});
const cues = live.audioCues();
const pose = live.notePose(live.notes[0], 3950.5);
live.dispose();
```

- `chart` 接受独立 Atlas NoteList 对象或其 JSON 字符串，也可直接传入宣传片的 `score.next-rush.json`。适配其中的 BPM、浮点轨宽、长条引用、分组阶梯变速、bgmOffset、滑键方向、彩色长条、Guide、独立伤害键、连接缓动、附着点、隐藏节点和同按线。
- `pack` 接受 Atlas ZIP 的 Blob 或 ArrayBuffer，缺省使用内置贴图。创建完成后所有贴图均已解码。封面 ImageBitmap 由调用方持有和关闭。实例拥有自己的状态、贴图和 GL 上下文。结束时调用 `dispose()`。
- 时间单位为毫秒，含小数和负数。音符位置连续。粒子出生对齐 60 Hz，运动在 60 Hz 积分点之间插值，按音符确定种子。音效表沿用编辑器单位，`start/end` 为**秒**，`key` 为槽位名。
- `geometry` 使用 1920×1080 舞台坐标。含 `vanishingPoint, judgeY, laneCount, laneWidth, approachMs, approach(msBeforeHit)`。通用 approach 为正常流速音符；谱面变速与特定音符速度请使用 `notePose`。`notes` 以击中时间排序，`start/end` 为毫秒，`holdRole` 区分头、连接点和尾。`notePose` 的 x/y 为音符主体贴图包围盒中心（不含独立箭头和粒子），anchorX/anchorY 是轨道投影中心，width 为投影轨宽，bounds 为主体边界，visible 以参考舞台为准。
- 层顺序为 background、jacket、lane、holds、notes、effects、judgment、combo、hud。未指定的层默认开启；jacket 缺省跟随 background。默认清除目标，`clear:false` 在现有画布上合成。绘制区域使用画布物理像素，调用前请解除裁剪。默认封面层含窗框和倒影。自定义背景中的 jacket 元素归入封面层。
- **透明合成**：需要叠在任意背景上时，把背景先画进 ctx 再使用 `clear:false`，或使用下面的分层接口。effects 依次提供普通色和独立光照两张图；后绘制的普通粒子已按透明度遮挡早先的光。普通透明 PNG 无法完整保存加色关系。PNG 序列示例是透明黑底上的预览合成。
- `renderLayers(width,height,timeMs,{layers},visit)` 同步按顺序回调。plate 是反复使用的临时画布，请在回调内立即复制或上传纹理。Canvas 直接使用回调给出的 blend；WebGL 上传预乘 RGBA，普通色使用 ONE / ONE_MINUS_SRC_ALPHA，光使用 ONE / ONE。
- `setGroup(category,id)` 切换包里已加载的资源组。传 `null` 会让该分类使用内置美术，包括清除该分类的预设槽位覆盖。再次传组 ID 可恢复包内美术。这是当前渲染实例的选择。`judgment` 创建选项支持 perfect（默认）、great、good、auto。`drawResult(ctx,timeMs,'allPerfect',{layers})` 沿用编辑器结算时间轴，可用 result 层控制结算动画。

### NextRUSH+ 彩色长条与伤害键

键面和击中粒子取音符自身的 `style`。0 使用原图，1–8 依次为中性、红、绿、蓝、黄、紫、青、黑。条身和持续粒子取连接的 `segmentHead.segmentKind`，普通彩色段使用 11–18，高亮彩色段使用 21–28。移动中的长条头优先取当前连接段的颜色，普通段回退到头键样式。省略颜色字段时沿用原美术，无法识别的颜色编号在加载时抛错。上游选择皮肤内的样式变体，Atlas 使用当前资源包的图像和 OpenSekai 的调色规则。[上游音符样式](https://github.com/UntitledCharts/sonolus-next-rush-engine/blob/5dd119156a7f9041403086134cd0a10c66a3d4c1/sekai/lib/note_style.py) · [上游连接样式](https://github.com/UntitledCharts/sonolus-next-rush-engine/blob/5dd119156a7f9041403086134cd0a10c66a3d4c1/sekai/lib/connector.py)

`segmentKind` 101–108 是 Guide，颜色依次为中性、红、绿、蓝、黄、紫、青、黑。它和 OpenSekai 一样用 NextRUSH+ v3 参考皮肤的纯色色板填满谱面宽度，不用长条贴图，透明度在样式端点的 `segmentAlpha`（缺省 1）之间逐顶点插值。Guide 没有判定、连击、持续音和粒子。目前只支持从 `AnchorNote` 出发的 Guide，从可判定音符出发的在加载时抛错。色板取自 OpenSekai 的 `NextRushConnectorSegment.GuideColor`。

### NextRUSH+ 缓动、附着点、隐藏节点和同按线

以下按 OpenSekai 的 `NextRushChartLoader` 处理，宣传片的手写谱面（MikuMikuWorld4UC 导出）会用到：

- `connectorEase` 接受 0–41，曲线照搬 `NextRushScrollTimeline.EaseValue`：1 线性；2 起每四个一组依次为 in、out、in-out、out-in，组别为 quad、sine、cubic、quart、quint、expo、circ、back、elastic；38 不动、39 终点、40 阶跃、41 中点。注意 NextRUSH 的 2 是 in（u²）、3 是 out，和 Atlas `noteLineType` 的编号相反。连接的车道按连接头的缓动插值，长条、Guide、持续粒子和 `notePose` 一致。
- 附着点（`isAttached` 加 `attachHead`/`attachTail`）忽略自身写的 `lane`/`size`，按时间比例落在头尾之间的缓动曲线上；头本身附着时沿用头继承的缓动。附着点之间的每一段取整条曲线的对应部分，画出来的仍是游戏的那一条曲线。
- `TransientHiddenTickNote` 不画、不出声，但计一次判定和连击。NextRUSH 长条没有 Atlas 的半拍连击格子，连击只来自谱面里的节点（`ScoreLogic` 对 NextRUSH 跳过格子）。
- `SimLine` 按谱面连线，替代同一时刻的自动同按线；一端是锚点或隐藏节点时不画线，但该时刻也不再画自动线。两端不同时刻的同按线、非零的 `#TIMESCALE_SKIP` 和 `hideNotes` 尚不支持，加载时抛错。

可判定的独立伤害键在 `live.notes` 中标为 `kind: 'damage'`。自动游玩成功避开时计一次连击，默认静音，不触发判定字、粒子或同按线。显式指定其他击中音的谱面保留该声音。伤害键在目标时刻退场；此后 `notePose` 仍返回沿轨道外推的字幕坐标，`visible` 为 `false`。同拍普通音符独立处理。[上游游玩判定](https://github.com/UntitledCharts/sonolus-next-rush-engine/blob/5dd119156a7f9041403086134cd0a10c66a3d4c1/sekai/play/note.py#L1227-L1235) · [上游自动演示退场时间](https://github.com/UntitledCharts/sonolus-next-rush-engine/blob/5dd119156a7f9041403086134cd0a10c66a3d4c1/sekai/watch/note.py#L395-L413)

```js
live.renderLayers(1920, 1080, timeMs, {layers}, (plate, layer, blend) => {
  compositor.uploadAndDraw(plate, blend);
});
```

## 验收与性能

`npm run check` 与 `npm run test:e2e` 覆盖编辑器回归与独立模块的像素、分层、几何、双实例和谱面格式验收。可用以下命令复测宣传片：

```sh
npm run bench:live -- "E:/Projects/opensekai-atlas-promo/chart/promo/score.next-rush.json" 30000
```

实谱包含 537 个可见音符，其中 40 枚是默认静音的伤害键，公开接口返回 514 条音效事件。下表保留修改前的性能基线。测试使用 Windows 无头 Chrome（D3D11），1920×1080、流速 10.4，从音乐时钟 30 秒开始，预热后连续取 120 个间隔 1/480 秒的子帧。单位为毫秒，不含加载、运动模糊合成和 PNG 编码。

| 图层 | draw 中位数 | draw P95 | 含 WebGL 上传与同步中位数 | 含上传与同步 P95 |
| --- | ---: | ---: | ---: | ---: |
| 宣传片（关背景、封面、combo 和 HUD） | 4.0 | 6.4 | 5.3 | 7.5 |
| 全开 | 17.0 | 18.5 | 19.9 | 21.7 |

首次绘制和分辨率变化需要生成对应尺寸的静态图层。整首和 4K 的耗时会随谱面和硬件变化。
