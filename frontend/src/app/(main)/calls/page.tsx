import CallHistoryPanel from "@/components/call/CallHistoryPanel";
import RightPartPane from "@/components/main/RightPartPane";

export default function CallsPage() {
  return <RightPartPane className="min-h-0 overflow-hidden"><CallHistoryPanel /></RightPartPane>;
}
