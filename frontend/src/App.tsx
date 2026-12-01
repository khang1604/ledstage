import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";
import { CueInspector } from "./components/CueInspector";
import { CuePlaylist } from "./components/CuePlaylist";
import { OutputSettingsModal } from "./components/OutputSettingsModal";
import { PlayMusicMiniDeck } from "./components/PlayMusicMiniDeck";
import { PreviewProgramBar } from "./components/PreviewProgramBar";
import { TopToolbar } from "./components/TopToolbar";
import { useEventLink } from "./features/eventlink/useEventLink";
import { useHotkeys } from "./hooks/useHotkeys";
import {
  applyLedOutputConfig,
  exportShowJsonBrowser,
  FALLBACK_MONITORS,
  fetchMonitors,
  loadShowFileNative,
  parseShowJsonContent,
  saveShowFileNative,
  syncCueGoToBackend,
  syncJumpToCueBackend,
  syncSelectNextCueToBackend,
  syncShowProjectToBackend
} from "./services/tauriBridge";
import { showStore, useShowStore } from "./stores/useShowStore";
import type {
  CueItem,
  CueSource,
  MonitorDescriptor,
  OutputConfig
} from "./types/show";
import { pickNextFreeCueKeymap } from "./utils/keymapGuard";

interface ToastNotice {
  kind: "success" | "error";
  text: string;
}

