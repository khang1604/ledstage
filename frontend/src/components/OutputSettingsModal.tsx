import React, { useState } from "react";
import { X, Monitor, Check } from "lucide-react";
import type { MonitorDescriptor, OutputConfig } from "../types/show";

export interface OutputSettingsModalProps {
  isOpen: boolean;
  config: OutputConfig;
  monitors: MonitorDescriptor[];
  onClose: () => void;
  onSave: (nextConfig: OutputConfig) => void;
}

export const OutputSettingsModal: React.FC<OutputSettingsModalProps> = ({
  isOpen,
  config,
  monitors,
  onClose,
  onSave
}) => {
  const [draft, setDraft] = useState<OutputConfig>(() => structuredClone(config));

  if (!isOpen) return null;

  const isCustomRect = draft.target.mode === "custom_rect";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-stage-surface border border-stage-border shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-stage-border bg-slate-950">
          <div className="flex items-center gap-2">
            <Monitor className="w-4 h-4 text-emerald-400" />
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-white">
              Cài đặt màn hình LED
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          {/* Output Mode Switch */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  target: { mode: "monitor_fullscreen", monitorIndex: 1 }
                })
              }
              className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                !isCustomRect
                  ? "bg-blue-950/60 border-blue-500 text-white"
                  : "bg-stage-card border-stage-border text-slate-300"
              }`}
            >
              <div className="text-xs font-extrabold">Toàn màn hình</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Phủ trọn màn hình đích
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  target: {
                    mode: "custom_rect",
                    x: 1920,
                    y: 0,
                    width: 1920,
                    height: 1080
                  }
                })
              }
              className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                isCustomRect
                  ? "bg-blue-950/60 border-blue-500 text-white"
                  : "bg-stage-card border-stage-border text-slate-300"
              }`}
            >
              <div className="text-xs font-extrabold">Tọa độ Pixel</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Khớp vùng gửi Card LED
              </div>
            </button>
          </div>

          {!isCustomRect ? (
            <div>
              <label className="block text-xs font-bold text-slate-200 mb-1">
                Màn hình đích
              </label>
              <select
                value={
                  draft.target.mode === "monitor_fullscreen"
                    ? draft.target.monitorIndex
                    : 1
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    target: {
                      mode: "monitor_fullscreen",
                      monitorIndex: Number(e.target.value)
                    }
                  })
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs font-semibold text-white"
              >
                {monitors.map((m) => (
                  <option key={m.index} value={m.index}>
                    {m.name} ({m.width}×{m.height})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  X (px)
                </label>
                <input
                  type="number"
                  value={draft.target.mode === "custom_rect" ? draft.target.x : 0}
                  onChange={(e) => {
                    if (draft.target.mode !== "custom_rect") return;
                    setDraft({
                      ...draft,
                      target: { ...draft.target, x: Number(e.target.value) || 0 }
                    });
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Y (px)
                </label>
                <input
                  type="number"
                  value={draft.target.mode === "custom_rect" ? draft.target.y : 0}
                  onChange={(e) => {
                    if (draft.target.mode !== "custom_rect") return;
                    setDraft({
                      ...draft,
                      target: { ...draft.target, y: Number(e.target.value) || 0 }
                    });
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Rộng (px)
                </label>
                <input
                  type="number"
                  min={64}
                  max={16384}
                  value={
                    draft.target.mode === "custom_rect" ? draft.target.width : 1920
                  }
                  onChange={(e) => {
                    if (draft.target.mode !== "custom_rect") return;
                    setDraft({
                      ...draft,
                      target: {
                        ...draft.target,
                        width: Math.max(64, Number(e.target.value) || 1920)
                      }
                    });
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-emerald-300"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Cao (px)
                </label>
                <input
                  type="number"
                  min={64}
                  max={16384}
                  value={
                    draft.target.mode === "custom_rect" ? draft.target.height : 1080
                  }
                  onChange={(e) => {
                    if (draft.target.mode !== "custom_rect") return;
                    setDraft({
                      ...draft,
                      target: {
                        ...draft.target,
                        height: Math.max(64, Number(e.target.value) || 1080)
                      }
                    });
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-emerald-300"
                />
              </div>
            </div>
          )}

          {/* Window Locks */}
          <div className="space-y-2 p-3 rounded-xl bg-slate-950/80 border border-slate-800">
            <label className="flex items-center justify-between text-xs font-semibold text-slate-200 cursor-pointer">
              <span>Luôn nổi trên cùng</span>
              <input
                type="checkbox"
                checked={draft.alwaysOnTop}
                onChange={(e) =>
                  setDraft({ ...draft, alwaysOnTop: e.target.checked })
                }
                className="w-4 h-4 rounded accent-emerald-500"
              />
            </label>
            <label className="flex items-center justify-between text-xs font-semibold text-slate-200 cursor-pointer">
              <span>Ẩn con trỏ chuột trên màn LED</span>
              <input
                type="checkbox"
                checked={draft.hideCursor}
                onChange={(e) =>
                  setDraft({ ...draft, hideCursor: e.target.checked })
                }
                className="w-4 h-4 rounded accent-emerald-500"
              />
            </label>
            <label className="flex items-center justify-between text-xs font-semibold text-slate-200 cursor-pointer">
              <span>Khóa vị trí cửa sổ</span>
              <input
                type="checkbox"
                checked={draft.lockWindow}
                onChange={(e) =>
                  setDraft({ ...draft, lockWindow: e.target.checked })
                }
                className="w-4 h-4 rounded accent-emerald-500"
              />
            </label>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-stage-border bg-slate-950">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Lưu</span>
          </button>
        </div>
      </div>
    </div>
  );
};
