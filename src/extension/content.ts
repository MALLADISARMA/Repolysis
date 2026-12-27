import type { RepositoryInfo, RepositoryUpdatedMessage } from '../types/messages'
import { detectRepository } from '../utils/repository'

let lastUrl = ''

function publishRepository(): void {
  if (window.location.href === lastUrl) return
  lastUrl = window.location.href
  const repository = detectRepository(window.location.href)
  const message: RepositoryUpdatedMessage = {
    type: 'REPOSITORY_UPDATED',
    repository,
    url: window.location.href,
  }
  void chrome.runtime.sendMessage(message)
}

chrome.runtime.onMessage.addListener(
  (message: unknown, _sender, sendResponse: (response: { repository: RepositoryInfo | null }) => void) => {
    if (typeof message === 'object' && message !== null) {
      const typed = message as { type?: string }
      if (typed.type === 'GET_ACTIVE_REPOSITORY') {
        sendResponse({ repository: detectRepository(window.location.href) })
        return true
      }
    }
    return false
  },
)

window.addEventListener('popstate', publishRepository)

const originalPushState = history.pushState
const originalReplaceState = history.replaceState
history.pushState = function (...args) {
  originalPushState.apply(this, args)
  publishRepository()
}
history.replaceState = function (...args) {
  originalReplaceState.apply(this, args)
  publishRepository()
}

publishRepository()
