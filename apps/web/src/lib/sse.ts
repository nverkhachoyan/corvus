export type SseMessage = {
  event: string
  data: string
  id?: string
}

export type SseParser = {
  feed(chunk: string): void
  end(): void
}

/**
 * Pure incremental Server-Sent Events parser (WHATWG EventSource framing).
 * Handles arbitrary chunk boundaries, LF / CRLF / CR line endings, comments,
 * and multi-line `data:` fields.
 */
export function createSseParser(onMessage: (message: SseMessage) => void): SseParser {
  let lineBuffer = ''
  let pendingCr = false
  let eventType = ''
  let dataLines: string[] = []
  let hasData = false
  let lastEventId: string | undefined

  function dispatch(): void {
    if (!hasData) {
      eventType = ''
      return
    }
    const message: SseMessage = {
      event: eventType.length > 0 ? eventType : 'message',
      data: dataLines.join('\n'),
    }
    if (lastEventId !== undefined) {
      message.id = lastEventId
    }
    eventType = ''
    dataLines = []
    hasData = false
    onMessage(message)
  }

  function processLine(line: string): void {
    if (line.length === 0) {
      dispatch()
      return
    }
    // Comment line
    if (line.startsWith(':')) {
      return
    }
    const colonIdx = line.indexOf(':')
    let field: string
    let value: string
    if (colonIdx === -1) {
      field = line
      value = ''
    } else {
      field = line.slice(0, colonIdx)
      value = line.slice(colonIdx + 1)
      if (value.startsWith(' ')) {
        value = value.slice(1)
      }
    }

    if (field === 'data') {
      dataLines.push(value)
      hasData = true
    } else if (field === 'event') {
      eventType = value
    } else if (field === 'id' && !value.includes('\0')) {
      lastEventId = value
    }
  }

  return {
    feed(chunk: string): void {
      if (chunk.length === 0) return

      let i = 0
      if (pendingCr) {
        pendingCr = false
        if (chunk[0] === '\n') {
          i = 1
        }
      }

      let segmentStart = i
      while (i < chunk.length) {
        const ch = chunk[i]
        if (ch === '\n') {
          lineBuffer += chunk.slice(segmentStart, i)
          processLine(lineBuffer)
          lineBuffer = ''
          i += 1
          segmentStart = i
        } else if (ch === '\r') {
          lineBuffer += chunk.slice(segmentStart, i)
          processLine(lineBuffer)
          lineBuffer = ''
          if (i + 1 < chunk.length) {
            if (chunk[i + 1] === '\n') {
              i += 2
            } else {
              i += 1
            }
          } else {
            pendingCr = true
            i += 1
          }
          segmentStart = i
        } else {
          i += 1
        }
      }

      if (segmentStart < chunk.length) {
        lineBuffer += chunk.slice(segmentStart)
      }
    },

    end(): void {
      pendingCr = false
      if (lineBuffer.length > 0) {
        processLine(lineBuffer)
        lineBuffer = ''
      }
    },
  }
}

export function parseSseChunks(chunks: Iterable<string>): SseMessage[] {
  const messages: SseMessage[] = []
  const parser = createSseParser((msg) => {
    messages.push(msg)
  })
  for (const chunk of chunks) {
    parser.feed(chunk)
  }
  parser.end()
  return messages
}