export const App: React.FC = () => {
  const project = useShowStore((s) => s.project);
  const liveCueId = useShowStore((s) => s.liveCueId);
  const nextCueId = useShowStore((s) => s.nextCueId);

  const eventLink = useEventLink();

  const [monitors, setMonitors] =
    useState<MonitorDescriptor[]>(FALLBACK_MONITORS);
  const [editingCueId, setEditingCueId] = useState<string | null>(null);
  const [isOutputModalOpen, setIsOutputModalOpen] = useState(false);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const showNotice = useCallback((kind: ToastNotice["kind"], text: string) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    let active = true;
    void fetchMonitors().then((mons) => {
      if (!active) return;
      setMonitors(mons);
    });
    return () => {
      active = false;
    };
  }, []);

  const anyModalOpen = Boolean(editingCueId) || isOutputModalOpen;

  useHotkeys({
    disabled: anyModalOpen,
    cues: project.cues,
    playMusicDecks: eventLink.decks,
    onTriggerGo: () => {
      showStore.triggerGo();
      void syncCueGoToBackend();
    },
    onJumpToCue: (cueId) => {
      showStore.jumpToCue(cueId);
      void syncJumpToCueBackend(cueId);
    },
    onSelectPrevCue: () => {
      showStore.selectRelativeNextCue(-1);
      const nextId = showStore.getState().nextCueId;
      if (nextId) void syncSelectNextCueToBackend(nextId);
    },
    onSelectNextCue: () => {
      showStore.selectRelativeNextCue(1);
      const nextId = showStore.getState().nextCueId;
      if (nextId) void syncSelectNextCueToBackend(nextId);
    },
    onReorderSelectedCue: (direction) => {
      const selectedId = showStore.getState().nextCueId;
      if (!selectedId) return;
      showStore.reorderCue(selectedId, direction);
      void syncShowProjectToBackend(showStore.getState().project);
    },
    onTogglePlayMusicSlot: (slotId) => {
      eventLink.triggerPlayMusicDeck(slotId, "toggle");
    }
  });

  const handleToggleLedOutput = async () => {
    const nextConfig: OutputConfig = {
      ...project.output,
      active: !project.output.active
    };
    showStore.configureOutput(nextConfig);
    const res = await applyLedOutputConfig(nextConfig, monitors);
    if (res.success) {
      showNotice(
        "success",
        nextConfig.active ? "Đã bật màn hình LED" : "Đã tắt màn hình LED"
      );
    } else {
      showNotice("error", res.error.message);
    }
  };

  const handleSaveOutputSettings = async (nextConfig: OutputConfig) => {
    showStore.configureOutput(nextConfig);
    if (nextConfig.active) {
      await applyLedOutputConfig(nextConfig, monitors);
    }
    showNotice("success", "Đã lưu cấu hình màn LED");
  };

  const handleImportShowFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      const parsed = parseShowJsonContent(content);
      if (!parsed.success) {
        showNotice("error", parsed.error.message);
        return;
      }
      showStore.resetWithProject(parsed.data);
      void syncShowProjectToBackend(parsed.data);
      showNotice("success", `Đã mở "${parsed.data.name}"`);
    };
    reader.readAsText(file);
  };

  const handleSaveShow = async () => {
    const nativeRes = await saveShowFileNative(project);
    if (nativeRes) {
      if (nativeRes.success && nativeRes.data) {
        showNotice("success", "Đã lưu kịch bản");
      } else if (!nativeRes.success) {
        showNotice("error", nativeRes.error.message);
      }
      return;
    }
    exportShowJsonBrowser(project);
    void syncShowProjectToBackend(project);
    showNotice("success", "Đã lưu kịch bản");
  };

  const handleAddNewCue = () => {
    const nextIdx = project.cues.length + 1;
    const autoKeymap = pickNextFreeCueKeymap(project.cues, eventLink.decks);
    const newCue: CueItem = {
      id: `cue-${Date.now().toString(36)}`,
      title: `Tiết mục #${nextIdx}`,
      keymap: autoKeymap,
      source: {
        type: "video",
        path: `media/tiet_muc_${nextIdx}.mp4`,
        durationMs: 90000,
        hasAudio: false
      },
      loopMode: "once",
      inPointMs: 0,
      outPointMs: null,
      transition: { kind: "fade", durationMs: 500 },
      volume: 1.0,
      muted: true,
      fadeAudio: true,
      linkedAudioSlotId: null,
      linkedAudioLabel: null
    };
    showStore.addCue(newCue);
    setEditingCueId(newCue.id);
  };

  const handleAttachLocalMedia = (cueId: string, file: File) => {
    const target = project.cues.find((c) => c.id === cueId);
    if (!target) return;
    const isImage = file.type.startsWith("image/");
    const objectUrl = URL.createObjectURL(file);
    const updatedSource: CueSource = isImage
      ? { type: "image", path: file.name, durationMs: 0, objectUrl }
      : {
          type: "video",
          path: file.name,
          durationMs: 90000,
          hasAudio: true,
          objectUrl
        };
    showStore.updateCue(cueId, {
      source: updatedSource,
      muted: isImage
    });
    showNotice("success", `Đã gắn "${file.name}"`);
  };

  const editingCue = editingCueId
    ? project.cues.find((c) => c.id === editingCueId) ?? null
    : null;

  return (
    <div className="relative flex flex-col h-screen w-screen bg-stage-bg text-slate-100 overflow-hidden font-sans select-none">
      {/* Ultra-minimal Top Header */}
      <TopToolbar
        project={project}
        playMusicConnected={eventLink.playMusicConnected}
        onChangeShowName={(name) => showStore.updateProjectMeta({ name })}
        onTriggerNativeOpen={async () => {
          const res = await loadShowFileNative();
          if (!res) return false;
          if (res.success && res.data) {
            showStore.resetWithProject(res.data);
            showNotice("success", `Đã mở "${res.data.name}"`);
          } else if (!res.success) {
            showNotice("error", res.error.message);
          }
          return true;
        }}
        onImportShowFile={handleImportShowFile}
        onSaveShow={() => void handleSaveShow()}
        onToggleLedOutput={() => void handleToggleLedOutput()}
        onOpenOutputSettings={() => setIsOutputModalOpen(true)}
        onReconnectPlayMusic={() => {
          eventLink.reconnectLocalhost();
          showNotice("success", "Đang kết nối lại PlayMusic...");
        }}
      />

      {/* Tier 1: 3-Column Broadcast Monitors (16:9 ~92% width + Single Green CTA + Clock + Đóng băng) */}
      <PreviewProgramBar onEditCue={(cueId) => setEditingCueId(cueId)} />

      {/* Tier 2: Draggable 2-3 Col Cue Card Grid (Left) + Full-Height Loaded-Only PlayMusic (Right) */}
      <main className="led-tier-bottom flex-1 min-h-0 grid grid-cols-12 gap-2.5 px-3.5 py-2.5 overflow-hidden">
        <div className="col-span-12 lg:col-span-8 min-h-0 h-full overflow-hidden">
          <CuePlaylist
            cues={project.cues}
            playMusicDecks={eventLink.decks}
            liveCueId={liveCueId}
            nextCueId={nextCueId}
            onSelectNext={(id) => {
              showStore.selectNextCue(id);
              void syncSelectNextCueToBackend(id);
            }}
            onJumpLive={(id) => {
              showStore.jumpToCue(id);
              void syncJumpToCueBackend(id);
            }}
            onEditCue={(id) => setEditingCueId(id)}
            onMoveCueToIndex={(cueId, targetIndex) => {
              showStore.moveCueToIndex(cueId, targetIndex);
              void syncShowProjectToBackend(showStore.getState().project);
            }}
            onPairCueAudio={(cueId, slotId, label) => {
              showStore.pairCueWithAudio(cueId, slotId, label);
              void syncShowProjectToBackend(showStore.getState().project);
            }}
            onAttachLocalMedia={handleAttachLocalMedia}
            onAddNewCue={handleAddNewCue}
          />
        </div>

        <aside className="col-span-12 lg:col-span-4 min-h-0 h-full overflow-hidden">
          <PlayMusicMiniDeck
            connected={eventLink.playMusicConnected}
            decks={eventLink.decks}
            cues={project.cues}
            onTriggerDeck={(slotId, action) =>
              eventLink.triggerPlayMusicDeck(slotId, action)
            }
            onPanicAudio={() => eventLink.triggerPlayMusicPanic()}
            onReconnect={() => eventLink.reconnectLocalhost()}
          />
        </aside>
      </main>

      {/* Toast Notification (Zero bottom footer bar) */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-4 right-4 z-50 flex items-center gap-2 px-3.5 py-2 rounded-xl border shadow-2xl text-xs font-bold ${
            toast.kind === "success"
              ? "bg-slate-900 border-emerald-500 text-emerald-200"
              : "bg-slate-900 border-rose-500 text-rose-200"
          }`}
        >
          {toast.kind === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Compact Cue Inspector Modal */}
      {editingCue && (
        <CueInspector
          key={editingCue.id}
          cue={editingCue}
          allCues={project.cues}
          playMusicDecks={eventLink.decks}
          onClose={() => setEditingCueId(null)}
          onSaveCue={(cueId, updated) => {
            showStore.updateCue(cueId, updated);
            void syncShowProjectToBackend(showStore.getState().project);
            showNotice("success", `Đã lưu "${updated.title}"`);
          }}
          onDeleteCue={(cueId) => {
            showStore.removeCue(cueId);
            void syncShowProjectToBackend(showStore.getState().project);
            showNotice("success", "Đã xóa tiết mục");
          }}
          onAttachMediaFile={handleAttachLocalMedia}
        />
      )}

      {/* Minimal Output Settings Modal */}
      {isOutputModalOpen && (
        <OutputSettingsModal
          isOpen={isOutputModalOpen}
          config={project.output}
          monitors={monitors}
          onClose={() => setIsOutputModalOpen(false)}
          onSave={(nextCfg) => void handleSaveOutputSettings(nextCfg)}
        />
      )}
    </div>
  );
};
