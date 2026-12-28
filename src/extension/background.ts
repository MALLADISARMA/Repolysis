import type { RepositoryInfo } from '../types/messages'

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })

chrome.tabs.onActivated.addListener(async () => {
  await broadcastActiveRepository()
})

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'complete') {
    await broadcastActiveRepository()
  }
})

chrome.webNavigation.onHistoryStateUpdated.addListener(() => {
  void broadcastActiveRepository()
}, { url: [{ hostEquals: 'github.com' }] })

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (typeof message !== 'object' || message === null) return false
  const typed = message as { type?: string }

  if (typed.type === 'GET_ACTIVE_REPOSITORY') {
    broadcastActiveRepository().then(sendResponse)
    return true
  }

  if (typed.type === 'REPOSITORY_UPDATED') {
    void notifyPanel({
      type: 'REPOSITORY_CHANGED',
      repository: (message as { repository: RepositoryInfo | null }).repository,
    })
  }
  return false
})

async function broadcastActiveRepository(): Promise<{ repository: RepositoryInfo | null }> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) return { repository: null }

    const response = (await chrome.tabs.sendMessage(tab.id, {
      type: 'GET_ACTIVE_REPOSITORY',
    })) as { repository: RepositoryInfo | null } | undefined
    const repository = response?.repository ?? null

    await notifyPanel({
      type: 'REPOSITORY_CHANGED',
      repository,
    })
    return { repository }
  } catch {
    const result = { repository: null }
    await notifyPanel({ type: 'REPOSITORY_CHANGED', repository: null })
    return result
  }
}

function notifyPanel(message: { type: string; repository: RepositoryInfo | null }): Promise<void> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, () => {
      void chrome.runtime.lastError
      resolve()
    })
  })
}
