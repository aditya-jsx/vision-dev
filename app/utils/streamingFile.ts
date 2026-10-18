const CLOSE_TAG = "</visionAction>";

// The file the model is writing right now: the trailing <visionAction type="file"> in a
// partial stream that has no closing tag yet. Null when no file is mid-write.
// The path is returned as written by the model; callers must validate it (safePath).
export function parseStreamingFile(text: string): { path: string; content: string } | null {
  const start = text.lastIndexOf("<visionAction");
  if (start === -1 || text.includes(CLOSE_TAG, start)) return null;

  const match = text.slice(start).match(/^<visionAction\s+type="file"\s+filePath="([^"]*)">([\s\S]*)$/);
  if (!match) return null;

  // Hide a closing tag that has only partly arrived, e.g. "</visionAc".
  let content = match[2].trimStart();
  for (let i = Math.min(content.length, CLOSE_TAG.length - 1); i > 0; i--) {
    if (CLOSE_TAG.startsWith(content.slice(-i))) {
      content = content.slice(0, -i);
      break;
    }
  }
  return { path: match[1], content };
}
