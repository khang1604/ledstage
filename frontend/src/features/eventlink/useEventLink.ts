import { useCallback, useEffect, useRef, useState } from "react";
import {
  encodeEventLinkFrame,
  parseEventLinkFrame,
  type AudioDeckAction,
  type DeckSummary,
  type EventLinkMessage,
  type LedStageSnapshotMessage
} from "@event-suite/protocol";
import {
  EVENTLINK_DEFAULT_HOST,
  EVENTLINK_DEFAULT_PORT,
  SNAPSHOT_THROTTLE_MS
} from "../../constants/stageTheme";
import { isTauriRuntime } from "../../services/tauriBridge";
import {
  cueHasEffectiveAudio,
  getCueEffectiveDurationMs
} from "../../stores/showEngineHelpers";
import { showStore } from "../../stores/useShowStore";

function buildLedStageSnapshot(): LedStageSnapshotMessage {
  const state = showStore.getState();
  const liveCue =
    state.project.cues.find((c) => c.id === state.liveCueId) ?? null;
  const remainingSec =
    liveCue?.linkedAudioSlotId !== null && state.pairedSongDurationSec > 0
      ? state.pairedSongRemainingSec
      : state.liveDurationMs > 0
      ? Math.max(0, (state.liveDurationMs - state.liveElapsedMs) / 1000)
      : 0;

  return {
    type: "ledstage.snapshot",
    showName: state.project.name.slice(0, 256),
    outputActive: state.project.output.active,
    liveCueId: state.liveCueId,
    nextCueId: state.nextCueId,
    liveCueTitle: liveCue ? liveCue.title.slice(0, 256) : null,
    remainingSeconds: Math.round(remainingSec * 10) / 10,
    isBlackout: false,
    isLogoActive: false,
    overlayVisible: false,
    cues: state.project.cues.slice(0, 100).map((cue, index) => ({
      id: cue.id,
      index,
      title: cue.title.slice(0, 256),
      kind: cue.source.type,
      color: "slate",
      hasAudio: cueHasEffectiveAudio(cue),
      durationSeconds: Math.round(getCueEffectiveDurationMs(cue) / 100) / 10
    })),
    triggers: [
      {
        id: "freeze",
        label: "Đóng băng",
        kind: "freeze",
        active: state.isFrozen,
        color: "cyan"
      }
    ]
  };
}

