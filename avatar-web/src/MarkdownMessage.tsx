/*
 * Code Attribution:
 * Timestamp: 2026-12-10
 * Author: Gemini CLI
 * Note: Zero-dependency Markdown renderer for WeForce assistant chat bubbles.
 *       Renders aligned HTML tables, headings, bold, inline/fenced code, lists,
 *       horizontal rules, and clickable links with full dark/light theme support.
 */
import type { ReactNode } from 'react'

interface MarkdownMessageProps {
  content: string
  isLight: boolean
}

function renderInline(text: string, isLight: boolean): ReactNode[] {
  const linkColor = isLight ? '#b91c1c' : '#38bdf8'
  const codeBg = isLight ? '#e2e8f0' : 'rgba(255,255,255,0.12)'
  // Tokenize markdown links, bare URLs, inline code, and bold spans
  const tokenRe = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s)）\]】>]+|`[^`]+`|\*\*[^*\n]+\*\*)/g
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<span key={key++}>{text.slice(lastIndex, match.index)}</span>)
    }
    const full = match[0]
    if (match[2] && match[3]) {
      // [label](url)
      nodes.push(
        <a
          key={key++}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: linkColor, textDecoration: 'underline', wordBreak: 'break-word' }}
        >
          {match[2]}
        </a>,
      )
    } else if (full.startsWith('http://') || full.startsWith('https://')) {
      nodes.push(
        <a
          key={key++}
          href={full}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: linkColor, textDecoration: 'underline', wordBreak: 'break-all' }}
        >
          {full}
        </a>,
      )
    } else if (full.startsWith('`') && full.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          style={{
            fontFamily: '"SF Mono", Menlo, Monaco, monospace',
            fontSize: '0.88em',
            background: codeBg,
            padding: '1px 5px',
            borderRadius: 4,
          }}
        >
          {full.slice(1, -1)}
        </code>,
      )
    } else if (full.startsWith('**') && full.endsWith('**')) {
      nodes.push(
        <strong key={key++} style={{ fontWeight: 700 }}>
          {full.slice(2, -2)}
        </strong>,
      )
    }
    lastIndex = match.index + full.length
  }
  if (lastIndex < text.length) {
    nodes.push(<span key={key++}>{text.slice(lastIndex)}</span>)
  }
  return nodes
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false
  const cells = splitTableRow(trimmed)
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c))
}

export default function MarkdownMessage({ content, isLight }: MarkdownMessageProps) {
  const borderColor = isLight ? '#cbd5e1' : '#334155'
  const headerBg = isLight ? '#e2e8f0' : '#0f172a'
  const zebraBg = isLight ? '#f8fafc' : 'rgba(255,255,255,0.03)'
  const codeBlockBg = isLight ? '#f1f5f9' : '#0b1116'

  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let key = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Fenced code block ```...```
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push(
        <pre
          key={key++}
          style={{
            margin: '8px 0',
            padding: '10px 12px',
            borderRadius: 8,
            background: codeBlockBg,
            border: `1px solid ${borderColor}`,
            overflowX: 'auto',
            fontFamily: '"SF Mono", Menlo, Monaco, monospace',
            fontSize: 13.5,
            lineHeight: 1.5,
          }}
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      )
      continue
    }

    // Horizontal rule ---
    if (/^[-*_]{3,}$/.test(trimmed)) {
      blocks.push(
        <hr
          key={key++}
          style={{ border: 'none', borderTop: `1px solid ${borderColor}`, margin: '10px 0' }}
        />,
      )
      i += 1
      continue
    }

    // Headings # / ## / ###
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const fontSize = level === 1 ? 20 : level === 2 ? 18 : 16.5
      blocks.push(
        <div
          key={key++}
          style={{
            fontSize,
            fontWeight: 700,
            margin: '12px 0 6px',
            lineHeight: 1.4,
          }}
        >
          {renderInline(headingMatch[2], isLight)}
        </div>,
      )
      i += 1
      continue
    }

    // Markdown table: header row + separator row + body rows
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]))
        i += 1
      }
      blocks.push(
        <div key={key++} style={{ overflowX: 'auto', margin: '10px 0' }}>
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              fontSize: 14.5,
              lineHeight: 1.5,
            }}
          >
            <thead>
              <tr>
                {headers.map((h, ci) => (
                  <th
                    key={ci}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      background: headerBg,
                      border: `1px solid ${borderColor}`,
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {renderInline(h, isLight)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} style={{ background: ri % 2 === 1 ? zebraBg : 'transparent' }}>
                  {headers.map((_, ci) => (
                    <td
                      key={ci}
                      style={{
                        padding: '7px 10px',
                        border: `1px solid ${borderColor}`,
                        verticalAlign: 'top',
                      }}
                    >
                      {renderInline(row[ci] ?? '', isLight)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // Unordered list (- / * / •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''))
        i += 1
      }
      blocks.push(
        <ul key={key++} style={{ margin: '6px 0', paddingLeft: 20 }}>
          {items.map((item, idx) => (
            <li key={idx} style={{ marginBottom: 4 }}>
              {renderInline(item, isLight)}
            </li>
          ))}
        </ul>,
      )
      continue
    }

    // Ordered list (1. / 2.)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''))
        i += 1
      }
      blocks.push(
        <ol key={key++} style={{ margin: '6px 0', paddingLeft: 22 }}>
          {items.map((item, idx) => (
            <li key={idx} style={{ marginBottom: 4 }}>
              {renderInline(item, isLight)}
            </li>
          ))}
        </ol>,
      )
      continue
    }

    // Normal paragraph lines
    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^[-*_]{3,}$/.test(lines[i].trim()) &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i])
      i += 1
    }
    blocks.push(
      <p key={key++} style={{ margin: '5px 0', whiteSpace: 'pre-wrap' }}>
        {renderInline(paraLines.join('\n'), isLight)}
      </p>,
    )
  }

  return <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>{blocks}</div>
}
