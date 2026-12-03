export function getMainPanels(width: number, showCalls: boolean, conversationActive: boolean) {
  if (width >= 768) return { sidebar: width >= 1080, leftpart: true, rightpart: true };
  if (showCalls || conversationActive) return { sidebar: false, leftpart: false, rightpart: true };
  return { sidebar: width >= 420, leftpart: true, rightpart: false };
}
