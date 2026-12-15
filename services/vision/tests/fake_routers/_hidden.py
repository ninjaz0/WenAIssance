from fastapi import APIRouter

router = APIRouter()


@router.get("/api/hidden")
def hidden() -> dict:
    return {}
