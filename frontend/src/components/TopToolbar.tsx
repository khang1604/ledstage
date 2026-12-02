import React, { useRef } from "react";
import { FilePlus2, FolderOpen, Save, Monitor, Settings } from "lucide-react";
import type { ShowProject } from "../types/show";

export interface TopToolbarProps {
  project: ShowProject;
  playMusicConnected: boolean;
  onChangeShowName: (name: string) => void;
  onNewShow: () => void;
  onTriggerNativeOpen?: () => Promise<boolean>;
  onImportShowFile: (file: File) => void;
  onSaveShow: () => void;
  onToggleLedOutput: () => void;
  onOpenOutputSettings: () => void;
  onReconnectPlayMusic: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  project,
  playMusicConnected,
  onChangeShowName,
  onNewShow,
  onTriggerNativeOpen,
  onImportShowFile,
  onSaveShow,
  onToggleLedOutput,
  onOpenOutputSettings,
  onReconnectPlayMusic
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const outputActive = project.output.active;

  return (
    <header className="led-app-header flex items-center justify-between gap-3 px-3.5 py-2 bg-slate-950 border-b border-stage-border select-none flex-shrink-0">
      {/* Cluster 1: [Logo] LEDStage + Show Name Input (no subtitle, no "Sự kiện:" label) */}
      <div className="flex items-center gap-2.5 min-w-0">
        <img
          src="/logo.svg"
          alt="LEDStage"
          className="w-7 h-7 rounded-lg shadow-sm flex-shrink-0"
        />
        <span className="text-sm font-black tracking-wide text-white flex-shrink-0">
          LEDStage
        </span>

        <input
          type="text"
          value={project.name}
          onChange={(e) => onChangeShowName(e.target.value)}
          placeholder="Tên chương trình..."
          aria-label="Tên chương trình"
          className="ml-1 px-2.5 py-1 rounded-lg bg-stage-surface border border-stage-border text-xs font-semibold text-slate-100 focus:border-blue-500 focus:outline-none w-44 sm:w-64"
        />
      </div>

      {/* Right Clusters: Mở & Lưu | Màn LED + ⚙ | ● PlayMusic */}
      <div className="flex items-center gap-2 flex-wrap">
        {/* Cluster 2: Quiet Ghost File Buttons */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onNewShow}
            title="Tạo kịch bản Show mới trống"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-slate-400" />
            <span>Show mới</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              if (onTriggerNativeOpen) {
                const handled = await onTriggerNativeOpen();
                if (handled) return;
              }
              fileInputRef.current?.click();
            }}
            title="Mở kịch bản (.json)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-slate-400" />
            <span>Mở</span>
          </button>

          <button
            type="button"
            onClick={onSaveShow}
            title="Lưu kịch bản (.json)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 text-slate-400" />
            <span>Lưu</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onImportShowFile(file);
                e.target.value = "";
              }
            }}
          />
        </div>

        {/* Cluster 3: Màn LED Toggle + Settings Gear */}
        <div className="flex items-center rounded-lg border border-stage-border bg-stage-surface overflow-hidden">
          <button
            type="button"
            onClick={onToggleLedOutput}
            title={outputActive ? "Tắt cửa sổ màn hình LED" : "Bật cửa sổ màn hình LED"}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              outputActive
                ? "bg-emerald-600 text-white hover:bg-emerald-500"
                : "text-slate-300 hover:text-white hover:bg-slate-800"
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Màn LED</span>
          </button>
          <button
            type="button"
            onClick={onOpenOutputSettings}
            aria-label="Cài đặt màn hình LED"
            title="Cài đặt màn hình LED"
            className="px-2 py-1.5 text-slate-400 hover:text-white hover:bg-slate-800 border-l border-stage-border transition-colors cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Cluster 4: ● PlayMusic Status Pill (click to reconnect localhost) */}
        <button
          type="button"
          onClick={onReconnectPlayMusic}
          title={
            playMusicConnected
              ? "Đã kết nối PlayMusic (Bấm để làm mới kết nối)"
              : "Chưa kết nối PlayMusic (Bấm để thử kết nối lại)"
          }
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
            playMusicConnected
              ? "bg-emerald-950/60 text-emerald-200 border-emerald-700/60 hover:bg-emerald-900/50"
              : "bg-stage-surface text-slate-400 border-stage-border hover:text-slate-200 hover:bg-slate-800"
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              playMusicConnected ? "bg-emerald-400" : "bg-slate-500"
            }`}
          />
          <span>PlayMusic</span>
        </button>
      </div>
    </header>
  );
};
