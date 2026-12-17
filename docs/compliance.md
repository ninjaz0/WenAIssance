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
| DINOv2 ViT-B 权重（facebook/dinov2-base，版本 f9e44c8） | — | Apache-2.0 | 参考图库和查询图的视觉向量，按需从 Hugging Face 下载，不进仓库 | A |

C 组登记的版本为独立联调环境实测值，未改动共享依赖清单。B 组的两项测试工具已锁定为仓库根目录的开发依赖。A 组各项锁定在 `services/vision/uv.lock`，PyTorch、Transformers 在可选依赖组 `embed` 里，`pnpm setup` 默认不装；FastAPI、uvicorn、httpx、jsonschema、referencing、ruamel.yaml、Segno 与 C 组登记的版本相同。其他成员请补录各自依赖。C 组数字模板和几何示意图仅作展示，不保证实物打褶精度。
