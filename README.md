# Repolays

**Understand. Explore. Ask.**

Repolays is a Chrome extension that helps developers get started understanding GitHub repositories without cloning them or leaving the browser.

This repository contains **Phase 1: the extension foundation and backend integration**. It detects the repository open in GitHub, presents it in a Chrome side panel, and sends repository metadata to a FastAPI backend. Phase 1 does **not** download source code or perform AI-powered repository analysis.

## What’s included

- Chrome Extension Manifest V3 with a background service worker and GitHub content script.
- React, TypeScript, Vite, and Tailwind CSS side panel.
- Repository detection that handles nested paths and rejects non-repository GitHub pages.
- Chrome messaging to keep the panel in sync with the active tab and navigation.
- FastAPI endpoints with Pydantic request validation and structured validation errors.
- Backend health status, request timeout, loading/error states, and retry in the extension.
- Focused frontend and backend tests.

## Technology

| Area | Stack |
| --- | --- |
| Browser extension | Chrome Manifest V3, Side Panel API, TypeScript |
| Frontend | React, Vite, Tailwind CSS |
| Backend | Python, FastAPI, Pydantic, Uvicorn |
| Tests | Vitest, pytest |

## Prerequisites

- Google Chrome 114 or newer.
- Node.js 22.12 or newer and npm.
- Python 3.12 or newer.

## Run locally

Start the backend in **PowerShell Terminal 1**:

```powershell
cd E:\repolasys
python -m pip install -r requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

The backend listens at `http://127.0.0.1:8000`. Keep this terminal open while using the extension.

Build the extension in **PowerShell Terminal 2**:

```powershell
cd E:\repolasys
npm install
npm run build
```

Load the extension into Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Select **Load unpacked**.
4. Choose `E:\repolasys\dist`.
5. Open a GitHub repository and click the Repolays toolbar icon to open the side panel.

After changing extension code, run `npm run build` again and click **Reload** on the Repolays card in `chrome://extensions`.

## Configuration

The extension uses `http://127.0.0.1:8000` as its development backend by default. To set a different API base URL, create `.env.local` in the project root:

```dotenv
VITE_REPOLAYS_API_URL=http://127.0.0.1:8000
```

Rebuild the extension after changing this value. For a deployed backend, update the extension's host permissions in `public/manifest.json` to allow that API host.

## API

### `GET /health`

Returns the backend service status:

```json
{
  "status": "healthy",
  "service": "repolays-backend"
}
```

### `POST /api/v1/repository/analyze`

Accepts repository metadata:

```json
{
  "owner": "facebook",
  "repo": "react",
  "repository_url": "https://github.com/facebook/react"
}
```

Phase 1 validates the request and confirms receipt. It does not fetch repository files or analyze source code. The interactive API documentation is available at `http://127.0.0.1:8000/docs` while the backend is running.

## Tests and checks

Run the frontend tests, TypeScript check, production build, and lint:

```powershell
npm test
npm run build
npm run lint
```

Run the backend tests:

```powershell
python -m pytest backend/tests -v
```

## Project layout

```text
backend/
  api/          FastAPI routes
  models/       Pydantic request and response models
  services/     Backend business logic
  tests/        API tests
src/
  extension/    Chrome background and content scripts
  services/     Backend HTTP client
  types/        Shared frontend and message contracts
  utils/        Repository URL detection
  App.tsx       Side-panel UI
public/
  manifest.json Chrome Extension Manifest V3 configuration
```

## Scope and next phase

This release is the foundation for future repository integration. It intentionally does not clone repositories, download source code, require VS Code, provide AI chat, create architecture diagrams, or implement embeddings/RAG.
