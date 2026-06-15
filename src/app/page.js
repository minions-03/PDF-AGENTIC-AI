"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  UploadCloud,
  FileText,
  Send,
  Trash2,
  Sparkles,
  X,
  Eye,
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronRight
} from "lucide-react";

export default function Home() {
  // App States
  const [dragActive, setDragActive] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  
  const [activePdf, setActivePdf] = useState(null); // { fileName, pdfHash, pages, chunksCount }
  
  const [messages, setMessages] = useState([]); // { role: "user"|"assistant", text: string, sources?: Array, isStreaming?: boolean }
  const [inputQuestion, setInputQuestion] = useState("");
  const [isSending, setIsSending] = useState(false);
  
  const [selectedSources, setSelectedSources] = useState([]); // List of sources for current response
  const [highlightedSourceId, setHighlightedSourceId] = useState(null); // Source ID highlighted by user click
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);

  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const sourceRefs = useRef({});

  // Auto-scroll messages list
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Scroll source into view if highlighted
  useEffect(() => {
    if (highlightedSourceId !== null && sourceRefs.current[highlightedSourceId]) {
      sourceRefs.current[highlightedSourceId].scrollIntoView({
        behavior: "smooth",
        block: "nearest"
      });
    }
  }, [highlightedSourceId]);

  // File Upload Logic
  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      await processFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = async (e) => {
    if (e.target.files && e.target.files[0]) {
      await processFile(e.target.files[0]);
    }
  };

  const triggerFileInput = () => {
    fileInputRef.current.click();
  };

  const processFile = async (file) => {
    if (file.type !== "application/pdf") {
      setUploadError("Only PDF documents are supported.");
      return;
    }
    
    setUploadError("");
    setIsUploading(true);
    
    const formData = new FormData();
    formData.append("file", file);

    try {
      const response = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to process PDF.");
      }

      setActivePdf({
        fileName: data.fileName,
        pdfHash: data.pdfHash,
        pages: data.pages,
        chunksCount: data.chunksCount
      });
      
      // Reset Chat History on New PDF Upload
      setMessages([]);
      setSelectedSources([]);
      setHighlightedSourceId(null);
      setIsInspectorOpen(false);

    } catch (err) {
      console.error(err);
      setUploadError(err.message || "An error occurred while uploading the file.");
    } finally {
      setIsUploading(false);
    }
  };

  const removeActivePdf = () => {
    setActivePdf(null);
    setMessages([]);
    setSelectedSources([]);
    setHighlightedSourceId(null);
    setIsInspectorOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  // Chat/Send logic
  const handleSend = async (e) => {
    e.preventDefault();
    const question = inputQuestion.trim();
    if (!question || !activePdf || isSending) return;

    setInputQuestion("");
    setIsSending(true);

    // Add user message
    setMessages((prev) => [...prev, { role: "user", text: question }]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdfHash: activePdf.pdfHash,
          question: question
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || "Failed to generate answer.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      
      // Place initial empty streaming assistant message
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: "", sources: [], isStreaming: true }
      ]);

      let buffer = "";
      let fullAnswerText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const cleanLine = line.trim();
          if (!cleanLine.startsWith("data: ")) continue;

          try {
            const data = JSON.parse(cleanLine.slice(6));
            
            if (data.type === "sources") {
              // Update current response sources
              setSelectedSources(data.sources);
              setIsInspectorOpen(true);
              setMessages((prev) => {
                const updated = [...prev];
                const last = updated[updated.length - 1];
                if (last && last.role === "assistant") {
                  last.sources = data.sources;
                }
                return updated;
              });
            } else if (data.type === "text") {
              fullAnswerText += data.text;
              setMessages((prev) => {
                const updated = [...prev];
                const last = updated[updated.length - 1];
                if (last && last.role === "assistant") {
                  last.text = fullAnswerText;
                }
                return updated;
              });
            } else if (data.type === "error") {
              throw new Error(data.error);
            }
          } catch (e) {
            console.error("SSE parse error:", e);
          }
        }
      }

      // Mark streaming complete
      setMessages((prev) => {
        const updated = [...prev];
        const last = updated[updated.length - 1];
        if (last && last.role === "assistant") {
          last.isStreaming = false;
        }
        return updated;
      });

    } catch (err) {
      console.error(err);
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: `Error: ${err.message || "Failed to reach AI Agent."}`, sources: [] }
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleSourceClick = (sourceId) => {
    setHighlightedSourceId(sourceId);
    setIsInspectorOpen(true);
  };

  // Helper to render formatting and pills
  const renderMessageText = (text) => {
    if (!text) return null;
    const parts = text.split(/(\[SOURCE \d+\])/gi);
    return parts.map((part, index) => {
      const match = part.match(/\[SOURCE (\d+)\]/i);
      if (match) {
        const sourceId = parseInt(match[1], 10);
        return (
          <span
            key={index}
            className={`source-pill ${highlightedSourceId === sourceId ? "active" : ""}`}
            onClick={() => handleSourceClick(sourceId)}
          >
            [SOURCE {sourceId}]
          </span>
        );
      }
      return part;
    });
  };

  return (
    <div className="app-container">
      {/* Header */}
      <header className="app-header">
        <div className="brand-section">
          <div className="brand-icon">
            <Sparkles size={20} />
          </div>
          <div className="brand-title">
            <h1>PDF Agentic Intel</h1>
            <p>RAG semantic search & streaming chat</p>
          </div>
        </div>
        <div className="api-status">
          <div className="status-dot"></div>
          <span>Gemini AI Connected</span>
        </div>
      </header>

      {/* Main Grid */}
      <div className="workspace" style={{ gridTemplateColumns: activePdf && isInspectorOpen ? "var(--sidebar-width) 1fr var(--sidebar-width)" : "var(--sidebar-width) 1fr" }}>
        
        {/* Left Sidebar - PDF Operations */}
        <aside className="sidebar">
          {/* File Upload Panel */}
          <div className="panel">
            <h2 className="panel-title">
              <UploadCloud size={16} />
              PDF Document
            </h2>

            {!activePdf ? (
              <div 
                className={`dropzone ${dragActive ? "drag-active" : ""}`}
                onDragEnter={handleDrag}
                onDragOver={handleDrag}
                onDragLeave={handleDrag}
                onDrop={handleDrop}
                onClick={triggerFileInput}
              >
                <input 
                  type="file"
                  ref={fileInputRef}
                  style={{ display: "none" }}
                  accept=".pdf"
                  onChange={handleFileChange}
                  disabled={isUploading}
                />
                
                {isUploading ? (
                  <div className="loader-dots">
                    <span></span>
                    <span></span>
                    <span></span>
                  </div>
                ) : (
                  <>
                    <UploadCloud className="dropzone-icon" size={32} />
                    <p>Click or drag PDF here</p>
                    <span>Up to 10MB</span>
                  </>
                )}
              </div>
            ) : (
              <div>
                <div className="file-card">
                  <div className="file-icon">
                    <FileText size={20} />
                  </div>
                  <div className="file-details">
                    <div className="file-name" title={activePdf.fileName}>
                      {activePdf.fileName}
                    </div>
                    <div className="file-meta">
                      <span>{activePdf.pages} pages</span>
                      <span>•</span>
                      <span>{activePdf.chunksCount} chunks</span>
                    </div>
                  </div>
                  <button className="remove-btn" onClick={removeActivePdf} title="Clear document">
                    <Trash2 size={16} />
                  </button>
                </div>
                
                <div className="stats-grid">
                  <div className="stat-item">
                    <div className="stat-val">{activePdf.pages}</div>
                    <div className="stat-label">Pages</div>
                  </div>
                  <div className="stat-item">
                    <div className="stat-val">{activePdf.chunksCount}</div>
                    <div className="stat-label">Chunks</div>
                  </div>
                </div>
              </div>
            )}

            {uploadError && (
              <div style={{ marginTop: "12px", color: "var(--error)", fontSize: "0.8rem", display: "flex", gap: "6px", alignItems: "center" }}>
                <AlertCircle size={14} />
                <span>{uploadError}</span>
              </div>
            )}
          </div>

          {/* Quick Info / Guide */}
          <div className="panel" style={{ flex: 1 }}>
            <h2 className="panel-title">
              <Activity size={16} />
              How it works
            </h2>
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", fontSize: "0.8rem", color: "var(--text-secondary)", lineHeight: "1.4" }}>
              <div style={{ display: "flex", gap: "8px" }}>
                <ChevronRight size={14} style={{ color: "var(--primary)", flexShrink: 0, marginTop: "2px" }} />
                <p>Upload a text-searchable PDF file to digest its content locally.</p>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <ChevronRight size={14} style={{ color: "var(--primary)", flexShrink: 0, marginTop: "2px" }} />
                <p>It splits the text into semantic chunks and generates Google Gemini embeddings.</p>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <ChevronRight size={14} style={{ color: "var(--primary)", flexShrink: 0, marginTop: "2px" }} />
                <p>Asking a question retrieves chunks by cosine similarity and pipes them as context into Gemini.</p>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <ChevronRight size={14} style={{ color: "var(--primary)", flexShrink: 0, marginTop: "2px" }} />
                <p>Interactive inline citations let you read the exact source text matching the answers.</p>
              </div>
            </div>
          </div>
        </aside>

        {/* Middle Area - Chat Console */}
        <main className="panel chat-panel">
          <h2 className="panel-title">
            <Sparkles size={16} />
            AI Retrieval Agent
          </h2>
          
          <div className="chat-messages">
            {!activePdf ? (
              <div className="welcome-screen">
                <div className="welcome-logo">
                  <Sparkles size={36} />
                </div>
                <h3>Welcome to the PDF Agent</h3>
                <p>Upload a PDF document in the sidebar. Once parsed and indexed, ask any question to read semantically retrieved responses.</p>
              </div>
            ) : messages.length === 0 ? (
              <div className="welcome-screen">
                <div className="welcome-logo" style={{ color: "var(--success)", background: "var(--success-glow)" }}>
                  <FileText size={36} />
                </div>
                <h3>Document Indexed!</h3>
                <p>Ask anything about <strong>{activePdf.fileName}</strong> below, or click references in answers to inspect source material.</p>
              </div>
            ) : (
              messages.map((msg, i) => (
                <div key={i} className={`message-bubble ${msg.role === "user" ? "user" : "agent"}`}>
                  <div className={`avatar ${msg.role === "user" ? "user" : "agent"}`}>
                    {msg.role === "user" ? "U" : <Sparkles size={16} />}
                  </div>
                  <div className="message-content">
                    {msg.text ? (
                      renderMessageText(msg.text)
                    ) : msg.isStreaming ? (
                      <div className="loader-dots" style={{ justifyContent: "flex-start", padding: "4px 0" }}>
                        <span></span>
                        <span></span>
                        <span></span>
                      </div>
                    ) : (
                      <span style={{ color: "var(--text-muted)", fontStyle: "italic" }}>No response generated.</span>
                    )}
                  </div>
                </div>
              ))
            )}
            <div ref={messagesEndRef} />
          </div>

          <form onSubmit={handleSend} className="chat-input-container">
            <div className="chat-input-wrapper">
              <input
                type="text"
                className="chat-input"
                placeholder={activePdf ? "Ask something about the document..." : "Please upload a PDF first"}
                value={inputQuestion}
                onChange={(e) => setInputQuestion(e.target.value)}
                disabled={!activePdf || isSending}
              />
            </div>
            <button 
              type="submit" 
              className="send-btn" 
              disabled={!activePdf || !inputQuestion.trim() || isSending}
            >
              <Send size={18} />
            </button>
          </form>
        </main>

        {/* Right Sidebar - Dynamic Source Inspector */}
        {activePdf && isInspectorOpen && (
          <aside className="panel source-inspector">
            <div className="inspector-header">
              <h3>
                <Eye size={16} style={{ color: "var(--accent)" }} />
                Source Inspector
              </h3>
              <button 
                className="close-inspector-btn" 
                onClick={() => {
                  setIsInspectorOpen(false);
                  setHighlightedSourceId(null);
                }}
                title="Close panel"
              >
                <X size={16} />
              </button>
            </div>
            
            <div className="inspector-content">
              {selectedSources.length === 0 ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", color: "var(--text-muted)", fontSize: "0.8rem", textAlign: "center", padding: "20px" }}>
                  <Eye size={24} style={{ marginBottom: "8px" }} />
                  <p>Ask a question. Cited chunks will appear here for verification.</p>
                </div>
              ) : (
                selectedSources.map((src) => (
                  <div 
                    key={src.id}
                    ref={(el) => (sourceRefs.current[src.id] = el)}
                    className={`source-card ${highlightedSourceId === src.id ? "highlighted" : ""}`}
                  >
                    <div className="source-card-header">
                      <div className="source-number">
                        SOURCE {src.id}
                      </div>
                      <div className="source-score" title="Cosine Similarity Score">
                        <div className="source-score-dot"></div>
                        <span>{(src.score * 100).toFixed(1)}% match</span>
                      </div>
                    </div>
                    <div className="source-text">
                      {src.content}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}

      </div>
    </div>
  );
}
