import {
  ArrowRight,
  BookOpen,
  FileCode2,
  FilePlus,
  FileText,
  FolderOpen,
  FolderTree,
} from "lucide-react";
import { DocumentKind, RecentFileEntry } from "../types/luminis";
import { QuillLogo } from "./QuillLogo";

interface WelcomeViewProps {
  recentFiles: RecentFileEntry[];
  onNewDoc: (kind: DocumentKind) => void;
  onOpenAllFormats: () => void;
  onOpenSample: (kind: DocumentKind) => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onImportFdx: () => void;
  onImportDocx: () => void;
  onOpenRecent: (path: string) => void;
}

export function WelcomeView({
  recentFiles,
  onNewDoc,
  onOpenAllFormats,
  onOpenSample,
  onOpenFile,
  onOpenFolder,
  onImportFdx,
  onImportDocx,
  onOpenRecent,
}: WelcomeViewProps) {
  return (
    <div className="welcome-view">
      <div className="welcome-editorial">
        <div className="welcome-main-col">
          <div className="welcome-heading-group">
            <h1 style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
              <QuillLogo size={26} />
              <span>Luminis Prosa</span>
            </h1>
            <p>
              Plain-text studio for paginated screenplays (<code>.fountain</code>) and
              long-form novels (<code>.md</code>). Offline, distraction-free, and built
              for rewriting.
            </p>
          </div>

          <div className="welcome-primary-pair">
            <button
              className="welcome-hero-btn"
              onClick={() => onNewDoc("screenplay")}
            >
              <div className="welcome-hero-top">
                <FilePlus size={18} />
                <ArrowRight size={14} className="welcome-arrow" />
              </div>
              <strong>New Screenplay</strong>
              <span>WGA Courier Prime 12pt · .fountain</span>
            </button>

            <button
              className="welcome-hero-btn"
              onClick={() => onNewDoc("novel")}
            >
              <div className="welcome-hero-top">
                <BookOpen size={18} />
                <ArrowRight size={14} className="welcome-arrow" />
              </div>
              <strong>New Novel</strong>
              <span>Trade Book 6×9, Shunn &amp; Flow · .md</span>
            </button>
          </div>

          <button
            className="welcome-formats-banner"
            onClick={onOpenAllFormats}
          >
            <div className="welcome-formats-left">
              <strong>More Formats…</strong>
              <span>
                Single-Cam TV · Stageplay · Multi-Cam · Audio Drama · Short Story · Web Novel · Comic · Webtoon
              </span>
            </div>
            <ArrowRight size={14} className="welcome-arrow" />
          </button>

          <div className="welcome-secondary-row">
            <button className="tool-btn welcome-sec-btn" onClick={onOpenFile}>
              <FolderOpen size={14} />
              <span>Open File</span>
            </button>
            <button className="tool-btn welcome-sec-btn" onClick={onOpenFolder}>
              <FolderTree size={14} />
              <span>Open Binder Folder</span>
            </button>
            <button className="tool-btn welcome-sec-btn" onClick={onImportFdx}>
              <FileCode2 size={14} />
              <span>Import .fdx</span>
            </button>
            <button className="tool-btn welcome-sec-btn" onClick={onImportDocx}>
              <FileText size={14} />
              <span>Import .docx</span>
            </button>
          </div>

          <div className="welcome-samples-row">
            <span>Or explore a sample:</span>
            <button className="welcome-text-link" onClick={() => onOpenSample("screenplay")}>
              The Lighthouse Keeper (Screenplay)
            </button>
            <span>·</span>
            <button className="welcome-text-link" onClick={() => onOpenSample("novel")}>
              Glass Harbor (Novel)
            </button>
          </div>
        </div>

        <aside className="welcome-recent-col" aria-label="Recent manuscripts">
          <div className="welcome-recent-title">Recent Manuscripts</div>
          {recentFiles.length === 0 ? (
            <div className="welcome-recent-empty">
              Saved files appear here for one-click reopening. Press{" "}
              <kbd>Ctrl+K</kbd> anytime for the Command Palette.
            </div>
          ) : (
            <div className="welcome-recent-list">
              {recentFiles.slice(0, 7).map((rf) => (
                <button
                  key={rf.path}
                  className="welcome-recent-item"
                  onClick={() => onOpenRecent(rf.path)}
                  title={rf.path}
                >
                  <div className="welcome-recent-name">{rf.title}</div>
                  <div className="welcome-recent-path">
                    {rf.kind === "screenplay" ? "Screenplay" : "Novel"} · {rf.path}
                  </div>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
