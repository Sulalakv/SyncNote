/**
 * Extract readable plain text from a Yjs XmlFragment ("default") used by TipTap.
 * Used only for derived search previews and server-side summaries; CRDT binary state remains authoritative.
 */
import * as Y from 'yjs';

function walkXml(node, chunks) {
  if (node instanceof Y.XmlText) {
    const str = node.toString();
    if (str) chunks.push(str);
    return;
  }
  if (node instanceof Y.XmlElement || node instanceof Y.XmlFragment) {
    const children = node.toArray();
    for (const child of children) {
      walkXml(child, chunks);
    }
    if (node instanceof Y.XmlElement) {
      const name = node.nodeName;
      if (['paragraph', 'heading', 'listItem', 'taskItem', 'blockquote', 'codeBlock'].includes(name)) {
        chunks.push('\n');
      }
    }
  }
}

export function extractPlainTextFromYDoc(doc, fragmentName = 'default', maxChars = 2000) {
  const fragment = doc.getXmlFragment(fragmentName);
  const chunks = [];
  walkXml(fragment, chunks);
  const text = chunks
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.slice(0, maxChars);
}
