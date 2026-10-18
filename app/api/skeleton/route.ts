export const maxDuration = 60;
import { BASE_PROMPT } from "@/app/prompts/defaultPrompt";
import { NODE_PROMPT } from "@/app/prompts/nodePrompt";
import { REACT_PROMPT } from "@/app/prompts/reactPrompt";
import { GoogleGenAI } from "@google/genai";
import { GEMINI_CLASSIFIER_MODEL } from "@/app/utils/constants";
import { NextRequest, NextResponse } from "next/server";
import { requireSignedIn } from "@/app/utils/aiError";

const ai = new GoogleGenAI({});

const CLASSIFIER_PROMPT =
  "Classify the user's project request. Answer 'node' only if it is primarily a backend: an API, server, CLI tool, bot or script. " +
  "Answer 'react' for anything with a user interface: websites, landing pages, dashboards, apps, games, tools. When unsure, answer 'react'. " +
  "Reply with exactly one word: react or node.";

// Used when the classifier model is unavailable, so a busy model never blocks a build.
const looksLikeBackend = (prompt: string) =>
  /\b(rest api|graphql|backend|server|cli|command[- ]line|bot|cron|webhook|script)\b/i.test(prompt) &&
  !/\b(website|landing|page|dashboard|ui|frontend|app)\b/i.test(prompt);

const projectContext = (template: string) =>
  `Here are all the files currently in the project. Build on them.\n\n${template}\n\nThese files also exist but are not shown:\n  - .gitignore\n  - package-lock.json\n`;

export async function POST(req: NextRequest) {
  const unauthorized = await requireSignedIn();
  if (unauthorized) return unauthorized;

  const { prompt } = await req.json();

  if (!prompt || typeof prompt !== "string") {
    return NextResponse.json({ error: "Prompt is required" }, { status: 400 });
  }

  let isNode: boolean;
  try {
    const response = await ai.models.generateContent({
      model: GEMINI_CLASSIFIER_MODEL,
      contents: prompt,
      config: { systemInstruction: CLASSIFIER_PROMPT, candidateCount: 1 },
    });
    isNode = !!response.text?.trim().toLowerCase().startsWith("node");
  } catch (e) {
    console.warn("Classifier unavailable, falling back to keyword match", e);
    isNode = looksLikeBackend(prompt);
  }

  const template = isNode ? NODE_PROMPT : REACT_PROMPT;
  return NextResponse.json({
    prompts: isNode ? [projectContext(template)] : [BASE_PROMPT, projectContext(template)],
    uiPrompt: [template],
  });
}
