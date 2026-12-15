"""访问码：设置了 `ACCESS_CODE` 时，非 GET 请求要带 `X-Access-Code`。"""

import hmac

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from .errors import error_response

HEADER = "X-Access-Code"
OPEN_METHODS = {"GET", "HEAD", "OPTIONS"}


class AccessCodeMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, access_code: str | None):
        super().__init__(app)
        self.access_code = access_code

    async def dispatch(self, request: Request, call_next):
        if self.access_code and request.method not in OPEN_METHODS:
            given = request.headers.get(HEADER, "")
            if not hmac.compare_digest(given.encode(), self.access_code.encode()):
                return error_response(401, "unauthorized", "缺少或错误的访问码")
        return await call_next(request)
