// Minimal SSE reader over fetch (Node 22 has no EventSource without a flag).

export interface SseMessage {
  id?: string
  event?: string
  data: string
}

export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder()
  let buf = ''
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, '\n')
    let cut: number
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, cut)
      buf = buf.slice(cut + 2)
      const msg: SseMessage = { data: '' }
      const data: string[] = []
      for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) continue
        const i = line.indexOf(':')
        const field = i < 0 ? line : line.slice(0, i)
        const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
        if (field === 'data') data.push(value)
        else if (field === 'event') msg.event = value
        else if (field === 'id') msg.id = value
      }
      if (data.length) {
        msg.data = data.join('\n')
        yield msg
      }
    }
  }
}
