function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeHref(raw) {
  const trimmed = String(raw || '').trim();
  if (/^(https?:\/\/|mailto:|\/)/i.test(trimmed)) return trimmed;
  return '#';
}

export function renderMarkdownPreview(md) {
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

function formatInline(text) {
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

export function createMarkdownEditor({ initialValue = '', placeholder = 'Write description in Markdown...', onChange }) {
  const root = document.createElement('div');
  root.className = 'md-editor';

  const toolbar = document.createElement('div');
  toolbar.className = 'md-toolbar';

  const textarea = document.createElement('textarea');
  textarea.className = 'md-textarea';
  textarea.value = initialValue;
  textarea.placeholder = placeholder;

  const preview = document.createElement('div');
  preview.className = 'md-preview';
  preview.hidden = true;

  const sync = () => {
    if (typeof onChange === 'function') onChange(textarea.value);
    if (!preview.hidden) preview.innerHTML = renderMarkdownPreview(textarea.value);
  };

  const wrapSelection = (before, after = before, fallback = 'text') => {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const selected = textarea.value.slice(start, end) || fallback;
    textarea.setRangeText(`${before}${selected}${after}`, start, end, 'select');
    textarea.focus();
    sync();
  };

  const prefixLines = (prefix) => {
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? 0;
    const lineStart = textarea.value.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = textarea.value.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? textarea.value.length : lineEndIdx;
    const block = textarea.value.slice(lineStart, lineEnd);
    const updated = block
      .split('\n')
      .map((l) => (l.startsWith(prefix) ? l : `${prefix}${l}`))
      .join('\n');
    textarea.setRangeText(updated, lineStart, lineEnd, 'end');
    textarea.focus();
    sync();
  };

  const actions = [
    { label: 'H2', title: 'Heading', run: () => prefixLines('## ') },
    { label: 'B', title: 'Bold', run: () => wrapSelection('**', '**', 'bold') },
    { label: 'I', title: 'Italic', run: () => wrapSelection('*', '*', 'italic') },
    { label: 'S', title: 'Strikethrough', run: () => wrapSelection('~~', '~~', 'text') },
    { label: '• List', title: 'Bullet list', run: () => prefixLines('- ') },
    { label: 'Link', title: 'Insert link', run: () => {
      const url = window.prompt('URL (https://...)', 'https://');
      if (!url) return;
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? textarea.value.length;
      const label = textarea.value.slice(start, end) || 'link text';
      textarea.setRangeText(`[${label}](${url.trim()})`, start, end, 'select');
      textarea.focus();
      sync();
    }},
    { label: 'Quote', title: 'Blockquote', run: () => prefixLines('> ') },
    { label: 'Code', title: 'Inline code', run: () => wrapSelection('`', '`', 'code') },
  ];

  for (const act of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'md-btn';
    btn.textContent = act.label;
    btn.title = act.title;
    btn.onclick = act.run;
    toolbar.append(btn);
  }

  const previewBtn = document.createElement('button');
  previewBtn.type = 'button';
  previewBtn.className = 'md-btn';
  previewBtn.style.marginLeft = 'auto';
  previewBtn.textContent = 'Preview';
  previewBtn.onclick = () => {
    const showingPreview = preview.hidden;
    preview.hidden = !showingPreview;
    textarea.hidden = showingPreview;
    previewBtn.classList.toggle('is-active', showingPreview);
    if (showingPreview) preview.innerHTML = renderMarkdownPreview(textarea.value);
    else textarea.focus();
  };
  toolbar.append(previewBtn);

  textarea.oninput = sync;
  root.append(toolbar, textarea, preview);

  return {
    el: root,
    getValue: () => textarea.value,
    setValue: (v) => {
      textarea.value = v || '';
      if (!preview.hidden) preview.innerHTML = renderMarkdownPreview(textarea.value);
    },
  };
}
