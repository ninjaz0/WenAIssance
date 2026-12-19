# E3 补采来源与疑点

2026-12-19 · AI 辅助初筛，待双人独立复核。本文含候选方向，请在独立标注后阅读。

## 4 张备选图

[补采清单](supplement.jsonl)记录馆藏编号、馆方链接、原图地址、下载时间、许可、尺寸和 SHA-256。逐件核对了大都会艺术博物馆的公开接口和公版标记，采用馆方的 `primaryImageSmall`。打包方式见[复核说明](README.md#单独复核补采图)。

| 藏品 | 观察位置 | 复核时要区分的情况 |
| --- | --- | --- |
| [方瓶 2026.489](https://www.metmuseum.org/art/collection/search/935817) | 肩部交叠圆环 | 有多组不同几何纹。馆方题名只说明器形，交圈不能直接认作球路纹。 |
| [几何纹瓶 2015.272](https://www.metmuseum.org/art/collection/search/684590) | 瓶颈上段六角格 | 同器有菱格。需确认六角格能否支持龟背纹判断。 |
| [虎补子 60.103.3](https://www.metmuseum.org/art/collection/search/70266) | 四周方折边框 | 回纹可能只作边饰，题名明确点出虎。 |
| [麒麟补子 46.133.2](https://www.metmuseum.org/art/collection/search/69750) | 下部波浪、山石与水脚 | 海水江崖可能是配纹，中心主体为麒麟。 |

四件的依据均为目视初筛。只凭局部配纹、器形或相近的名称无法确定整图主类时，应标存疑或排除。原候选清单、知识库和正式标签均未改动。

## 球路纹的复核依据

原清单的 [aic:17979 水晶鼻烟壶](https://www.artic.edu/artworks/17979/snuff-bottle-with-cash-pattern)在当前标注页排首批第 8 张，请以馆藏编号为准。馆方题名使用 “Cash” Pattern。瓶身等圆交叠形成四瓣状结构，建议核对交叠方式和重复方向。馆方没有直接给出球路纹的定名。

- [百度百科](https://bkso.baidu.com/item/%E7%90%83%E8%B7%AF%E7%BA%B9/8777691)提供“球露纹”等检索词。[故宫博物院的连球纹词条](https://www.dpm.org.cn/lemmas/242110.html)可用来区分套环与连珠。
- [北京服装学院的敦煌纹样说明](https://www.bift.edu.cn/xwgg/bfxw/e7a2c079e3cd4575b589d617eee7b197.htm)在“环圆满至”一节把连钱纹与球路纹联系起来。[《博物院》2024 年第 4 期，第 92 页图 17](https://files.sciengine.com/pdfs/2096-1715/C970065CDEBD427983D22AC113E62065.pdf#page=5)也并列这两个名称，并解释等圆交叠的构成。两处分别讨论敦煌纹样和铜锣，不能据此把所有钱纹归入球路纹。
- 织物实例可对照中国丝绸博物馆的[球路纹朵花绢](https://www.chinasilkmuseum.com/zggd/info_21.aspx?itemid=2478)、[红地球路宝花纹锦枕](https://www.chinasilkmuseum.com/zggd/info_21.aspx?itemid=3044)和故宫博物院的[浅绿色地莲花夔龙球路纹双层锦](https://intl.dpm.org.cn/Textiles/18125.html)。未核实这些照片有 CC0 授权，只列出处。

## 6 条待核的馆藏线索

以下仅链接台北国立故宫博物院的藏品页。馆方分别标明低阶下载版的 CC0 许可和中阶下载版的 CC BY 4.0 许可。网页预览只用于核对角度，未加入清单或压缩包。使用前须核对具体下载版及许可，并补齐新来源的校验。

- 回纹可看[剔红回纹几](https://digitalarchive.npm.gov.tw/Collection/Detail/18169?dep=U)的几脚和几面。
- 龟背纹可看[掐丝珐琅炉](https://digitalarchive.npm.gov.tw/Collection/Detail/54300?dep=U)的器底照。[玉荔枝](https://digitalarchive.npm.gov.tw/Collection/Detail/49564?dep=U)还带菱格纹，需留意两种结构。
- 方胜纹可看[玉簪](https://digitalarchive.npm.gov.tw/Collection/Detail/58793?dep=U)上段的连续镂雕。单个菱形不足以认定方胜纹。
- 海水江崖可看[狮纹方补](https://digitalarchive.npm.gov.tw/Collection/Detail/192?dep=X)下部和[青花爵杯](https://digitalarchive.npm.gov.tw/Collection/Detail/32094?dep=U)龙纹下方，两处均为配纹。

## 查重范围

打包时将 4 条备选与原清单临时合并校验，排除与检索库和精选图的编号冲突。若已有 `eval/e2/testset.jsonl`，同时比对 E2 测试图编号、图片地址和文件摘要。只下载和打包补采清单列出的图。

本次另在本机对 10 张图逐一比对其余补采图及 1,322 张现有图，包含检索库 1,082 张、原 E3 候选 190 张、E2 测试图 50 张。20 张精选图已包含在检索库中。未发现重复编号、相同图片地址或相同 SHA-256。按 E2 的近重复规则，宽高比对数差不超过 0.1 且 64 位 dHash 距离不超过 6 的图片对也未命中。仍需人工排除同件异角度和成套藏品。
