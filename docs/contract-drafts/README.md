# C 组契约 0.1 已合入

`outfit`、`design`、`kb-entry` 已移至 [contracts](../../contracts/)，[示例](../../contracts/fixtures/) 保留原相对路径。请从 `@wenaissance/contracts` 引入类型和校验函数。请 A 确认 `source.image` 是否用资源地址。`source.analysis` 和 `recognition` 暂接受对象或 null，A 的 schema 就绪后再改用引用。

- 区域通过 assign[区域].slot → patterns[槽位] → design.wenpus[键] 取纹谱。rotate 为度，offset 与 placement 均为毫米坐标对。示例复用现有 generators.json，不代表生成了四个派生纹谱。
- scale 是服装毫米与纹谱毫米之比。褶面、褶里和方巾地纹是印花分区，scale 是花回宽 ÷ 纹谱宽，缺省为 1。横襕和方巾边饰是带高 ÷ 纹谱高，方巾中心和角隅把纹谱长边放进模板尺寸，这四类缺省时按模板计算。裙门按模板在四处摆放大小不同的主纹，不写 scale。rotate 和 offset 缺省为 0。
- 着纹页 0.1 只排布与模板计算一致的写法：褶面与褶里花回同宽、位置相同，其余分区不旋转、不偏移，写明的 scale 等于模板计算值。其他写法在分享页说明暂不支持的原因。
- 正则以 `$(?!\n)` 结尾：Python 的 `$` 还会匹配末尾换行之前，加上它两端才一致。也不用 `.`、`\s`、`\S`：两端对换行和空白的定义不同，需要时写明字符集合。AI 步骤的 model 至少含一个空白以外的字符，空白取两端定义的并集（含 U+0085、U+FEFF）。方案编号与设计编号用同一字符集。
- 着纹页保存时另写 preview（配色序号、开合度、引用的本地 PNG）。它是界面附加项，不属于契约，读取时可缺省。
- 马面裙按每侧 count 个褶计算。腰围 = 2 × (door + count × p)，整幅占宽 = 腰围 + 4 × count × d。width 是可用幅宽。knee 和 hem 从腰部量到带的上缘。所有长度单位为毫米。
- 知识条目按 [meander.yaml](../../contracts/fixtures/kb-entry/meander.yaml) 编写，正式条目放 data/kb。未知内容留空，人工核对后填写 by、日期并改为 verified。回纹仅示范格式，由 B 维护正式条目。

百褶裙与长披肩仅为 C 组试样，提案见同目录 outfit.schema.json。请 B 评审两种模板的参数及分区。正式契约支持前，试样保存时 outfit 为 null，方案放在界面附加项 preview.localOutfit 中。仅支持正式契约的客户端无法还原这两种试样。
