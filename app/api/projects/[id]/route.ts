import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "../../auth/[...nextauth]/route";
import { prisma } from "@/app/lib/prisma";
import { safePath } from "@/app/utils/safePath";

const MAX_FILES_BYTES = 5 * 1024 * 1024;
const MAX_MESSAGES = 500;
const MAX_MESSAGE_CHARS = 20_000;

type SavedMessage = { type: "user" | "ai"; content: string; files: string[] };

// Returns the cleaned chat history, or null if it is malformed.
function cleanMessages(messages: unknown): SavedMessage[] | null {
  if (!Array.isArray(messages) || messages.length > MAX_MESSAGES) return null;
  const clean: SavedMessage[] = [];
  for (const m of messages) {
    if (!m || (m.type !== "user" && m.type !== "ai") || typeof m.content !== "string") return null;
    const files = Array.isArray(m.files) ? m.files.map((f: unknown) => (typeof f === "string" ? safePath(f) : null)) : [];
    if (files.includes(null)) return null;
    clean.push({ type: m.type, content: m.content.slice(0, MAX_MESSAGE_CHARS), files });
  }
  return clean;
}

type Params = { params: Promise<{ id: string }> };

// Returns the project only if it belongs to the signed-in user.
async function findOwnedProject(id: string) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const project = await prisma.project.findFirst({
    where: { id, user: { email: session.user.email } },
  });
  if (!project) return { error: NextResponse.json({ error: "Project not found" }, { status: 404 }) };

  return { project };
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { project, error } = await findOwnedProject((await params).id);
  if (error) return error;
  return NextResponse.json({ project });
}

// Replaces the project's saved files ({ [path]: content }) and chat history.
export async function PUT(req: NextRequest, { params }: Params) {
  const { project, error } = await findOwnedProject((await params).id);
  if (error) return error;

  const { files, messages } = await req.json();
  if (!files || typeof files !== "object" || Array.isArray(files)) {
    return NextResponse.json({ error: "files must be an object of path to content" }, { status: 400 });
  }

  const clean: Record<string, string> = {};
  for (const [rawPath, content] of Object.entries(files)) {
    const path = safePath(rawPath);
    if (!path || typeof content !== "string") {
      return NextResponse.json({ error: `Invalid file entry: ${rawPath}` }, { status: 400 });
    }
    clean[path] = content;
  }
  if (JSON.stringify(clean).length > MAX_FILES_BYTES) {
    return NextResponse.json({ error: "Project is too large to save" }, { status: 413 });
  }

  const cleanChat = messages === undefined ? undefined : cleanMessages(messages);
  if (cleanChat === null) {
    return NextResponse.json({ error: "messages must be a list of { type, content, files }" }, { status: 400 });
  }

  await prisma.project.update({ where: { id: project.id }, data: { files: clean, messages: cleanChat } });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { project, error } = await findOwnedProject((await params).id);
  if (error) return error;

  await prisma.project.delete({ where: { id: project.id } });
  return NextResponse.json({ ok: true });
}
