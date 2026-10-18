import { useEffect, useRef } from "react";
import axios from "axios";
import { FileItem } from "../../lib/types";
import { flattenFiles } from "../../utils/fileTree";
import { ChatMessage, toSavedMessages } from "./useProjectChat";

// Saves the project's files and chat (debounced) whenever they change, once `enabled`.
// Covers AI generations, follow-up edits, chat messages and manual saves in the editor.
export function useAutosave(
  projectId: string | null,
  files: FileItem[],
  chatLog: ChatMessage[],
  enabled: boolean,
  onError: (message: string) => void
) {
  const lastSaved = useRef<string | null>(null);

  useEffect(() => {
    if (!projectId || !enabled) return;
    const snapshot = { files: flattenFiles(files), messages: toSavedMessages(chatLog) };
    const json = JSON.stringify(snapshot);
    if (json === lastSaved.current) return;

    const timer = setTimeout(async () => {
      try {
        await axios.put(`/api/projects/${projectId}`, snapshot);
        lastSaved.current = json;
      } catch {
        onError("Couldn't save your project files. Your latest changes may be lost on reload.");
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [projectId, files, chatLog, enabled, onError]);
}
