from fastapi.testclient import TestClient

from backend.main import app


client = TestClient(app)


def test_health_endpoint():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "healthy",
        "service": "repolays-backend",
    }


def test_valid_repository_analysis():
    response = client.post(
        "/api/v1/repository/analyze",
        json={
            "owner": "facebook",
            "repo": "react",
            "repository_url": "https://github.com/facebook/react",
        },
    )
    assert response.status_code == 200
    assert response.json() == {
        "success": True,
        "message": "Repository received successfully.",
        "repository": {
            "owner": "facebook",
            "repo": "react",
            "repository_url": "https://github.com/facebook/react",
        },
        "phase": 1,
    }


def test_rejects_empty_owner():
    response = client.post(
        "/api/v1/repository/analyze",
        json={
            "owner": "",
            "repo": "react",
            "repository_url": "https://github.com/facebook/react",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_rejects_malformed_repository_url():
    response = client.post(
        "/api/v1/repository/analyze",
        json={
            "owner": "facebook",
            "repo": "react",
            "repository_url": "not-a-url",
        },
    )
    assert response.status_code == 422


def test_rejects_url_owner_mismatch():
    response = client.post(
        "/api/v1/repository/analyze",
        json={
            "owner": "facebook",
            "repo": "react",
            "repository_url": "https://github.com/microsoft/react",
        },
    )
    assert response.status_code == 422


def test_repository_question_uses_grounded_context(monkeypatch):
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    response = client.post(
        "/api/v1/repository/question",
        json={
            "owner": "example",
            "repo": "project",
            "repository_url": "https://github.com/example/project",
            "question": "How does the application entry point work?",
            "context": [
                {
                    "path": "src/main.ts",
                    "content": "createRoot(document.getElementById('root')).render(<App />)",
                }
            ],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["mode"] == "grounded"
    assert body["references"][0]["path"] == "src/main.ts"


def test_repository_question_uses_gemini_when_configured(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "server-only-test-key")
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    calls = {}

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"candidates": [{"content": {"parts": [{"text": "The entry point mounts the app."}]}}]}

    class FakeClient:
        def __init__(self, timeout):
            assert timeout == 20.0

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, url, **kwargs):
            calls["url"] = url
            calls.update(kwargs)
            return FakeResponse()

    monkeypatch.setattr("backend.services.repository.httpx.AsyncClient", FakeClient)
    response = client.post(
        "/api/v1/repository/question",
        json={
            "owner": "example",
            "repo": "project",
            "repository_url": "https://github.com/example/project",
            "question": "How does the entry point work?",
            "context": [{"path": "src/main.ts", "content": "mountApp()"}],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["mode"] == "ai"
    assert body["answer"] == "The entry point mounts the app."
    assert body["references"][0]["path"] == "src/main.ts"
    assert calls["params"] == {"key": "server-only-test-key"}
    assert calls["url"].endswith("/models/gemini-3.5-flash-lite:generateContent")


def test_repository_question_uses_openai_compatible_provider(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "server-only-test-key")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    calls = {}

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"choices": [{"message": {"content": "The entry point mounts the app."}}]}

    class FakeClient:
        def __init__(self, timeout):
            assert timeout == 20.0

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, url, **kwargs):
            calls["url"] = url
            calls.update(kwargs)
            return FakeResponse()

    monkeypatch.setattr("backend.services.repository.httpx.AsyncClient", FakeClient)
    response = client.post(
        "/api/v1/repository/question",
        json={
            "owner": "example",
            "repo": "project",
            "repository_url": "https://github.com/example/project",
            "question": "How does the entry point work?",
            "context": [{"path": "src/main.ts", "content": "mountApp()"}],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["mode"] == "ai"
    assert body["answer"] == "The entry point mounts the app."
    assert body["references"][0]["path"] == "src/main.ts"
    assert calls["headers"]["Authorization"] == "Bearer server-only-test-key"
    assert calls["url"].endswith("/chat/completions")


def test_repository_question_explains_gemini_quota_failure(monkeypatch):
    import httpx

    monkeypatch.setenv("AI_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "server-only-test-key")

    class FakeResponse:
        def raise_for_status(self):
            request = httpx.Request(
                "POST",
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
            )
            raise httpx.HTTPStatusError(
                "quota exceeded",
                request=request,
                response=httpx.Response(429, request=request),
            )

    class FakeClient:
        def __init__(self, timeout):
            assert timeout == 20.0

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, *_args, **_kwargs):
            return FakeResponse()

    monkeypatch.setattr("backend.services.repository.httpx.AsyncClient", FakeClient)
    response = client.post(
        "/api/v1/repository/question",
        json={
            "owner": "example",
            "repo": "project",
            "repository_url": "https://github.com/example/project",
            "question": "What does this file do?",
            "context": [{"path": "src/main.ts", "content": "mountApp()"}],
        },
    )
    assert response.status_code == 200
    assert "quota" in response.json()["answer"].lower()
