import pytest
from fastapi.testclient import TestClient

from app.core.settings import Settings
from app.main import create_app
from tests import fake_routers


@pytest.fixture
def make_client(tmp_path):
    def _make(routers=fake_routers, **overrides):
        settings = Settings(var_dir=tmp_path / "var", **overrides)
        app = create_app(settings, routers=routers)
        return TestClient(app, raise_server_exceptions=False)

    return _make


@pytest.fixture
def client(make_client):
    return make_client()
