"""接口目录。

每个文件导出一个名为 `router` 的 `fastapi.APIRouter`，`app.main` 会自动加载。
路由自己写完整路径（如 `/api/health`），`main.py` 不加前缀。
以下划线开头的文件不会被加载。
"""
