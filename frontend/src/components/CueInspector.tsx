import React, { useEffect, useState } from "react";
import {
  X,
  Check,
  Upload,
  Trash2,
  Keyboard,
  Monitor,
  Camera,
  RefreshCw,
  Square,
  Globe
} from "lucide-react";
import type { DeckSummary } from "@event-suite/protocol";
import {
  LOOP_MODE_LABELS,
  SOURCE_TYPE_LABELS,
  TRANSITION_KIND_LABELS
} from "../constants/stageTheme";
import {
  getLiveStreamLabel,
  hasLiveStream,
  listVideoCaptureDevices,
  startCameraCaptureForCue,
  startScreenCaptureForCue,
  stopLiveStreamForCue,
  subscribeLiveStreams,
  type CaptureDeviceOption
} from "../features/canvas/liveStreamRegistry";
import { resolveWebEmbed } from "../features/canvas/webEmbedHelper";
import type {
  CueItem,
  CueSource,
  CueSourceType,
  LoopMode,
  TransitionKind
} from "../types/show";
import {
  filterLoadedPlayMusicDecks,
  normalizeKeyboardEventKey,
  validateCueKeymapAssignment
} from "../utils/keymapGuard";

export interface CueInspectorProps {
  cue: CueItem;
  allCues: CueItem[];
  playMusicDecks: DeckSummary[];
  onClose: () => void;
  onSaveCue: (cueId: string, updated: CueItem) => void;
  onDeleteCue: (cueId: string) => void;
  onAttachMediaFile: (cueId: string, file: File) => void;
}

// Show ONLY the 5 real working sources (NDI hidden until external SDK is integrated)
const ALLOWED_SOURCE_TYPES: CueSourceType[] = [
  "video",
  "image",
  "screen",
  "capture_card",
  "web"
];

function buildDefaultSourceForType(
  type: CueSourceType,
  prev: CueSource
): CueSource {
  switch (type) {
    case "video":
      return {
        type: "video",
        path: prev.type === "video" ? prev.path : "",
        durationMs: 0,
        hasAudio: true
      };
    case "image":
      return {
        type: "image",
        path: prev.type === "image" ? prev.path : "",
        durationMs: 0
      };
    case "capture_card":
      return {
        type: "capture_card",
        deviceId: prev.type === "capture_card" ? prev.deviceId : "",
        label: prev.type === "capture_card" ? prev.label : "Camera / Card HDMI"
      };
    case "screen":
      return {
        type: "screen",
        targetId: prev.type === "screen" ? prev.targetId : "screen-live",
        label: prev.type === "screen" ? prev.label : "Chưa chọn cửa sổ / màn hình"
      };
    case "web":
      return {
        type: "web",
        url: prev.type === "web" ? prev.url : "https://www.youtube.com/watch?v=",
        fps: 30
      };
    case "ndi":
      return { type: "ndi", sourceName: "NDI" };
  }
}

