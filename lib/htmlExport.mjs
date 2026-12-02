export function buildHtmlExport(source, format = 'html', mode = 'general') {
  if (format !== 'html' && format !== 'txt') {
    throw new TypeError('Expected an HTML or TXT export format');
  }

  return {
    filename: `${mode === 'newsletter' ? 'newsletter' : 'document'}.${format}`,
    type: format === 'html' ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8',
    text: source,
  };
}

export function downloadHtmlExport(source, format, mode) {
  const { filename, type, text } = buildHtmlExport(source, format, mode);
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
