import fs from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";

import { formatContext, retrieveRelevantChunks } from "../../../retriever.js";

const answerModel = process.env.ANSWER_MODEL || "gemini-2.5-flash";
const topK = Number.parseInt(process.env.TOP_K ?? "3", 10);
const maxOutputTokens = Number.parseInt(process.env.MAX_OUTPUT_TOKENS ?? "350", 10);
const requestTimeoutMs = Number.parseInt(process.env.REQUEST_TIMEOUT_MS ?? "30000", 10);

export async function POST(request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return Response.json(
        { error: "Missing GEMINI_API_KEY environment variable on the server." },
        { status: 500 }
      );
    }

    const { pdfHash, question } = await request.json();

    if (!pdfHash || !question) {
      return Response.json(
        { error: "Both 'pdfHash' and 'question' parameters are required." },
        { status: 400 }
      );
    }

    // Load indexed PDF from cache
    const cachePath = path.join(process.cwd(), ".cache", `${pdfHash}.json`);
    let index;
    try {
      const cachedData = await fs.readFile(cachePath, "utf8");
      index = JSON.parse(cachedData);
    } catch (err) {
      return Response.json(
        { error: "The requested PDF index was not found or is corrupted. Please re-upload the PDF." },
        { status: 404 }
      );
    }

    const ai = new GoogleGenAI({ apiKey });

    // Retrieve relevant chunks
    const relevantChunks = await retrieveRelevantChunks(ai, index, question, {
      topK,
      timeoutMs: requestTimeoutMs,
    });

    // Remove raw embeddings from chunks returned to client to save bandwidth
    const clientSources = relevantChunks.map(({ id, content, score }) => ({
      id,
      content,
      score,
    }));

    const context = formatContext(relevantChunks);
    const prompt = `PDF context:\n${context}\n\nQuestion: ${question}`;

    // Set up SSE streaming
    const encoder = new TextEncoder();
    const responseStream = new ReadableStream({
      async start(controller) {
        try {
          // 1. Send the source references metadata first
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: "sources", sources: clientSources })}\n\n`)
          );

          // 2. Call the Gemini API to stream the generated answer
          const stream = await ai.models.generateContentStream({
            model: answerModel,
            contents: prompt,
            config: {
              temperature: 0.2,
              maxOutputTokens,
              systemInstruction: [
                "You answer questions using only the provided PDF context.",
                "If the answer is not in the context, say you cannot find it in the PDF.",
                "Keep answers concise unless the user asks for detail.",
                "Give a clear answer and include source numbers like [SOURCE 2].",
                "Do not invent facts outside the PDF."
              ].join(" "),
            },
          });

          for await (const chunk of stream) {
            if (chunk.text) {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ type: "text", text: chunk.text })}\n\n`)
              );
            }
          }
        } catch (err) {
          console.error("Stream Error:", err);
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: "error", error: err.message })}\n\n`)
          );
        } finally {
          controller.close();
        }
      },
    });

    return new Response(responseStream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
      },
    });
  } catch (error) {
    console.error("Chat API Error:", error);
    return Response.json(
      { error: error.message || "An unexpected error occurred during the chat session." },
      { status: 500 }
    );
  }
}
