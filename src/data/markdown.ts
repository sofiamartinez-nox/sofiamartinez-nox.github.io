function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeHref(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (/^(https?:\/\/|mailto:|\/)/i.test(trimmed)) return trimmed;
  return '#';
}

function formatInline(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const url = escapeHtml(safeHref(href));
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  return out;
}

export function renderMarkdown(md: string): string {
  const blocks = String(md || '').split(/\n{2,}/);
  return blocks
    .map((block) => {
      const b = block.trim();
      if (!b) return '';
      if (/^###\s+/.test(b)) return `<h3>${formatInline(b.replace(/^###\s+/, ''))}</h3>`;
      if (/^##\s+/.test(b)) return `<h2>${formatInline(b.replace(/^##\s+/, ''))}</h2>`;
      if (/^#\s+/.test(b)) return `<h1>${formatInline(b.replace(/^#\s+/, ''))}</h1>`;
      if (/^>\s?/.test(b)) {
        return `<blockquote>${formatInline(b.replace(/^>\s?/gm, ''))}</blockquote>`;
      }
      const lines = b.split('\n');
      if (lines.every((l) => /^[-*]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${formatInline(l.replace(/^[-*]\s+/, ''))}</li>`).join('')}</ul>`;
      }
      return `<p>${lines.map(formatInline).join('<br>')}</p>`;
    })
    .join('');
}
