// Engine port shared by the interface: the value the Electron main process read from
// KAONA_PORT, 18765 when there is none or it is out of range.
export const DEFAULT_ENGINE_PORT = 18765;

export function resolveEnginePort(raw: unknown): number {
  const port = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_ENGINE_PORT;
}