export const CueInspector: React.FC<CueInspectorProps> = ({
  cue,
  allCues,
  playMusicDecks,
  onClose,
  onSaveCue,
  onDeleteCue,
  onAttachMediaFile
}) => {
  const [draft, setDraft] = useState<CueItem>(() => structuredClone(cue));
  const [isCapturingKey, setIsCapturingKey] = useState(false);
  const [keymapError, setKeymapError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isStartingCapture, setIsStartingCapture] = useState(false);
  const [streamConnected, setStreamConnected] = useState(() =>
    hasLiveStream(cue.id)
  );
  const [liveLabel, setLiveLabel] = useState<string | null>(() =>
    getLiveStreamLabel(cue.id)
  );
  const [cameraDevices, setCameraDevices] = useState<CaptureDeviceOption[]>([]);
  const [isScanningCameras, setIsScanningCameras] = useState(false);

  const loadedDecks = filterLoadedPlayMusicDecks(playMusicDecks);

  useEffect(() => {
    return subscribeLiveStreams(() => {
      setStreamConnected(hasLiveStream(draft.id));
      setLiveLabel(getLiveStreamLabel(draft.id));
    });
  }, [draft.id]);

  const scanCameras = async () => {
    setIsScanningCameras(true);
    setCaptureError(null);
    try {
      const devices = await listVideoCaptureDevices();
      setCameraDevices(devices);
      if (devices.length === 0) {
        setCaptureError("Không tìm thấy Camera hoặc Card thu HDMI nào đang kết nối.");
      } else if (
        draft.source.type === "capture_card" &&
        (!draft.source.deviceId || draft.source.deviceId === "hdmi-0")
      ) {
        const first = devices[0];
        setDraft((prev) => ({
          ...prev,
          source: {
            type: "capture_card",
            deviceId: first.deviceId,
            label: first.label
          }
        }));
      }
    } catch (err) {
      setCaptureError(
        err instanceof Error ? err.message : "Không quét được thiết bị camera."
      );
    } finally {
      setIsScanningCameras(false);
    }
  };

  useEffect(() => {
    if (draft.source.type === "capture_card") {
      void scanCameras();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.source.type]);

  const handlePickScreen = async () => {
    setIsStartingCapture(true);
    setCaptureError(null);
    try {
      const { label } = await startScreenCaptureForCue(draft.id);
      setDraft((prev) => ({
        ...prev,
        title: /^Tiết mục #\d+$/i.test(prev.title) ? label : prev.title,
        source: {
          type: "screen",
          targetId: `live-${draft.id}`,
          label
        }
      }));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Đã hủy hoặc không thể quay màn hình.";
      if (!msg.toLowerCase().includes("abort") && !msg.toLowerCase().includes("cancel")) {
        setCaptureError(msg);
      }
    } finally {
      setIsStartingCapture(false);
    }
  };

  const handleStartCamera = async () => {
    if (draft.source.type !== "capture_card") return;
    setIsStartingCapture(true);
    setCaptureError(null);
    try {
      const res = await startCameraCaptureForCue(
        draft.id,
        draft.source.deviceId
      );
      setDraft((prev) => ({
        ...prev,
        title: /^Tiết mục #\d+$/i.test(prev.title) ? res.label : prev.title,
        source: {
          type: "capture_card",
          deviceId: res.deviceId,
          label: res.label
        }
      }));
    } catch (err) {
      setCaptureError(
        err instanceof Error
          ? err.message
          : "Không thể mở Camera / Card thu HDMI."
      );
    } finally {
      setIsStartingCapture(false);
    }
  };

  const handleCaptureKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (
      e.key === "Shift" ||
      e.key === "Control" ||
      e.key === "Alt" ||
      e.key === "Meta"
    ) {
      return;
    }

    const candidate = normalizeKeyboardEventKey(e.nativeEvent);
    if (!candidate) return;

    const check = validateCueKeymapAssignment({
      candidateKey: candidate,
      editingCueId: draft.id,
      cues: allCues,
      playMusicDecks
    });

    if (!check.valid) {
      setKeymapError(check.errorMessage ?? "Phím này không hợp lệ");
      setIsCapturingKey(false);
      return;
    }

    setKeymapError(null);
    setDraft({ ...draft, keymap: check.normalizedKey });
    setIsCapturingKey(false);
  };

  const webEmbed =
    draft.source.type === "web"
      ? resolveWebEmbed(draft.source.url, { autoplay: false, muted: true })
      : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-2xl bg-stage-surface border border-stage-border shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-stage-border bg-slate-950">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-white">
            Sửa tiết mục
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Compact Form Body */}
        <div className="p-4 space-y-3.5 max-h-[78vh] overflow-y-auto">
          {/* Row 1: Tên + Phím tắt */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Tên tiết mục
              </label>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-bold text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Phím tắt
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setKeymapError(null);
                    setIsCapturingKey(true);
                  }}
                  onBlur={() => setIsCapturingKey(false)}
                  onKeyDown={isCapturingKey ? handleCaptureKeyDown : undefined}
                  className={`flex-1 px-2.5 py-1.5 rounded-lg border text-xs font-mono font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    isCapturingKey
                      ? "bg-blue-950 border-blue-400 text-blue-200 ring-1 ring-blue-400"
                      : "bg-slate-950 border-slate-700 text-white hover:border-slate-500"
                  }`}
                >
                  <Keyboard className="w-3.5 h-3.5 text-blue-400" />
                  <span>
                    {isCapturingKey
                      ? "Nhấn phím..."
                      : draft.keymap || "Chưa gán"}
                  </span>
                </button>
                {draft.keymap && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeymapError(null);
                      setDraft({ ...draft, keymap: "" });
                    }}
                    title="Xóa phím tắt"
                    aria-label="Xóa phím tắt"
                    className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {keymapError && (
            <div
              role="alert"
              className="px-3 py-2 rounded-lg bg-amber-950/70 border border-amber-600/70 text-xs font-semibold text-amber-200"
            >
              {keymapError}
            </div>
          )}

          {/* Row 2: Loại nguồn & Cấu hình thật */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Loại nguồn
              </label>
              <select
                value={draft.source.type === "ndi" ? "video" : draft.source.type}
                onChange={(e) => {
                  setCaptureError(null);
                  const nextType = e.target.value as CueSourceType;
                  if (nextType !== draft.source.type) {
                    stopLiveStreamForCue(draft.id);
                  }
                  setDraft({
                    ...draft,
                    source: buildDefaultSourceForType(nextType, draft.source)
                  });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {ALLOWED_SOURCE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {SOURCE_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                {draft.source.type === "video" || draft.source.type === "image"
                  ? "Tệp nguồn"
                  : draft.source.type === "web"
                  ? "Địa chỉ Web / YouTube / Google Slides"
                  : draft.source.type === "screen"
                  ? "Cửa sổ / Màn hình đang quay"
                  : "Thiết bị Camera / Card HDMI"}
              </label>

              {(draft.source.type === "video" ||
                draft.source.type === "image") && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={draft.source.path}
                    placeholder="Chọn file video hoặc ảnh..."
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        source: {
                          ...draft.source,
                          path: e.target.value
                        } as CueSource
                      })
                    }
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-200"
                  />
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer flex-shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Chọn</span>
                    <input
                      type="file"
                      accept={
                        draft.source.type === "image"
                          ? "image/*"
                          : "video/*,image/*"
                      }
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const objectUrl = URL.createObjectURL(file);
                          onAttachMediaFile(draft.id, file);
                          setDraft({
                            ...draft,
                            title: /^Tiết mục #\d+$/i.test(draft.title)
                              ? file.name.replace(/\.[^/.]+$/, "")
                              : draft.title,
                            source: {
                              ...draft.source,
                              path: file.name,
                              objectUrl
                            } as CueSource
                          });
                        }
                      }}
                    />
                  </label>
                </div>
              )}

              {draft.source.type === "screen" && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isStartingCapture}
                      onClick={() => void handlePickScreen()}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      <Monitor className="w-3.5 h-3.5" />
                      <span>
                        {isStartingCapture
                          ? "Đang mở hộp thoại chọn..."
                          : streamConnected
                          ? "Đổi cửa sổ / màn hình..."
                          : "Chọn cửa sổ / màn hình..."}
                      </span>
                    </button>
                    {streamConnected && (
                      <button
                        type="button"
                        onClick={() => stopLiveStreamForCue(draft.id)}
                        title="Ngắt quay màn hình"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-950 hover:bg-rose-900 text-rose-200 border border-rose-700/60 text-xs font-bold cursor-pointer"
                      >
                        <Square className="w-3 h-3" />
                        <span>Ngắt</span>
                      </button>
                    )}
                  </div>
                  <div className="text-[11px] font-medium flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full flex-shrink-0 ${
                        streamConnected ? "bg-emerald-400" : "bg-slate-600"
                      }`}
                    />
                    <span
                      className={`truncate ${
                        streamConnected ? "text-emerald-300" : "text-slate-400"
                      }`}
                    >
                      {streamConnected
                        ? `Đang thu: ${liveLabel || draft.source.label}`
                        : "Chưa kết nối — bấm nút trên để chọn PowerPoint, Chrome, Zoom hoặc màn hình"}
                    </span>
                  </div>
                </div>
              )}

              {draft.source.type === "capture_card" && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <select
                      value={draft.source.deviceId}
                      onChange={(e) => {
                        const chosen = cameraDevices.find(
                          (d) => d.deviceId === e.target.value
                        );
                        setDraft({
                          ...draft,
                          source: {
                            type: "capture_card",
                            deviceId: e.target.value,
                            label: chosen?.label || "Camera / Card HDMI"
                          }
                        });
                      }}
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                    >
                      {cameraDevices.length === 0 && (
                        <option value="">(Chưa tìm thấy camera / HDMI)</option>
                      )}
                      {cameraDevices.map((dev) => (
                        <option key={dev.deviceId} value={dev.deviceId}>
                          {dev.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={isScanningCameras}
                      onClick={() => void scanCameras()}
                      title="Quét lại thiết bị Camera / USB HDMI"
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer flex-shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          isScanningCameras ? "animate-spin" : ""
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      disabled={isStartingCapture}
                      onClick={() =>
                        streamConnected
                          ? stopLiveStreamForCue(draft.id)
                          : void handleStartCamera()
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer flex-shrink-0 ${
                        streamConnected
                          ? "bg-rose-950 hover:bg-rose-900 text-rose-200 border border-rose-700/60"
                          : "bg-purple-600 hover:bg-purple-500 text-white"
                      }`}
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{streamConnected ? "Ngắt" : "Kết nối"}</span>
                    </button>
                  </div>
                  <div className="text-[11px] font-medium flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full flex-shrink-0 ${
                        streamConnected ? "bg-emerald-400" : "bg-slate-600"
                      }`}
                    />
                    <span
                      className={`truncate ${
                        streamConnected ? "text-emerald-300" : "text-slate-400"
                      }`}
                    >
                      {streamConnected
                        ? `Đang thu live: ${liveLabel || draft.source.label}`
                        : "Chọn Webcam / USB HDMI Capture Card rồi bấm Kết nối"}
                    </span>
                  </div>
                </div>
              )}

              {draft.source.type === "web" && (
                <div className="space-y-1.5">
                  <input
                    type="url"
                    placeholder="https://www.youtube.com/watch?v=... hoặc link Slides/Canva"
                    value={draft.source.url}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        source: {
                          type: "web",
                          url: e.target.value,
                          fps: 30
                        }
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-200"
                  />
                  {webEmbed && (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <Globe
                        className={`w-3.5 h-3.5 flex-shrink-0 ${
                          webEmbed.valid ? "text-emerald-400" : "text-amber-400"
                        }`}
                      />
                      <span
                        className={
                          webEmbed.valid ? "text-emerald-300" : "text-amber-300"
                        }
                      >
                        {webEmbed.valid
                          ? webEmbed.provider === "youtube"
                            ? "YouTube hợp lệ — tự động đổi sang trình phát nhúng toàn màn hình"
                            : webEmbed.provider === "google-slides"
                            ? "Google Slides hợp lệ — tự động chuyển sang chế độ trình chiếu"
                            : webEmbed.provider === "vimeo"
                            ? "Vimeo hợp lệ — tự động nhúng toàn màn hình"
                            : "URL Web hợp lệ (nếu trang chặn nhúng iframe, hãy dùng Quay cửa sổ)"
                          : webEmbed.reason}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {captureError && (
            <div
              role="alert"
              className="px-3 py-2 rounded-lg bg-rose-950/70 border border-rose-700/70 text-xs font-semibold text-rose-200"
            >
              {captureError}
            </div>
          )}

          {/* Row 3: Nhạc đi kèm (PlayMusic) */}
          <div>
            <label className="block text-[11px] font-bold text-slate-300 mb-1">
              Nhạc đi kèm (PlayMusic)
            </label>
            <select
              value={draft.linkedAudioSlotId ?? ""}
              onChange={(e) => {
                const slotId = e.target.value ? Number(e.target.value) : null;
                const matchedDeck =
                  slotId !== null
                    ? loadedDecks.find((d) => d.id === slotId)
                    : undefined;
                setDraft({
                  ...draft,
                  linkedAudioSlotId: slotId,
                  linkedAudioLabel:
                    slotId !== null
                      ? matchedDeck?.label ?? `Bài #${slotId}`
                      : null
                });
              }}
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
            >
              <option value="">Không ghép nhạc</option>
              {draft.linkedAudioSlotId !== null &&
                !loadedDecks.some((d) => d.id === draft.linkedAudioSlotId) && (
                  <option value={draft.linkedAudioSlotId}>
                    #{draft.linkedAudioSlotId} —{" "}
                    {draft.linkedAudioLabel || `Bài #${draft.linkedAudioSlotId}`}
                  </option>
                )}
              {loadedDecks.map((d) => (
                <option key={d.id} value={d.id}>
                  #{d.id} [{d.keymap || "-"}] — {d.label}
                </option>
              ))}
            </select>
          </div>

          {/* Row 4: Chế độ lặp & Hiệu ứng chuyển cảnh + ms */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Chế độ lặp
              </label>
              <select
                value={draft.loopMode}
                onChange={(e) =>
                  setDraft({ ...draft, loopMode: e.target.value as LoopMode })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {(Object.keys(LOOP_MODE_LABELS) as LoopMode[]).map((lm) => (
                  <option key={lm} value={lm}>
                    {LOOP_MODE_LABELS[lm]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Chuyển cảnh (ms)
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={draft.transition.kind}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      transition: {
                        ...draft.transition,
                        kind: e.target.value as TransitionKind
                      }
                    })
                  }
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                >
                  {(
                    ["cut", "fade", "slide_left", "slide_up"] as TransitionKind[]
                  ).map((tk) => (
                    <option key={tk} value={tk}>
                      {TRANSITION_KIND_LABELS[tk]}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  step={100}
                  value={draft.transition.durationMs}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      transition: {
                        ...draft.transition,
                        durationMs: Math.max(0, Number(e.target.value) || 0)
                      }
                    })
                  }
                  className="w-20 px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-center text-blue-300"
                />
              </div>
            </div>
          </div>

          {/* Row 5: Âm lượng / Tắt tiếng (Video & Screen Capture) */}
          {(draft.source.type === "video" ||
            draft.source.type === "screen") && (
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={
                    !draft.muted &&
                    (draft.source.type !== "video" ||
                      draft.source.hasAudio !== false)
                  }
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      muted: !e.target.checked,
                      source:
                        draft.source.type === "video"
                          ? { ...draft.source, hasAudio: e.target.checked }
                          : draft.source
                    })
                  }
                  className="w-4 h-4 rounded accent-emerald-500"
                />
                <span>
                  {draft.source.type === "screen"
                    ? `Âm thanh cửa sổ (${Math.round(draft.volume * 100)}%)`
                    : `Âm thanh Video (${Math.round(draft.volume * 100)}%)`}
                </span>
              </label>

              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={draft.volume}
                onChange={(e) =>
                  setDraft({ ...draft, volume: Number(e.target.value) })
                }
                className="w-36"
              />
            </div>
          )}
        </div>

        {/* Footer: Bottom-left Xóa with confirmation | Bottom-right Hủy + Lưu */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-stage-border bg-slate-950">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-950/60 hover:bg-rose-900 text-rose-300 border border-rose-800/60 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  stopLiveStreamForCue(draft.id);
                  onDeleteCue(draft.id);
                  onClose();
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
              >
                Xác nhận xóa
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                Giữ lại
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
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
                onSaveCue(draft.id, draft);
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
    </div>
  );
};
