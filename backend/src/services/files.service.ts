import crypto from 'crypto';
import net from 'net';
import { ProjectFileKind } from '@prisma/client';
import { prisma } from '../utils/prisma';
import { badRequest, notFound, HttpError } from './errors';
import * as storage from './storage.service';

/**
 * Project documents (brief, assignment brief, ...) stored in S3.
 * Files are viewed inside the portal: PDFs, images and text via a short-lived
 * inline URL, Word documents converted to HTML on the server.
 */

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

const TYPES: Record<string, { ext: string[]; viewer: 'pdf' | 'image' | 'text' | 'html' }> = {
  'application/pdf': { ext: ['pdf'], viewer: 'pdf' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: ['docx'], viewer: 'html' },
  'text/plain': { ext: ['txt'], viewer: 'text' },
  'text/markdown': { ext: ['md'], viewer: 'text' },
  'image/png': { ext: ['png'], viewer: 'image' },
  'image/jpeg': { ext: ['jpg', 'jpeg'], viewer: 'image' },
  'image/webp': { ext: ['webp'], viewer: 'image' },
};
const ALLOWED = 'PDF, Word (.docx), text, PNG, JPG or WebP';

/** Content type from the declared type, falling back to the file extension. */
const resolveType = (fileName: string, declared?: string | null) => {
  const type = (declared || '').split(';')[0].trim().toLowerCase();
  if (TYPES[type]) return type;
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  const byExt = Object.entries(TYPES).find(([, v]) => v.ext.includes(ext));
  if (byExt) return byExt[0];
  throw badRequest(`Unsupported file type. Upload a ${ALLOWED} file.`);
};

export const parseKind = (k?: string | null): ProjectFileKind => {
  if (!k) return ProjectFileKind.PROJECT_BRIEF;
  const up = k.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (up === 'BRIEF' || up === 'PROJECT') return ProjectFileKind.PROJECT_BRIEF;
  if (up === 'ASSIGNMENT') return ProjectFileKind.ASSIGNMENT_BRIEF;
  if (!(Object.values(ProjectFileKind) as string[]).includes(up)) {
    throw badRequest(`kind must be one of ${Object.values(ProjectFileKind).join(', ')}`);
  }
  return up as ProjectFileKind;
};

const safeName = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(-120) || 'file';

const keyFor = (projectId: string, fileName: string) =>
  `projects/${projectId}/files/${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safeName(fileName)}`;

const fileRow = (f: {
  id: string;
  kind: ProjectFileKind;
  fileName: string;
  contentType: string;
  size: number;
  createdAt: Date;
  uploadedByAdmin?: { id: string; name: string } | null;
}) => ({
  id: f.id,
  kind: f.kind,
  fileName: f.fileName,
  contentType: f.contentType,
  size: f.size,
  viewer: TYPES[f.contentType]?.viewer || 'pdf',
  createdAt: f.createdAt,
  uploadedBy: f.uploadedByAdmin?.name || null,
});

const ensureProject = async (projectId: string) => {
  const p = await prisma.mscProject.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!p) throw notFound('Project not found');
};

