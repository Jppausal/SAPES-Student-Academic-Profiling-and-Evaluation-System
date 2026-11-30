let message = '';

process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  message += chunk;
});

process.stdin.on('end', () => {
  const marker = 'Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>';
  const markerIndex = message.indexOf(marker);

  if (markerIndex >= 0) {
    let prefix = message.slice(0, markerIndex);
    while (prefix.endsWith('\\n')) prefix = prefix.slice(0, -2);
    message = `${prefix.trimEnd()}\n`;
  }

  process.stdout.write(message);
});
