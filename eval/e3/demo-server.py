"""仅供 demo.mjs 启动的本机服务。关闭父进程的控制管道即可停止。"""

import sys
from dataclasses import replace
from pathlib import Path
from threading import Thread

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/vision"))

from app.core.llm import LlmClient  # noqa: E402
from app.vision import recognition  # noqa: E402


def main():
    if "--worker" in sys.argv:
        from app.routers.recognize import create_worker

        app = create_worker()
    else:
        from app.main import app

    settings = app.state.settings
    if settings.llm_vision_model:
        folder = settings.var_dir / "refs"
        index, records = recognition.collection(
            folder, recognition.index_version(folder)
        )
        if set(index.ids) != set(records):
            raise ValueError("参考图索引不完整，请重新导入完整包")
        recognition.encoder()
        print(f"已加载 {len(index.ids)} 条馆藏向量")
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=18000))

    def supervise():
        for command in sys.stdin:
            if command.strip() == "offline":
                offline = replace(
                    settings,
                    llm_base_url=None,
                    llm_api_key=None,
                    llm_vision_model=None,
                    llm_text_model=None,
                )
                app.state.llm = LlmClient(offline)
                app.state.settings = offline
                print("模型已停止，已切换到离线模式。仍可使用精选图和解纹。")
        server.should_exit = True

    Thread(target=supervise, daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
