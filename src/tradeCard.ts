import { evidence } from "./data";
import { realized, type Bar } from "./engine";
import { last, type Attempt } from "./records";
import { signed } from "./ui";

const tradeDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", day: "numeric", month: "long", year: "numeric",
});
const tradeClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function tradeDate(time: number) {
  const date = new Date(time * 1000);
  return { day: tradeDay.format(date), clock: tradeClock.format(date) + " UTC" };
}

export function tradeSummary(attempt: Attempt) {
  const frame = last(attempt),
    state = frame.state;
  const entry = state.fills[0],
    exit = state.fills.at(-1);
  const net = entry
    ? (100 * (state.gross - state.fees)) / (entry.price * entry.qty)
    : 0;
  return {
    symbol: attempt.source?.symbol || "Source unavailable",
    entry,
    exit,
    net,
    risk: signed(realized(state)),
    percent: (net >= 0 ? "+" : "") + net.toFixed(2) + "%",
    side: state.side === 1 ? "Long" : "Short",
    market:
      attempt.manifest.scenario.origin === "real"
        ? "Historical market"
        : "Synthetic scenario",
    outcome:
      exit?.kind === "target"
        ? "Take profit"
        : exit?.kind === "stop"
          ? "Stop loss"
          : exit?.kind === "manual"
            ? "Manual close"
            : frame.action,
  };
}

const ink = "#f1f4ef",
  muted = "#a5b4b1",
  mint = "#73e7b4",
  rose = "#ff929f";
function candleStrip(ctx: CanvasRenderingContext2D, bars: Bar[]) {
  const left = 28,
    right = 512,
    top = 268,
    bottom = 326;
  const low = Math.min(...bars.map((b) => b.l)),
    high = Math.max(...bars.map((b) => b.h));
  const y = (p: number) =>
    high === low
      ? (top + bottom) / 2
      : bottom - ((p - low) / (high - low)) * (bottom - top);
  ctx.lineWidth = 0.6;
  for (const row of [top, (top + bottom) / 2, bottom]) {
    ctx.strokeStyle = "#344144";
    ctx.beginPath();
    ctx.moveTo(left, row);
    ctx.lineTo(right, row);
    ctx.stroke();
  }
  const step = (right - left) / bars.length;
  bars.forEach((b, i) => {
    const x = left + (i + 0.5) * step;
    ctx.strokeStyle = ctx.fillStyle = b.c >= b.o ? mint : rose;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y(b.h));
    ctx.lineTo(x, y(b.l));
    ctx.stroke();
    const width = Math.min(8, step * 0.58);
    ctx.fillRect(
      x - width / 2,
      Math.min(y(b.o), y(b.c)),
      width,
      Math.max(1.4, Math.abs(y(b.c) - y(b.o))),
    );
  });
}

// The preview and the download use the very same blob, regardless of viewport or pixel density.
export async function tradeCard(attempt: Attempt): Promise<Blob> {
  const s = tradeSummary(attempt);
  if (!s.entry || !s.exit) throw Error("A filled position is required.");
  const frame = last(attempt);
  // Older imported sessions can lack candle evidence. Their execution record still stands.
  const [bars] = await Promise.all([
    evidence(attempt, frame, new Map())
      .then((b) => b.slice(-44))
      .catch(() => [] as Bar[]),
    document.fonts.load('600 18px "IBM Plex Sans"'),
    document.fonts.load('400 14px "IBM Plex Mono"'),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 984;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("The image could not be created.");
  ctx.scale(2, 2);
  const tone = s.net > 0 ? mint : s.net < 0 ? rose : "#d8e997";
  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    color: string,
    mono = false,
    bold = false,
    maxWidth?: number,
  ) {
    ctx!.font =
      (bold ? "600 " : "400 ") +
      size +
      'px "IBM Plex ' +
      (mono ? 'Mono", monospace' : 'Sans", sans-serif');
    ctx!.fillStyle = color;
    ctx!.fillText(value, x, y, maxWidth);
  }
  ctx.fillStyle = "#101819";
  ctx.fillRect(0, 0, 540, 492);
  const glow = ctx.createRadialGradient(515, 15, 8, 480, 26, 277);
  glow.addColorStop(0, s.net < 0 ? "#5c323f" : "#285144");
  glow.addColorStop(1, "#101819");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 540, 230);
  ctx.save();
  ctx.beginPath();
  ctx.rect(300, 0, 240, 202);
  ctx.clip();
  for (let i = 0; i < 19; i++) {
    ctx.beginPath();
    ctx.strokeStyle = tone;
    ctx.globalAlpha = 0.13 + i * 0.007;
    ctx.ellipse(
      498 + i * 2,
      -9 + i * 3,
      78 + i * 3,
      118 + i * 3,
      -0.8,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
  }
  ctx.restore();
  text("orunara.", 27, 40, 27, ink, false, true);
  ctx.textAlign = "right";
  text("PAPER TRADE", 511, 38, 12, ink, true);
  ctx.textAlign = "left";
  text(s.symbol, 26, 108, 46, ink, false, true, 440);
  text(
    s.side.toUpperCase() +
      "   /   " +
      attempt.manifest.scenario.style.toUpperCase(),
    29,
    135,
    14,
    muted,
    true,
  );
  text("NET RETURN", 29, 172, 13, muted, true);
  text(s.percent, 24, 225, 65, tone, false, true, 348);
  ctx.textAlign = "right";
  text(s.risk, 512, 219, 25, ink, true, false, 135);
  ctx.textAlign = "left";
  text(
    bars.length
      ? "CLOSING CHART  /  " + frame.interval
      : "CANDLE DATA UNAVAILABLE",
    29,
    253,
    12,
    muted,
    true,
  );
  if (bars.length) candleStrip(ctx, bars);
  ctx.fillStyle = "#1b2628";
  ctx.fillRect(0, 346, 540, 93);
  const when = tradeDate(s.entry.time);
  text(when.day, 27, 391, 36, ink, false, true, 486);
  text(when.clock, 29, 420, 19, muted, true);
  text(s.market, 28, 470, 15, muted);
  ctx.textAlign = "right";
  text(s.outcome, 512, 470, 15, ink, false, true, 250);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error("PNG export failed."))),
      "image/png",
    ),
  );
}
