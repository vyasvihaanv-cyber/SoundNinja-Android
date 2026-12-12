import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  SAMPLE_DRAMA_SCRIPT,
  detectDocKind,
  extractParagraphsFromWordXml,
  findScriptMatches,
  parseScriptLines,
} from './docParser.ts'

describe('docParser', () => {
  it('detects document kinds accurately by extension and mime', () => {
    assert.equal(detectDocKind('show.pdf'), 'pdf')
    assert.equal(detectDocKind('act1.docx'), 'docx')
    assert.equal(detectDocKind('notes.md'), 'markdown')
    assert.equal(detectDocKind('stage.png'), 'image')
    assert.equal(detectDocKind('script.fountain'), 'script')
  })

  it('parses drama script lines and extracts inline clickable SFX cues', () => {
    const lines = parseScriptLines(SAMPLE_DRAMA_SCRIPT, 'script')
    assert.ok(lines.length > 20)
    assert.equal(lines[0]?.kind, 'heading')

    const sceneLine = lines.find((l) => l.kind === 'scene')
    assert.ok(sceneLine && sceneLine.raw.includes('INT. RADIO STUDIO'))

    const charLine = lines.find((l) => l.kind === 'character' && l.raw.trim() === 'MAYA')
    assert.ok(charLine)

    const cueSegments = lines.flatMap((l) => l.segments).filter((s) => s.type === 'cue')
    assert.ok(cueSegments.some((c) => c.cueName === 'Airhorn Blast'))
    assert.ok(cueSegments.some((c) => c.cueName === 'Rimshot'))
  })

  it('finds case-insensitive search matches across script lines', () => {
    const lines = parseScriptLines(SAMPLE_DRAMA_SCRIPT, 'script')
    const matches = findScriptMatches(lines, 'airhorn')
    assert.equal(matches.length, 1)
    assert.ok(lines[matches[0]!]?.raw.includes('Airhorn Blast'))
  })

  it('extracts paragraphs and decodes XML entities from DOCX word/document.xml', () => {
    const xml = `
      <w:document><w:body>
        <w:p><w:r><w:t>ACT II &amp; FINALE</w:t></w:r></w:p>
        <w:p><w:r><w:t>[SFX: Airhorn Blast] &lt;loud&gt;</w:t></w:r></w:p>
      </w:body></w:document>
    `
    const text = extractParagraphsFromWordXml(xml)
    assert.equal(text, 'ACT II & FINALE\n[SFX: Airhorn Blast] <loud>')
  })
})
