import { getLiveStream } from "./liveStreamRegistry";

const MIRROR_CHANNEL_NAME = "ledstage-webrtc-mirror";

type MirrorSignal =
  | { type: "request-stream"; cueId: string }
  | { type: "offer"; cueId: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; cueId: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; cueId: string; from: "sender" | "receiver"; candidate: RTCIceCandidateInit }
  | { type: "stream-ended"; cueId: string };

/**
 * Operator window side: listens for stream requests from the 2nd LED Output WebviewWindow
 * and mirrors live `MediaStream`s (Screen Capture / USB HDMI Camera) over an in-memory
 * local RTCPeerConnection via BroadcastChannel (zero network, zero double OS prompts).
 */
export function startOperatorStreamMirrorHost(): () => void {
  if (
    typeof BroadcastChannel === "undefined" ||
    typeof RTCPeerConnection === "undefined"
  ) {
    return () => undefined;
  }

  const channel = new BroadcastChannel(MIRROR_CHANNEL_NAME);
  let activePc: RTCPeerConnection | null = null;
  let activeCueId: string | null = null;

  const closeCurrent = () => {
    if (activePc) {
      activePc.close();
      activePc = null;
    }
    activeCueId = null;
  };

  channel.onmessage = async (event: MessageEvent<MirrorSignal>) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "request-stream") {
      closeCurrent();
      const stream = getLiveStream(msg.cueId);
      if (!stream) {
        channel.postMessage({ type: "stream-ended", cueId: msg.cueId });
        return;
      }

      const pc = new RTCPeerConnection();
      activePc = pc;
      activeCueId = msg.cueId;

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate && activeCueId === msg.cueId) {
          channel.postMessage({
            type: "ice",
            cueId: msg.cueId,
            from: "sender",
            candidate: ev.candidate.toJSON()
          });
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        channel.postMessage({ type: "offer", cueId: msg.cueId, sdp: offer });
      } catch {
        closeCurrent();
      }
      return;
    }

    if (msg.type === "answer" && activePc && activeCueId === msg.cueId) {
      try {
        await activePc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      } catch {
        closeCurrent();
      }
      return;
    }

    if (
      msg.type === "ice" &&
      msg.from === "receiver" &&
      activePc &&
      activeCueId === msg.cueId
    ) {
      try {
        await activePc.addIceCandidate(new RTCIceCandidate(msg.candidate));
      } catch {
        // Ignore stale ICE candidate
      }
    }
  };

  return () => {
    closeCurrent();
    channel.close();
  };
}

/**
 * Projector window side (`?mode=projector`): requests and receives a live MediaStream
 * for the active `screen` or `capture_card` cue from the main operator window.
 */
export function connectProjectorStreamMirror(
  cueId: string,
  onStream: (stream: MediaStream | null) => void
): () => void {
  if (
    typeof BroadcastChannel === "undefined" ||
    typeof RTCPeerConnection === "undefined"
  ) {
    onStream(null);
    return () => undefined;
  }

  const channel = new BroadcastChannel(MIRROR_CHANNEL_NAME);
  const pc = new RTCPeerConnection();
  let disposed = false;

  pc.ontrack = (ev) => {
    if (disposed) return;
    const remoteStream = ev.streams[0];
    if (remoteStream) {
      onStream(remoteStream);
    }
  };

  pc.onicecandidate = (ev) => {
    if (ev.candidate && !disposed) {
      channel.postMessage({
        type: "ice",
        cueId,
        from: "receiver",
        candidate: ev.candidate.toJSON()
      });
    }
  };

  channel.onmessage = async (event: MessageEvent<MirrorSignal>) => {
    if (disposed) return;
    const msg = event.data;
    if (!msg || msg.cueId !== cueId) return;

    if (msg.type === "stream-ended") {
      onStream(null);
      return;
    }

    if (msg.type === "offer") {
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        channel.postMessage({ type: "answer", cueId, sdp: answer });
      } catch {
        onStream(null);
      }
      return;
    }

    if (msg.type === "ice" && msg.from === "sender") {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
      } catch {
        // Ignore stale ICE candidate
      }
    }
  };

  channel.postMessage({ type: "request-stream", cueId });

  return () => {
    disposed = true;
    pc.close();
    channel.close();
  };
}
