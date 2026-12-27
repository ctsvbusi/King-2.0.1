import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings2,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  BuildApiError,
  downloadProjectSourceArchive,
  fetchProjectSourceFile,
  fetchProjectSourceRawBlob,
  fetchProjectSourceTree,
  type SourceAccessOptions,
  type SourceFileContent,
  type SourceFileEntry,
  type SourceTreeManifest,
} from '../utils/buildApi';
import { formatBytes } from '../utils/formatters';

interface SourceCodeExplorerProps {
  projectId: string;
  projectTitle: string;
  buildId?: string;
  hasSourceArchive?: boolean;
  allowDownload?: boolean;
  fallbackSnippet?: string;
  accessOptions?: SourceAccessOptions;
}

interface TreeNode {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  file?: SourceFileEntry;
  children: TreeNode[];
}

const IMAGE_PREVIEW_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.ico']);
const LINE_WINDOW_STEP = 1500;

function normalizeExt(ext: string): string {
  const e = (ext || '').trim().toLowerCase();
  if (!e) return '';
  return e.startsWith('.') ? e : `.${e}`;
}

function buildFileTree(files: SourceFileEntry[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', kind: 'folder', children: [] };
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    let cursor = root;
    let accum = '';
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      accum = accum ? `${accum}/${part}` : part;
      const isLeaf = i === parts.length - 1;
      if (isLeaf) {
        cursor.children.push({
          name: part,
          path: file.path,
          kind: 'file',
          file,
          children: [],
        });
      } else {
        let dir = cursor.children.find((c) => c.kind === 'folder' && c.name === part);
        if (!dir) {
          dir = { name: part, path: accum, kind: 'folder', children: [] };
          cursor.children.push(dir);
        }
        cursor = dir;
      }
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
    });
    for (const node of nodes) {
      if (node.kind === 'folder') sortNodes(node.children);
    }
  };
  sortNodes(root.children);
  return root.children;
}

function getFileIcon(ext: string, name: string) {
  const lowerName = name.toLowerCase();
  const e = normalizeExt(ext);
  if (e === '.ts' || e === '.tsx' || e === '.mts' || e === '.cts') {
    return <FileCode2 className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />;
  }
  if (e === '.js' || e === '.jsx' || e === '.mjs' || e === '.cjs') {
    return <FileCode2 className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />;
  }
  if (e === '.css' || e === '.scss' || e === '.sass' || e === '.less') {
    return <Code2 className="w-3.5 h-3.5 text-[#C084FC] shrink-0" />;
  }
  if (e === '.html' || e === '.htm') {
    return <Code2 className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />;
  }
  if (e === '.json' || lowerName.endsWith('.jsonc')) {
    return <FileJson className="w-3.5 h-3.5 text-[#FDE047] shrink-0" />;
  }
  if (e === '.md' || e === '.mdx' || e === '.txt') {
    return <FileText className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />;
  }
  if (IMAGE_PREVIEW_EXTS.has(e) || e === '.svg') {
    return <ImageIcon className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />;
  }
  if (
    lowerName.includes('config') ||
    lowerName.startsWith('.') ||
    e === '.toml' ||
    e === '.yaml' ||
    e === '.yml'
  ) {
    return <Settings2 className="w-3.5 h-3.5 text-[#9BA59F] shrink-0" />;
  }
  return <FileText className="w-3.5 h-3.5 text-[#8E9892] shrink-0" />;
}

function getLanguageFromExt(ext: string, name: string): string {
  const e = normalizeExt(ext);
  if (e === '.tsx') return 'TypeScript React';
  if (e === '.ts' || e === '.mts' || e === '.cts') return 'TypeScript';
  if (e === '.jsx') return 'JavaScript React';
  if (e === '.js' || e === '.mjs' || e === '.cjs') return 'JavaScript';
  if (e === '.css' || e === '.scss' || e === '.sass' || e === '.less') return 'CSS';
  if (e === '.html' || e === '.htm') return 'HTML';
  if (e === '.json' || e === '.jsonc') return 'JSON';
  if (e === '.md' || e === '.mdx') return 'Markdown';
  if (e === '.svg') return 'SVG';
  if (e === '.yml' || e === '.yaml') return 'YAML';
  if (e === '.toml') return 'TOML';
  if (e === '.sh') return 'Shell';
  if (name.toLowerCase().startsWith('.env')) return 'Env Example';
  return 'Texte';
}

