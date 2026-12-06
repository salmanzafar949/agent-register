import { Marked } from 'marked'
import sanitizeHtml from 'sanitize-html'

// Register files are written by agents and may quote anything, so the rendered HTML
// keeps only plain formatting: no scripts, styles, images, forms or event handlers.
const ALLOWED: sanitizeHtml.IOptions = {
  allowedTags: [...sanitizeHtml.defaults.allowedTags, 'h1', 'h2', 'del'],
  allowedAttributes: { a: ['href'], code: ['class'], th: ['align'], td: ['align'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
}

const clean = (html: string): string => sanitizeHtml(html, ALLOWED)

// Markdown passes a block of raw HTML through with the text around it unparsed, so a
// link written after a <script> tag would stay on the page as literal text. The block
// is cleaned first and what is left is read as markdown text.
const md: Marked = new Marked({
  renderer: {
    html({ text, block }) {
      if (!block) return text
      const rest = clean(text).trim()
      return rest ? `<p>${md.parseInline(rest, { async: false })}</p>\n` : ''
    },
  },
})

/** Markdown as sanitised HTML. */
export function renderMarkdown(source: string): string {
  return clean(md.parse(source, { async: false }))
}
