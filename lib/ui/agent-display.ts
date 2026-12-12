export function formatAgentDisplay(text: string | undefined | null): string {
  return (text ?? "").replace(/<oai-mem-citation>[\s\S]*?(?:<\/oai-mem-citation>|$)/g, "").trimEnd();
}
