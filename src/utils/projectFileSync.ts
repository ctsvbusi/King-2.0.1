import {
  fetchProjectSourceFile,
  fetchProjectSourceTree,
  type SourceAccessOptions,
  type SourceFileEntry,
} from './buildApi';
import { getPreview, extractHtmlTitle } from './previewStorage';
import type { AttachmentMeta, ProjectCategory, ProjectType } from '../types';

export interface ProjectFileMetadataSummary {
  sourceKind: 'server' | 'local' | 'none';
  sourceLabel: string;
  version?: number;
  totalFiles?: number;
  totalBytes?: number;
  hasSourceArchive: boolean;
  metadataFiles: string[];
  title?: string;
  subtitle?: string;
  description?: string;
  objectives?: string;
  features?: string[];
  techStack?: string[];
  type?: ProjectType;
  category?: ProjectCategory;
  codeSnippet?: string;
  codeSourcePath?: string;
  readmePath?: string;
  readmeContent?: string;
  localFile?: {
    fileName: string;
    mimeType: string;
    kind: string;
    content: string;
    isBinary: boolean;
  };
  error?: string;
}

const KNOWN_STACK_LABELS: Record<string, string> = {
  react: 'React',
  'react-dom': 'React',
  typescript: 'TypeScript',
  vite: 'Vite',
  tailwindcss: 'Tailwind CSS',
  '@tailwindcss/vite': 'Tailwind CSS',
  'lucide-react': 'Lucide React',
  next: 'Next.js',
  vue: 'Vue',
  svelte: 'Svelte',
  astro: 'Astro',
  'framer-motion': 'Framer Motion',
  motion: 'Motion',
  recharts: 'Recharts',
  three: 'Three.js',
  express: 'Express',
  firebase: 'Firebase',
  '@supabase/supabase-js': 'Supabase',
  zustand: 'Zustand',
  axios: 'Axios',
  zod: 'Zod',
  '@google/genai': 'Gemini API',
};

const ENTRY_CODE_CANDIDATES = [
  'src/App.tsx',
  'src/App.jsx',
  'src/app/page.tsx',
  'app/page.tsx',
  'src/main.tsx',
  'src/main.jsx',
  'index.html',
  'package.json',
];

function findFileInManifest(files: SourceFileEntry[], candidates: string[]): SourceFileEntry | null {
  for (const cand of candidates) {
    const lower = cand.toLowerCase();
    const match = files.find((f) => f.path.toLowerCase() === lower);
    if (match && !match.isBinary) return match;
  }
  return null;
}

