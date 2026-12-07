export type ExplorerError = {
  kind: string
  message: string
  line?: number
  col?: number
}

export type ExplorerReport = {
  /** `empty` means no runtime errors occurred, but nothing visible was drawn. */
  status: 'ok' | 'errors' | 'empty'
  errors: ExplorerError[]
  at: string
}

export type ExplorerDto = {
  id: string
  threadId: string | null
  title: string
  caption: string
  html: string
  cites: string[]
  kitVersion: string
  replaces: string | null
  state: unknown
  report: ExplorerReport | null
  createdAt: string
}

export type ExplorerPinDto = { asideId: string; bookId: string; block: string; file: string }

export type ExplorerSummaryDto = {
  id: string
  threadId: string | null
  title: string
  caption: string
  cites: string[]
  createdAt: string
  pins: ExplorerPinDto[]
}

export type ExplorerReportRequest = {
  toolCallId: string
  status: ExplorerReport['status']
  errors: ExplorerError[]
}
