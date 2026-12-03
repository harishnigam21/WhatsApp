import { iceConfigurationService } from "./IceConfigurationService";

type AudioOutputPicker = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };

class WebRTCService {
  private localStream: MediaStream | null = null;

  private peerConnection: RTCPeerConnection | null = null;
  private testIceTransportPolicy: RTCIceTransportPolicy = "all";

  private onIceCandidateCallback:
    | ((candidate: RTCIceCandidateInit) => void)
    | null = null;

  private mediaGeneration = 0;
  private pendingLocalStream: Promise<MediaStream> | null = null;

  private remoteStream: MediaStream | null = null;
  private remoteAudio: HTMLAudioElement | null = null;

  // Request microphone access
  async initializeLocalStream(): Promise<MediaStream> {
    const generation = this.mediaGeneration;
    const permission = await this.getMicrophonePermission();

    if (generation !== this.mediaGeneration) {
      throw new Error("Media initialization cancelled");
    }

    if (permission === "denied") {
      throw new DOMException(
        "Microphone access is blocked. Please allow microphone access from your browser's site settings.",
        "NotAllowedError",
      );
    }
    if (
      this.localStream &&
      this.localStream
        .getAudioTracks()
        .some((track) => track.readyState === "live")
    ) {
      return this.localStream;
    }

    if (this.pendingLocalStream) {
      return this.pendingLocalStream;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Media devices are not supported");
    }

    const request = navigator.mediaDevices
      .getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })
      .then((stream) => {
        if (generation !== this.mediaGeneration) {
          stream.getTracks().forEach((track) => track.stop());

          throw new Error("Media initialization cancelled");
        }

        this.localStream = stream;

        return stream;
      });

    this.pendingLocalStream = request;

    try {
      return await request;
    } finally {
      if (this.pendingLocalStream === request) {
        this.pendingLocalStream = null;
      }
    }
  }

  async playRemoteAudio(): Promise<boolean> {
    if (!this.remoteStream) return false;

    if (!this.remoteAudio) {
      this.remoteAudio = new Audio();

      this.remoteAudio.autoplay = true;
      this.remoteAudio.volume = 1;
      this.remoteAudio.muted = false;
    }

    if (this.remoteAudio.srcObject !== this.remoteStream) {
      this.remoteAudio.srcObject = this.remoteStream;
    }

    try {
      await this.remoteAudio.play();

      return true;
    } catch {
      return false;
    }
  }

  getAudioOutputId(): string {
    return this.remoteAudio?.sinkId ?? "";
  }

  async setAudioOutput(deviceId?: string): Promise<MediaDeviceInfo | undefined> {
    const audio = this.remoteAudio;
    if (!audio || typeof audio.setSinkId !== "function") {
      throw new Error("Call audio output is unavailable. Use your device’s audio controls.");
    }
    let selected: MediaDeviceInfo | undefined;
    if (deviceId === undefined) {
      const devices = navigator.mediaDevices as AudioOutputPicker | undefined;
      if (!devices?.selectAudioOutput) throw new Error("The browser’s output picker is unavailable.");
      selected = await devices.selectAudioOutput();
      deviceId = selected.deviceId;
    }
    if (this.remoteAudio !== audio) return;
    await audio.setSinkId(deviceId);
    return this.remoteAudio === audio ? selected : undefined;
  }

  async getMicrophonePermission(): Promise<PermissionState | "unknown"> {
    try {
      const permission = await navigator.permissions.query({
        name: "microphone" as PermissionName,
      });

      return permission.state;
    } catch {
      return "unknown";
    }
  }

  // Get the current local stream
  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  // Mute or unmute microphone
  setMuted(isMuted: boolean): boolean {
    const tracks = this.localStream
      ?.getAudioTracks()
      .filter((track) => track.readyState === "live");

    if (!tracks?.length) return false;

    tracks.forEach((track) => {
      track.enabled = !isMuted;
    });

    return true;
  }
  // Release microphone resources
  stopLocalStream(): void {
    this.mediaGeneration++;
    this.pendingLocalStream = null;

    this.localStream?.getTracks().forEach((track) => {
      track.stop();
    });
    this.localStream = null;
  }

  setOnIceCandidate(callback: (candidate: RTCIceCandidateInit) => void): void {
    this.onIceCandidateCallback = callback;
  }

  getIceTransportPolicy(): RTCIceTransportPolicy {
    return process.env.NODE_ENV === "development" ? this.testIceTransportPolicy : "all";
  }

  setTestIceTransportPolicy(policy: RTCIceTransportPolicy): void {
    if (process.env.NODE_ENV === "development" && !this.peerConnection) {
      this.testIceTransportPolicy = policy;
    }
  }

  createPeerConnection(configuration: RTCConfiguration): RTCPeerConnection {
    // Reuse an existing connection
    if (
      this.peerConnection &&
      this.peerConnection.connectionState !== "closed"
    ) {
      return this.peerConnection;
    }

    if (!this.localStream?.active) {
      throw new Error("Local media stream is not initialized");
    }

    const peerConnection = new RTCPeerConnection(configuration);

    this.peerConnection = peerConnection;

    // Attach local audio tracks
    this.localStream.getTracks().forEach((track) => {
      peerConnection.addTrack(track, this.localStream!);
    });

    peerConnection.onicecandidate = (event) => {
      if (this.peerConnection === peerConnection && event.candidate) {
        this.onIceCandidateCallback?.(event.candidate.toJSON());
      }
    };

    this.remoteStream = new MediaStream();

    peerConnection.ontrack = (event) => {
      if (this.peerConnection !== peerConnection) return;

      if (event.track.kind !== "audio") return;

      if (!this.remoteStream) {
        this.remoteStream = new MediaStream();
      }

      const trackExists = this.remoteStream
        .getTracks()
        .some((track) => track.id === event.track.id);

      if (!trackExists) {
        this.remoteStream.addTrack(event.track);
      }

      void this.playRemoteAudio();
    };
    return peerConnection;
  }

  getPeerConnection(): RTCPeerConnection | null {
    return this.peerConnection;
  }

  closePeerConnection(): void {
    iceConfigurationService.cancelPending();
    this.onIceCandidateCallback = null;

    if (this.peerConnection) {
      this.peerConnection.ontrack = null;
      this.peerConnection.onicecandidate = null;
      this.peerConnection.onicegatheringstatechange = null;
      this.peerConnection.onconnectionstatechange = null;
      this.peerConnection.oniceconnectionstatechange = null;
      this.peerConnection.onsignalingstatechange = null;

      this.peerConnection.close();
      this.peerConnection = null;
    }

    this.stopRemoteAudio();
  }

  getRemoteStream(): MediaStream | null {
    return this.remoteStream;
  }
  private stopRemoteAudio(): void {
    if (this.remoteAudio) {
      this.remoteAudio.pause();
      this.remoteAudio.srcObject = null;
      this.remoteAudio = null;
    }

    this.remoteStream?.getTracks().forEach((track) => {
      track.stop();
    });

    this.remoteStream = null;
  }
  cleanup(): void {
    this.closePeerConnection();
    this.stopLocalStream();
  }
}

export const webRTCService = new WebRTCService();