function parseHtmlMetaDescription(html: string): string | undefined {
  const m1 = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["'][^>]*>/i);
  if (m1?.[1]?.trim()) return m1[1].trim();
  const m2 = html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["'][^>]*>/i);
  if (m2?.[1]?.trim()) return m2[1].trim();
  const og = html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["'][^>]*>/i);
  if (og?.[1]?.trim()) return og[1].trim();
  return undefined;
}

function cleanMarkdownInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .trim();
}

function parseReadme(md: string): {
  title?: string;
  description?: string;
  objectives?: string;
  features: string[];
} {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let title: string | undefined;
  const paragraphs: string[] = [];
  const objectiveLines: string[] = [];
  const features: string[] = [];

  let inCodeFence = false;
  let section: 'intro' | 'objectives' | 'features' | 'other' = 'intro';
  let currentPara: string[] = [];

  const flushPara = () => {
    if (currentPara.length === 0) return;
    const joined = cleanMarkdownInline(currentPara.join(' ')).replace(/\s+/g, ' ').trim();
    currentPara = [];
    if (!joined || joined.length < 10) return;
    if (section === 'objectives') {
      objectiveLines.push(joined);
    } else if (section === 'intro' && paragraphs.length < 2) {
      paragraphs.push(joined);
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('```')) {
      flushPara();
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    if (/^#\s+/.test(line) && !title) {
      flushPara();
      title = cleanMarkdownInline(line.replace(/^#\s+/, '')).slice(0, 100) || undefined;
      section = 'intro';
      continue;
    }

    if (/^#{1,6}\s+/.test(line)) {
      flushPara();
      const heading = line.replace(/^#{1,6}\s+/, '').toLowerCase();
      if (/objectif|goal|but|mission|vision/.test(heading)) {
        section = 'objectives';
      } else if (/fonctionnalit|feature|inclus|capacit|ce que|atout|module/.test(heading)) {
        section = 'features';
      } else if (/à propos|a propos|about|présentation|presentation|description|aperçu|overview/.test(heading)) {
        section = 'intro';
      } else {
        section = 'other';
      }
      continue;
    }

    if (!line) {
      flushPara();
      continue;
    }

    if (/^[-*+]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      flushPara();
      const item = cleanMarkdownInline(line.replace(/^[-*+]\s+|^\d+\.\s+/, '')).slice(0, 140);
      if (item && (section === 'features' || (section === 'intro' && features.length < 6))) {
        if (!features.includes(item) && features.length < 8) {
          features.push(item);
        }
      } else if (item && section === 'objectives' && objectiveLines.length < 3) {
        objectiveLines.push(item);
      }
      continue;
    }

    if (line.startsWith('>') || line.startsWith('|') || line.startsWith('![')) {
      flushPara();
      continue;
    }

    currentPara.push(line);
  }
  flushPara();

  return {
    title,
    description: paragraphs.join('\n\n').slice(0, 1200) || undefined,
    objectives: objectiveLines.join(' ').slice(0, 600) || undefined,
    features,
  };
}

function extractStackFromPackageJson(pkg: Record<string, unknown>): string[] {
  const deps = {
    ...((typeof pkg.devDependencies === 'object' && pkg.devDependencies) || {}),
    ...((typeof pkg.dependencies === 'object' && pkg.dependencies) || {}),
  } as Record<string, unknown>;

  const stack = new Set<string>();
  for (const [dep, label] of Object.entries(KNOWN_STACK_LABELS)) {
    if (dep in deps) stack.add(label);
  }
  return Array.from(stack).slice(0, 8);
}

function sanitizePackageName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  const trimmed = name.trim();
  if (!trimmed || /^(react-example|vite-project|app|project|my-app)$/i.test(trimmed)) {
    return undefined;
  }
  return trimmed.replace(/[-_]+/g, ' ').trim();
}

export async function loadProjectFileMetadata(params: {
  projectId?: string;
  buildId?: string;
  importedFile?: AttachmentMeta;
  accessOptions?: SourceAccessOptions;
}): Promise<ProjectFileMetadataSummary> {
  const { projectId, buildId, importedFile, accessOptions } = params;

  // 1) Prefer real server source archive (ZIP uploaded & extracted on backend)
  if (projectId) {
    try {
      const effectiveAccess: SourceAccessOptions = {
        buildId: buildId ?? accessOptions?.buildId,
        userRole: accessOptions?.userRole ?? 'admin',
        userId: accessOptions?.userId,
      };
      const manifest = await fetchProjectSourceTree(projectId, effectiveAccess);
      const files = manifest.files ?? [];
      const metadataFiles: string[] = [];

      const pkgEntry = findFileInManifest(files, ['package.json']);
      const metaEntry = findFileInManifest(files, ['metadata.json']);
      const readmeEntry = findFileInManifest(files, ['README.md', 'readme.md', 'README.txt', 'docs/README.md']);
      const htmlEntry = findFileInManifest(files, ['index.html', 'public/index.html']);
      const codeEntry = findFileInManifest(files, ENTRY_CODE_CANDIDATES) ?? files.find((f) => !f.isBinary) ?? null;

      const [pkgRes, metaRes, readmeRes, htmlRes, codeRes] = await Promise.all([
        pkgEntry ? fetchProjectSourceFile(projectId, pkgEntry.path, effectiveAccess).catch(() => null) : Promise.resolve(null),
        metaEntry ? fetchProjectSourceFile(projectId, metaEntry.path, effectiveAccess).catch(() => null) : Promise.resolve(null),
        readmeEntry ? fetchProjectSourceFile(projectId, readmeEntry.path, effectiveAccess).catch(() => null) : Promise.resolve(null),
        htmlEntry ? fetchProjectSourceFile(projectId, htmlEntry.path, effectiveAccess).catch(() => null) : Promise.resolve(null),
        codeEntry ? fetchProjectSourceFile(projectId, codeEntry.path, effectiveAccess).catch(() => null) : Promise.resolve(null),
      ]);

      let pkgTitle: string | undefined;
      let pkgDesc: string | undefined;
      let techStack: string[] = [];
      if (pkgRes?.content && pkgEntry) {
        metadataFiles.push(pkgEntry.path);
        try {
          const parsed = JSON.parse(pkgRes.content) as Record<string, unknown>;
          pkgTitle = sanitizePackageName(parsed.name);
          if (typeof parsed.description === 'string' && parsed.description.trim()) {
            pkgDesc = parsed.description.trim();
          }
          techStack = extractStackFromPackageJson(parsed);
        } catch {
          // ignore malformed package.json
        }
      }

      let metaTitle: string | undefined;
      let metaDesc: string | undefined;
      if (metaRes?.content && metaEntry) {
        metadataFiles.push(metaEntry.path);
        try {
          const parsed = JSON.parse(metaRes.content) as Record<string, unknown>;
          if (typeof parsed.name === 'string' && parsed.name.trim()) {
            metaTitle = parsed.name.trim();
          }
          if (typeof parsed.description === 'string' && parsed.description.trim()) {
            metaDesc = parsed.description.trim();
          }
        } catch {
          // ignore malformed metadata.json
        }
      }

      let htmlTitle: string | undefined;
      let htmlDesc: string | undefined;
      if (htmlRes?.content && htmlEntry) {
        metadataFiles.push(htmlEntry.path);
        const extracted = extractHtmlTitle(htmlRes.content);
        if (extracted && !/^vite\s*\+\s*react/i.test(extracted) && !/^my google ai studio app$/i.test(extracted)) {
          htmlTitle = extracted;
        }
        htmlDesc = parseHtmlMetaDescription(htmlRes.content);
      }

      let readmeParsed: ReturnType<typeof parseReadme> | null = null;
      if (readmeRes?.content && readmeEntry) {
        metadataFiles.push(readmeEntry.path);
        readmeParsed = parseReadme(readmeRes.content);
      }

      const resolvedTitle = metaTitle || htmlTitle || pkgTitle || readmeParsed?.title;
      const resolvedDesc = metaDesc || pkgDesc || htmlDesc || readmeParsed?.description;
      const resolvedSubtitle =
        techStack.length > 0
          ? `${techStack.slice(0, 3).join(' · ')}`
          : manifest.totalFiles > 0
            ? `${manifest.totalFiles} fichiers sources`
            : undefined;

      return {
        sourceKind: 'server',
        sourceLabel: `Archive source v${manifest.version} · ${manifest.totalFiles} fichiers`,
        version: manifest.version,
        totalFiles: manifest.totalFiles,
        totalBytes: manifest.totalBytes,
        hasSourceArchive: manifest.hasSourceArchive,
        metadataFiles,
        title: resolvedTitle,
        subtitle: resolvedSubtitle,
        description: resolvedDesc,
        objectives: readmeParsed?.objectives,
        features: readmeParsed?.features && readmeParsed.features.length > 0 ? readmeParsed.features : undefined,
        techStack: techStack.length > 0 ? techStack : undefined,
        codeSnippet: codeRes?.content ? codeRes.content.slice(0, 12000) : undefined,
        codeSourcePath: codeRes && codeEntry ? codeEntry.path : undefined,
        readmePath: readmeRes?.content && readmeEntry ? readmeEntry.path : undefined,
        readmeContent: readmeRes?.content ?? undefined,
      };
    } catch {
      // Fall through to local imported file if no server source archive exists for this project
    }
  }

  // 2) Local imported single file stored in IndexedDB / localStorage fallback
  if (importedFile?.id) {
    const stored = await getPreview(importedFile.id).catch(() => null);
    if (stored) {
      const ext = stored.fileName.split('.').pop()?.toLowerCase() ?? '';
      const rawText = stored.sourceCode ?? stored.content ?? '';
      const isBinary = stored.kind === 'image' || stored.kind === 'pdf';

      if (ext === 'json' && rawText) {
        try {
          const parsed = JSON.parse(rawText) as Record<string, unknown>;
          const features = Array.isArray(parsed.features)
            ? parsed.features.filter((f): f is string => typeof f === 'string' && Boolean(f.trim()))
            : undefined;
          const techStack = Array.isArray(parsed.techStack)
            ? parsed.techStack.filter((t): t is string => typeof t === 'string' && Boolean(t.trim()))
            : extractStackFromPackageJson(parsed);
          return {
            sourceKind: 'local',
            sourceLabel: `Fichier local · ${stored.fileName}`,
            hasSourceArchive: false,
            metadataFiles: [stored.fileName],
            title:
              (typeof parsed.title === 'string' && parsed.title.trim()) ||
              sanitizePackageName(parsed.name) ||
              undefined,
            subtitle: typeof parsed.subtitle === 'string' && parsed.subtitle.trim() ? parsed.subtitle.trim() : undefined,
            description:
              typeof parsed.description === 'string' && parsed.description.trim()
                ? parsed.description.trim()
                : undefined,
            objectives:
              typeof parsed.objectives === 'string' && parsed.objectives.trim()
                ? parsed.objectives.trim()
                : undefined,
            features: features && features.length > 0 ? features : undefined,
            techStack: techStack && techStack.length > 0 ? techStack : undefined,
            type:
              parsed.type === 'application' || parsed.type === 'website'
                ? parsed.type
                : undefined,
            codeSnippet:
              typeof parsed.codeSnippet === 'string' && parsed.codeSnippet.trim()
                ? parsed.codeSnippet.slice(0, 12000)
                : rawText.slice(0, 12000),
            codeSourcePath: stored.fileName,
            localFile: {
              fileName: stored.fileName,
              mimeType: stored.mimeType,
              kind: stored.kind,
              content: rawText,
              isBinary: false,
            },
          };
        } catch {
          // continue as plain text
        }
      }

      if ((ext === 'html' || ext === 'htm') && rawText) {
        const htmlTitle = extractHtmlTitle(rawText) ?? undefined;
        const htmlDesc = parseHtmlMetaDescription(rawText);
        return {
          sourceKind: 'local',
          sourceLabel: `Fichier local · ${stored.fileName}`,
          hasSourceArchive: false,
          metadataFiles: [stored.fileName],
          title: htmlTitle,
          description: htmlDesc,
          codeSnippet: rawText.slice(0, 12000),
          codeSourcePath: stored.fileName,
          localFile: {
            fileName: stored.fileName,
            mimeType: stored.mimeType,
            kind: stored.kind,
            content: rawText,
            isBinary: false,
          },
        };
      }

      if ((ext === 'md' || ext === 'txt') && rawText) {
        const parsed = parseReadme(rawText);
        return {
          sourceKind: 'local',
          sourceLabel: `Fichier local · ${stored.fileName}`,
          hasSourceArchive: false,
          metadataFiles: [stored.fileName],
          title: parsed.title,
          description: parsed.description || rawText.slice(0, 1200),
          objectives: parsed.objectives,
          features: parsed.features.length > 0 ? parsed.features : undefined,
          readmePath: stored.fileName,
          readmeContent: rawText,
          localFile: {
            fileName: stored.fileName,
            mimeType: stored.mimeType,
            kind: stored.kind,
            content: rawText,
            isBinary: false,
          },
        };
      }

      return {
        sourceKind: 'local',
        sourceLabel: `Fichier local · ${stored.fileName}`,
        hasSourceArchive: false,
        metadataFiles: isBinary ? [] : [stored.fileName],
        codeSnippet: isBinary ? undefined : rawText.slice(0, 12000),
        codeSourcePath: isBinary ? undefined : stored.fileName,
        localFile: {
          fileName: stored.fileName,
          mimeType: stored.mimeType,
          kind: stored.kind,
          content: isBinary ? '' : rawText,
          isBinary,
        },
      };
    }
  }

  return {
    sourceKind: 'none',
    sourceLabel: 'Aucun fichier lié',
    hasSourceArchive: false,
    metadataFiles: [],
  };
}
