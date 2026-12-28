import { api } from "./types";
export function subscribe(
  onUpdate: () => void,
  status: (value: string) => void,
) {
  let socket: WebSocket | undefined,
    closed = false,
    timer: ReturnType<typeof setTimeout>;
  function recover() {
    if (closed) return;
    status("Polling");
    timer = setTimeout(connect, 8000);
  }
  async function connect() {
    try {
      const route = await api<{ localPort: string | null }>("transport");
      if (closed) return;
      const local =
        location.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(location.hostname);
      const host =
        local && route.localPort
          ? location.hostname + ":" + route.localPort
          : location.host;
      socket = new WebSocket(
        (location.protocol === "https:" ? "wss:" : "ws:") +
          "//" +
          host +
          "/stream",
      );
      socket.onopen = () => status("Connected");
      socket.onmessage = onUpdate;
      socket.onclose = recover;
    } catch {
      recover();
    }
  }
  void connect();
  const poll = setInterval(() => {
    if (document.visibilityState === "visible") onUpdate();
  }, 15000);
  return () => {
    closed = true;
    clearInterval(poll);
    clearTimeout(timer);
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  };
}
