import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";

import { chunkText } from "../../../chunk.js";
import { embedTexts } from "../../../embeddings.js";
import { parsePdfBuffer } from "../../../pdf.js";

const embeddingModel = process.env.EMBEDDING_MODEL || "gemini-embedding-001";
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

    const formData = await request.formData();
    const file = formData.get("file");

    if (!file || !(file instanceof File)) {
      return Response.json(
        { error: "No file was uploaded or file is invalid." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    
    // Create a deterministic hash based on the file content
    const pdfHash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16);
    const cacheDir = path.join(process.cwd(), ".cache");
    const cachePath = path.join(cacheDir, `${pdfHash}.json`);

    // Check if the file is already indexed in the cache
    try {
      const cachedData = await fs.readFile(cachePath, "utf8");
      const index = JSON.parse(cachedData);
      if (index.embeddingModel === embeddingModel) {
        return Response.json({
          success: true,
          cached: true,
          pdfHash,
          fileName: file.name,
          pages: index.pages,
          chunksCount: index.chunks.length,
        });
      }
    } catch {
      // Cache miss, continue to parse and index
    }

    // Parse PDF Text
    const { text, pages } = await parsePdfBuffer(buffer);

    // Split text into overlapping semantic chunks
    const chunks = chunkText(text);

    if (chunks.length === 0) {
      return Response.json(
        { error: "PDF parsed successfully but yielded 0 text chunks." },
        { status: 400 }
      );
    }

    // Generate embeddings for each chunk
    const ai = new GoogleGenAI({ apiKey });
    const embeddings = await embedTexts(
      ai,
      chunks.map((chunk) => chunk.content),
      embeddingModel,
      {
        taskType: "RETRIEVAL_DOCUMENT",
        timeoutMs: requestTimeoutMs,
      }
    );

    // Associate embeddings with their respective chunks
    const indexedChunks = chunks.map((chunk, i) => ({
      ...chunk,
      embedding: embeddings[i],
    }));

    const index = {
      fileName: file.name,
      pdfHash,
      pages,
      embeddingModel,
      createdAt: new Date().toISOString(),
      chunks: indexedChunks,
    };

    // Save index metadata file to cache
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(cachePath, JSON.stringify(index), "utf8");

    return Response.json({
      success: true,
      cached: false,
      pdfHash,
      fileName: file.name,
      pages,
      chunksCount: indexedChunks.length,
    });
  } catch (error) {
    console.error("Upload API Error:", error);
    return Response.json(
      { error: error.message || "An unexpected error occurred during processing." },
      { status: 500 }
    );
  }
}
