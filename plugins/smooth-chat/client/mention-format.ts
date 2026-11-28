// The words of a mention preview card, shared by the web card and the phone's.
import { translate, type MessageKey } from "../shared/i18n";
import type {
  FilePreview,
  GitHubMention,
  GitHubPreview,
  Mention,
  TextPreview,
} from "../shared/mentions";

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  let text: string;
  try {
    text = value.toLocaleString(undefined, { maximumFractionDigits: digits });
  } catch {
    text = value.toFixed(digits);
  }
  return `${text} ${units[unit]}`;
}

export function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function baseName(path: string): string {
  return path.slice(path.replace(/\/+$/, "").lastIndexOf("/") + 1);
}

/** The folder of a path, for the line under the name; null at the top. */
export function folderOf(path: string | null): string | null {
  const slash = path?.lastIndexOf("/") ?? -1;
  return path && slash > 0 ? path.slice(0, slash) : null;
}

export function lineCount(text: TextPreview | null): string | null {
  if (!text || text.lines === null) return null;
  return text.lines === 1
    ? translate("mentionLine")
    : translate("mentionLines", { count: text.lines });
}

export function stateKey(state: NonNullable<GitHubPreview["state"]>): MessageKey {
  return (
    {
      open: "mentionStateOpen",
      closed: "mentionStateClosed",
      merged: "mentionStateMerged",
      draft: "mentionStateDraft",
    } as const
  )[state];
}

/** The lines a mention points at, to tint in the code. */
export function hitOf(mention: Mention | null): { start?: number; end?: number } {
  if (mention?.type === "file") return { start: mention.lineStart, end: mention.lineEnd };
  return {};
}

/** Name and detail line of a file card. */
export function fileCaption(preview: FilePreview): { title: string; details: string } {
  const size =
    preview.image?.width && preview.image.height
      ? `${preview.image.width} × ${preview.image.height}`
      : null;
  return {
    title: baseName(preview.path),
    details: join([
      folderOf(preview.path),
      size,
      lineCount(preview.text),
      formatBytes(preview.bytes),
    ]),
  };
}

/** The GitHub mark (Octicons `mark-github`, MIT), drawn in the text color on a 16 by 16 box. */
export const GITHUB_MARK =
  "M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z";

/** What a GitHub card says, read from the link alone, so it names what a click opens. */
export interface GitHubHeader {
  /** `owner/repo`. */
  repo: string;
  /** File, folder, commit, pull request, issue or repository. */
  type: string;
  /** The path, `#number` or short hash; null for the repository itself. */
  target: string | null;
  /** The branch, tag or short commit a file or folder is read at. */
  ref: string | null;
  /** The lines a file link points at, as GitHub writes them. */
  lines: string | null;
}

const shortSha = (ref: string) => (/^[0-9a-f]{40}$/i.test(ref) ? ref.slice(0, 7) : ref);

export function githubHeader(mention: GitHubMention): GitHubHeader {
  const repo = `${mention.owner}/${mention.repo}`;
  const plain = { repo, target: null, ref: null, lines: null };
  switch (mention.kind) {
    case "pull":
      return { ...plain, type: translate("mentionPull"), target: `#${mention.number}` };
    case "issue":
      return { ...plain, type: translate("mentionIssue"), target: `#${mention.number}` };
    case "commit":
      return { ...plain, type: translate("mentionCommit"), target: mention.sha.slice(0, 7) };
    case "blob":
      return {
        repo,
        type: translate("mentionFile"),
        target: mention.path,
        ref: shortSha(mention.ref),
        lines: mention.lineStart
          ? mention.lineEnd
            ? `L${mention.lineStart}-L${mention.lineEnd}`
            : `L${mention.lineStart}`
          : null,
      };
    case "tree":
      return {
        ...plain,
        type: translate(mention.path ? "mentionFolder" : "mentionRepo"),
        target: mention.path || null,
        ref: shortSha(mention.ref),
      };
    case "repo":
      return { ...plain, type: translate("mentionRepo") };
    default:
      return { ...plain, type: translate("mentionGithub"), target: mention.section };
  }
}

/** Whether the host is asked for more than the link says: a title, a state, an author. */
export function githubHasDetails(mention: GitHubMention): boolean {
  return ["pull", "issue", "commit", "repo"].includes(mention.kind);
}

/** The meta line of a pull request, issue or commit: author, date, changes, comments. */
export function githubMeta(preview: GitHubPreview): {
  author: string | null;
  date: string | null;
  additions: string | null;
  deletions: string | null;
  comments: string | null;
} {
  const changed = preview.additions !== null || preview.deletions !== null;
  return {
    author: preview.author,
    date: formatDate(preview.date),
    additions: changed ? `+${preview.additions ?? 0}` : null,
    deletions: changed ? `−${preview.deletions ?? 0}` : null,
    comments: preview.comments
      ? preview.comments === 1
        ? translate("mentionComment")
        : translate("mentionComments", { count: preview.comments })
      : null,
  };
}

function join(parts: (string | null)[]): string {
  return parts.filter(Boolean).join(" · ");
}
