import { NextResponse } from "next/server";

// Turns a Gemini SDK error into a response whose message tells the user what actually happened.
export function aiErrorResponse(e: unknown) {
  const status = (e as { status?: number })?.status;
  if (status === 429) {
    return NextResponse.json(
      { error: "AI usage limit reached for this API key. Try again later, or enable billing on the Gemini API key." },
      { status: 429 }
    );
  }
  if (status === 503) {
    return NextResponse.json(
      { error: "The AI model is overloaded right now. Please try again in a minute." },
      { status: 503 }
    );
  }
  return NextResponse.json({ error: "Failed to get a response from the AI model." }, { status: 500 });
}
