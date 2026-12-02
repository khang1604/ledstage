import type { CueItem, TransitionSpec } from "../types/show";

const PROJECTOR_SYNC_CHANNEL = "ledstage-projector-sync";

export interface ProjectorStatePacket {
  liveCue: CueItem | null;
  previousCue: CueItem | null;
  activeTransition: TransitionSpec | null;
  transitionProgress: number;
  isPlaying: boolean;
  isFrozen: boolean;
  masterVolume: number;
  masterMuted: boolean;
  hideCursor: boolean;
}

type SyncWireMessage =
  | { type: "state"; payload: ProjectorStatePacket }
  | { type: "request-state" };

let operatorChannel: BroadcastChannel | null = null;
let latestPacket: ProjectorStatePacket | null = null;

function getOperatorChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!operatorChannel) {
    operatorChannel = new BroadcastChannel(PROJECTOR_SYNC_CHANNEL);
    operatorChannel.onmessage = (ev: MessageEvent<SyncWireMessage>) => {
      if (ev.data?.type === "request-state" && latestPacket && operatorChannel) {
        operatorChannel.postMessage({ type: "state", payload: latestPacket });
      }
    };
  }
  return operatorChannel;
}

export function publishProjectorState(packet: ProjectorStatePacket): void {
  latestPacket = packet;
  const ch = getOperatorChannel();
  if (ch) {
    try {
      ch.postMessage({ type: "state", payload: packet });
    } catch {
      // Safe to ignore
    }
  }
}

export function subscribeProjectorState(
  onState: (packet: ProjectorStatePacket) => void
): () => void {
  if (typeof BroadcastChannel === "undefined") {
    return () => undefined;
  }
  const ch = new BroadcastChannel(PROJECTOR_SYNC_CHANNEL);
  ch.onmessage = (ev: MessageEvent<SyncWireMessage>) => {
    if (ev.data?.type === "state") {
      onState(ev.data.payload);
    }
  };
  ch.postMessage({ type: "request-state" });
  return () => {
    ch.close();
  };
}
