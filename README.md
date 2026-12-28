# Repolays

**Understand. Explore. Ask.**

Repolays is a Chrome extension that helps developers get started understanding GitHub repositories without cloning them or leaving the browser.

This repository contains the extension foundation and **Phase 2: GitHub repository integration**. Repolays detects the public repository open in GitHub and presents its metadata, file tree, important project files, and selected source files in a Chrome side panel.

## What’s included

- Chrome Extension Manifest V3 with a background service worker, GitHub content script, and side panel.
- React, TypeScript, Vite, and Tailwind CSS side panel.
- Repository metadata and source browsing through the official GitHub REST API.
- Recursive Git Trees API browsing with on-demand directory requests for truncated large trees.
- Important project-file detection and source retrieval through the Contents API.
- In-memory request caching, loading/error states, network handling, and rate-limit messages.
- Chrome messaging that keeps the side panel in sync with active tabs and GitHub SPA navigation.
- Optional Phase 1 FastAPI health check and repository-receipt handshake.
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

The backend listens at `http://127.0.0.1:8000`. It is optional for Phase 2 browsing; keep it running if you want the Phase 1 backend status and repository-receipt action.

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

### `POST /api/v1/repository/analyze` (Phase 1 handshake)

Accepts repository metadata:

```json
{
  "owner": "facebook",
  "repo": "react",
  "repository_url": "https://github.com/facebook/react"
}
```

The backend validates the repository and confirms receipt. GitHub metadata and source browsing are handled directly by the extension using GitHub's REST API. The interactive API documentation is available at `http://127.0.0.1:8000/docs` while the backend is running.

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
  components/   Repository overview, explorer, and source viewer
  extension/    Chrome background and content scripts
  services/     GitHub REST API and backend HTTP clients
  types/        API, repository, and extension message contracts
  utils/        Repository URL detection
  App.tsx       Side-panel UI
public/
  manifest.json Chrome Extension Manifest V3 configuration
```

## Scope and next phase

Repository data is requested only as needed; Repolays does not clone or download an entire repository. Unauthenticated GitHub API access is subject to GitHub's public rate limits. Files larger than 1 MB are not displayed in the source viewer; files over 256 KB are displayed without syntax highlighting, and binary/non-UTF-8 files are reported as unsupported. AI chat, architecture diagrams, vulnerability scanning, and embeddings/RAG are outside this phase.
