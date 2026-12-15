# C 组契约提案 0.1

待 A、B 评审。请 B 将三份 schema 和 fixtures 按相对路径合入 contracts，运行 pnpm contracts:generate 和 pnpm check。请 A 确认 source.image 是否用资源地址。analysis 和 recognition 暂接受对象或 null，A 的 schema 就绪后应替换成引用。

- 区域通过 assign[区域].slot → patterns[槽位] → design.wenpus[键] 取纹谱。scale 为倍率，rotate 为度，offset 与 placement 均为毫米坐标对。示例复用现有 generators.json，不代表生成了四个派生纹谱。
- 马面裙按每侧 count 个褶计算。腰围 = 2 × (door + count × p)，整幅占宽 = 腰围 + 4 × count × d。width 是可用幅宽。knee 和 hem 从腰部量到带的上缘。所有长度单位为毫米。
- 知识条目按 fixtures/kb-entry/meander.yaml 编写，正式条目放 data/kb。未知内容留空，人工核对后填写 by、日期并改为 verified。回纹仅示范格式，由 B 维护正式条目。

- C 组本地预览新增 `pleated`（百褶裙）与 `shawl`（长披肩）两种固定参数的试样，参数见 `data/garments/` 下的同名文件。仅更新此契约草案，正式接入前请 B 评审模板枚举、参数和分区。
