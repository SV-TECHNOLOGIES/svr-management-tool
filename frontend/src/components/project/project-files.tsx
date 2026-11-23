"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Upload, Eye, Trash2, Loader2, X, Image as ImageIcon } from "lucide-react";
import {
  getProjectFiles,
  uploadProjectFile,
  getFileView,
  deleteProjectFile,
  errorMessage,
  FILE_ACCEPT,
  type ProjectFile,
  type ProjectFileKind,
  type FileView,
} from "@/lib/api";
import { fmtDate, inputCls, btnPrimary } from "@/components/workspace/ui";
import { cn } from "@/lib/utils";

export const KIND_LABEL: Record<ProjectFileKind, string> = {
  PROJECT_BRIEF: "Project brief",
  ASSIGNMENT_BRIEF: "Assignment brief",
  OTHER: "Other",
};

const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Shows a project document inside the portal (no download). */
export function FileViewer({ file, onClose }: { file: ProjectFile; onClose: () => void }) {
  const [view, setView] = useState<FileView | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getFileView(file.id).then(setView).catch((e) => setError(errorMessage(e, "Could not open the file")));
  }, [file.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-2 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={file.fileName}
      onClick={onClose}
    >
      <div className="bg-white rounded-2xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200">
          <FileText size={18} className="text-primary shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-slate-900 truncate">{file.fileName}</p>
            <p className="text-xs text-slate-500">{KIND_LABEL[file.kind]}</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100" aria-label="Close viewer">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 bg-slate-100 min-h-0">
          {error ? (
            <p className="p-6 text-sm text-rose-600">{error}</p>
          ) : !view ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
            </div>
          ) : view.viewer === "image" ? (
            <div className="h-full overflow-auto flex items-start justify-center p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={view.url} alt={view.fileName} className="max-w-full h-auto rounded-lg shadow" />
            </div>
          ) : view.viewer === "html" ? (
            <iframe
              title={view.fileName}
              sandbox=""
              className="w-full h-full bg-white"
              srcDoc={`<!doctype html><meta charset="utf-8"><style>body{font:15px/1.6 system-ui,sans-serif;color:#0f172a;max-width:820px;margin:0 auto;padding:32px 24px}table{border-collapse:collapse}td,th{border:1px solid #cbd5e1;padding:4px 8px}img{max-width:100%}</style>${view.html || ""}`}
            />
          ) : (
            <iframe title={view.fileName} src={view.url} className="w-full h-full bg-white" />
          )}
        </div>
      </div>
    </div>
  );
}

/** Upload, list and view a project's documents (project brief, assignment brief, ...). */
export function ProjectFiles({ projectId, onError, onChange }: { projectId: string; onError: (m: string) => void; onChange?: (files: ProjectFile[]) => void }) {
  const [files, setFiles] = useState<ProjectFile[] | null>(null);
  const [kind, setKind] = useState<ProjectFileKind>("PROJECT_BRIEF");
  const [progress, setProgress] = useState<number | null>(null);
  const [viewing, setViewing] = useState<ProjectFile | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const f = await getProjectFiles(projectId);
      setFiles(f);
      onChange?.(f);
    } catch (e) {
      setFiles([]);
      onError(errorMessage(e, "Failed to load files"));
    }
  }, [projectId, onError, onChange]);

  useEffect(() => {
    load();
  }, [load]);

  const upload = async (file: File) => {
    setProgress(0);
    try {
      await uploadProjectFile(projectId, file, kind, setProgress);
      await load();
    } catch (e) {
      onError(errorMessage(e, "Upload failed"));
    } finally {
      setProgress(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-bold text-slate-500">
          Document type
          <select className={cn(inputCls, "min-w-44")} value={kind} onChange={(e) => setKind(e.target.value as ProjectFileKind)} disabled={progress !== null}>
            {(Object.keys(KIND_LABEL) as ProjectFileKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <input
          ref={input}
          type="file"
          accept={FILE_ACCEPT}
          className="sr-only"
          id={`upload-${projectId}`}
          onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
        />
        <label htmlFor={`upload-${projectId}`} className={cn(btnPrimary, "cursor-pointer", progress !== null && "pointer-events-none opacity-60")}>
          {progress !== null ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
          {progress !== null ? `Uploading ${progress}%` : "Upload file"}
        </label>
        <span className="text-xs text-slate-400 pb-2.5">PDF, Word (.docx), text or image · up to 25 MB</span>
      </div>

      {files === null ? (
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
      ) : files.length ? (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-3 py-2.5">
              {f.viewer === "image" ? <ImageIcon size={18} className="text-slate-400 shrink-0" /> : <FileText size={18} className="text-slate-400 shrink-0" />}
              <button onClick={() => setViewing(f)} className="min-w-0 flex-1 text-left group">
                <p className="text-sm font-semibold text-slate-800 truncate group-hover:text-primary">{f.fileName}</p>
                <p className="text-xs text-slate-500">
                  <span
                    className={cn(
                      "font-semibold",
                      f.kind === "ASSIGNMENT_BRIEF" ? "text-amber-700" : f.kind === "PROJECT_BRIEF" ? "text-primary" : "text-slate-500"
                    )}
                  >
                    {KIND_LABEL[f.kind]}
                  </span>
                  {" · "}
                  {fmtSize(f.size)} · {fmtDate(f.createdAt)}
                  {f.uploadedBy && ` · ${f.uploadedBy}`}
                </p>
              </button>
              <button onClick={() => setViewing(f)} className="p-2 text-slate-400 hover:text-primary" aria-label={`View ${f.fileName}`} title="View">
                <Eye size={16} />
              </button>
              <button
                onClick={async () => {
                  if (!window.confirm(`Delete "${f.fileName}"?`)) return;
                  try {
                    await deleteProjectFile(f.id);
                    await load();
                  } catch (e) {
                    onError(errorMessage(e, "Failed to delete file"));
                  }
                }}
                className="p-2 text-slate-400 hover:text-rose-600"
                aria-label={`Delete ${f.fileName}`}
                title="Delete"
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-400">No documents yet. Upload the project brief and the assignment brief.</p>
      )}

      {viewing && <FileViewer file={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
