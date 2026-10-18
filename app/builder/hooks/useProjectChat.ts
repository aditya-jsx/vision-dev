import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { Step, StepType } from "../../lib/types";
import { parseXml } from "../../utils/parseXml";

export type ChatMessage = {
  type: "user" | "ai";
  content: string;
  steps?: Step[];
};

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

// Gives the model the restored project as context for follow-up requests.
const filesContext = (files: SavedFiles) =>
  `Here are all the files currently in the project. Build on them.\n\n<visionArtifact id="project" title="Project Files">${Object.entries(
    files
  )
    .map(([path, code]) => `<visionAction type="file" filePath="${path}">${code}</visionAction>`)
    .join("")}</visionArtifact>`;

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
  const history = useRef<ApiMessage[]>([]);
  // React Strict Mode runs effects twice in development; load and generate only once.
  const started = useRef(false);
  // Blocks a second request while one is in flight (double clicks, Enter spam).
  const busy = useRef(false);

  const log = (msg: ChatMessage) => setChatLog((prev) => [...prev, msg]);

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
        const { description: prompt, files } = data.project as { description: string; files: SavedFiles | null };
        setProjectId(id);
        setChatLog([{ type: "user", content: prompt }]);

        if (files && Object.keys(files).length > 0) {
          log({ type: "ai", content: "Restored your saved project. Installing and starting it…", steps: addSteps(fileSteps(files)) });
          history.current = [userMessage(filesContext(files))];
          setIsRestored(true);
          setHasGenerated(true);
          return;
        }

        const { data: skeleton } = await axios.post("/api/skeleton", { prompt: prompt.trim() });
        const { prompts, uiPrompt } = skeleton;
        if (!prompts || !uiPrompt?.[0]) throw new Error("Invalid response from skeleton API.");

        log({ type: "ai", content: "Okay, I'll start with these files:", steps: addSteps(parseXml(uiPrompt[0])) });

        const messages = [...prompts, prompt].map(userMessage);
        const { data: chat } = await axios.post("/api/chat", { messages });
        if (!chat.output) throw new Error("Invalid response from detailed steps API.");

        log({ type: "ai", content: "Here are the next steps:", steps: addSteps(parseXml(chat.output)) });
        history.current = [...messages, { role: "model", parts: [{ text: chat.output }] }];
        setHasGenerated(true);
      } catch (e) {
        fail(e);
      } finally {
        busy.current = false;
        setIsLoading(false);
      }
    })();
  }, [addSteps, onError, fail]);

  const sendMessage = async (text: string) => {
    if (busy.current) return;
    busy.current = true;
    setIsLoading(true);
    log({ type: "user", content: text });
    const messages = [...history.current, userMessage(text)];

    try {
      const { data } = await axios.post("/api/chat", { messages });
      history.current = [...messages, { role: "model", parts: [{ text: data.output }] }];
      const steps = addSteps(parseXml(data.output));
      log(
        steps.length
          ? { type: "ai", content: "Here's what I'll do next:", steps }
          : { type: "ai", content: "I couldn't produce file changes for that. Try rephrasing or asking for a smaller change." }
      );
    } catch (e) {
      fail(e);
    } finally {
      busy.current = false;
      setIsLoading(false);
    }
  };

  return { projectId, chatLog, isLoading, hasGenerated, isRestored, sendMessage };
}
