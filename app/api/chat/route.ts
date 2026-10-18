export const maxDuration = 300;
import { NextRequest } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { systemPrompt } from "@/app/prompts/defaultPrompt";
import { GEMINI_MODEL } from "@/app/utils/constants";
import { aiErrorResponse, requireSignedIn } from "@/app/utils/aiError";

const ai = new GoogleGenAI({});

// Streams the model's reply as plain text so the builder can write each file as soon as it is complete.
// Errors before the first byte (quota, overload) come back as JSON with a status code;
// an error mid-stream aborts the stream, and the client keeps the files it already received.
export async function POST(req: NextRequest) {
  const unauthorized = await requireSignedIn();
  if (unauthorized) return unauthorized;

  const { messages } = await req.json();

  let stream;
  try {
    stream = await ai.models.generateContentStream({
      model: GEMINI_MODEL,
      contents: messages,
      // Stop generating (and spending quota) if the user leaves the page.
      config: { systemInstruction: systemPrompt(), abortSignal: req.signal },
    });
  } catch (e) {
    console.error("Failed to get the response from the model", e);
    return aiErrorResponse(e);
  }

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of stream) {
          if (chunk.text) controller.enqueue(encoder.encode(chunk.text));
        }
        controller.close();
      } catch (e) {
        console.error("Model stream failed", e);
        controller.error(e);
      }
    },
  });

  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" },
  });
}
