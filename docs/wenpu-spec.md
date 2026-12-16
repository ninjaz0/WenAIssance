# 纹谱规格

> 负责人：`@ninjaz0` · 版本 v0.1 · 2026-12-14
>
> [纹谱 schema](../contracts/wenpu.schema.json) 是唯一的字段定义。本文件只解释语义，两者冲突以 schema 为准。
> 公共函数签名见[基座 5.1](BASE.md#51-packageswenpub)。

与 [PLAN 第 7 节](PLAN.md#7-纹谱规格-v0) 的差异：

- 版本字段写 `version`，取值为字符串 `"0.1"`，不用 `wenpu`。
- v0.1 没有 `scatter` 图层。
- 新增 `set_layer`，可改图层透明度和底色。

## 1. 坐标与单位

原点在左上角。x 向右（纬向），y 向下（经向）。长度用毫米，角度用度，顺时针为正。
图像像素、矢量内部坐标和单元比例坐标在排版时统一换算成毫米。

设花回宽高为 W、H，图层的 `div = [nx, ny]`。单元宽 w = W / nx，高 h = H / ny。
`at = [x, y]` 给母题外框中心在单元内的位置，两个分量都在 [0, 1)。
从单元左上角量，中心的毫米坐标为 (xw, yh)。

| 顺序 | 实例变换 | 约定 |
|---|---|---|
| 1 | 缩放 | 宽度为 `size` 毫米，保持宽高比 |
| 2 | 镜像 | `mirror` 为真时沿外框竖直中线左右翻转，缺省为假 |
| 3 | 旋转 | 绕中心顺时针转 `rotate` 度，缺省为 0 |
| 4 | 平移 | 把中心放到 `at` 指定的位置 |

例：单元为 40 × 20 毫米，位图为 600 × 300 像素，`size = 12`、`at = [0.25, 0.5]`。
旋转前外框为 12 × 6 毫米，中心在 (10, 10) 毫米。群操作作用于完成这四步的整个实例，位置与朝向一起变换。

## 2. 字段

### 2.1 文档

| 字段 | 用途 |
|---|---|
| `id`、`name`、`unit` | 纹谱编号以 `wp_` 开头，名称供展示，单位为 `mm` |
| `sources` | 来源列表，沿用 [Source](../contracts/source.schema.json)。`used_for` 记录形、构、色的用途 |
| `palette` | 最多 12 色。按 `id` 引用，大写 `#RRGGBB`，`approx` 表示色名是近似匹配 |
| `motifs` | 键是母题编号。可用 `source` 关联来源编号，用 `kb` 关联知识库条目 |
| `repeat` | 矩形花回。所有图层共用一对 `w`、`h` |
| `layers` | 至少一层，数组从底到顶排列 |
| `craft` | 可选，给检查器的工艺目标 |
| `provenance` | 父纹谱、操作和步骤，见第 6 节 |

同类编号必须唯一。不同类可以重名，例如底色层与底色都可叫 `ground`。读取时忽略不认识的字段。

### 2.2 母题与用色

| `kind` | 输入 | 高度（毫米） |
|---|---|---|
| `raster` | 图片地址 `href` 和实际像素尺寸 `px = [宽, 高]`，两个正整数 | `size × px[1] / px[0]` |
| `path` | `viewBox = [左, 上, 宽, 高]`，按顺序绘制 `paths` 的 SVG 路径 `d` | `size × viewBox[3] / viewBox[2]` |
| `gen` | 生成器名 `gen`、参数 `params`、颜色编号数组 `fills` | 由生成器定义，缺省与宽度相同 |

矢量外框的宽高应为正。位图由提供者填入实际尺寸，渲染时无需下载图片测量。
实例的 `motif` 指向母题编号。`fills` 按下标覆盖生成器的用色或矢量各路径的 `fill`，未覆盖的位置沿用原值。位图保留原色。

| P0 生成器 | 纹样 | 参数（括号内为缺省值） | 推荐的群和单元 |
|---|---|---|---|
| `meander` | 回纹 | `turns` 回折次数 1–6（2） | — |
| `rosette` | 团花、宝相花 | `n` 花瓣数 3–32（8），`layers` 层数 1–6（2） | — |
| `wan` | 卍字不到头 | `style` 形制 `"linked"`（新建）、`"framed"` 或 `"legacy"`（省略时），`arm` 见下表，`stroke` 主笔宽 3–10（8），`direction` 上臂向 `"left"` 折成卍（缺省）或向 `"right"` 折成卐 | 正方形 h = w，依形制铺排 |
| `tortoise` | 龟背 | `stroke` 共边笔宽 2–8（4），`double` 加内六边形 `true` 或 `false`（缺省），`ornament` 内饰 `"none"`（缺省）或 `"dot"` 圆点 | `p6m` 或 `cmm`，h = √3 × w，隐含带心 |
| `ruyi_cloud` | 如意云头 | `style` 形制 `"head"`（缺省）或 `"band"`，`peak` 中瓣高度 16–28（22），`stroke` 肩部笔宽 6–10（9） | 单朵用壁纸 `p1` 开带心，四合如意用团花 `C4`，横襕用带饰 `p1` 关带心 |

生成器 `rosette` 画一个母题。图层 `rosette` 可以用任何母题按点群排成团花。
数值参数四舍五入到整数后限制在表中范围内。类型不符、非有限数或无效选项取缺省值，忽略未知参数。
卍字和龟背的 `arm`、`stroke` 均按母题宽度 `size` 的百分比计。例如 `size = 20`、`stroke = 4` 时笔宽为 0.8 毫米。如意云头的单位见下文。

**卍字连续铺排**用第 1 节的单元宽高 w、h。以下均用正方形单元，放一个不旋转、不镜像的实例。

| `style` | `arm` 含义和范围（缺省值） | 群 | 带心 `centered` | `at` | `size` |
|---|---|---|---|---|---|
| `linked` 错行直连 | 第一折固定在距字心 25 处，折后主笔长 14–25（25） | `p1` | `true` | `[0.25, 0.25]` | w |
| `framed` 细框方格 | 字心到第一折的长度，折后等长，14–26（25） | `p1` | `false` | `[0.5, 0.5]` | w |
| `legacy` 旧版回折 | 字心到第一折的长度 14–26（20） | `p4` | `false` | `[0.25, 0.25]` | w/2 |

旧纹谱省略 `style` 时沿用 `legacy`，保留原图层和参数即可回放。显式传入未知形制仍按 `linked` 绘制。新建卍字时用 `replace_motif` 显式写入 `params = { "style": "linked", "arm": 25, "stroke": 8 }`。切换形制只改变母题，连续铺排还需按表调整图层和实例。

- `linked` 带心平移补出位于 `[0.75, 0.75]` 的第二个字心。相邻行错开半格，臂端在两字心的中点等宽直连。`arm` 小于 25 时，余下距离由半宽细笔补齐。
- `framed` 每格一字，臂端接入细方框，相邻方框在各边中点由短笔相连。
- `legacy` 的四臂绕回四边中点。上表排法每格四字，也可用 `at = [0.5, 0.5]`、`size = w` 每格一字。旧版 `p4m` 排法关带心，放三个 `size = w/4` 的实例，`at` 分别为 `[0.125, 0.125]`、`[0.375, 0.375]`、`[0.125, 0.375]`。前两个在对角镜轴上，正反字叠成方格，第三个保留字形。

主笔用 `fills[0]`，细接笔和方框宽度为主笔的一半，用 `fills[1]`，只给一色时复用主色。卍字不建议整体旋转 45° 使用。导出 PNG 时，建议让 `size × dpi / 25.4` 为 4 的整数倍，使四分之一格处的接头落在整像素上，减少抗锯齿浅线。

**形制依据**　`linked` 参考李建亮主编[《中国传统经典纺织品纹样史》第 15 页](https://oss0-cdn.changxianggu.com/book/chapter/324_9787518068258.PDF#page=23)对四臂同向弯折、相连成网的描述。`framed` 参考故宫博物院[《剔彩福禄寿三桃纹圆盘》（故00107923）](https://www.dpm.org.cn/collection/lacquerware/228694.html)盘心的方格卍字纹锦地。半格错行、细框和接笔位置是本生成器的绘制约定。形制简化、馆藏实例未完全核实。

**龟背连续铺排**在格心放一个 `at = [0.5, 0.5]`、`size = w` 的实例。正六边形尖顶朝上，高 2w/√3，带心平移补齐相邻错行。即便用允许任意矩形的 `cmm`，共边也要求 h = √3 × w。每格向内画半个笔宽，合成一条共边。可选内框宽半笔，与外框相隔一笔。框线用 `fills[0]`，圆点用 `fills[1]`，只给一色时复用该色。

镜轴或旋转中心上的实例可能触发 S003 重叠警告，按上述排法缩小实例会断开接头。见[可运行示例](../packages/wenpu/README.md#连续纹示例)。

**如意云头**用三次贝塞尔曲线勾出两侧内卷的轮廓。云头本体宽按 100 个绘图单位计。`peak` 是中瓣尖端到两肩凹处的高差，`stroke` 是肩部最宽处的笔宽，卷梢逐渐收细。主笔、上沿和接弧用 `fills[0]`，内嵌色带用 `fills[1]`，仅给一色时复用主色。

| `style` | 外框宽 × 高 | 推荐铺排 |
|---|---|---|
| `head` 三瓣双卷（缺省） | 100 × (64 + `peak`) | `wallpaper / p1`，开带心。单元 40 × 46 毫米，`at = [0, 0]`、`size = 30`，格角和格心各一朵 |
| `band` 垂云横襕 | 144 × (75 + `peak`) | `frieze / p1`，关带心。推荐花回宽高比 16∶13，单元 32 × 26 毫米，`at = [0.5, 0.5]`、`size = 32` |

横襕的 `size` 包含两侧接弧，每个绘图单位为 `size / 144` 毫米。左右相接要求实例不旋转、`size = w`。上沿细线和下方的连弧各自贯通。调节行距时保持 `h ≥ w × (75 + peak) / 144` 可避免上下行重叠。

**四合如意配方**　用 `head` 母题配合 `rosette` 图层。把一朵云头的对称轴对到正方形的对角线上，再由 `C4` 生成四个方向。组合图案在 `D4` 的四次旋转和四次镜像下都不变，无需叠画镜像副本。

正方形单元关带心，`at = [0.25, 0.25]`、`rotate = -45`，推荐 `size = 17w/40`。在边长 40 毫米的单元里取 17 毫米，可在整个 `peak` 16–28、`stroke` 6–10 范围内保留云头间隙。取 17.5 毫米时，`peak` 达到 27 或 28 会出现粘连。

```json
{
  "version": "0.1", "id": "wp_ruyi_four", "name": "四合如意", "unit": "mm", "sources": [],
  "palette": [
    { "id": "paper", "hex": "#173F50" }, { "id": "ink", "hex": "#E9BC70" },
    { "id": "accent", "hex": "#AA4334" }
  ],
  "motifs": {
    "cloud": { "kind": "gen", "gen": "ruyi_cloud",
      "params": { "style": "head", "peak": 22, "stroke": 9 }, "fills": ["ink", "accent"] }
  },
  "repeat": { "w": 40, "h": 40 },
  "layers": [
    { "type": "fill", "id": "ground", "color": "paper" },
    { "type": "rosette", "id": "main", "group": "C4", "div": [1, 1], "centered": false,
      "items": [{ "motif": "cloud", "at": [0.25, 0.25], "size": 17, "rotate": -45, "mirror": false }] }
  ],
  "provenance": { "parent": null, "ops": [], "ai": [], "human": [] }
}
```

**形制依据与核实程度**

- 单朵参考故宫博物院[《如意式云头纹》](https://www.dpm.org.cn/lemmas/244511.html)和[《阴山汪古景教图像的初步研究》第 68 页图十](https://www.dpm.org.cn/Uploads/File/2020/08/31/u5f4cce6389799.pdf#page=9)。图中两侧内勾、下端合尖，单朵示例把尖端转向上方。
- 四合构图参考故宫博物院[《云肩》](https://www.dpm.org.cn/lemmas/239915.html)及国立传统艺术中心藏[《米色素緞彩繡四合如意雲頭雲肩》（11200008009）](https://collections.culture.tw/Object?RNO=MTEyMDAwMDgwMDk%3D&SYSUID=17)，取四片云头朝外的排列。
- 横襕参考故宫博物院[《青花花卉纹执壶》（故00145498）](https://www.dpm.org.cn/collection/ceramic/226776.html)颈部和[《画珐琅花果纹碗》（故00118134）](https://www.dpm.org.cn/collection/enamel/233905.html)口沿下方的成列云头。

已核对以上图版与著录。形制简化、馆藏实例未完全核实。具体曲线、接弧、配色和用于织物横襕的花回比例均为本实现的绘制选择。

### 2.3 工艺

| 字段 | 含义 | 缺省 |
|---|---|---|
| `process` | 已知值为圆网 `rotary`、平网 `flat`、数码 `digital` | 不限定工艺 |
| `screen_mm` | 圆网周长（毫米） | 640 |
| `max_colors` | 实际用色上限 | 跳过 C001 |
| `min_line_mm` | 最小线宽和间隙（毫米） | 跳过 C003 |
| `dpi` | 目标输出分辨率，正数，每英寸像素数 | 300 |

## 3. 图层与展开

`opacity` 在 0 到 1 之间，缺省为 1。先合成层内实例，再对整层应用透明度。
`fill` 用 `color` 指定的色卡项填满花回。其余三类图层按以下步骤展开。

1. 按 `div` 等分花回，缺省为 `[1, 1]`。
2. 确定格点。一般情况下 `centered` 为真时每个单元中心多一个格点，即增加 (w/2, h/2) 的半格平移。带饰按行错开，见下表。
3. 在单元内对每个实例套用本层的群操作，按格点平移铺满花回。
4. 保留跨单元的部分。把花回外所有与花回相交的邻格像也画进来，最后统一裁到花回矩形，使对边无缝衔接。

| 图层 | 单元内的构图 | 带心时 |
|---|---|---|
| `wallpaper` 四方连续 | 第 4 节的 17 个平面群之一 | 原格点与半格平移后的格点并用 |
| `frieze` 二方连续 | 一格是一段横带，周期 w，带高 h，中线 y = 1/2。沿 x 重复，上下叠 ny 行 | 从第 0 行起，奇数行右移 w/2，偶数行不动，行数仍为 ny |
| `rosette` 团花 | 每格以 (1/2, 1/2) 为中心展开一个团花 | 四角各多一个团花，相邻单元共享的角只画一次 |

带饰方向始终水平。竖边的旋转由 C 在排布服装时处理。
即使实例宽于单元，也要按变换后的外框确定邻格范围，不能固定只取紧邻的一圈。
同一实例展开的副本按中心 y 从小到大（同行按 x 从小到大）绘制，保证带心鱼鳞、扇形等叠瓦纹样下排自然压住上排且接缝一致。

## 4. 群与单元的相容表

### 4.1 S001

尺寸相容按单元判断，允许相对误差 0.1%，即实际值与目标值之差的绝对值不超过目标值的 0.001 倍。
未指定 `centered` 时按关处理，隐含开的群忽略字段值。

| 群 | 单元要求 | `centered` |
|---|---|---|
| p1、p2（壁纸） | 任意矩形 | 可开可关 |
| pm、pg、pmm、pmg、pgg | 任意矩形 | 必须关 |
| cm、cmm | 任意矩形 | 隐含开 |
| p4、p4m、p4g | h = w | 必须关 |
| p3、p3m1、p31m、p6、p6m | h = √3 × w | 隐含开 |
| 七个带饰群 | 任意矩形 | 可开，开时 ny 必须是偶数，否则相邻花回接不上 |
| Cn、Dn | 任意矩形 | 可开可关 |

修正比例时保持经向 H 不变，避免破坏 C002。目标高宽比为 r 时，建议 W = H × nx / (ny × r)。
不允许带心或带饰行数为奇数时建议关掉带心。pm 若要保留带心效果，可以改用 cm。

### 4.2 壁纸群的方向与操作

按《国际晶体学表》A 卷第 2.2 节平面群的一般等效点位，采用项目的 x 向右、y 向下。A 的识纹结果和草稿沿用此方向。
表中只列平移之外的代表操作（含恒等），带心平移按第 3 节补齐。结果相差整格平移时取同一个代表。

记 I = (x, y)，B = (−x, −y)，V = (−x, y)，H₀ = (x, −y)。
下表中的 x、y 均为单元比例坐标。镜像线和滑移线只举一组代表，其他位置由平移和群内操作得到。

| 群 | 操作 | 方向 |
|---|---|---|
| p1 | I | 仅平移 |
| p2 | I、B | 绕原点半转 |
| pm | I、V | 竖直镜像线 x = 0 |
| pg | I、(−x, y+1/2) | 竖直滑移线 x = 0，沿 y 滑半格 |
| cm | I、V，加带心平移 | 竖直镜像，另有竖直滑移 |
| pmm | I、B、V、H₀ | 竖直和水平镜像 |
| pmg | I、B、(1/2−x, y)、(x+1/2, −y) | 竖直镜像线 x = 1/4，水平滑移线 y = 0 |
| pgg | I、B、(1/2−x, y+1/2)、(x+1/2, 1/2−y) | 竖直和水平滑移线分别在 x = 1/4、y = 1/4 |
| cmm | I、B、V、H₀，加带心平移 | 竖直和水平镜像，两向也有滑移 |

正方形单元记 Q(x, y) = (−y, x)。下表 k 取 0、1、2、3，复合操作从右向左执行，0 次幂为恒等。

| 群 | 操作 |
|---|---|
| p4 | Qᵏ |
| p4m | Qᵏ、Qᵏ V |
| p4g | Qᵏ、Qᵏ G，其中 G(x, y) = (1/2−x, y+1/2) |

六方群采用六方基 a = (w, 0)、b = (−w/2, h/2)，h = √3 × w。
矩形比例点 (x, y) 先转成基坐标 (u, v) = (x+y, 2y)，操作后由 (u−v/2, v/2) 转回。
按 a、b 的整数倍平移，等价于矩形格加带心格，只展开一次。

记 R(u, v) = (u−v, u)，M(u, v) = (−v, −u)，N(u, v) = (v, u)。

| 群 | 操作 | k |
|---|---|---|
| p3 | R²ᵏ | 0、1、2 |
| p3m1 | R²ᵏ、R²ᵏ M | 0、1、2 |
| p31m | R²ᵏ、R²ᵏ N | 0、1、2 |
| p6 | Rᵏ | 0 到 5 |
| p6m | Rᵏ、Rᵏ M | 0 到 5 |

### 4.3 带饰群

下表使用单元比例坐标。只沿 x 取周期，y 关于带中线翻转时写作 1−y。
p1、p2 与壁纸群重名，按图层类型选表。

| 群 | 操作 |
|---|---|
| p1 | (x, y) |
| p11g | (x, y)、(x+1/2, 1−y) |
| p1m1 | (x, y)、(−x, y) |
| p11m | (x, y)、(x, 1−y) |
| p2 | (x, y)、(−x, 1−y) |
| p2mg | (x, y)、(−x, y)、(x+1/2, 1−y)、(−x+1/2, 1−y) |
| p2mm | (x, y)、(−x, y)、(x, 1−y)、(−x, 1−y) |

### 4.4 团花点群

n 是不带前导零的正整数。先把实例换算到毫米坐标，以单元中心为原点。
记 T 为顺时针旋转 360/n 度，F 为关于过中心的竖线做镜像。k 从 0 到 n−1。

| 群 | 操作 | 数量 |
|---|---|---|
| Cn | Tᵏ | n |
| Dn | Tᵏ、Tᵏ F，对应 n 条镜像线 | 2n |

矩形单元也按毫米旋转。在比例坐标里直接旋转会把圆形轨迹拉成椭圆。

## 5. 原子操作

界面和 Agent 都调用 `applyOps(w, ops, meta?)`。每条操作的 `op` 决定参数。
`layer` 是图层编号，`index` 是从 0 开始的数组下标。表中带问号的参数可省略。

| 操作 | 参数 | 效果 |
|---|---|---|
| `set_group` | layer, group | 换群，必须属于目标图层类型 |
| `set_repeat` | w, h | 设置整份纹谱的花回宽高（毫米） |
| `set_div` | layer, div | 设置两个方向的等分数 |
| `set_centered` | layer, centered | 设置带心，隐含带心的群仍按第 4 节展开 |
| `add_item` | layer, item, index? | 在指定位置插入实例，缺省追加 |
| `remove_item` | layer, index | 删除实例 |
| `transform_item` | layer, index，加 at、size、rotate、mirror 中至少一项 | 直接赋新值，不累加 |
| `replace_motif` | motif, def | 整个替换母题定义，编号不存在就新增 |
| `set_gen_param` | motif, params | 浅合并到指定生成器的参数 |
| `set_color` | color, hex, name?, approx? | 按编号更新色卡项，未给的属性保留，编号不存在就追加 |
| `swap_palette` | palette | 替换整套色卡 |
| `add_layer` | def, index? | 插入图层，0 为最底层，缺省放在最上面 |
| `remove_layer` | layer | 删除图层 |
| `reorder_layer` | layer, index | 移到指定的最终位置 |
| `set_layer` | layer，加 opacity、color 中至少一项 | 更新指定字段，只有 fill 可设 color |
| `set_craft` | craft | 浅合并工艺字段，原来没有时从空对象开始 |
| `add_source` | source | 追加来源，编号相同就整条替换 |

### 5.1 批量执行

1. 按给定顺序执行。每条操作看到前面所有操作执行后的状态。例如删去第 0 项后，原第 1 项变成第 0 项。
2. 插入位置允许等于当前数组长度。删除、移动和变换必须指向已有位置。底色层不能设置群、等分、带心或实例。
3. 目标不存在、下标越界、参数不适用或操作结果过不了 schema 时，整批都不生效。抛出 `OpError`，给出批内序号、出错操作和中文原因。Agent 把它作为诊断回传给模型。
4. 操作能执行但结果不合规时，保留结果，由 `check` 诊断。例如调一个不存在的生成器母题会抛错，引用不存在的颜色报 S002，正方群用在长方形单元上报 S001。
5. 成功时返回新纹谱，输入保持不变。所有操作按顺序写入日志，给了 `meta` 时同时追加一步。

浅合并只替换传入键的值，嵌套对象整体替换。schema 校验与业务诊断分开，不能靠绕开操作直接改 JSON 修复问题。

## 6. 溯源

| 字段 | 约定 |
|---|---|
| `parent` | 父纹谱编号，初稿为 null |
| `ops` | 本纹谱的操作日志，顺序与实际执行一致 |
| `ai` | 每步必填 `model`，可带 `ops`、`note`、`at` |
| `human` | 人工步骤可带 `ops`、`note`、`at`，不写模型名 |

步骤的 `ops = [from, to]` 指向日志区间，含 from、不含 to。
若日志原长为 m，本批有 n 条操作，步骤覆盖 [m, m+n)。
没有对应操作就省略 `ops`，例如 A 用模型生成初稿时只记模型和说明。

`meta.actor` 指定记录写入哪个数组，AI 必须提供模型名。`at` 由调用方给出，使用 UTC 的 ISO 8601 date-time。
`applyOps` 是纯函数，不读取时钟。未给 `meta` 时只追加日志，未登记的操作会触发 K004。

[派生示例](../contracts/fixtures/wenpu/derived.json) 的父谱为 [wp_gen](../contracts/fixtures/wenpu/generators.json)。
AI 步骤覆盖 [0, 9)，人工步骤覆盖 [9, 18)。两步共 18 条操作，含全部 17 种操作。

### 6.1 设计卡溯源摘要

`lineage(origin, current)` 比较调用方提供的原谱与当前纹谱，返回第 9 节的 `Lineage`。它只读取纹谱，不查找父谱、不写入契约。设计卡可直接显示两三句的 `summaryText`，展开时再列出各组和步骤。摘要优先展示骨式、母题和配色，超过四类改动时提示其余类别数，`changed` 保留全部类别。

没有原谱可供比较时传 `null`。解纹草稿也可能没有 `parent`，因此摘要只说明无法比较继承与改动，有来源时另列来源编号（最多三个）。`inherited` 和 `changed` 均为空，仍返回当前谱的步骤和完整署名。已知原谱时按传入的两份内容比较，调用方负责确认派生关系。

| 类别 | `inherited` 保留条件与 `ids` 含义 | `changed` 计数单位 |
|---|---|---|
| `group` | 同编号、同类型的图层沿用原群，返回图层编号 | 换群的图层 |
| `cell` | 同编号、同类型的图层保留实际单元宽高和带心状态，返回图层编号。计入隐含带心 | 改等分或带心的图层，同层只算一次 |
| `motif` | 编号和定义都相同的母题编号 | 增删或替换的母题，换生成器时其参数一并计入 |
| `palette` | 编号和色值都相同的色号 | 按色号统计换色、标注或增删。换色时一并清空色名和近似标记只算一处 |
| `source` | 署名相同的来源编号 | 增删或更新的来源 |
| `params` | — | 同一生成器母题内有变化的参数键 |
| `repeat`、`craft` | — | 花回和工艺目标各自整体计一次 |
| `layer` | — | 增删、替换或调整属性的图层 |
| `item` | — | 实例发生变化的图层。实例没有编号，按层统计可避免插入导致的下标移动被多算 |

改动取自 `diff` 的最终差异。色卡、图层、来源重排各算一次。省略的等分、带心、图层透明度、实例旋转与镜像按缺省值比较。父谱、日志和步骤本身不计入改动。每组的 `changes` 保留对应的原始 `Change`，例如只看色值时可在 `palette` 组筛选以 `/hex` 结尾的路径。

`steps` 只读当前谱的完整 `provenance`，包括已随派生复制的历史。按操作区间起点排定位置，缺少区间的说明跟在同一参与方的上一条记录后面，第一条说明排在操作之前。有 `at` 的记录按时间先后排列，同一时刻保持日志顺序，无时间的记录保留位置。缺少时间和区间时无法还原两方之间的确切先后。未登记的操作交给 K004 检查，不推断参与方。

AI 每步单列并保留模型。相邻人工步骤的操作区间首尾相接，且都只含同一种微调时，合成一条。微调包括 `transform_item`、`set_color`、`set_gen_param`、`set_layer`、`set_repeat`、`set_div`、`set_craft`。合并后保留第一步的时间、合并区间和去重后的备注。`count` 是合并前的步骤数，摘要也按合并前计数。两次试色后恢复原色仍可在步骤中看到，改动中不再列出换色。

`sources` 先取当前谱，再补原谱。编号、标题、持有方和许可都相同才合并，保留当前谱的著录并汇总 `used_for`。许可不同或缺失时分列，不代填许可。设计卡还需汇总设计级 `source.refs` 与其余实际使用的纹谱来源，并单独保留设计级 `steps`。见[运行示例](../packages/wenpu/README.md#设计卡溯源摘要)。

## 7. 检查规则

`parse` 先校验 schema，失败时抛出带位置的错误。`check(w, ctx?)` 对通过校验的纹谱返回 [Diagnostic](../contracts/diagnostic.schema.json) 数组。
错误、警告、提示分别对应 `error`、`warning`、`hint`。`message` 用中文，`path` 是 JSON 指针，`suggest` 给可采用的值，无可靠建议时为 null。

表中 L 表示 `/layers/{i}`，J 表示 `/layers/{i}/items/{j}`，M 表示 `/motifs/{编号}`，S 表示 `/sources/{i}`。
实际输出展开为指针，数组下标从 0 开始，键中的 `~`、`/` 分别转义为 `~0`、`~1`。

### 7.1 结构

| 编号 | 级别 | 触发条件 | path | suggest |
|---|---|---|---|---|
| S001 | 错误 | 单元比例或带心与第 4 节不相容 | `/repeat/w` 或 L/centered | 保持 H 的新 W 或 false，两个问题分别报 |
| S002 | 错误 | 引用的母题、颜色、图层或来源不存在，或同类编号重复 | 引用字段或后出现的 id，如 J/motif、L/id | 可用编号列表，重复时为 null |
| S003 | 警告 | 同一实例与自身对称像的重叠面积超过自身面积的 50%（暂定） | J/at | null，提示移动或缩小实例 |
| S004 | 警告 | 非底色图层合成后的花回覆盖率低于 5% 或高于 95%（暂定） | `/layers` | null，提示增减密度 |
| S005 | 错误 | 带饰绑定的边长不是周期的整数倍 | `/repeat/w` | 新周期和相应的花回宽度，见下文 |
| S006 | 警告 | 单个单元展开后超过 2000 个实例 | L/items | null，提示减少实例或降低群阶 |

S006 按群操作和格点展开后的数量计，跨边界为裁切而重复绘制的副本不另计。
S005 由 C 从着纹方案计算 `ctx.boundEdges`，键为带饰层 id，值为换算到纹谱自身尺度的正边长（毫米）。没传边长的层跳过。

设边长为 E，周期为 w。建议周期 p = E / round(E / w)，建议值写成 `{ period: p, repeat: { w: p * nx } }`。
例如 E = 250、w = 40、nx = 4 时，沿边排 6 段，建议周期约 41.667 毫米，花回宽约 166.667 毫米。
S005 和 C002 的建议公式中，若四舍五入得到 0，按 1 段算，避免除零。

### 7.2 工艺

| 编号 | 级别 | 触发条件 | path | suggest |
|---|---|---|---|---|
| C001 | 错误 | 实际用色数超过 `max_colors` | `/palette` | null，提示用色数和上限 |
| C002 | 错误 | 仅当 `process = rotary`，圆网周长 D 不是经向 H 的整数倍 | `/repeat/h` | D / round(D / H)，D 缺省 640 |
| C003 | 警告 | 按目标 dpi 栅格化估计，线宽或间隙小于 `min_line_mm` | `/craft/min_line_mm` | null，消息给出估计值与下限 |
| C004 | 警告 | 逐个位图实例检查，`px[0] / size < dpi / 25.4` | J/size | 最大宽度 `px[0] × 25.4 / dpi` |

C001 只数底色和实际实例用到的色卡颜色，先应用实例覆盖，未使用的色卡项不计。位图内部的颜色不计入，v0.1 不做分色。
C003、C004 共用 `craft.dpi`，缺省为 300。每毫米像素数为 dpi / 25.4。
[最小位图示例](../contracts/fixtures/wenpu/minimal-raster.json) 把 16 像素宽的图放大到 80 毫米，能通过 schema，会触发 C004。

### 7.3 文化与授权

| 编号 | 级别 | 触发条件 | path | suggest |
|---|---|---|---|---|
| K001 | 错误 | 来源缺许可，或非自有来源缺链接 | S/license 或 S/url | null，由人补齐出处 |
| K002 | 警告 | 已填的许可既非 `CC0` 也非 `own` | S/license | null，提示人工确认用途 |
| K003 | 提示 | 母题的 kb 对应已核验条目且有使用提示 | M/kb | 条目的使用提示和引文 |
| K004 | 错误 | 操作未被任何步骤覆盖，或区间越界、倒置、重叠 | `/provenance/ops/{i}` 或 `/provenance/ai/{i}/ops`、`/provenance/human/{i}/ops` | null，指出遗漏或冲突的下标 |

`own` 表示自有，可省略链接。K003 只读 `ctx.kb` 中已核验且附引文的条目，不替使用者下结论。条目契约由 C 起草。
K004 合并检查 AI 和人工区间，保证每条操作恰好属于一步。没有对应操作的步骤不参与覆盖计算。

### 7.4 服装

G 类由 C 在 `packages/garment` 实现。下表指针相对着纹方案，具体定位与阈值由 C 定稿。

| 编号 | 级别 | 触发条件 | path（暂定） | suggest（暂定） |
|---|---|---|---|---|
| G001 | 警告 | 团花或主纹中心落在缝线或褶折线上 | `/assign/{分区}` | 可行偏移，无解为 null |
| G002 | 警告 | 接缝错位超过阈值（待 C 定） | `/placement/{裁片}` | 优化后的位置，无解为 null |
| G003 | 错误 | 褶宽、褶深、褶数、腰围和幅宽不自洽 | `/params/{参数}` | 可行参数值，无解为 null |

## 8. 渲染与图片地址

`renderTile` 同步返回一个花回的 SVG 和毫米宽高。`renderRegion` 按花回平铺并裁到指定区域，返回 SVG。
`originMm` 是区域左上角在纹谱平面上的毫米坐标，缺省为 [0, 0]。相邻区域用同一坐标系取样。
`layers` 按编号筛选，保留原来的叠放顺序，省略时画全部图层。

| `href` 写法 | 用途 | 示例 |
|---|---|---|
| `/files/...` | 视觉服务保存的图片 | `/files/cells/an_demo.png` |
| 相对路径 | 相对于纹谱文件所在目录，供示例和命令行用 | `diamond.png` |
| `data:` URI | 自包含导出 | `data:image/png;base64,…` |

不使用外站地址。同步渲染只读 `px` 排版，由 `resolveHref` 把原始地址改成可加载的地址，缺省原样输出。
开发时由 Vite 把 `/api` 和 `/files` 转给 `127.0.0.1:8000`，部署时由 Caddy 转发。

每个母题只在 SVG 的 `<defs>` 定义一次，实例通过 `<use>` 引用。跨格复制和区域平铺也复用定义，每张母题图只内联一次。
导出 SVG 前调用 `await inlineImages(svg, load)`，将外部图片替换为 data URI，已有 data URI 保持不变。
默认用 `fetch`，命令行可传入从本地读取 Blob 的函数。浏览器的 `rasterize` 内部先调用 `inlineImages`。

## 9. 对外类型

以下是调用参数、异常与差异记录。纹谱、操作和诊断类型由 schema 生成，`KbEntry` 随 C 的契约提供。

```ts
type Point = [number, number] // 毫米坐标
type CellSpec = { w: number; h: number; centered?: boolean }
type WallpaperGroupSpec = {
  ops: [number, number, number, number, number, number][] // 比例坐标的 SVG 仿射矩阵
  centered: "implicit" | "optional" | "forbidden"
  ratio?: number // 目标 h / w
}

declare const symmetry: {
  groups: Record<WallpaperGroup, WallpaperGroupSpec>
  equivalents(group: WallpaperGroup, cell: CellSpec, point: Point): Point[]
}

type CheckContext = {
  boundEdges?: Record<string, number>
  kb?: KbEntry[]
}

type RenderOptions = {
  layers?: string[]
  resolveHref?: (href: string) => string
}

type ApplyMeta = {
  actor: "ai" | "human"
  model?: string
  note?: string
  at?: string
}

declare class OpError extends Error {
  index: number
  op: Op
}

type Change = {
  kind: "add" | "remove" | "change"
  path: string
  before?: unknown
  after?: unknown
  text: string
}

type LineageGene = {
  category: "group" | "cell" | "motif" | "palette" | "source"
  ids: string[]
  text: string
}
type LineageChange = {
  category: LineageGene["category"] | "params" | "repeat" | "craft" | "layer" | "item"
  count: number
  text: string
  changes: Change[]
}
type LineageStep = (
  | { actor: "ai"; model: string }
  | { actor: "human"; model: null }
) & {
  at: string | null
  ops: [number, number] | null
  action: string
  note: string | null
  count: number
}
type Lineage = {
  inherited: LineageGene[]
  changed: LineageChange[]
  steps: LineageStep[]
  sources: Source[]
  summaryText: string
}
```

`ApplyMeta` 的 `actor` 为 `ai` 时必须给 `model`。`OpError.index` 从本批第 0 条算起，`op` 是失败的操作，`message` 是中文原因。
`diff(a, b)` 以 a 为旧版、b 为新版。`path` 是 JSON 指针，`text` 用一句中文描述变化。新增省略 `before`，删除省略 `after`，修改同时给出两者。
