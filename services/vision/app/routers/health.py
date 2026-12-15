from fastapi import APIRouter, Request

from ..core.settings import VERSION

router = APIRouter(tags=["health"])


@router.get("/api/health")
def health(request: Request) -> dict:
    settings = request.app.state.settings
    return {
        "ok": True,
        "version": VERSION,
        "routers": request.app.state.routers,
        "llm_configured": bool(settings.llm_base_url and settings.llm_vision_model),
        "access_code": bool(settings.access_code),
    }
