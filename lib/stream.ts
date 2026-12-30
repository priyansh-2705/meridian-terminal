type Tick = [number, number, number | null];
type Packet = {
  ticks: Record<string, Tick>;
  state: string;
  reset: boolean;
  revision?: number;
};
const emit = (data: Packet | null) =>
  window.dispatchEvent(new CustomEvent("meridian-prices", { detail: data }));
export function subscribe(onUpdate: () => void, status: (s: string) => void) {
  let socket: WebSocket | undefined,
    disposed = false,
    connecting = false,
    retry = 1000,
    revision: number | undefined;
  let timer: ReturnType<typeof setTimeout>,
    watch: ReturnType<typeof setTimeout>;
  let packet: Packet | undefined;
  function schedule() {
    if (disposed) return;
    clearTimeout(watch);
    clearTimeout(timer);
    packet = undefined;
    emit(null);
    status("Polling");
    if (!document.hidden) {
      timer = setTimeout(connect, retry);
      retry = Math.min(30000, retry * 2);
    }
  }
  async function connect() {
    if (disposed || document.hidden || connecting || socket) return;
    connecting = true;
    try {
      const ac = new AbortController(),
        timeout = setTimeout(() => ac.abort(), 6000);
      const [route, auth] = await Promise.all(
        ["transport", "upstox/stream-ticket"].map(async (name) => {
          const r = await fetch("/api/" + name, {
            cache: "no-store",
            signal: ac.signal,
          });
          if (!r.ok) throw Error();
          return r.json();
        }),
      ).finally(() => clearTimeout(timeout));
      if (disposed || document.hidden) return;
      const local =
        location.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(location.hostname);
      const host =
        local && route.localPort
          ? location.hostname + ":" + route.localPort
          : location.host;
      const ws = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          host +
          "/stream?delta=1",
      );
      socket = ws;
      function arm() {
        clearTimeout(watch);
        watch = setTimeout(() => ws.close(), 12000);
      }
      arm();
      ws.onopen = () => ws.send(auth.ticket);
      ws.onmessage = (e) => {
        if (disposed || ws !== socket) return;
        try {
          const m: Packet = JSON.parse(e.data);
          if (!m.state || !m.ticks || (!packet && !m.reset)) throw Error();
          arm();
          retry = 1000;
          status("Connected");
          packet = {
            ...m,
            ticks: m.reset ? m.ticks : { ...packet?.ticks, ...m.ticks },
          };
          emit(packet);
          if (m.revision != null) {
            if (revision !== undefined && m.revision !== revision) onUpdate();
            revision = m.revision;
          }
        } catch {
          ws.close();
        }
      };
      ws.onclose = () => {
        if (socket === ws) {
          socket = undefined;
          schedule();
        }
      };
    } catch {
      schedule();
    } finally {
      connecting = false;
    }
  }
  function visibility() {
    if (document.hidden) {
      socket?.close();
      clearTimeout(timer);
    } else {
      clearTimeout(timer);
      void connect();
      onUpdate();
    }
  }
  function restored() {
    if (!document.hidden && packet) emit(packet);
  }
  window.addEventListener("meridian-resume", restored);
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("online", visibility);
  void connect();
  const poll = setInterval(() => {
    if (!document.hidden && !packet) onUpdate();
  }, 15000);
  return () => {
    disposed = true;
    clearTimeout(timer);
    clearTimeout(watch);
    clearInterval(poll);
    socket?.close();
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("online", visibility);
    window.removeEventListener("meridian-resume", restored);
  };
}