const JS_KEYWORDS = new Set([
  'import', 'export', 'from', 'default', 'as', 'type', 'interface', 'extends', 'implements',
  'const', 'let', 'var', 'function', 'return', 'async', 'await', 'new', 'class', 'enum',
  'if', 'else', 'switch', 'case', 'break', 'continue', 'for', 'of', 'in', 'while', 'do',
  'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'keyof', 'readonly', 'void',
  'true', 'false', 'null', 'undefined', 'this', 'super', 'static', 'public', 'private',
  'protected', 'abstract', 'declare', 'namespace', 'satisfies',
]);

const CODE_TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;

const HTML_TOKEN_RE =
  /(<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9:-]*|\/?>|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\s+[A-Za-z:@-]+=)/g;

const JSON_TOKEN_RE =
  /("(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g;

const CSS_TOKEN_RE =
  /(\/\*[\s\S]*?\*\/|@[a-z-]+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[0-9a-fA-F]{3,8}\b|[.#][A-Za-z_-][A-Za-z0-9_-]*|--[A-Za-z0-9_-]+|\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms|deg)?\b)/g;

function highlightLine(line: string, ext: string, lineKey: number): ReactNode {
  const e = normalizeExt(ext);
  if (!line) return ' ';

  if (e === '.md' || e === '.mdx') {
    if (/^#{1,6}\s/.test(line)) {
      return <span className="text-[#7EF0A2] font-semibold">{line}</span>;
    }
    if (/^\s*[-*]\s/.test(line)) {
      return <span className="text-[#CBD5E1]">{line}</span>;
    }
    if (/^\s*```/.test(line)) {
      return <span className="text-[#94A3B8] italic">{line}</span>;
    }
    return line;
  }

  let re: RegExp | null = null;
  let mode: 'js' | 'html' | 'json' | 'css' | null = null;
  if (
    e === '.ts' || e === '.tsx' || e === '.mts' || e === '.cts' ||
    e === '.js' || e === '.jsx' || e === '.mjs' || e === '.cjs'
  ) {
    re = CODE_TOKEN_RE;
    mode = 'js';
  } else if (e === '.html' || e === '.htm' || e === '.svg' || e === '.xml') {
    re = HTML_TOKEN_RE;
    mode = 'html';
  } else if (e === '.json' || e === '.jsonc') {
    re = JSON_TOKEN_RE;
    mode = 'json';
  } else if (e === '.css' || e === '.scss' || e === '.sass' || e === '.less') {
    re = CSS_TOKEN_RE;
    mode = 'css';
  }

  if (!re || !mode) return line;

  // Quick single-line comment short-circuit for JS/TS
  if (mode === 'js' && line.trimStart().startsWith('//')) {
    return <span className="text-[#6B7A72] italic">{line}</span>;
  }

  const parts: ReactNode[] = [];
  re.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = re.exec(line)) !== null) {
    const start = match.index;
    if (start > lastIndex) {
      parts.push(line.slice(lastIndex, start));
    }
    const token = match[0];
    let cls = '';
    if (mode === 'js') {
      if (token.startsWith('//') || token.startsWith('/*')) {
        cls = 'text-[#6B7A72] italic';
      } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith('`')) {
        cls = 'text-[#86EFAC]';
      } else if (/^\d/.test(token)) {
        cls = 'text-[#FDBA74]';
      } else if (JS_KEYWORDS.has(token)) {
        cls = 'text-[#C084FC]';
      } else if (/^[A-Z]/.test(token)) {
        cls = 'text-[#60A5FA]';
      } else {
        cls = 'text-[#E2E8F0]';
      }
    } else if (mode === 'html') {
      if (token.startsWith('<!--')) cls = 'text-[#6B7A72] italic';
      else if (token.startsWith('<') || token.endsWith('>')) cls = 'text-[#60A5FA]';
      else if (token.startsWith('"') || token.startsWith("'")) cls = 'text-[#86EFAC]';
      else if (token.trimEnd().endsWith('=')) cls = 'text-[#FDE047]';
    } else if (mode === 'json') {
      if (token.endsWith(':')) cls = 'text-[#7DD3FC]';
      else if (token.startsWith('"')) cls = 'text-[#86EFAC]';
      else if (token === 'true' || token === 'false' || token === 'null') cls = 'text-[#C084FC]';
      else cls = 'text-[#FDBA74]';
    } else if (mode === 'css') {
      if (token.startsWith('/*')) cls = 'text-[#6B7A72] italic';
      else if (token.startsWith('@')) cls = 'text-[#C084FC]';
      else if (token.startsWith('--')) cls = 'text-[#7DD3FC]';
      else if (token.startsWith('#') && /^#[0-9a-fA-F]{3,8}$/.test(token)) cls = 'text-[#FDE047]';
      else if (token.startsWith('.') || token.startsWith('#')) cls = 'text-[#60A5FA]';
      else if (token.startsWith('"') || token.startsWith("'")) cls = 'text-[#86EFAC]';
      else cls = 'text-[#FDBA74]';
    }

    parts.push(
      cls ? (
        <span key={`${lineKey}_${tokenIdx}`} className={cls}>
          {token}
        </span>
      ) : (
        token
      ),
    );
    lastIndex = start + token.length;
    tokenIdx += 1;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

function pickInitialFile(files: SourceFileEntry[]): SourceFileEntry | null {
  if (files.length === 0) return null;
  const preferred = [
    'src/App.tsx',
    'src/App.jsx',
    'src/main.tsx',
    'src/main.jsx',
    'app/page.tsx',
    'index.html',
    'package.json',
    'README.md',
  ];
  for (const p of preferred) {
    const found = files.find((f) => f.path.toLowerCase() === p.toLowerCase());
    if (found) return found;
  }
  return files.find((f) => !f.isBinary) ?? files[0];
}

export function SourceCodeExplorer({
  projectId,
  projectTitle,
  buildId,
  hasSourceArchive,
  allowDownload = true,
  fallbackSnippet,
  accessOptions,
}: SourceCodeExplorerProps) {
  const [manifest, setManifest] = useState<SourceTreeManifest | null>(null);
  const [loadingTree, setLoadingTree] = useState(true);
  const [treeError, setTreeError] = useState<{ message: string; status?: number } | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set(['src']));

  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);

  const [fileCache, setFileCache] = useState<Record<string, SourceFileContent>>({});
  const [imageUrlCache, setImageUrlCache] = useState<Record<string, string>>({});
  const imageUrlsRef = useRef<string[]>([]);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [visibleLines, setVisibleLines] = useState(LINE_WINDOW_STEP);

  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const effectiveAccess: SourceAccessOptions = useMemo(
    () => ({
      buildId,
      userRole: accessOptions?.userRole,
      userId: accessOptions?.userId,
    }),
    [buildId, accessOptions?.userRole, accessOptions?.userId],
  );

  useEffect(() => {
    let cancelled = false;
    setLoadingTree(true);
    setTreeError(null);
    setManifest(null);
    setOpenTabs([]);
    setActivePath(null);
    setFileCache({});
    setFileError(null);

    fetchProjectSourceTree(projectId, effectiveAccess)
      .then((data) => {
        if (cancelled) return;
        setManifest(data);
        const foldersToExpand = new Set<string>(['src', 'public', 'app']);
        const initial = pickInitialFile(data.files);
        if (initial) {
          const segments = initial.path.split('/');
          let accum = '';
          for (let i = 0; i < segments.length - 1; i += 1) {
            accum = accum ? `${accum}/${segments[i]}` : segments[i];
            foldersToExpand.add(accum);
          }
          setOpenTabs([initial.path]);
          setActivePath(initial.path);
        }
        setExpandedFolders(foldersToExpand);
      })
      .catch((err) => {
        if (cancelled) return;
        const status = err instanceof BuildApiError ? err.status : undefined;
        setTreeError({
          message:
            err instanceof Error
              ? err.message
              : 'Impossible de charger les fichiers sources de ce projet.',
          status,
        });
      })
      .finally(() => {
        if (!cancelled) setLoadingTree(false);
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, effectiveAccess]);

  // Revoke object URLs created for image previews on unmount
  useEffect(() => {
    return () => {
      imageUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      imageUrlsRef.current = [];
    };
  }, []);

  // Load selected file content (or safe image blob)
  useEffect(() => {
    if (!activePath || !manifest) return;
    setVisibleLines(LINE_WINDOW_STEP);
    setFileError(null);

    const entry = manifest.files.find((f) => f.path === activePath);
    if (!entry) return;

    const extLower = normalizeExt(entry.ext);
    if (entry.isBinary && IMAGE_PREVIEW_EXTS.has(extLower)) {
      if (imageUrlCache[activePath]) return;
      let cancelled = false;
      setLoadingFile(true);
      fetchProjectSourceRawBlob(projectId, activePath, effectiveAccess)
        .then((blob) => {
          if (cancelled) return;
          const objectUrl = URL.createObjectURL(blob);
          imageUrlsRef.current.push(objectUrl);
          setImageUrlCache((prev) => ({ ...prev, [activePath]: objectUrl }));
        })
        .catch((err) => {
          if (!cancelled) {
            setFileError(err instanceof Error ? err.message : 'Aperçu image indisponible.');
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingFile(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (fileCache[activePath]) return;

    let cancelled = false;
    setLoadingFile(true);
    fetchProjectSourceFile(projectId, activePath, effectiveAccess)
      .then((content) => {
        if (cancelled) return;
        setFileCache((prev) => ({ ...prev, [activePath]: content }));
      })
      .catch((err) => {
        if (!cancelled) {
          setFileError(err instanceof Error ? err.message : 'Impossible de lire ce fichier.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingFile(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activePath, manifest, projectId, effectiveAccess, fileCache, imageUrlCache]);

  const filteredFiles = useMemo(() => {
    const all = manifest?.files ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter((f) => f.path.toLowerCase().includes(q));
  }, [manifest, searchQuery]);

  const tree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  const toggleFolder = (folderPath: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const openFile = (filePath: string) => {
    setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
    setActivePath(filePath);
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setSidebarOpen(false);
    }
  };

  const closeTab = (filePath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p !== filePath);
      if (activePath === filePath) {
        setActivePath(next[next.length - 1] ?? null);
      }
      return next;
    });
  };

  const activeEntry = manifest?.files.find((f) => f.path === activePath) ?? null;
  const activeContent = activePath ? fileCache[activePath] ?? null : null;
  const activeImageUrl = activePath ? imageUrlCache[activePath] ?? null : null;
  const isImagePreview = Boolean(
    activeEntry?.isBinary && IMAGE_PREVIEW_EXTS.has(normalizeExt(activeEntry.ext)),
  );

  const lines = useMemo(() => {
    if (!activeContent?.content) return [];
    return activeContent.content.replace(/\r\n/g, '\n').split('\n');
  }, [activeContent]);

  const displayedLines = lines.slice(0, visibleLines);

  const inferSnippetExt = (content: string): string => {
    const trimmed = content.trim();
    if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) return '.html';
    if (/^<svg[\s>]/i.test(trimmed)) return '.svg';
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        JSON.parse(trimmed);
        return '.json';
      } catch {
        // fallback below
      }
    }
    if (/\b(?:import|export)\s+/.test(trimmed)) return /\.tsx?|React|jsx|<[A-Z]/.test(trimmed) ? '.tsx' : '.ts';
    if (/^[.#]?[a-z0-9_-]+\s*\{[\s\S]*\}/i.test(trimmed)) return '.css';
    return '.txt';
  };

  const triggerTextDownload = (text: string, fileName: string) => {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    }
  };

  const handleDownloadActiveFile = () => {
    const text = activeContent?.content ?? fallbackSnippet ?? '';
    if (!text) return;
    if (activeEntry?.name) {
      triggerTextDownload(text, activeEntry.name);
      return;
    }
    const baseName =
      projectTitle
        .replace(/[^\w\- ]+/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 64) || 'code';
    triggerTextDownload(text, `${baseName}${inferSnippetExt(text)}`);
  };

  const handleCopy = () => {
    const text = activeContent?.content ?? fallbackSnippet ?? '';
    if (!text) return;

    const markCopied = () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    };

    const legacyCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        ta.remove();
        if (ok) markCopied();
      } catch {
        // ignore clipboard denial
      }
    };

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(legacyCopy);
    } else {
      legacyCopy();
    }
  };

  const canDownloadContent =
    (manifest?.allowDownload ?? allowDownload) || accessOptions?.userRole === 'admin';

  const handleDownloadZip = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadProjectSourceArchive(projectId, projectTitle, effectiveAccess);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Téléchargement impossible.');
    } finally {
      setDownloading(false);
    }
  };

  const renderTreeNodes = (nodes: TreeNode[], depth = 0): ReactNode =>
    nodes.map((node) => {
      if (node.kind === 'folder') {
        const isSearching = searchQuery.trim().length > 0;
        const expanded = isSearching || expandedFolders.has(node.path);
        return (
          <div key={`d:${node.path}`}>
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className="w-full flex items-center gap-1.5 pr-2 py-1 text-left text-[12px] text-[#C8D3CC] hover:bg-[#161E19] hover:text-white rounded transition-colors truncate"
            >
              {expanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#78827C] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#78827C] shrink-0" />
              )}
              {expanded ? (
                <FolderOpen className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
              )}
              <span className="truncate font-medium">{node.name}</span>
            </button>
            {expanded && <div>{renderTreeNodes(node.children, depth + 1)}</div>}
          </div>
        );
      }

      const selected = node.path === activePath;
      return (
        <button
          key={`f:${node.path}`}
          type="button"
          onClick={() => openFile(node.path)}
          style={{ paddingLeft: `${22 + depth * 12}px` }}
          className={`w-full flex items-center gap-1.5 pr-2 py-1 text-left text-[12px] rounded transition-colors truncate ${
            selected
              ? 'bg-[#122619] text-white border-l-2 border-[#20D65A]'
              : 'text-[#9BA59F] hover:bg-[#151C18] hover:text-[#E4ECE6]'
          }`}
          title={node.path}
        >
          {getFileIcon(node.file?.ext || '', node.name)}
          <span className="truncate">{node.name}</span>
        </button>
      );
    });

  if (loadingTree) {
    return (
      <div className="rounded-2xl border border-[#1E2521] bg-[#0B0F0C] py-16 flex flex-col items-center justify-center gap-3 text-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#20D65A]" />
        <p className="text-xs text-[#9BA59F]">Chargement de l’arborescence source…</p>
      </div>
    );
  }

  if (treeError) {
    const isForbidden = treeError.status === 403;
    const isNotFound = treeError.status === 404;

    if (isForbidden) {
      return (
        <div className="rounded-2xl border border-[#3B2E14] bg-[#161209] p-6 text-center space-y-2">
          <Lock className="w-6 h-6 text-[#FBBF24] mx-auto" />
          <p className="text-sm font-semibold text-white">Accès au code source restreint</p>
          <p className="text-xs text-[#C8D3CC] max-w-md mx-auto">{treeError.message}</p>
        </div>
      );
    }

    if (isNotFound && fallbackSnippet) {
      return (
        <div className="space-y-3">
          <div className="rounded-xl bg-[#101713] border border-[#243028] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs text-[#9BA59F]">
            <span className="min-w-0">
              Explorateur complet disponible après import d’une archive ZIP. Extrait enregistré affiché ci-dessous.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#18201B] border border-[#26312B] text-white hover:border-[#20D65A] transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#20D65A]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copié' : 'Copier'}
              </button>
              {canDownloadContent && (
                <button
                  type="button"
                  onClick={handleDownloadActiveFile}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#16201A] border border-[#2A3A30] text-white hover:border-[#20D65A] transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#20D65A]" />
                  Télécharger
                </button>
              )}
            </div>
          </div>
          <div className="rounded-2xl bg-[#080B09] border border-[#222C26] p-4 overflow-x-auto">
            <pre className="font-mono text-xs text-[#86EFAC] leading-relaxed whitespace-pre">
              {fallbackSnippet}
            </pre>
          </div>
        </div>
      );
    }

    return (
      <div className="rounded-2xl border border-[#4D2424] bg-[#1A1111] p-6 text-center space-y-2">
        <AlertCircle className="w-6 h-6 text-[#F87171] mx-auto" />
        <p className="text-sm font-semibold text-white">Code source indisponible</p>
        <p className="text-xs text-[#FCA5A5] max-w-md mx-auto">{treeError.message}</p>
      </div>
    );
  }

  if (!manifest) return null;

  return (
    <div className="rounded-2xl border border-[#222C26] bg-[#090D0B] overflow-hidden flex flex-col min-h-[420px] max-h-[62vh]">
      {/* Top toolbar */}
      <div className="px-3 py-2 bg-[#101613] border-b border-[#1E2521] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            className="p-1.5 rounded-lg bg-[#161E19] border border-[#26322B] text-[#C8D3CC] hover:text-white hover:border-[#20D65A] transition-colors"
            title={sidebarOpen ? 'Masquer l’arborescence' : 'Afficher l’arborescence'}
            aria-label={sidebarOpen ? 'Masquer l’arborescence' : 'Afficher l’arborescence'}
          >
            {sidebarOpen ? (
              <PanelLeftClose className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftOpen className="w-3.5 h-3.5" />
            )}
          </button>
          <span className="text-xs font-semibold text-white truncate">{projectTitle}</span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#161E19] border border-[#26322B] text-[#8E9892]">
            v{manifest.version}
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 text-[10px] text-[#7EF0A2] font-medium">
            <ShieldCheck className="w-3 h-3" />
            Lecture seule
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden md:inline text-[11px] text-[#78827C] font-mono tabular-nums">
            {manifest.totalFiles} fichiers · {formatBytes(manifest.totalBytes)}
          </span>
          {(manifest.hasSourceArchive || hasSourceArchive) &&
            ((manifest.allowDownload ?? allowDownload) || accessOptions?.userRole === 'admin') && (
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownloadZip()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#16201A] border border-[#2A3A30] hover:border-[#20D65A] text-[11px] font-semibold text-white disabled:opacity-60 transition-colors"
            >
              {downloading ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Download className="w-3 h-3 text-[#20D65A]" />
              )}
              Télécharger ZIP
            </button>
          )}
        </div>
      </div>

      {downloadError && (
        <div className="px-3 py-1.5 bg-[#2A1515] border-b border-[#5B2727] text-[11px] text-[#FCA5A5]">
          {downloadError}
        </div>
      )}

      {/* Main VS Code split layout */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Sidebar explorer */}
        {sidebarOpen && (
          <aside className="w-56 sm:w-64 shrink-0 border-r border-[#1E2521] bg-[#0B100D] flex flex-col min-h-0 absolute md:static inset-y-0 left-0 z-10 shadow-2xl md:shadow-none">
            <div className="p-2 border-b border-[#1B231E]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6E7872] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrer les fichiers…"
                  className="w-full rounded-lg bg-[#080B09] border border-[#222C26] focus:border-[#20D65A] pl-8 pr-7 py-1.5 text-[11px] text-white placeholder-[#6E7872] outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E7872] hover:text-white"
                    aria-label="Effacer le filtre"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {tree.length === 0 ? (
                <p className="text-[11px] text-[#6E7872] px-2 py-4 text-center">
                  Aucun fichier correspondant.
                </p>
              ) : (
                renderTreeNodes(tree)
              )}
            </div>

            {manifest.skippedSensitiveCount > 0 && (
              <div className="px-2.5 py-2 border-t border-[#1B231E] text-[10px] text-[#9BA59F] leading-snug">
                {manifest.skippedSensitiveCount} fichier(s) sensible(s) masqué(s) (.env, clés, secrets).
              </div>
            )}
          </aside>
        )}

        {/* Right editor viewer */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#070A08]">
          {/* Open tabs bar */}
          <div className="flex items-center overflow-x-auto bg-[#0C110E] border-b border-[#1E2521] shrink-0">
            {openTabs.length === 0 ? (
              <span className="px-3 py-2 text-[11px] text-[#6E7872]">
                Sélectionnez un fichier dans l’arborescence
              </span>
            ) : (
              openTabs.map((tabPath) => {
                const name = tabPath.split('/').pop() || tabPath;
                const entry = manifest.files.find((f) => f.path === tabPath);
                const active = tabPath === activePath;
                return (
                  <button
                    key={tabPath}
                    type="button"
                    onClick={() => setActivePath(tabPath)}
                    className={`group relative inline-flex items-center gap-1.5 px-3 py-2 text-[11.5px] border-r border-[#1A221D] shrink-0 transition-colors ${
                      active
                        ? 'bg-[#070A08] text-white'
                        : 'bg-[#0C110E] text-[#8E9892] hover:text-[#D7E8DC]'
                    }`}
                    title={tabPath}
                  >
                    {active && (
                      <span className="absolute top-0 left-0 right-0 h-[2px] bg-[#20D65A]" />
                    )}
                    {getFileIcon(entry?.ext || '', name)}
                    <span className="max-w-[140px] truncate">{name}</span>
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => closeTab(tabPath, e)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          closeTab(tabPath, e as unknown as React.MouseEvent);
                        }
                      }}
                      className="p-0.5 rounded hover:bg-[#1E2822] text-[#6E7872] hover:text-white"
                      aria-label={`Fermer ${name}`}
                    >
                      <X className="w-3 h-3" />
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Breadcrumb + actions */}
          {activePath && (
            <div className="px-3 py-1.5 bg-[#090D0B] border-b border-[#19211C] flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] font-mono text-[#8E9892] truncate">
                {activePath.split('/').join(' › ')}
              </span>
              {activeContent?.content !== null && activeContent?.content !== undefined && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#151D18] border border-[#253029] hover:border-[#20D65A] text-[10.5px] text-[#D7E8DC]"
                  >
                    {copied ? (
                      <Check className="w-3 h-3 text-[#20D65A]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {copied ? 'Copié' : 'Copier'}
                  </button>
                  {canDownloadContent && (
                    <button
                      type="button"
                      onClick={handleDownloadActiveFile}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#16201A] border border-[#2A3A30] hover:border-[#20D65A] text-[10.5px] text-[#D7E8DC]"
                    >
                      <Download className="w-3 h-3 text-[#20D65A]" />
                      Télécharger
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Code / Binary content viewport */}
          <div className="flex-1 overflow-auto min-h-0">
            {loadingFile ? (
              <div className="h-full min-h-[240px] flex items-center justify-center gap-2 text-xs text-[#8E9892]">
                <Loader2 className="w-4 h-4 animate-spin text-[#20D65A]" />
                Chargement du fichier…
              </div>
            ) : fileError ? (
              <div className="p-6 text-center space-y-1">
                <AlertCircle className="w-5 h-5 text-[#F87171] mx-auto" />
                <p className="text-xs text-[#FCA5A5]">{fileError}</p>
              </div>
            ) : !activeEntry ? (
              <div className="h-full min-h-[240px] flex flex-col items-center justify-center gap-2 text-center p-6">
                <Code2 className="w-8 h-8 text-[#28352D]" />
                <p className="text-xs text-[#78827C]">
                  Sélectionnez un fichier dans la barre latérale pour explorer son code source.
                </p>
              </div>
            ) : isImagePreview && activeImageUrl ? (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center p-6 gap-3 bg-[#090C0A]">
                <img
                  src={activeImageUrl}
                  alt={activeEntry.name}
                  className="max-h-72 max-w-full rounded-xl border border-[#222C26] bg-[#121714] object-contain p-2"
                />
                <p className="text-[11px] font-mono text-[#8E9892]">
                  {activeEntry.name} · {formatBytes(activeEntry.size)}
                </p>
              </div>
            ) : activeContent?.isBinary || activeEntry.isBinary ? (
              <div className="h-full min-h-[240px] flex flex-col items-center justify-center gap-2 text-center p-6">
                <FileText className="w-7 h-7 text-[#55635B]" />
                <p className="text-xs font-medium text-[#C8D3CC]">
                  Fichier binaire non affichable en texte
                </p>
                <p className="text-[11px] font-mono text-[#78827C]">
                  {activeEntry.path} · {formatBytes(activeEntry.size)}
                </p>
              </div>
            ) : activeContent ? (
              <div className="font-mono text-[12px] leading-[1.6] select-text">
                {activeContent.truncated && (
                  <div className="px-3 py-1.5 bg-[#241C0E] border-b border-[#5B4419] text-[11px] text-[#FDE68A] font-sans">
                    Fichier volumineux : aperçu limité au premier Mo pour préserver les performances. Téléchargez le ZIP pour consulter l’intégralité.
                  </div>
                )}
                <div className="min-w-max py-2">
                  {displayedLines.map((line, idx) => (
                    <div
                      key={idx}
                      className="flex hover:bg-[#101813] transition-colors px-2"
                    >
                      <span className="w-11 pr-3 text-right text-[#4F5D55] select-none shrink-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <span className="whitespace-pre text-[#E2E8F0]">
                        {highlightLine(line, activeContent.ext, idx)}
                      </span>
                    </div>
                  ))}
                </div>
                {lines.length > visibleLines && (
                  <div className="p-3 border-t border-[#1A231E] flex items-center justify-center gap-3 font-sans">
                    <span className="text-[11px] text-[#8E9892]">
                      {displayedLines.length} / {lines.length} lignes affichées
                    </span>
                    <button
                      type="button"
                      onClick={() => setVisibleLines((n) => n + LINE_WINDOW_STEP)}
                      className="px-3 py-1 rounded-lg bg-[#16201A] border border-[#28352C] hover:border-[#20D65A] text-[11px] font-semibold text-white"
                    >
                      Afficher plus
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleLines(lines.length)}
                      className="px-3 py-1 rounded-lg bg-[#101613] border border-[#222C26] hover:border-[#20D65A] text-[11px] text-[#C8D3CC]"
                    >
                      Tout afficher
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {/* Status bar */}
          <div className="px-3 py-1 bg-[#0C120E] border-t border-[#1E2521] flex items-center justify-between gap-2 text-[10.5px] font-mono text-[#78827C] shrink-0">
            <span className="truncate">
              {activeEntry
                ? `${getLanguageFromExt(activeEntry.ext, activeEntry.name)} · ${formatBytes(activeEntry.size)}`
                : `${manifest.totalFiles} fichiers sources`}
            </span>
            <span className="tabular-nums shrink-0">
              {activeContent && !activeContent.isBinary
                ? `${activeContent.lineCount} lignes`
                : ''}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
