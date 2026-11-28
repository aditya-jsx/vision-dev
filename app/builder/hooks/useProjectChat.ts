import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { Step, StepType } from "../../lib/types";
import { parseXml } from "../../utils/parseXml";
import { parseStreamingFile } from "../../utils/streamingFile";
import { safePath } from "../../utils/safePath";

export type LiveFile = { path: string; content: string };

export type ChatMessage = {
  type: "user" | "ai";
  content: string;
  steps?: Step[];
  // Shown but never saved, e.g. the "Restored your project" notice added on every reopen.
  transient?: boolean;
};

// How a chat message is stored with the project (file contents live in Project.files).
export type SavedMessage = { type: "user" | "ai"; content: string; files: string[] };

export const toSavedMessages = (chatLog: ChatMessage[]): SavedMessage[] =>
  chatLog
    .filter((m) => !m.transient)
    .map((m) => ({
      type: m.type,
      content: m.content,
      files: (m.steps ?? []).flatMap((s) => (s.type === StepType.CreateFile && s.path ? [s.path] : [])),
    }));

// Rebuilds saved messages for display; their files are shown as already written.
const fromSavedMessages = (saved: SavedMessage[]): ChatMessage[] =>
  saved.map((m, i) => ({
    type: m.type,
    content: m.content,
    steps: m.files.map((path, j) => ({
      id: -(i * 10_000 + j + 1), // negative: never collides with live step ids
      title: `Create ${path}`,
      description: "",
      type: StepType.CreateFile,
      status: "completed" as const,
      path,
    })),
  }));

type ApiMessage = {
  role: "user" | "model";
  parts: Array<{ text: string }>;
};

type SavedFiles = Record<string, string>;

const userMessage = (text: string): ApiMessage => ({ role: "user", parts: [{ text }] });
const errorMessage = (e: unknown) =>
  (axios.isAxiosError(e) && e.response?.data?.error) || (e instanceof Error ? e.message : "An unknown error occurred.");

const fileSteps = (files: SavedFiles): Step[] =>
  Object.entries(files).map(([path, code], i) => ({
    id: i,
    title: `Create ${path}`,
    description: "",
    type: StepType.CreateFile,
    status: "pending",
    code,
    path,
  }));

const NO_CHANGES = "I couldn't produce file changes for that. Try rephrasing or asking for a smaller change.";
const CUT_OFF = "The AI stopped before finishing, so some files are missing. Files written so far were kept. Ask me to continue, or try a smaller request.";

// A reply that opened an artifact but never closed it was cut off (server time limit or output limit).
const isCutOff = (output: string) => output.includes("<visionArtifact") && !output.includes("</visionArtifact>");

// POSTs to the streaming /api/chat and calls onText with the full text received so far.
async function streamChat(messages: ApiMessage[], onText: (text: string) => void): Promise<string> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      onText(text);
    }
  } catch {
    throw new Error("The AI response was interrupted. Files written so far were kept.");
  }
  return text;
}

// Gives the model the restored project, and what the user asked for so far, as context for follow-ups.
const restoredContext = (files: SavedFiles, saved: SavedMessage[]) => {
  const requests = saved.filter((m) => m.type === "user").map((m, i) => `${i + 1}. ${m.content}`);
  return (
    (requests.length ? `Requests made in this project so far, oldest first:\n${requests.join("\n")}\n\n` : "") +
    `Here are all the files currently in the project. Build on them.\n\n<visionArtifact id="project" title="Project Files">${Object.entries(
      files
    )
      .map(([path, code]) => `<visionAction type="file" filePath="${path}">${code}</visionAction>`)
      .join("")}</visionArtifact>`
  );
};

