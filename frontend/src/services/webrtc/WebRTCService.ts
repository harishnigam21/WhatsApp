class WebRTCService {
  private localStream: MediaStream | null = null;

  private peerConnection: RTCPeerConnection | null = null;
  private readonly configuration: RTCConfiguration = {
    iceServers: [
      {
        urls: "stun:stun.l.google.com:19302",
      },
    ],
  };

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

  async debugAudioStats(): Promise<void> {
    if (!this.peerConnection) return;

    const stats = await this.peerConnection.getStats();

    const audioStats: Record<string, unknown>[] = [];

    stats.forEach((report) => {
      if (report.kind !== "audio") return;

      if (report.type === "media-source") {
        audioStats.push({
          type: "Microphone",
          audioLevel: report.audioLevel,
          totalAudioEnergy: report.totalAudioEnergy,
        });
      }

      if (report.type === "outbound-rtp") {
        audioStats.push({
          type: "Outgoing",
          bytesSent: report.bytesSent,
          packetsSent: report.packetsSent,
        });
      }

      if (report.type === "inbound-rtp") {
        audioStats.push({
          type: "Incoming",
          bytesReceived: report.bytesReceived,
          packetsReceived: report.packetsReceived,
          audioLevel: report.audioLevel,
          totalAudioEnergy: report.totalAudioEnergy,
        });
      }
    });

    console.table(audioStats);

    console.log("Audio element:", {
      paused: this.remoteAudio?.paused,
      muted: this.remoteAudio?.muted,
      volume: this.remoteAudio?.volume,
      readyState: this.remoteAudio?.readyState,
      currentTime: this.remoteAudio?.currentTime,
    });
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

      console.log("Remote audio playback started");

      return true;
    } catch (error) {
      console.error("Remote audio playback failed:", error);

      return false;
    }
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

  createPeerConnection(): RTCPeerConnection {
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

    const peerConnection = new RTCPeerConnection(this.configuration);

    this.peerConnection = peerConnection;

    // Attach local audio tracks
    this.localStream.getTracks().forEach((track) => {
      peerConnection.addTrack(track, this.localStream!);
    });

    // Monitor overall connection state
    peerConnection.onconnectionstatechange = () => {
      console.log("Peer connection state:", peerConnection.connectionState);
    };

    // Monitor ICE connection state
    peerConnection.oniceconnectionstatechange = () => {
      console.log("ICE connection state:", peerConnection.iceConnectionState);
    };

    // Monitor signaling state
    peerConnection.onsignalingstatechange = () => {
      console.log("Signaling state:", peerConnection.signalingState);
    };

    // Listen for locally generated ICE candidates
    peerConnection.onicecandidate = (event) => {
      if (!event.candidate) {
        console.log("ICE candidate gathering completed");
        return;
      }

      const candidate = event.candidate.toJSON();

      console.log("Local ICE candidate:", candidate);

      this.onIceCandidateCallback?.(candidate);
    };

    // Monitor ICE gathering state
    peerConnection.onicegatheringstatechange = () => {
      console.log("ICE gathering state:", peerConnection.iceGatheringState);
    };

    this.remoteStream = new MediaStream();

    peerConnection.ontrack = (event) => {
      if (this.peerConnection !== peerConnection) return;

      console.log("Remote track received:", event.track.kind);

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
