import {
  BookOpen,
  Clapperboard,
  FileCode2,
  FilePlus,
  FileText,
  FolderOpen,
  FolderTree,
  LayoutPanelTop,
  Mic,
  ScrollText,
  Smartphone,
  Theater,
  Tv,
  X,
} from "lucide-react";
import { ManuscriptTemplateId } from "../samples/formatTemplates";

interface NewFileModalProps {
  open: boolean;
  onClose: () => void;
  onNewTemplate: (template: ManuscriptTemplateId) => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onImportFdx: () => void;
  onImportDocx: () => void;
}

export function NewFileModal({
  open,
  onClose,
  onNewTemplate,
  onOpenFile,
  onOpenFolder,
  onImportFdx,
  onImportDocx,
}: NewFileModalProps) {
  if (!open) return null;

  const pick = (t: ManuscriptTemplateId) => {
    onNewTemplate(t);
    onClose();
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card studio-modal"
        style={{ width: "min(680px, 92vw)", maxWidth: 680 }}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="New or Open Manuscript"
      >
        <div className="modal-header">
          <span style={{ fontWeight: 600, fontSize: 14 }}>New or Open Manuscript</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="new-template-groups">
          <div>
            <div className="settings-title" style={{ marginBottom: 8 }}>
              Scripts (.fountain)
            </div>
            <div className="new-template-grid">
              <button className="quick-file-row" onClick={() => pick("screenplay")}>
                <FilePlus size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Screenplay</strong>
                  <span>WGA Courier 12pt · Feature Film</span>
                </div>
              </button>
              <button className="quick-file-row" onClick={() => pick("single_cam")}>
                <Clapperboard size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Single-Cam TV Script</strong>
                  <span>Teleplay · Teaser &amp; Act Breaks</span>
                </div>
              </button>
              <button className="quick-file-row" onClick={() => pick("stageplay")}>
                <Theater size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Stageplay</strong>
                  <span>Dramatists Guild · Theater</span>
                </div>
              </button>
              <button className="quick-file-row" onClick={() => pick("multicam")}>
                <Tv size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Multi-Cam Sitcom</strong>
                  <span>Double-spaced dialogue · Cold Open</span>
                </div>
              </button>
              <button className="quick-file-row" onClick={() => pick("audio_drama")}>
                <Mic size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Audio Drama / Podcast</strong>
                  <span>Numbered cues · SFX &amp; MUSIC</span>
                </div>
              </button>
            </div>
          </div>

          <div>
            <div className="settings-title" style={{ marginBottom: 8 }}>
              Prose (.md)
            </div>
            <div className="new-template-grid">
              <button className="quick-file-row" onClick={() => pick("novel")}>
                <BookOpen size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Novel</strong>
                  <span>Trade Book 6×9, Shunn &amp; Flow</span>
                </div>
              </button>
              <button className="quick-file-row" onClick={() => pick("short_story")}>
                <ScrollText size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Short Story</strong>
                  <span>Shunn Short Fiction · Page 1 header</span>
                </div>
              </button>
              <button className="quick-file-row" onClick={() => pick("web_novel")}>
                <Smartphone size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Web Novel / Serial</strong>
                  <span>Royal Road · System Boxes · HTML copy</span>
                </div>
              </button>
            </div>
          </div>

          <div>
            <div className="settings-title" style={{ marginBottom: 8 }}>
              Visual &amp; Panel Scripts (.md)
            </div>
            <div className="new-template-grid">
              <button className="quick-file-row" onClick={() => pick("comic")}>
                <LayoutPanelTop size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Print Comic / Graphic Novel</strong>
                  <span>Page → Panel · Odd/Even page turns</span>
                </div>
              </button>
              <button className="quick-file-row" onClick={() => pick("webtoon")}>
                <Smartphone size={16} style={{ color: "var(--accent)" }} />
                <div>
                  <strong>Webtoon (Vertical Scroll)</strong>
                  <span>Episode → 40–70 Panels · Scroll gaps</span>
                </div>
              </button>
            </div>
          </div>

          <div className="quick-file-divider" />

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              className="tool-btn"
              style={{ border: "1px solid var(--border-subtle)" }}
              onClick={() => {
                onClose();
                onOpenFile();
              }}
            >
              <FolderOpen size={14} />
              <span>Open File (Ctrl+O)</span>
            </button>
            <button
              className="tool-btn"
              style={{ border: "1px solid var(--border-subtle)" }}
              onClick={() => {
                onClose();
                onOpenFolder();
              }}
            >
              <FolderTree size={14} />
              <span>Open Binder Folder</span>
            </button>
            <button
              className="tool-btn"
              style={{ border: "1px solid var(--border-subtle)" }}
              onClick={() => {
                onClose();
                onImportFdx();
              }}
            >
              <FileCode2 size={14} />
              <span>Import .fdx</span>
            </button>
            <button
              className="tool-btn"
              style={{ border: "1px solid var(--border-subtle)" }}
              onClick={() => {
                onClose();
                onImportDocx();
              }}
            >
              <FileText size={14} />
              <span>Import .docx</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
