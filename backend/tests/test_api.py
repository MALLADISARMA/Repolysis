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
        "message": "Repository received successfully. Repository analysis will be implemented in Phase 2.",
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
