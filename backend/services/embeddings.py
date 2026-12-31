import hashlib
import math
import os
import re

import httpx

DIMENSIONS = 768


def embedding_model() -> str:
    provider = os.getenv("AI_PROVIDER", "").strip().lower()
    if provider == "gemini" and os.getenv("GEMINI_API_KEY"):
        return os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-2")
    if provider == "openai" and os.getenv("OPENAI_API_KEY"):
        return os.getenv("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small")
    if not provider and os.getenv("GEMINI_API_KEY"):
        return os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-2")
    if not provider and os.getenv("OPENAI_API_KEY"):
        return os.getenv("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small")
    return "local-hash-v1"


def _tokens(text: str) -> list[str]:
    expanded = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)
    words = re.findall(r"[a-zA-Z_][a-zA-Z_0-9]{1,}", expanded.lower())
    tokens = list(words)
    tokens.extend(f"{word[i:i + 3]}" for word in words for i in range(max(0, len(word) - 2)))
    return tokens


def _local_embedding(text: str) -> list[float]:
    vector = [0.0] * DIMENSIONS
    for token in _tokens(text):
        digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
        index = int.from_bytes(digest[:4], "little") % DIMENSIONS
        vector[index] += 1.0 if digest[4] & 1 else -1.0
    norm = math.sqrt(sum(value * value for value in vector)) or 1.0
    return [value / norm for value in vector]


async def embed_texts(
    texts: list[str], task_type: str = "RETRIEVAL_DOCUMENT",
) -> tuple[str, list[list[float]]]:
    model = embedding_model()
    provider = os.getenv("AI_PROVIDER", "").strip().lower()
    if model == "local-hash-v1":
        return model, [_local_embedding(text) for text in texts]

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=8.0)) as client:
            if model.startswith("text-embedding-"):
                base = os.getenv("OPENAI_API_BASE", "https://api.openai.com/v1").rstrip("/")
                response = await client.post(
                    f"{base}/embeddings",
                    headers={"Authorization": f"Bearer {os.getenv('OPENAI_API_KEY')}", "Content-Type": "application/json"},
                    json={"model": model, "input": texts, "encoding_format": "float"},
                )
                response.raise_for_status()
                body = response.json()
                vectors = [item["embedding"] for item in sorted(body["data"], key=lambda item: item["index"])]
            else:
                api_key = os.getenv("GEMINI_API_KEY")
                if provider == "openai" or not api_key:
                    raise ValueError("The configured embedding provider is unavailable.")
                response = await client.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model}:batchEmbedContents",
                    headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                    json={"requests": [
                        {"model": f"models/{model}", "content": {"parts": [{"text": text}]}, "taskType": task_type}
                        for text in texts
                    ]},
                )
                response.raise_for_status()
                vectors = [item["values"] for item in response.json()["embeddings"]]
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as error:
        raise RuntimeError(f"Embedding provider failed ({type(error).__name__}).") from error

    if len(vectors) != len(texts) or any(not vector for vector in vectors):
        raise RuntimeError("Embedding provider returned an invalid vector response.")
    return model, vectors


def cosine_similarity(left: list[float], right: list[float]) -> float:
    if len(left) != len(right) or not left:
        return 0.0
    dot = sum(a * b for a, b in zip(left, right, strict=True))
    left_norm = math.sqrt(sum(value * value for value in left))
    right_norm = math.sqrt(sum(value * value for value in right))
    if not left_norm or not right_norm:
        return 0.0
    return dot / (left_norm * right_norm)