export function useEventLink() {
  const [wsConnected, setWsConnected] = useState(false);
  const [playMusicConnected, setPlayMusicConnected] = useState(false);
  const [decks, setDecks] = useState<DeckSummary[]>([]);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const peerIdRef = useRef(`ledstage-${Math.random().toString(36).slice(2, 10)}`);

  const sendMessage = useCallback((msg: EventLinkMessage): void => {
    const encoded = encodeEventLinkFrame(msg);
    if (!encoded.success) return;

    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(encoded.data);
      return;
    }

    if (isTauriRuntime()) {
      void import("@tauri-apps/api/core").then(({ invoke }) =>
        invoke("send_eventlink_command", { message: msg }).catch(() => undefined)
      );
    }
  }, []);

  const handleIncomingMessage = useCallback(
    (msg: EventLinkMessage) => {
      if (msg.type === "auth_result") {
        if (msg.success && !isTauriRuntime()) {
          sendMessage(buildLedStageSnapshot());
        }
        return;
      }

      if (msg.type === "hello") {
        if (msg.peerId !== peerIdRef.current) {
          if (msg.role === "playmusic") {
            setPlayMusicConnected(true);
          }
          if (!isTauriRuntime()) {
            sendMessage(buildLedStageSnapshot());
          }
        }
        return;
      }

      if (msg.type === "playmusic.snapshot") {
        setPlayMusicConnected(true);
        setDecks(msg.decks);
        showStore.syncPlayMusicDecks(msg.decks);
        return;
      }

      if (msg.type === "led.cue.command") {
        if (msg.action === "go") {
          showStore.triggerGo();
        } else if (msg.action === "jump" && msg.cueId) {
          showStore.jumpToCue(msg.cueId);
        }
        return;
      }

      if (msg.type === "led.trigger.command" && msg.triggerId === "freeze") {
        showStore.toggleFreeze();
      }
    },
    [sendMessage]
  );

  // Browser-only localhost WebSocket client + auto-reconnect
  useEffect(() => {
    if (isTauriRuntime() || typeof WebSocket === "undefined") return undefined;

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = 1000;

    const connect = () => {
      if (disposed) return;
      const wsUrl = `ws://${EVENTLINK_DEFAULT_HOST}:${EVENTLINK_DEFAULT_PORT}/ws`;
      let socket: WebSocket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        reconnectTimer = setTimeout(connect, backoffMs);
        backoffMs = Math.min(8000, backoffMs * 1.8);
        return;
      }
      wsRef.current = socket;

      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        backoffMs = 1000;
        setWsConnected(true);

        const helloMsg: EventLinkMessage = {
          type: "hello",
          peerId: peerIdRef.current,
          appName: "LEDStage",
          role: "ledstage",
          version: "1.0.0",
          capabilities: ["led.cues"]
        };
        const helloFrame = encodeEventLinkFrame(helloMsg);
        if (helloFrame.success) socket.send(helloFrame.data);

        const snapFrame = encodeEventLinkFrame(buildLedStageSnapshot());
        if (snapFrame.success) socket.send(snapFrame.data);
      };

      socket.onmessage = (event: MessageEvent) => {
        if (typeof event.data !== "string") return;
        const parsed = parseEventLinkFrame(event.data);
        if (parsed.success) {
          handleIncomingMessage(parsed.data);
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        setPlayMusicConnected(false);
        if (!disposed) {
          reconnectTimer = setTimeout(connect, backoffMs);
          backoffMs = Math.min(8000, Math.round(backoffMs * 1.6));
        }
      };

      socket.onerror = () => {
        socket.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [handleIncomingMessage, reconnectNonce]);

  // Listen to Tauri native EventLink bridge when running inside Tauri desktop
  useEffect(() => {
    if (!isTauriRuntime()) return undefined;
    let unlistenFn: (() => void) | null = null;
    let cancelled = false;
    setWsConnected(true);

    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<unknown>("eventlink://message", (event) => {
          if (cancelled) return;
          const raw =
            typeof event.payload === "string"
              ? event.payload
              : JSON.stringify(event.payload);
          const parsed = parseEventLinkFrame(raw);
          if (parsed.success) {
            handleIncomingMessage(parsed.data);
          }
        })
      )
      .then((unlisten) => {
        if (cancelled) unlisten();
        else unlistenFn = unlisten;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (unlistenFn) unlistenFn();
    };
  }, [handleIncomingMessage]);

  // Forward ShowStore paired-song audio commands (restart / pause / play / stop)
  // Both in Browser mode AND for direct frontend actions in Tauri mode
  useEffect(() => {
    if (isTauriRuntime()) return undefined;
    return showStore.onAudioCommand((cmd) => {
      sendMessage(cmd);
    });
  }, [sendMessage]);

  // Throttled broadcast of ledstage.snapshot in Browser mode
  useEffect(() => {
    if (isTauriRuntime()) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastSentAt = 0;

    const unsubscribe = showStore.subscribe(() => {
      const now = Date.now();
      const elapsed = now - lastSentAt;
      if (elapsed >= SNAPSHOT_THROTTLE_MS) {
        lastSentAt = now;
        sendMessage(buildLedStageSnapshot());
      } else if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          lastSentAt = Date.now();
          sendMessage(buildLedStageSnapshot());
        }, SNAPSHOT_THROTTLE_MS - elapsed);
      }
    });

    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [sendMessage]);

  const reconnectLocalhost = useCallback(() => {
    if (isTauriRuntime()) {
      void import("@tauri-apps/api/core").then(({ invoke }) =>
        invoke("configure_eventlink", {
          config: {
            host: EVENTLINK_DEFAULT_HOST,
            port: EVENTLINK_DEFAULT_PORT,
            pin: "",
            lanEnabled: false
          }
        }).catch(() => undefined)
      );
      return;
    }
    setReconnectNonce((n) => n + 1);
  }, []);

  const triggerPlayMusicDeck = useCallback(
    (slotId: number, action: AudioDeckAction = "toggle", fadeMs = 400) => {
      sendMessage({
        type: "audio.deck.command",
        action,
        slotId,
        fadeMs
      });
    },
    [sendMessage]
  );

  const triggerPlayMusicPanic = useCallback(() => {
    sendMessage({
      type: "audio.panic.command",
      fadeMs: 300
    });
  }, [sendMessage]);

  return {
    wsConnected,
    playMusicConnected,
    decks,
    reconnectLocalhost,
    triggerPlayMusicDeck,
    triggerPlayMusicPanic
  };
}
