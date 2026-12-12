/**
 * Pure document & drama script parser for the Split-Screen Document Viewer.
 * Supports PDF detection, image detection, plain text / Fountain / Markdown drama
 * scripts with inline clickable `[SFX: ...]` / `[CUE: ...]` soundboard cues, and
 * lightweight zero-dependency `.docx` paragraph extraction.
 */

export type SplitDocKind = 'pdf' | 'script' | 'markdown' | 'image' | 'docx'

export interface ScriptSegment {
  type: 'text' | 'cue'
  text: string
  cueName?: string
}

export interface ScriptLine {
  lineNumber: number
  kind: 'heading' | 'scene' | 'character' | 'stage' | 'dialogue' | 'blank'
  raw: string
  segments: ScriptSegment[]
}

export const SAMPLE_DRAMA_SCRIPT = `# ACT I — THE MIDNIGHT BROADCAST

INT. RADIO STUDIO - NIGHT

(Rain taps against the studio window. A red ON-AIR lamp flickers.)

[SFX: Alert Chime]

MAYA
(leaning into the microphone)
Good evening, night owls. If you are still awake past two, this frequency belongs to us.

[SFX: Whoosh]

JORDAN
(bursting through the booth door, holding a script)
Maya, cut the intro! The mayor's press bus just pulled up outside!

MAYA
(deadpan)
Of course it did. Hit the dramatic sting, Jordan.

[SFX: Airhorn Blast]

JORDAN
Wrong button! That was the stadium horn!

[SFX: Rimshot]

MAYA
(laughing)
Well, at least the listeners are awake now. Queue the studio upgrade theme!

[SFX: Level Up]

STAGE MANAGER (O.S.)
Thirty seconds to live interview. Stand by on booth mic two.

[SFX: Success Ping]

(The red ON-AIR sign turns solid. Both hosts straighten up and smile.)

END OF SCENE 1
`

export function detectDocKind(fileName: string, mime = ''): SplitDocKind {
  const lowerName = String(fileName || '').toLowerCase()
  const lowerMime = String(mime || '').toLowerCase()
  if (lowerName.endsWith('.pdf') || lowerMime === 'application/pdf') return 'pdf'
  if (lowerName.endsWith('.docx') || lowerMime.includes('wordprocessingml')) return 'docx'
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) return 'markdown'
  if (
    lowerMime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(lowerName)
  ) {
    return 'image'
  }
  return 'script'
}

const CUE_REGEX = /\[(?:SFX|CUE|SOUND)\s*:\s*([^\]]+)\]/gi

export function parseInlineCues(line: string): ScriptSegment[] {
  const out: ScriptSegment[] = []
  let last = 0
  CUE_REGEX.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CUE_REGEX.exec(line)) !== null) {
    if (match.index > last) {
      out.push({ type: 'text', text: line.slice(last, match.index) })
    }
    const cueName = (match[1] ?? '').trim()
    out.push({
      type: 'cue',
      text: match[0],
      cueName,
    })
    last = match.index + match[0].length
  }
  if (last < line.length) {
    out.push({ type: 'text', text: line.slice(last) })
  }
  if (!out.length) {
    out.push({ type: 'text', text: '' })
  }
  return out
}

export function classifyScriptLine(trimmed: string, isMarkdown: boolean): ScriptLine['kind'] {
  if (!trimmed) return 'blank'
  if (isMarkdown && /^#{1,6}\s+/.test(trimmed)) return 'heading'
  if (/^#{1,6}\s+/.test(trimmed) || /^(?:ACT|SCENE|PROLOGUE|EPILOGUE|END OF)\b/i.test(trimmed)) {
    return 'heading'
  }
  if (/^(?:INT\.|EXT\.|INT\/EXT\.|EST\.)\s*/i.test(trimmed)) {
    return 'scene'
  }
  if (/^\(.+\)$/.test(trimmed) || /^\[.+\]$/.test(trimmed)) {
    return 'stage'
  }
  // Fountain-style ALL CAPS character cue (short line, letters/spaces/parens)
  if (
    trimmed.length >= 2 &&
    trimmed.length <= 42 &&
    trimmed === trimmed.toUpperCase() &&
    /[A-Z]/.test(trimmed) &&
    !/[.!?]$/.test(trimmed)
  ) {
    return 'character'
  }
  return 'dialogue'
}

export function parseScriptLines(text: string, kind: SplitDocKind = 'script'): ScriptLine[] {
  const isMd = kind === 'markdown'
  const rawLines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  return rawLines.map((raw, idx) => {
    const trimmed = raw.trim()
    const lineKind = classifyScriptLine(trimmed, isMd)
    const displayText = lineKind === 'heading' ? trimmed.replace(/^#{1,6}\s+/, '') : raw
    return {
      lineNumber: idx + 1,
      kind: lineKind,
      raw,
      segments: parseInlineCues(displayText),
    }
  })
}

export function findScriptMatches(lines: ScriptLine[], query: string): number[] {
  const needle = String(query || '').trim().toLowerCase()
  if (!needle) return []
  const matches: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.raw.toLowerCase().includes(needle)) {
      matches.push(i)
    }
  }
  return matches
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

/**
 * Extracts readable paragraphs from `word/document.xml` string.
 */
export function extractParagraphsFromWordXml(xml: string): string {
  const paragraphs: string[] = []
  const pMatches = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? []
  for (const p of pMatches) {
    const withBreaks = p.replace(/<w:br\b[^>]*\/>/g, '\n').replace(/<w:tab\b[^>]*\/>/g, '\t')
    const textParts: string[] = []
    const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g
    let m: RegExpExecArray | null
    while ((m = tRegex.exec(withBreaks)) !== null) {
      textParts.push(decodeXmlEntities(m[1] ?? ''))
    }
    paragraphs.push(textParts.join(''))
  }
  return paragraphs.join('\n').trim()
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable')
  }
  const ds = new DecompressionStream('deflate-raw')
  const writer = ds.writable.getWriter()
  writer.write(compressed as BufferSource)
  writer.close()
  const out = await new Response(ds.readable).arrayBuffer()
  return new Uint8Array(out)
}

/**
 * Reads `word/document.xml` out of a `.docx` ZIP ArrayBuffer and returns clean text.
 */
export async function extractDocxText(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)

  // Locate End of Central Directory signature (0x06054b50) from tail.
  let eocdOffset = -1
  const minPos = Math.max(0, bytes.length - 65557)
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid DOCX archive')

  const cdCount = view.getUint16(eocdOffset + 10, true)
  let offset = view.getUint32(eocdOffset + 16, true)
  const decoder = new TextDecoder('utf-8')

  for (let i = 0; i < cdCount; i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break
    const method = view.getUint16(offset + 10, true)
    const compSize = view.getUint32(offset + 20, true)
    const nameLen = view.getUint16(offset + 28, true)
    const extraLen = view.getUint16(offset + 30, true)
    const commentLen = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen))

    if (name === 'word/document.xml') {
      const lNameLen = view.getUint16(localOffset + 26, true)
      const lExtraLen = view.getUint16(localOffset + 28, true)
      const dataStart = localOffset + 30 + lNameLen + lExtraLen
      const slice = bytes.subarray(dataStart, dataStart + compSize)
      const rawXmlBytes = method === 0 ? slice : method === 8 ? await inflateRawBytes(slice) : slice
      const xml = decoder.decode(rawXmlBytes)
      return extractParagraphsFromWordXml(xml)
    }
    offset += 46 + nameLen + extraLen + commentLen
  }
  throw new Error('word/document.xml not found in DOCX')
}
