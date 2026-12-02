import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, Download, RotateCcw } from "lucide-react";
import { last, type Attempt } from "./records";
import { Btn, signed } from "./ui";
import { tradeDate, tradeCard, tradeSummary } from "./tradeCard";
import { continuation, positionSwing, type Swing } from "./postmortem";
import type { Page } from "./api";

function AftermathChart({ page, exit, side }: { page: Page; exit?: number; side: string }) {
  const closes = page.bars.map((b) => b.c);
  if (!closes.length) return null;
  const last = closes[closes.length - 1],
    drift = exit ? last - exit : closes[0] ? last - closes[0] : 0;
  const low = Math.min(...closes, exit ?? Infinity),
    high = Math.max(...closes, exit ?? -Infinity);
  const y = (p: number) =>
    116 - ((p - low) / (high - low || 1)) * 104;
  const when = tradeDate(page.bars[0].t);
  return (
    <figure className="aftermath">
      <figcaption>
        What really happened after the window · {when.day} onward ·{" "}
        <b className={drift >= 0 ? "up" : "down"}>
          {drift >= 0 ? "+" : ""}
          {((100 * drift) / (exit || 1)).toFixed(2)}% from {side === "Long" ? "exit" : "cover"}
        </b>
      </figcaption>
      <svg viewBox="0 0 600 132" role="img" aria-label="Market continuation after the scenario window">
        {exit !== undefined && (
          <line x1="0" x2="600" y1={y(exit)} y2={y(exit)} stroke="#506064" strokeDasharray="3 4" />
        )}
        <polyline
          fill="none"
          stroke={drift >= 0 ? "#54dca8" : "#f17d89"}
          strokeWidth="2"
          points={closes
            .map((c, i) => (600 * i) / (closes.length - 1 || 1) + "," + y(c))
            .join(" ")}
        />
      </svg>
    </figure>
  );
}

export function ResultDialog({
  attempt,
  review,
  next,
  replay,
}: {
  attempt: Attempt;
  review: () => void;
  next: () => void;
  replay?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [swing, setSwing] = useState<Swing>();
  const [cont, setCont] = useState<Page>();
  const s = tradeSummary(attempt),
    frame = last(attempt);
  const scenario = attempt.manifest.scenario;
  const when = tradeDate(s.entry?.time ?? scenario.anchor);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    let active = true,
      url = "";
    setPreview("");
    setFailed(false);
    setSwing(undefined);
    setCont(undefined);
    if (attempt.status === "trade" && s.exit) {
      tradeCard(attempt)
        .then((blob) => {
          if (active) {
            url = URL.createObjectURL(blob);
            setPreview(url);
          }
        })
        .catch(() => {
          if (active) setFailed(true);
        });
      positionSwing(attempt, new Map()).then((v) => {
        if (active) setSwing(v);
      });
      continuation(attempt).then((v) => {
        if (active) setCont(v);
      });
    }
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [attempt, retry, s.exit]);
  const traded = attempt.status === "trade" && s.entry && s.exit;
  return (
    <dialog
      className="result-dialog"
      ref={dialog}
      aria-labelledby="result-title"
      onCancel={review}
    >
      <div className={traded ? "card-face" : undefined}>
        <div className={traded && preview ? "sr-only" : "card-summary"}>
          <span className="eyebrow">
            SESSION RESULT · {scenario.style.toUpperCase()}
          </span>
          <h2 id="result-title">{s.symbol}</h2>
          <p>
            {s.market} · {when.day} · {when.clock}
          </p>
          {traded && s.entry && s.exit ? (
            <>
              <strong>
                {s.side} · {s.percent} net · {s.risk}
              </strong>
              <p>{s.outcome}</p>
            </>
          ) : (
            <p>
              {attempt.status === "expired"
                ? "Order expired without a fill"
                : "No position opened"}{" "}
              · {frame.action}
            </p>
          )}
        </div>
        {preview && (
          <img
            className="trade-card"
            src={preview}
            alt=""
            width="1080"
            height="984"
          />
        )}
      </div>
      {traded && (swing || cont) && (
        <div className="postmortem">
          {swing && (
            <div className="swing">
              <span>
                <small>Best move</small> <b>{signed(swing.favorable)}</b>
              </span>
              <span>
                <small>Worst pullback</small>{" "}
                <b>{swing.adverse ? signed(-swing.adverse) : "—"}</b>
              </span>
              <span>
                <small>Result</small> <b>{s.risk}</b>
              </span>
            </div>
          )}
          {cont && (
            <AftermathChart page={cont} exit={s.exit?.price} side={s.side} />
          )}
        </div>
      )}
      <div className="result-actions">
        {preview && (
          <a
            className="card-download"
            href={preview}
            download={
              "orunara-" +
              s.symbol.replace(/[^a-z0-9_-]/gi, "-") +
              "-" +
              s.exit!.time +
              ".png"
            }
          >
            <Download size={17} />
            Download PNG
          </a>
        )}
        {traded &&
          !preview &&
          (failed ? (
            <Btn onClick={() => setRetry((n) => n + 1)}>Retry image</Btn>
          ) : (
            <span role="status">Preparing card…</span>
          ))}
        <Btn onClick={review}>Review chart</Btn>
        {replay && (
          <Btn onClick={replay}>
            <RotateCcw size={15} />
            {traded ? "Replay trade" : "Replay session"}
          </Btn>
        )}
        <Btn primary className="result-next" onClick={next}>Next scenario <ArrowRight size={16}/></Btn>
      </div>
    </dialog>
  );
}
