import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, Download, RotateCcw } from "lucide-react";
import { last, type Attempt } from "./records";
import { Btn } from "./ui";
import { tradeDate, tradeCard, tradeSummary } from "./tradeCard";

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