// Loads the project from /builder?id=… . Saved projects are restored from their files
// with no AI call; new ones are generated once via /api/skeleton and /api/chat.
// Follow-up messages turn into new steps.
export function useProjectChat(addSteps: (steps: Step[]) => Step[], onError: (message: string | null) => void) {
  const [chatLog, setChatLog] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  // True once the project has real generated files (restored or freshly generated), i.e. worth saving.
  const [hasGenerated, setHasGenerated] = useState(false);
  const [isRestored, setIsRestored] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  // The file the model is writing right now, while a reply streams in.
  const [liveFile, setLiveFile] = useState<LiveFile | null>(null);
  const history = useRef<ApiMessage[]>([]);
  // React Strict Mode runs effects twice in development; load and generate only once.
  const started = useRef(false);
  // Blocks a second request while one is in flight (double clicks, Enter spam).
  const busy = useRef(false);

  const log = (msg: ChatMessage) => setChatLog((prev) => [...prev, msg]);

  // Streams a reply, writing each file as soon as its closing tag arrives. The AI chat
  // message it creates (always the last one, since requests never overlap) fills in live.
  const streamSteps = useCallback(
    async (messages: ApiMessage[], doneMessage: string) => {
      const updateLast = (patch: (m: ChatMessage) => ChatMessage) =>
        setChatLog((prev) => [...prev.slice(0, -1), patch(prev[prev.length - 1])]);

      setChatLog((prev) => [...prev, { type: "ai", content: "Writing files…", steps: [] }]);
      let applied = 0;
      let fileCount = 0;
      try {
        const output = await streamChat(messages, (text) => {
          const partial = parseStreamingFile(text);
          const path = partial && safePath(partial.path);
          setLiveFile(path ? { path, content: partial.content } : null);

          const parsed = parseXml(text);
          if (parsed.length <= applied) return;
          const added = addSteps(parsed.slice(applied));
          applied = parsed.length;
          fileCount += added.filter((s) => s.type === StepType.CreateFile).length;
          updateLast((m) => ({ ...m, steps: [...(m.steps ?? []), ...added] }));
        });
        const cutOff = isCutOff(output);
        updateLast((m) => ({ ...m, content: cutOff ? CUT_OFF : fileCount ? doneMessage : NO_CHANGES }));
        if (cutOff) onError(CUT_OFF);
        return { output, fileCount };
      } catch (e) {
        updateLast((m) => ({ ...m, content: fileCount ? "Stopped early. Files written so far were kept:" : "Couldn't generate files." }));
        throw e;
      } finally {
        setLiveFile(null);
      }
    },
    [addSteps, onError]
  );

  const fail = useCallback(
    (e: unknown) => {
      const message = errorMessage(e);
      onError(message);
      setChatLog((prev) => [...prev, { type: "ai", content: `An error occurred: ${message}` }]);
    },
    [onError]
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) {
      onError("No project selected. Open a project from the dashboard.");
      return;
    }

    (async () => {
      busy.current = true;
      setIsLoading(true);
      onError(null);

      try {
        const { data } = await axios.get(`/api/projects/${id}`);
        const { description: prompt, files, messages: savedMessages } = data.project as {
          description: string;
          files: SavedFiles | null;
          messages: SavedMessage[] | null;
        };
        const saved = savedMessages?.length ? savedMessages : [{ type: "user" as const, content: prompt, files: [] }];
        setProjectId(id);
        setChatLog(fromSavedMessages(saved));

        if (files && Object.keys(files).length > 0) {
          log({
            type: "ai",
            content: "Restored your saved project. Installing and starting it…",
            steps: addSteps(fileSteps(files)),
            transient: true,
          });
          history.current = [userMessage(restoredContext(files, saved))];
          setIsRestored(true);
          setHasGenerated(true);
          return;
        }

        const { data: skeleton } = await axios.post("/api/skeleton", { prompt: prompt.trim() });
        const { prompts, uiPrompt } = skeleton;
        if (!prompts || !uiPrompt?.[0]) throw new Error("Invalid response from skeleton API.");

        log({ type: "ai", content: "Okay, I'll start with these files:", steps: addSteps(parseXml(uiPrompt[0])) });

        const messages = [...prompts, prompt].map(userMessage);
        const { output, fileCount } = await streamSteps(messages, "Here's your project:");
        if (!fileCount) throw new Error("The AI didn't return any files. Please try again.");

        history.current = [...messages, { role: "model", parts: [{ text: output }] }];
        setHasGenerated(true);
      } catch (e) {
        fail(e);
      } finally {
        busy.current = false;
        setIsLoading(false);
      }
    })();
  }, [addSteps, onError, fail, streamSteps]);

  const sendMessage = async (text: string) => {
    if (busy.current) return;
    busy.current = true;
    setIsLoading(true);
    log({ type: "user", content: text });
    const messages = [...history.current, userMessage(text)];

    try {
      const { output } = await streamSteps(messages, "Done. Here's what changed:");
      history.current = [...messages, { role: "model", parts: [{ text: output }] }];
    } catch (e) {
      fail(e);
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
  };

  return { projectId, chatLog, isLoading, hasGenerated, isRestored, liveFile, sendMessage };
}
