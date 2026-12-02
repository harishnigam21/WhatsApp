interface AudioRtpStats {
  kind?: string;
  mediaType?: string;
  transportId?: string;
  packetsReceived?: number;
  packetsSent?: number;
  packetsLost?: number;
  bytesReceived?: number;
  bytesSent?: number;
  jitter?: number;
}

export async function getAudioCallStats(peer: RTCPeerConnection) {
  const report = await peer.getStats();
  const audio: AudioRtpStats[] = [];
  const outbound: AudioRtpStats[] = [];
  let fallbackTransportId: string | undefined;

  report.forEach((entry) => {
    if (entry.type === "transport" && entry.selectedCandidatePairId) {
      fallbackTransportId ??= entry.id;
    }
    if ((entry.kind ?? entry.mediaType) !== "audio") return;
    if (entry.type === "inbound-rtp") audio.push(entry);
    if (entry.type === "outbound-rtp") outbound.push(entry);
  });

  const transportId = audio[0]?.transportId ?? outbound[0]?.transportId ?? fallbackTransportId;
  const transport = transportId ? report.get(transportId) : undefined;
  const pair = transport?.selectedCandidatePairId ? report.get(transport.selectedCandidatePairId) : undefined;
  const local = pair?.localCandidateId ? report.get(pair.localCandidateId) : undefined;
  const remote = pair?.remoteCandidateId ? report.get(pair.remoteCandidateId) : undefined;
  const total = (entries: AudioRtpStats[], field: keyof AudioRtpStats) => {
    const values = entries.map((entry) => entry[field]).filter(
      (value): value is number => typeof value === "number" && Number.isFinite(value),
    );
    return values.length ? values.reduce((sum, value) => sum + value, 0) : undefined;
  };
  const jitter = audio.map((entry) => entry.jitter).filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );

  return {
    localType: local?.candidateType as string | undefined,
    remoteType: remote?.candidateType as string | undefined,
    protocol: (local?.protocol ?? remote?.protocol) as string | undefined,
    roundTripMs: typeof pair?.currentRoundTripTime === "number" ? pair.currentRoundTripTime * 1000 : undefined,
    receivedPackets: total(audio, "packetsReceived"),
    sentPackets: total(outbound, "packetsSent"),
    lostPackets: total(audio, "packetsLost"),
    jitterMs: jitter.length ? Math.max(...jitter) * 1000 : undefined,
    receivedBytes: total(audio, "bytesReceived"),
    sentBytes: total(outbound, "bytesSent"),
  };
}
