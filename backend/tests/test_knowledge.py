import asyncio
from tempfile import TemporaryDirectory

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.models.knowledge import RepositoryIdentity
from backend.services import indexing
from backend.services.indexing import IndexStore, chunk_source

client = TestClient(app)


@pytest.fixture
def isolated_index_store(monkeypatch):
    with TemporaryDirectory(dir=".repolays") as directory:
        monkeypatch.setenv("REPOLAYS_INDEX_DB", f"{directory}/index.sqlite3")
        store = IndexStore()
        monkeypatch.setattr(indexing, "store", store)
        yield store


def test_chunker_preserves_line_ranges_and_symbol_boundaries():
    source = "\n".join(["# helpers"] + [f"value_{line} = {line}" for line in range(1, 40)] + ["def authenticate(token):", "    return token"])
    chunks = chunk_source("src/auth.py", "blob-1", source)
    assert chunks
    assert chunks[0].start_line == 1
    assert chunks[-1].end_line == len(source.splitlines())
    assert any("def authenticate" in chunk.content for chunk in chunks)
    assert all(chunk.language == "Python" for chunk in chunks)


def test_index_pipeline_reuses_unchanged_commit_and_search_is_repo_scoped(monkeypatch, isolated_index_store):
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    assert isolated_index_store.path.exists()

    calls = {"raw": 0}
    files = {
        "src/main.py": "from auth import authenticate\n\ndef handle_request(token):\n    return authenticate(token)\n",
        "src/auth.py": "def authenticate(token):\n    return token.startswith('Bearer ')\n",
    }

    class FakeResponse:
        def __init__(self, data=None, content=b"", status_code=200):
            self._data = data
            self.content = content
            self.status_code = status_code
            self.headers = {}

        def json(self):
            return self._data

        def raise_for_status(self):
            if self.status_code >= 400:
                raise AssertionError(f"unexpected response {self.status_code}")

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, url, **_kwargs):
            if url.endswith("/repos/example/project"):
                return FakeResponse({"default_branch": "main"})
            if url.endswith("/commits/main"):
                return FakeResponse({"sha": "commit-1"})
            if "?recursive=1" in url:
                return FakeResponse({"truncated": False, "tree": [
                    {"path": path, "type": "blob", "size": len(text), "sha": f"sha-{path}"}
                    for path, text in files.items()
                ]})
            calls["raw"] += 1
            path = url.split("/commit-1/", 1)[1]
            return FakeResponse(content=files[path].encode())

    monkeypatch.setattr(indexing.httpx, "AsyncClient", FakeClient)
    identity = RepositoryIdentity(
        owner="example", repo="project", repository_url="https://github.com/example/project",
    )
    first = asyncio.run(indexing.index_repository(identity, lambda **_values: None))
    assert first["files_indexed"] == 2
    assert first["chunks_indexed"] >= 2
    assert calls["raw"] == 2

    second = asyncio.run(indexing.index_repository(identity, lambda **_values: None))
    assert second["message"] == "Repository is already indexed at this commit."
    assert calls["raw"] == 2

    commit, results = asyncio.run(indexing.semantic_search(identity, "Where is bearer token authentication handled?"))
    assert commit == "commit-1"
    assert results
    assert any(result["path"] == "src/auth.py" for result in results)

    assert indexing.dependency_edges("example", "project")[1]
    try:
        asyncio.run(indexing.semantic_search(RepositoryIdentity(
            owner="other", repo="project", repository_url="https://github.com/other/project",
        ), "authentication"))
        assert False, "A different repository must not see this repository's index."
    except LookupError:
        pass


def test_phase4_routes_validate_identity_and_require_index():
    invalid = client.post("/api/v1/repository/index", json={
        "owner": "example", "repo": "project", "repository_url": "https://evil.example/example/project",
    })
    assert invalid.status_code == 422
    body = {
        "owner": "unindexed-owner", "repo": "unindexed-repo",
        "repository_url": "https://github.com/unindexed-owner/unindexed-repo",
        "query": "find the authentication handler",
    }
    search = client.post("/api/v1/repository/search", json=body)
    assert search.status_code == 409

    chat = client.post("/api/v1/repository/chat", json={
        **{key: value for key, value in body.items() if key != "query"},
        "question": "How does authentication work?", "history": [],
    })
    assert chat.status_code == 409

