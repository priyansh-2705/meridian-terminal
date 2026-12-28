const api = process.env.API_ORIGIN || "http://127.0.0.1:8000";
const allowedDevOrigins = process.env.TAILSCALE_IP
  ? [process.env.TAILSCALE_IP, "127.0.0.1", "localhost"]
  : [];
export default {
  devIndicators: false,
  poweredByHeader: false,
  allowedDevOrigins,
  async rewrites() {
    return [{ source: "/stream", destination: api + "/stream" }];
  },
};
