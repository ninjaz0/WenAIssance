# 合规清单

| 项目 | 核对方法 | 状态 |
|---|---|---|
| 知识库 | 逐项记录机构链接或书名页码、核验人和日期，草稿不展示寓意 | 待核验 |
| 素材 | 核实馆藏原图、纹样、字体、模型与音乐的许可范围，保留署名与链接 | 待核验 |
| 用户数据 | 核对上传同意、保留期限、删除路径与分享权限，排除密钥和个人信息 | 待核验 |
| AI 标识 | 检查页面、导出角标和文件元数据，对照使用日志 | 待验收 |
| 发布 | 核对赛事要求、访问码、限流、离线演示和依赖清单 | 待验收 |

## 新增依赖登记

| 名称 | 版本 | 许可 | 用途 | 登记人 |
|---|---|---|---|---|
| FastAPI | 0.165.2 | MIT | 预览服务与路由 | C |
| uvicorn | 0.55.0 | BSD-3-Clause | 本机预览 | C |
| httpx | 0.29.0 | BSD-3-Clause | 接口测试 | C |
| jsonschema | 4.26.0 | MIT | 设计和知识条目校验 | C |
| referencing | 0.37.0 | MIT | 契约间引用 | C |
| ruamel.yaml | 0.19.1 | MIT | 知识库加载 | C |
| Segno | 1.6.6 | BSD-3-Clause | 本地生成分享二维码 | C |
| Playwright | 1.62.1 | Apache-2.0 | 本地浏览器测试 | C |
| jsdom | 26.1.0 | MIT | 为 Vitest 提供工作台控件测试所需的 DOM 和本地存储环境 | B |
| @testing-library/dom | 10.4.1 | MIT | 按无障碍名称查找工作台控件、触发交互并验证页面更新 | B |
| NumPy | 2.5.5 | BSD-3-Clause | 解纹的晶格、循环单元与色卡计算 | A |
| opencv-python-headless | 4.14.0.94 | Apache-2.0 | 解纹的图像解码、透视拉正与滤波 | A |
| python-multipart | 0.0.34 | Apache-2.0 | `/api/analyze` 接收上传图片的表单 | A |
| python-dotenv | 1.2.4 | BSD-3-Clause | 视觉服务读取根目录 `.env` | A |
| pytest | 9.2.0 | MIT | 视觉服务与契约的 Python 测试 | A |
| PyTorch | 2.15.0 | BSD-3-Clause | 运行 DINOv2，给参考图库算视觉向量；在可选依赖组 `embed` 里，Linux 用 CPU 版 | A |
| Transformers | 5.27.0 | Apache-2.0 | 加载 DINOv2 模型；同在 `embed` 组 | A |
| [DINOv2 ViT-B 权重](https://huggingface.co/facebook/dinov2-base/tree/f9e44c814b77203eaa57a6bdbbd535f21ede1415) | f9e44c8 | Apache-2.0 | 参考图库和查询图的视觉向量，完整演示包使用 | A |
| [Qwen3-VL-2B-Instruct GGUF](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/blob/52d6c8ffea26cc873ac5ad116f8631268d7eb503/README.md) | 52d6c8f · Q4_K_M，投影 Q8_0 | Apache-2.0 | 本机实时识纹、精选图预热及 E1 对照，完整演示包使用 | A |
| [Unsloth Qwen3.5-0.8B GGUF](https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF/tree/6ab461498e2023f6e3c1baea90a8f0fe38ab64d0) | 6ab4614 · Q4_K_M，投影 F16 | Apache-2.0（[上游模型](https://huggingface.co/Qwen/Qwen3.5-0.8B)同标） | 仅 E1 本机对照，演示包不含该权重 | A |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/b13065/LICENSE) | [b13065](https://github.com/ggml-org/llama.cpp/releases/tag/b13065) | MIT | 本机模型推理服务，按目标平台单独安装 | A |

C 组登记的版本为独立联调环境实测值，未改动共享依赖清单。B 组的两项测试工具已锁定为仓库根目录的开发依赖。A 组 Python 包锁定在 `services/vision/uv.lock`，PyTorch、Transformers 在可选依赖组 `embed` 里，`pnpm setup` 默认不装。FastAPI、uvicorn、httpx、jsonschema、referencing、ruamel.yaml、Segno 与 C 组登记的版本相同。其他成员请补录各自依赖。C 组数字模板和几何示意图仅作展示，不保证实物打褶精度。

## 识纹与解纹的素材和发布范围

AI 辅助整理，2026 年 12 月 19 日核对。模型表记录所用修订版页面声明的许可。权重版本与复现参数见 [E1 说明](../eval/e1/README.md)，完整包在[打包脚本](../eval/e3/bundle.py)中逐文件校验 SHA-256。

| 素材 | 使用范围 | 核对依据与待办 |
|---|---|---|
| 大都会艺术博物馆 | 参考图库、精选图和 E3 候选 | 依[馆方开放获取政策](https://www.metmuseum.org/about-the-met/policies-and-documents/open-access)选取开放的公有领域馆藏，保留[参考清单](../data/refs/manifest.jsonl)中的编号、链接和 CC0 标记。 |
| 克利夫兰艺术博物馆、芝加哥艺术博物馆 | E3 候选，演示包不含这些图片 | [候选清单](../eval/e3/candidates.jsonl)逐条记录来源和许可。按[克利夫兰开放获取说明](https://www.clevelandart.org/open-access)核对 CC0 标记，按[芝加哥馆方 API 文档](https://api.artic.edu/docs/)区分图像和元数据权利。对外使用前复核具体图片，不能将芝加哥馆方的描述文字直接按 CC0 处理。 |
| 传统色名与色值 | 屏幕配色近似参考 | 两份电子表仓库标明 MIT，保留[许可与署名](../data/colors/licenses.txt)。[来源说明](../data/colors/README.md)列出的上游资料再分发许可仍待复核。 |

[轻量包](../eval/e3/demo.md)含馆藏图、检索索引和标为 AI 生成的精选图识纹快照。完整包另含参考图和模型权重。两者均限团队本地联调，不入 Git。对外分发前需核对随附的许可文本、署名、适用的 NOTICE 和修改说明。公网模型服务与运行库另行核对供应商、版本、数据处理和使用条款。
