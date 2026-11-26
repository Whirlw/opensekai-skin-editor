# OpenSekai Atlas 需求：随包音效预设支持逐槽指定

**完成状态**　上游已在 [d0924f7](https://github.com/Whirlw/opensekai-atlas/commit/d0924f7a55f40dd9b8ff902dc3b37ef7987283b5) 实现该需求。下文记录旧版基线与验收条件。

**交付目标**　在 Atlas「资源包」页直接导入原始 `upstream-collection.zip`，启用「上游原版 · 第二套」后，空击使用玩家的内置音效，Perfect 命中使用第二套音效，倒计时使用公共组。包作者可以在随包预设里表达这个组合，玩家更换音效主组后仍保留空击的指定。

## 复现依据

基线为 `Whirlw/opensekai-atlas` 的 `e6a02b8`。样包的 ID 是 `local.upstream-collection`，版本为 `32c91d9.1`。随包预设的 `audio` 类别如下。

```json
{
  "groups": ["sounds-2", "sounds-common"],
  "builtinSet": 2,
  "overrides": { "audio.tap": null }
}
```

`sounds-2` 和可选主组 `sounds-1` 都提供 `audio.tap`。直接移除 `overrides` 会使它们的空击音覆盖内置音效。当前清单解析器在预设类别对象中只接受 `groups`、`builtinSet` 和 `extensions`。使用此修订的 C# 解包器读取原始 ZIP，实际返回错误 `pack.json extensions['opensekai.preset'].categories.audio.overrides：未知字段或无效的扩展数据`。运行时的 `MaterialGroupSelection.Overrides` 已能表达逐槽选择，包括明确选择内置资源。[清单解析器](https://github.com/Whirlw/opensekai-atlas/blob/e6a02b80f844eaeb5ad9a49b24732a4afdddaaf4/Assets/Game/Runtime/OpenSekai.Core/Packaging/MaterialPackManifest.cs) · [槽位解析器](https://github.com/Whirlw/opensekai-atlas/blob/e6a02b80f844eaeb5ad9a49b24732a4afdddaaf4/Assets/Game/Runtime/OpenSekai.Core/Packaging/MaterialPackResolver.cs)

## 清单与运行时约定

在 v1 的 `extensions["opensekai.preset"].categories.audio` 增加可选对象 `overrides`。键为已注册的音效槽位。建议沿用运行时已有的三种行为。

| 作者填写的值 | 开局时的解析结果 |
| --- | --- |
| 省略槽位键 | 按主组、补充组顺序查找，最后回退到内置资源 |
| `null` | 明确使用玩家的内置音效，即使启用组提供了该槽位 |
| 本包音效组 ID | 固定使用该组提供的该槽位。构建配置时绑定到当前安装修订 |

1. 在 `MaterialPackManifest.ParseExtensions` 和 `MaterialPresetCategory` 中读取并保存字典，保留显式的 JSON `null`。在 `MaterialPresets.Validate` 中检查键、值类型、组类别和组实际提供的槽位。出错时报告对应的清单路径。缺省或空字典沿用现有预设行为。
2. 在 `MaterialPresets.Build` 中，将字典写入该类别的 `MaterialGroupSelection.Overrides`。可复用 `GroupReference` 和现有 resolver。逐槽指定独立于当前选择的主组，补充组仍按原顺序解析。[预设构建](https://github.com/Whirlw/opensekai-atlas/blob/e6a02b80f844eaeb5ad9a49b24732a4afdddaaf4/Assets/Game/Runtime/OpenSekai.Core/Packaging/MaterialPackConfiguration.cs)
3. 随包预设详情和试听使用与开局相同的解析结果。「载入混搭」复制完整配置，随后玩家可自行调整。保存、重启和卸载沿用现有修订引用清理与配置预算检查。
4. 更新制包文档，给出空击回退和固定某组的例子。用现有小音效 ZIP 派生最小测试包，覆盖单个 `null` 值即可复现问题。

## 验收用例

| 场景 | 可观察结果 |
| --- | --- |
| 导入原始合集并启用预设 | 成功安装 13 个组。空击的描述为显式内置，Perfect 来源为 `sounds-2`，倒计时来源为 `sounds-common` |
| 在整合包设置中把主组切到 `sounds-1` | 空击继续使用内置，Perfect 跟随 `sounds-1`，倒计时继续来自公共组 |
| 将 `audio.perfect` 固定为 `sounds-1`，选择 `sounds-2` 为主组 | Perfect 取自当前安装修订的 `sounds-1`，其他未指定槽位仍按优先级解析 |
| 省略 overrides、使用空对象、安装同包另一修订、重启 | 旧包继续工作，指定组绑定至预设所属修订，显式内置可恢复 |
| 填入未知槽位、跨类别组、缺少该槽的组或布尔值 | 导入失败并指出清单路径，已安装的修订和当前方案仍可用 |
| 游戏内试听并新开一局 | 资源包页与实战的空击、Perfect 和倒计时来源一致 |

清单与解析行为可加入现有 EditMode 的 `MaterialPackConfigurationTests` 和 `MaterialPackStoreTests`。游戏内再用原始合集完成试听和开局验收。现有 C# 解包器已成功读取编辑器转换的兼容 ZIP。预设通过解码预算检查，resolver 对空击、Perfect 和倒计时分别返回内置、专用主组和公共组。上表描述的是原始 ZIP 在游戏端直接获得支持后的验收条件。