export const listProjectFiles = async (projectId: string) => {
  const files = await prisma.projectFile.findMany({
    where: { mscProjectId: projectId },
    include: { uploadedByAdmin: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return files.map(fileRow);
};

/** Step 1 of a browser upload: a pre-signed URL the browser PUTs the file to. */
export const createUpload = async (projectId: string, input: { fileName?: string; contentType?: string; size?: number }) => {
  if (!input.fileName) throw badRequest('fileName is required');
  await ensureProject(projectId);
  const contentType = resolveType(input.fileName, input.contentType);
  if (input.size && input.size > MAX_FILE_BYTES) throw badRequest('File is larger than 25 MB');
  const key = keyFor(projectId, input.fileName);
  return { key, contentType, uploadUrl: await storage.presignUpload(key, contentType) };
};

/** Step 2: record the uploaded object once the browser has finished the PUT. */
export const completeUpload = async (
  projectId: string,
  input: { key?: string; fileName?: string; contentType?: string; kind?: string },
  adminId?: string | null
) => {
  if (!input.key || !input.fileName) throw badRequest('key and fileName are required');
  if (!input.key.startsWith(`projects/${projectId}/files/`)) throw badRequest('Invalid upload key');
  const head = await storage.headObject(input.key);
  if (!head) throw badRequest('Upload not found in storage — try uploading again');
  const size = Number(head.ContentLength || 0);
  if (size > MAX_FILE_BYTES) {
    await storage.deleteObject(input.key);
    throw badRequest('File is larger than 25 MB');
  }
  const f = await prisma.projectFile.create({
    data: {
      mscProjectId: projectId,
      kind: parseKind(input.kind),
      fileName: input.fileName,
      contentType: resolveType(input.fileName, input.contentType),
      size,
      s3Key: input.key,
      uploadedByAdminId: adminId || null,
    },
    include: { uploadedByAdmin: { select: { id: true, name: true } } },
  });
  return fileRow(f);
};

/** Store a file the server already has in memory (MCP uploads). */
export const saveBuffer = async (
  projectId: string,
  input: { fileName: string; contentType?: string | null; kind?: string; buffer: Buffer },
  adminId?: string | null
) => {
  await ensureProject(projectId);
  if (!input.buffer.length) throw badRequest('The file is empty');
  if (input.buffer.length > MAX_FILE_BYTES) throw badRequest('File is larger than 25 MB');
  const contentType = resolveType(input.fileName, input.contentType);
  const key = keyFor(projectId, input.fileName);
  await storage.putObject(key, input.buffer, contentType);
  const f = await prisma.projectFile.create({
    data: {
      mscProjectId: projectId,
      kind: parseKind(input.kind),
      fileName: input.fileName,
      contentType,
      size: input.buffer.length,
      s3Key: key,
      uploadedByAdminId: adminId || null,
    },
    include: { uploadedByAdmin: { select: { id: true, name: true } } },
  });
  return fileRow(f);
};

/** Google Drive / Docs share links → direct download links. */
const directDownloadUrl = (raw: string) => {
  const u = new URL(raw);
  const docId = u.pathname.match(/\/d\/([\w-]{10,})/)?.[1];
  if (u.hostname === 'docs.google.com' && docId) {
    if (u.pathname.startsWith('/document/')) return `https://docs.google.com/document/d/${docId}/export?format=pdf`;
    if (u.pathname.startsWith('/presentation/')) return `https://docs.google.com/presentation/d/${docId}/export/pdf`;
  }
  if (u.hostname === 'drive.google.com') {
    const id = docId || u.searchParams.get('id');
    if (id) return `https://drive.google.com/uc?export=download&id=${id}`;
  }
  return u.toString();
};

const isPrivateHost = (host: string) => {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal')) return true;
  if (net.isIPv4(h)) return /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
  if (net.isIPv6(h)) return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80');
  return false;
};

/** Fetch a publicly shared document (e.g. a Google Drive link) and store it. */
export const saveFromUrl = async (
  projectId: string,
  input: { url: string; fileName?: string; kind?: string },
  adminId?: string | null
) => {
  let url: URL;
  try {
    url = new URL(directDownloadUrl(input.url));
  } catch {
    throw badRequest('Invalid URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw badRequest('Only http(s) links are supported');
  if (isPrivateHost(url.hostname)) throw badRequest('That address is not allowed');

  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw badRequest(`Could not download the file (HTTP ${res.status}). Make sure the link is shared publicly.`);
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > MAX_FILE_BYTES) throw badRequest('File is larger than 25 MB');
  const buffer = Buffer.from(await res.arrayBuffer());
  const type = res.headers.get('content-type') || '';
  if (type.startsWith('text/html')) {
    throw badRequest('The link returned a web page, not a file. Share the file publicly ("Anyone with the link") and try again.');
  }
  const fromHeader = res.headers.get('content-disposition')?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1];
  const fileName =
    input.fileName || (fromHeader && decodeURIComponent(fromHeader)) || decodeURIComponent(url.pathname.split('/').pop() || '') || 'brief.pdf';
  return saveBuffer(projectId, { fileName, contentType: type, kind: input.kind, buffer }, adminId);
};

const getFile = async (id: string) => {
  const f = await prisma.projectFile.findUnique({ where: { id } });
  if (!f) throw notFound('File not found');
  return f;
};

/** How the portal should show the file: a short-lived inline URL, or converted HTML for Word files. */
export const getView = async (id: string) => {
  const f = await getFile(id);
  const viewer = TYPES[f.contentType]?.viewer || 'pdf';
  if (viewer === 'html') {
    const mammoth = (await import('mammoth')).default;
    const { value } = await mammoth.convertToHtml({ buffer: await storage.getObjectBuffer(f.s3Key) });
    return { id: f.id, fileName: f.fileName, contentType: f.contentType, viewer, html: value };
  }
  const expiresIn = 900;
  return {
    id: f.id,
    fileName: f.fileName,
    contentType: f.contentType,
    viewer,
    url: await storage.presignView(f.s3Key, f.fileName, f.contentType, expiresIn),
    expiresIn,
  };
};

export const deleteFile = async (id: string) => {
  const f = await getFile(id);
  await storage.deleteObject(f.s3Key);
  await prisma.projectFile.delete({ where: { id } });
  return { deleted: true };
};

const MAX_TEXT = 120_000;

/** Plain text of a document (cached), so the MCP client can read deadlines from a brief. */
export const getText = async (id: string) => {
  const f = await getFile(id);
  if (f.extractedText !== null) return { file: f, text: f.extractedText };
  if (TYPES[f.contentType]?.viewer === 'image') {
    throw new HttpError(422, `"${f.fileName}" is an image, so its text cannot be read. Upload the brief as a PDF or Word file.`);
  }
  const buffer = await storage.getObjectBuffer(f.s3Key);
  let text = '';
  if (f.contentType === 'application/pdf') {
    const { getDocumentProxy, extractText } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const out = await extractText(pdf, { mergePages: true });
    text = Array.isArray(out.text) ? out.text.join('\n\n') : out.text;
  } else if (TYPES[f.contentType]?.viewer === 'html') {
    const mammoth = (await import('mammoth')).default;
    text = (await mammoth.extractRawText({ buffer })).value;
  } else {
    text = buffer.toString('utf8');
  }
  text = text.replace(/\u0000/g, '').trim().slice(0, MAX_TEXT);
  await prisma.projectFile.update({ where: { id }, data: { extractedText: text } });
  return { file: f, text };
};
