# 传统色名表

解纹服务离线读取 [traditional.csv](traditional.csv) 中的 100 种颜色。部署服务时保留仓库相对路径 `data/colors/traditional.csv`。在仓库根目录运行 `uv run --directory services/vision pytest tests/test_palette.py` 可检查表格和匹配逻辑。

## 每行如何追溯

`name` 为简体中文色名，`hex` 为 sRGB 屏幕参考色。下表的链接固定到核对时的提交。将 `#L` 和行号接到文件链接后，可定位到该条目的色名。

| 字段 | 来源与用途 |
|---|---|
| `source` | `longtian` 指 [龙天的中国古代颜色表](https://github.com/longtian/ancient-chinese-color/blob/dd9216d32f49c1a113cd46f889af2cccb173c134/data.json)，取色名及 HEX，并核对同条 RGB。 |
| `crosscheck` | `zerosoul` 指 [Tristan Yang 的中国传统颜色在线手册](https://github.com/zerosoul/chinese-colors/blob/0e41f5f6ff457996344bf447ad3c9dcae832e8ec/src/assets/colors.json)，按色名和 HEX 交叉核对。 |
| `gb_index` | 同名条目在 [GB/T 31430—2015](https://std.samr.gov.cn/gb/search/gbDetailed?id=71F772D80AD0D3A7E05397BE0A0AB82A) 表 1 的[网页整理版](https://in5.cn/guobiao-se/)中的序号。空白表示没有做同名对照。 |
| `name_reference` | `qianlong` 指中国丝绸博物馆[《乾隆色谱2.0》](https://www.chinasilkmuseum.com/yz/info_18.aspx?itemid=28366)中有记载的染织色名。只佐证名称，色值仍取自前两份电子表。 |

以月白为例，[色名和色值](https://github.com/longtian/ancient-chinese-color/blob/dd9216d32f49c1a113cd46f889af2cccb173c134/data.json#L939)与[第二份色表](https://github.com/zerosoul/chinese-colors/blob/0e41f5f6ff457996344bf447ad3c9dcae832e8ec/src/assets/colors.json#L650)一致，均为 `#D6ECF0`。博物馆展览的蓝色系部分也记录了这个名称。

## 筛选与使用范围

1. 两份电子表中有 145 条记录的色名、HEX 一致，且第一份表的 RGB 格式有效并与 HEX 相符。仅保留配对数据，不引入释义和图像。两表可能有共同上游。
2. 其中 39 条在国标网页整理版中有完全同名的条目。用该页的屏幕近似色做异常筛查，剔除 ΔE76 大于 25 的 21 条。25 是本表的筛选阈值。未复制标准色度坐标，未逐条核对标准原件。最终保留 17 条同名对照、5 条染织名称补证，二者有重合。
3. 筛去过于宽泛、容易混淆的名称，保留代表色和染织色名，再逐个补入能使候选色到最近已选色的总色差最小的颜色，选满 100 色。
4. 解纹时按图片实际提取的 HEX 在浮点 Lab 空间以 ΔE76 选最近的名称。保留图片色值和占比，名称一律标为“近似”。这只用于屏幕配色参考，无法据此鉴定文物原色、年代或染料。

两份电子表所在仓库均标注 MIT，随表保留[许可和署名](licenses.txt)。[龙天的来源说明](https://github.com/longtian/ancient-chinese-color/blob/dd9216d32f49c1a113cd46f889af2cccb173c134/README.md#来源)和 [Tristan Yang 的来源说明](https://github.com/zerosoul/chinese-colors/blob/0e41f5f6ff457996344bf447ad3c9dcae832e8ec/README.zh.md#参考)还引用了第三方资料。上游原始资料的再分发许可尚未核实，公开发布前需复核。本表未引用这些资料的原文或图版。
